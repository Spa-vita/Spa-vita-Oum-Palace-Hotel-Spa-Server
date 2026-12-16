import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { CreateRoomPriceOverrideDto } from './dto/create-room-price-override.dto';
import { UpdateRoomPriceOverrideDto } from './dto/update-room-price-override.dto';

/** Longest stay the public quote will price (check-in inclusive, check-out exclusive). */
const MAX_QUOTE_NIGHTS = 366;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface RoomPriceOverride {
  id: string;
  room_id: string;
  start_date: string;
  end_date: string;
  price_amount: number;
  created_at: string;
}

export interface RoomQuoteNight {
  date: string;
  amount: number;
}

export interface RoomQuote {
  roomId: string;
  nights: number;
  base_price: number;
  nightly: RoomQuoteNight[];
  roomSubtotal: number;
  currency: 'MAD';
}

interface RoomPriceOverrideRow {
  id: string;
  room_id: string;
  start_date: string;
  end_date: string;
  price_amount: number | string;
  created_at: string | Date;
}

interface OverrideWindowRow {
  start_date: string;
  end_date: string;
  price_amount: number | string;
}

const SELECT_COLS = `id,
  room_id,
  start_date::text AS start_date,
  end_date::text AS end_date,
  price_amount,
  created_at`;

function toIso(value: string | Date): string {
  return typeof value === 'string' ? value : value.toISOString();
}

function asAmount(value: number | string): number {
  return typeof value === 'number' ? value : Number(value);
}

