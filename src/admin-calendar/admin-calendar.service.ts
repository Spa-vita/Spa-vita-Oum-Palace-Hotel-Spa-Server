import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import {
  NightPriceOverrideInput,
  resolveNightPrice,
  RoomPriceOverridesService,
} from '../room-price-overrides/room-price-overrides.service';
import { RoomsService } from '../rooms/rooms.service';
import { PatchCalendarCapacityDto } from './dto/patch-calendar-capacity.dto';
import { PatchCalendarCloseDto } from './dto/patch-calendar-close.dto';
import { PatchCalendarPriceDto } from './dto/patch-calendar-price.dto';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CALENDAR_NIGHTS = 366;
const CALENDAR_CLOSE_REASON = 'calendar_close';

export type CalendarCellStatus =
  | 'available'
  | 'almost_full'
  | 'full'
  | 'closed';

export type CalendarNightCell = {
  onSale: number;
  sold: number;
  remaining: number;
  closed: boolean;
  flexiblePrice: number;
  nonRefundable: number;
  modified: boolean;
  status: CalendarCellStatus;
};

export type CalendarRoomRow = {
  roomId: string;
  label: string;
  /** "X en vente d'habitude" — count of room_units for this type. */
  defaultOnSale: number;
  nights: Record<string, CalendarNightCell>;
};

export type CalendarResponse = {
  from: string;
  to: string;
  nights: string[];
  rooms: CalendarRoomRow[];
};

interface UnitCountRow {
  type: string;
  count: string | number;
}

interface CapacityRow {
  room_id: string;
  date: string;
  capacity: number | string;
}

interface BlockRow {
  id: string;
  start_date: string;
  end_date: string;
  room_type: string | null;
  rooms_count: number | null;
  active: boolean;
  reason: string | null;
}

interface OverrideRow {
  id: string;
  room_id: string;
  start_date: string;
  end_date: string;
  price_amount: number | string;
  created_at: string | Date;
  updated_at: string | Date;
}

interface ReservationStayRow {
  status: string;
  summary: unknown;
}