function mapRow(row: RoomPriceOverrideRow): RoomPriceOverride {
  return {
    id: row.id,
    room_id: row.room_id,
    start_date: row.start_date.slice(0, 10),
    end_date: row.end_date.slice(0, 10),
    price_amount: asAmount(row.price_amount),
    created_at: toIso(row.created_at),
  };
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

function assertRealDate(value: string, field: string): void {
  if (!parseUtcDate(value)) {
    throw new BadRequestException(`${field} must be a real date YYYY-MM-DD`);
  }
}

function assertDateRange(start: string, end: string): void {
  assertRealDate(start, 'start_date');
  assertRealDate(end, 'end_date');
  if (end < start) {
    throw new BadRequestException('end_date must be on or after start_date');
  }
}

/** Nights from checkIn (inclusive) to checkOut (exclusive), as YYYY-MM-DD. */
function listNights(checkIn: string, checkOut: string): string[] {
  const start = parseUtcDate(checkIn);
  const end = parseUtcDate(checkOut);
  if (!start || !end) {
    throw new BadRequestException(
      'checkIn and checkOut must be real dates YYYY-MM-DD',
    );
  }
  if (end.getTime() <= start.getTime()) {
    throw new BadRequestException('checkOut must be after checkIn');
  }
  const nights: string[] = [];
  for (let t = start.getTime(); t < end.getTime(); t += DAY_MS) {
    nights.push(formatUtcDate(new Date(t)));
    if (nights.length > MAX_QUOTE_NIGHTS) {
      throw new BadRequestException(
        `Stay must be ${MAX_QUOTE_NIGHTS} nights or fewer`,
      );
    }
  }
  return nights;
}

function isInvalidUuid(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  return (error as { code?: string }).code === '22P02';
}

@Injectable()
export class RoomPriceOverridesService {
  private readonly logger = new Logger(RoomPriceOverridesService.name);

  constructor(private readonly db: DatabaseService) {}

  async list(roomId?: string): Promise<RoomPriceOverride[]> {
    const filter = roomId?.trim() ? roomId.trim() : null;
    try {
      const { rows } = await this.db.query<RoomPriceOverrideRow>(
        `SELECT ${SELECT_COLS}
         FROM room_price_overrides
         WHERE ($1::text IS NULL OR room_id = $1)
         ORDER BY created_at DESC`,
        [filter],
      );
      return rows.map(mapRow);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`list() database error: ${message}`);
      throw new InternalServerErrorException(message);
    }
  }

  async create(dto: CreateRoomPriceOverrideDto): Promise<RoomPriceOverride> {
    const roomId = dto.room_id.trim();
    assertDateRange(dto.start_date, dto.end_date);
    await this.assertRoomExists(roomId);

    try {
      const overlap = await this.db.query<{ id: string }>(
        `SELECT id
         FROM room_price_overrides
         WHERE room_id = $1
           AND start_date <= $3::date
           AND end_date >= $2::date
         LIMIT 1`,
        [roomId, dto.start_date, dto.end_date],
      );
      if (overlap.rows[0]) {
        throw new ConflictException(
          `Price override overlaps an existing period for room "${roomId}"`,
        );
      }

      const { rows } = await this.db.query<RoomPriceOverrideRow>(
        `INSERT INTO room_price_overrides (room_id, start_date, end_date, price_amount)
         SELECT $1, $2::date, $3::date, $4
         WHERE NOT EXISTS (
           SELECT 1
           FROM room_price_overrides
           WHERE room_id = $1
             AND start_date <= $3::date
             AND end_date >= $2::date
         )
         RETURNING ${SELECT_COLS}`,
        [roomId, dto.start_date, dto.end_date, dto.price_amount],
      );
      const data = rows[0];
      if (!data) {
        throw new ConflictException(
          `Price override overlaps an existing period for room "${roomId}"`,
        );
      }
      return mapRow(data);
    } catch (e) {
      if (e instanceof ConflictException || e instanceof BadRequestException) {
        throw e;
      }
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`create() database error: ${message}`);
      throw new InternalServerErrorException(message);
    }
  }

  async update(
    roomId: string,
    id: string,
    dto: UpdateRoomPriceOverrideDto,
  ): Promise<RoomPriceOverride> {
    if (
      dto.startDate === undefined &&
      dto.endDate === undefined &&
      dto.priceAmount === undefined
    ) {
      throw new BadRequestException(
        'At least one of startDate, endDate, or priceAmount is required',
      );
    }

    const current = await this.findOverride(roomId, id);
    const nextStart = dto.startDate ?? current.start_date;
    const nextEnd = dto.endDate ?? current.end_date;
    assertDateRange(nextStart, nextEnd);

    const nextPrice =
      dto.priceAmount !== undefined ? dto.priceAmount : current.price_amount;
    if (nextPrice <= 0) {
      throw new BadRequestException('priceAmount must be greater than 0');
    }

    try {
      const overlap = await this.db.query<{ id: string }>(
        `SELECT id
         FROM room_price_overrides
         WHERE room_id = $1
           AND id <> $2
           AND start_date <= $4::date
           AND end_date >= $3::date
         LIMIT 1`,
        [roomId, id, nextStart, nextEnd],
      );
      if (overlap.rows[0]) {
        throw new ConflictException(
          `Price override overlaps an existing period for room "${roomId}"`,
        );
      }

      const { rows } = await this.db.query<RoomPriceOverrideRow>(
        `UPDATE room_price_overrides
         SET start_date = $1::date,
             end_date = $2::date,
             price_amount = $3
         WHERE id = $4
           AND room_id = $5
           AND NOT EXISTS (
             SELECT 1
             FROM room_price_overrides
             WHERE room_id = $5
               AND id <> $4
               AND start_date <= $2::date
               AND end_date >= $1::date
           )
         RETURNING ${SELECT_COLS}`,
        [nextStart, nextEnd, nextPrice, id, roomId],
      );
      const data = rows[0];
      if (!data) {
        throw new ConflictException(
          `Price override overlaps an existing period for room "${roomId}"`,
        );
      }
      return mapRow(data);
    } catch (e) {
      if (
        e instanceof ConflictException ||
        e instanceof BadRequestException ||
        e instanceof NotFoundException
      ) {
        throw e;
      }
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`update() database error: ${message}`);
      throw new InternalServerErrorException(message);
    }
  }

  private async findOverride(
    roomId: string,
    id: string,
  ): Promise<RoomPriceOverride> {
    try {
      const { rows } = await this.db.query<RoomPriceOverrideRow>(
        `SELECT ${SELECT_COLS}
         FROM room_price_overrides
         WHERE id = $1 AND room_id = $2
         LIMIT 1`,
        [id, roomId],
      );
      const data = rows[0];
      if (!data) {
        throw new NotFoundException(
          `Price override "${id}" not found for room "${roomId}"`,
        );
      }
      return mapRow(data);
    } catch (e) {
      if (e instanceof NotFoundException) throw e;
      if (isInvalidUuid(e)) {
        throw new NotFoundException(
          `Price override "${id}" not found for room "${roomId}"`,
        );
      }
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`findOverride() database error: ${message}`);
      throw new InternalServerErrorException(message);
    }
  }

  async remove(id: string): Promise<void> {
    try {
      const { rows } = await this.db.query<{ id: string }>(
        `DELETE FROM room_price_overrides WHERE id = $1 RETURNING id`,
        [id],
      );
      if (!rows[0]) {
        throw new NotFoundException(`Price override "${id}" not found`);
      }
    } catch (e) {
      if (e instanceof NotFoundException) throw e;
      if (isInvalidUuid(e)) {
        throw new NotFoundException(`Price override "${id}" not found`);
      }
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`remove() database error: ${message}`);
      throw new InternalServerErrorException(message);
    }
  }

  /**
   * Override amount for each room_id whose inclusive [start_date, end_date]
   * covers `date`. Newest override wins if several match (same as quote).
   * Rooms with no covering override are omitted — callers fall back to base.
   */
  async effectiveAmountsByRoomId(
    date: string,
  ): Promise<Map<string, number>> {
    assertRealDate(date, 'date');
    try {
      const { rows } = await this.db.query<{
        room_id: string;
        price_amount: number | string;
      }>(
        `SELECT DISTINCT ON (room_id) room_id, price_amount
         FROM room_price_overrides
         WHERE start_date <= $1::date
           AND end_date >= $1::date
         ORDER BY room_id, created_at DESC`,
        [date],
      );
      const map = new Map<string, number>();
      for (const row of rows) {
        map.set(row.room_id, asAmount(row.price_amount));
      }
      return map;
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`effectiveAmountsByRoomId() database error: ${message}`);
      throw new InternalServerErrorException(message);
    }
  }

  /** Resolve nightly amount for one night — same cover rule as quote. */
  amountForNight(
    date: string,
    basePrice: number,
    windows: OverrideWindowRow[],
  ): number {
    const match = windows.find(
      (window) =>
        window.start_date.slice(0, 10) <= date &&
        window.end_date.slice(0, 10) >= date,
    );
    return match ? asAmount(match.price_amount) : basePrice;
  }

  /**
   * Per-night stay pricing (checkIn inclusive, checkOut exclusive).
   * Each night: override covering that night, else rooms.price_amount.
   * Shared by GET /rooms/:id/quote and reservation create validation.
   */
  async computeStayQuote(
    roomId: string,
    checkIn: string,
    checkOut: string,
  ): Promise<RoomQuote> {
    const nights = listNights(checkIn, checkOut);
    const basePrice = await this.findBasePrice(roomId);
    const lastNight = nights[nights.length - 1];

    let windows: OverrideWindowRow[];
    try {
      const { rows } = await this.db.query<OverrideWindowRow>(
        `SELECT start_date::text AS start_date,
                end_date::text AS end_date,
                price_amount
         FROM room_price_overrides
         WHERE room_id = $1
           AND start_date <= $3::date
           AND end_date >= $2::date
         ORDER BY created_at DESC`,
        [roomId, checkIn, lastNight],
      );
      windows = rows;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`computeStayQuote() database error: ${message}`);
      throw new InternalServerErrorException(message);
    }

    const nightly: RoomQuoteNight[] = nights.map((date) => ({
      date,
      amount: this.amountForNight(date, basePrice, windows),
    }));

    const roomSubtotal = nightly.reduce((sum, night) => sum + night.amount, 0);
    return {
      roomId,
      nights: nightly.length,
      base_price: basePrice,
      nightly,
      roomSubtotal,
      currency: 'MAD',
    };
  }

  /**
   * Sum of per-night rates for [checkIn, checkOut) — seasonal overrides included.
   */
  async computeRoomSubtotal(
    roomId: string,
    checkIn: string,
    checkOut: string,
  ): Promise<number> {
    const stay = await this.computeStayQuote(roomId, checkIn, checkOut);
    return stay.roomSubtotal;
  }

  /**
   * Public quote endpoint — same seasonal pricing as computeRoomSubtotal.
   */
  async quote(
    roomId: string,
    checkIn: string,
    checkOut: string,
  ): Promise<RoomQuote> {
    return this.computeStayQuote(roomId, checkIn, checkOut);
  }

  /** Today as YYYY-MM-DD in UTC (default for public listing date). */
  static todayUtc(): string {
    return formatUtcDate(new Date());
  }

  private async assertRoomExists(roomId: string): Promise<void> {
    await this.findBasePrice(roomId);
  }

  private async findBasePrice(roomId: string): Promise<number> {
    let rows: { price_amount: number | string }[];
    try {
      const result = await this.db.query<{ price_amount: number | string }>(
        `SELECT price_amount FROM rooms WHERE id = $1 LIMIT 1`,
        [roomId],
      );
      rows = result.rows;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`findBasePrice() database error: ${message}`);
      throw new InternalServerErrorException(message);
    }
    const data = rows[0];
    if (!data) {
      throw new NotFoundException(`Room "${roomId}" not found`);
    }
    return asAmount(data.price_amount);
  }
}