function parseUtcDate(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

function formatUtcDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function ymdUtcFromIso(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return formatUtcDate(d);
}

function assertDateRangeInclusive(from: string, to: string): void {
  if (!parseUtcDate(from) || !parseUtcDate(to)) {
    throw new BadRequestException('from and to must be real dates YYYY-MM-DD');
  }
  if (to < from) {
    throw new BadRequestException('from must be on or before to');
  }
}

/** Inclusive UTC nights from `from` through `to`. */
function listNightsInclusive(from: string, to: string): string[] {
  assertDateRangeInclusive(from, to);
  const start = parseUtcDate(from)!;
  const end = parseUtcDate(to)!;
  const nights: string[] = [];
  for (let t = start.getTime(); t <= end.getTime(); t += DAY_MS) {
    nights.push(formatUtcDate(new Date(t)));
    if (nights.length > MAX_CALENDAR_NIGHTS) {
      throw new BadRequestException(
        `Date range must be ${MAX_CALENDAR_NIGHTS} nights or fewer`,
      );
    }
  }
  return nights;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asAmount(value: number | string): number {
  return typeof value === 'number' ? value : Number(value);
}

function roomLabel(title: { fr?: string; en?: string } | null, id: string): string {
  const fr = title?.fr?.trim();
  const en = title?.en?.trim();
  return fr || en || id;
}

function cellStatus(
  closed: boolean,
  onSale: number,
  remaining: number,
): CalendarCellStatus {
  if (closed) return 'closed';
  if (remaining <= 0) return 'full';
  if (onSale > 0 && remaining <= onSale * 0.2) return 'almost_full';
  return 'available';
}

function blockCoversNight(
  block: BlockRow,
  night: string,
  roomId: string,
): boolean {
  if (!block.active) return false;
  const start = block.start_date.slice(0, 10);
  const end = block.end_date.slice(0, 10);
  if (night < start || night > end) return false;
  // null room_type = all types
  if (block.room_type == null || block.room_type === '') return true;
  return block.room_type === roomId;
}

@Injectable()
export class AdminCalendarService {
  private readonly logger = new Logger(AdminCalendarService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly rooms: RoomsService,
    private readonly overrides: RoomPriceOverridesService,
  ) {}

  async getCalendar(from: string, to: string): Promise<CalendarResponse> {
    const nights = listNightsInclusive(from, to);
    const rangeStart = nights[0];
    const rangeEnd = nights[nights.length - 1];

    try {
      const [catalog, unitCounts, capacityRows, blockRows, overrideRows, stays] =
        await Promise.all([
          this.rooms.list(),
          this.loadUnitCounts(),
          this.loadCapacities(rangeStart, rangeEnd),
          this.loadBlocks(rangeStart, rangeEnd),
          this.loadOverrides(rangeStart, rangeEnd),
          this.loadStays(rangeStart, rangeEnd),
        ]);

      const capacityByRoom = new Map<string, Map<string, number>>();
      for (const row of capacityRows) {
        const date = row.date.slice(0, 10);
        const map = capacityByRoom.get(row.room_id) ?? new Map();
        map.set(date, asAmount(row.capacity));
        capacityByRoom.set(row.room_id, map);
      }

      const overridesByRoom = new Map<string, NightPriceOverrideInput[]>();
      for (const row of overrideRows) {
        const list = overridesByRoom.get(row.room_id) ?? [];
        list.push(row);
        overridesByRoom.set(row.room_id, list);
      }

      const soldByRoomNight = this.buildSoldMap(stays);

      const rooms: CalendarRoomRow[] = catalog.map((room) => {
        const defaultOnSale = unitCounts.get(room.id) ?? 0;
        const roomOverrides = overridesByRoom.get(room.id) ?? [];
        const roomCapacity = capacityByRoom.get(room.id) ?? new Map();
        const nightCells: Record<string, CalendarNightCell> = {};

        for (const night of nights) {
          const onSale = roomCapacity.has(night)
            ? (roomCapacity.get(night) as number)
            : defaultOnSale;
          const sold = soldByRoomNight.get(`${room.id}|${night}`) ?? 0;
          const remaining = Math.max(onSale - sold, 0);
          const closed = blockRows.some((b) =>
            blockCoversNight(b, night, room.id),
          );
          const flexiblePrice = resolveNightPrice(
            night,
            room.pricePerNight.amount,
            roomOverrides,
          );
          const nonRefundable = Math.round(flexiblePrice * 0.95);
          const priceModified = roomOverrides.some(
            (o) =>
              o.start_date.slice(0, 10) <= night &&
              o.end_date.slice(0, 10) >= night,
          );
          const capacityModified = roomCapacity.has(night);
          const blockModified = closed;
          const modified = priceModified || capacityModified || blockModified;

          nightCells[night] = {
            onSale,
            sold,
            remaining: closed ? 0 : remaining,
            closed,
            flexiblePrice,
            nonRefundable,
            modified,
            status: cellStatus(closed, onSale, closed ? 0 : remaining),
          };
        }

        return {
          roomId: room.id,
          label: roomLabel(room.title, room.id),
          defaultOnSale,
          nights: nightCells,
        };
      });

      return { from: rangeStart, to: rangeEnd, nights, rooms };
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`getCalendar() error: ${message}`);
      throw new InternalServerErrorException(message);
    }
  }

  async patchPrice(dto: PatchCalendarPriceDto): Promise<{ ok: true }> {
    assertDateRangeInclusive(dto.from, dto.to);
    if (!(dto.flexiblePrice > 0)) {
      throw new BadRequestException('flexiblePrice must be greater than 0');
    }
    await this.assertRoomExists(dto.roomId);

    // Upsert exact period: update if present (bumps updated_at → wins resolution).
    try {
      const existing = await this.db.query<{ id: string }>(
        `SELECT id
         FROM room_price_overrides
         WHERE room_id = $1
           AND start_date = $2::date
           AND end_date = $3::date
         ORDER BY updated_at DESC NULLS LAST, created_at DESC
         LIMIT 1`,
        [dto.roomId, dto.from, dto.to],
      );
      if (existing.rows[0]) {
        await this.db.query(
          `UPDATE room_price_overrides
           SET price_amount = $1,
               updated_at = now()
           WHERE id = $2`,
          [dto.flexiblePrice, existing.rows[0].id],
        );
      } else {
        await this.overrides.create({
          room_id: dto.roomId,
          start_date: dto.from,
          end_date: dto.to,
          price_amount: dto.flexiblePrice,
        });
      }
      return { ok: true };
    } catch (e) {
      if (
        e instanceof BadRequestException ||
        e instanceof NotFoundException
      ) {
        throw e;
      }
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`patchPrice() error: ${message}`);
      throw new InternalServerErrorException(message);
    }
  }

  async patchCapacity(dto: PatchCalendarCapacityDto): Promise<{ ok: true }> {
    assertDateRangeInclusive(dto.from, dto.to);
    if (dto.capacity < 0) {
      throw new BadRequestException('capacity must be >= 0');
    }
    await this.assertRoomExists(dto.roomId);
    const nights = listNightsInclusive(dto.from, dto.to);

    try {
      for (const night of nights) {
        await this.db.query(
          `INSERT INTO room_sale_capacity (room_id, date, capacity, updated_at)
           VALUES ($1, $2::date, $3, now())
           ON CONFLICT (room_id, date)
           DO UPDATE SET capacity = EXCLUDED.capacity,
                         updated_at = now()`,
          [dto.roomId, night, dto.capacity],
        );
      }
      return { ok: true };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`patchCapacity() error: ${message}`);
      throw new InternalServerErrorException(message);
    }
  }

  async patchClose(dto: PatchCalendarCloseDto): Promise<{ ok: true }> {
    assertDateRangeInclusive(dto.from, dto.to);
    await this.assertRoomExists(dto.roomId);

    try {
      if (dto.closed) {
        const existing = await this.db.query<{ id: string }>(
          `SELECT id
           FROM availability_blocks
           WHERE room_type = $1
             AND start_date = $2::date
             AND end_date = $3::date
             AND reason = $4
           LIMIT 1`,
          [dto.roomId, dto.from, dto.to, CALENDAR_CLOSE_REASON],
        );
        if (existing.rows[0]) {
          await this.db.query(
            `UPDATE availability_blocks
             SET active = true,
                 rooms_count = null
             WHERE id = $1`,
            [existing.rows[0].id],
          );
        } else {
          await this.db.query(
            `INSERT INTO availability_blocks
               (start_date, end_date, room_type, rooms_count, reason, active)
             VALUES ($1::date, $2::date, $3, null, $4, true)`,
            [dto.from, dto.to, dto.roomId, CALENDAR_CLOSE_REASON],
          );
        }
      } else {
        // Remove / deactivate calendar closes for this exact range + type.
        await this.db.query(
          `UPDATE availability_blocks
           SET active = false
           WHERE room_type = $1
             AND start_date = $2::date
             AND end_date = $3::date
             AND reason = $4`,
          [dto.roomId, dto.from, dto.to, CALENDAR_CLOSE_REASON],
        );
        await this.db.query(
          `DELETE FROM availability_blocks
           WHERE room_type = $1
             AND start_date = $2::date
             AND end_date = $3::date
             AND reason = $4
             AND active = false`,
          [dto.roomId, dto.from, dto.to, CALENDAR_CLOSE_REASON],
        );
      }
      return { ok: true };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`patchClose() error: ${message}`);
      throw new InternalServerErrorException(message);
    }
  }

  private async assertRoomExists(roomId: string): Promise<void> {
    await this.rooms.findById(roomId);
  }

  private async loadUnitCounts(): Promise<Map<string, number>> {
    const { rows } = await this.db.query<UnitCountRow>(
      `SELECT type, COUNT(*)::int AS count
       FROM room_units
       GROUP BY type`,
    );
    const map = new Map<string, number>();
    for (const row of rows) {
      map.set(row.type, Number(row.count) || 0);
    }
    return map;
  }

  private async loadCapacities(
    from: string,
    to: string,
  ): Promise<CapacityRow[]> {
    try {
      const { rows } = await this.db.query<CapacityRow>(
        `SELECT room_id, date::text AS date, capacity
         FROM room_sale_capacity
         WHERE date >= $1::date
           AND date <= $2::date`,
        [from, to],
      );
      return rows;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // Table missing → treat as no overrides (still run SQL migration).
      if (message.toLowerCase().includes('room_sale_capacity')) {
        this.logger.warn(
          `loadCapacities(): room_sale_capacity missing — run sql/room-sale-capacity.sql (${message})`,
        );
        return [];
      }
      throw e;
    }
  }

  private async loadBlocks(from: string, to: string): Promise<BlockRow[]> {
    const { rows } = await this.db.query<BlockRow>(
      `SELECT id,
              start_date::text AS start_date,
              end_date::text AS end_date,
              room_type,
              rooms_count,
              active,
              reason
       FROM availability_blocks
       WHERE active = true
         AND start_date <= $2::date
         AND end_date >= $1::date`,
      [from, to],
    );
    return rows;
  }

  private async loadOverrides(
    from: string,
    to: string,
  ): Promise<OverrideRow[]> {
    const { rows } = await this.db.query<OverrideRow>(
      `SELECT id,
              room_id,
              start_date::text AS start_date,
              end_date::text AS end_date,
              price_amount,
              created_at,
              COALESCE(updated_at, created_at) AS updated_at
       FROM room_price_overrides
       WHERE start_date <= $2::date
         AND end_date >= $1::date`,
      [from, to],
    );
    return rows;
  }

  private async loadStays(
    from: string,
    to: string,
  ): Promise<ReservationStayRow[]> {
    // Broad fetch; filter by UTC stay dates in JS (summary jsonb).
    const { rows } = await this.db.query<ReservationStayRow>(
      `SELECT status, summary
       FROM reservations
       WHERE status = ANY($1::text[])`,
      [['paid', 'confirmed']],
    );
    // Keep stays that could overlap [from, to] (arrival <= to AND departure > from).
    return rows.filter((row) => {
      const summary = asRecord(row.summary);
      const fromISO =
        typeof summary?.fromISO === 'string' ? summary.fromISO : '';
      const toISO = typeof summary?.toISO === 'string' ? summary.toISO : '';
      const checkIn = fromISO ? ymdUtcFromIso(fromISO) : null;
      const checkOut = toISO ? ymdUtcFromIso(toISO) : null;
      if (!checkIn || !checkOut) return false;
      return checkIn <= to && checkOut > from;
    });
  }

  /** Map `${roomId}|${nightYmd}` → sold room count. */
  private buildSoldMap(stays: ReservationStayRow[]): Map<string, number> {
    const map = new Map<string, number>();
    for (const row of stays) {
      const summary = asRecord(row.summary);
      const roomId =
        typeof summary?.roomId === 'string' ? summary.roomId : '';
      if (!roomId) continue;
      const fromISO =
        typeof summary?.fromISO === 'string' ? summary.fromISO : '';
      const toISO = typeof summary?.toISO === 'string' ? summary.toISO : '';
      const checkIn = fromISO ? ymdUtcFromIso(fromISO) : null;
      const checkOut = toISO ? ymdUtcFromIso(toISO) : null;
      if (!checkIn || !checkOut || checkOut <= checkIn) continue;

      const rooms = summary?.rooms;
      const units =
        Array.isArray(rooms) && rooms.length > 0 ? rooms.length : 1;

      const start = parseUtcDate(checkIn);
      const end = parseUtcDate(checkOut);
      if (!start || !end) continue;
      for (let t = start.getTime(); t < end.getTime(); t += DAY_MS) {
        const night = formatUtcDate(new Date(t));
        const key = `${roomId}|${night}`;
        map.set(key, (map.get(key) ?? 0) + units);
      }
    }
    return map;
  }
}
