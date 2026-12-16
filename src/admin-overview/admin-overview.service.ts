import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { extractReservationTotal } from '../transactions/transactions.service';

const OCCUPIED_STATUSES = ['paid', 'confirmed'] as const;
const NEXT_NIGHTS = 14;
const LAST_RESERVATIONS_LIMIT = 10;

export type OverviewStayItem = {
  reference: string;
  guestName: string;
  roomTitle: string;
  fromISO: string;
  toISO: string;
  status: string;
};

export type OverviewLastReservation = OverviewStayItem & {
  totalMAD: number | null;
  source: string | null;
};

export type OverviewNightOccupancy = {
  dateISO: string;
  soldRooms: number;
  totalRooms: number;
  occupancyPct: number;
};

export type OverviewStats = {
  kpis: {
    arrivalsToday: number;
    departuresToday: number;
    occupiedTonight: number;
    newLast24h: number;
  };
  arrivalsDepartures: {
    arrivalsToday: OverviewStayItem[];
    departuresToday: OverviewStayItem[];
    arrivalsTomorrow: OverviewStayItem[];
  };
  next14Nights: OverviewNightOccupancy[];
  lastReservations: OverviewLastReservation[];
};

interface ReservationRow {
  reference: string;
  status: string;
  created_at: string | Date;
  source: string | null;
  summary: unknown;
  guest: unknown;
}

interface RoomUnitRow {
  type: string;
}

interface RoomTitleRow {
  id: string;
  title: { fr?: string; en?: string } | null;
}

interface AvailabilityBlockRow {
  start_date: string;
  end_date: string;
  room_type: string | null;
  rooms_count: number | null;
  active: boolean;
}

type StayView = {
  reference: string;
  status: string;
  source: string | null;
  createdAtMs: number;
  fromISO: string;
  toISO: string;
  checkIn: string;
  checkOut: string;
  rooms: number;
  guestName: string;
  roomTitle: string;
  totalMAD: number | null;
};

function formatUtcYmd(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** UTC calendar day (Date.UTC) — same approach as availability/quote date math. */
function utcTodayYmd(now = new Date()): string {
  return formatUtcYmd(
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())),
  );
}

function addUtcDays(ymd: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return ymd;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return formatUtcYmd(new Date(Date.UTC(year, month - 1, day + days)));
}

/** YYYY-MM-DD in UTC from an ISO stay timestamp. */
function ymdUtcFromIso(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return formatUtcYmd(d);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function roomsInBooking(summary: Record<string, unknown> | null): number {
  const rooms = summary?.rooms;
  if (Array.isArray(rooms) && rooms.length > 0) return rooms.length;
  return 1;
}

function guestNameOf(guest: unknown): string {
  const rec = asRecord(guest);
  if (!rec) return '';
  const first = typeof rec.firstName === 'string' ? rec.firstName : '';
  const last = typeof rec.lastName === 'string' ? rec.lastName : '';
  return `${first} ${last}`.trim();
}

function roomTitleOf(
  summary: Record<string, unknown> | null,
  titles: Map<string, string>,
): string {
  const roomId = typeof summary?.roomId === 'string' ? summary.roomId : '';
  if (roomId && titles.has(roomId)) return titles.get(roomId) ?? roomId;
  if (typeof summary?.roomTitleKey === 'string' && summary.roomTitleKey) {
    return summary.roomTitleKey;
  }
  return roomId;
}

function isOccupiedStatus(status: string): boolean {
  return (OCCUPIED_STATUSES as readonly string[]).includes(status);
}

function stayItem(stay: StayView): OverviewStayItem {
  return {
    reference: stay.reference,
    guestName: stay.guestName,
    roomTitle: stay.roomTitle,
    fromISO: stay.fromISO,
    toISO: stay.toISO,
    status: stay.status,
  };
}

function roomsSoldOnNight(stays: StayView[], night: string): number {
  let sold = 0;
  for (const stay of stays) {
    if (!isOccupiedStatus(stay.status)) continue;
    if (stay.checkIn <= night && night < stay.checkOut) {
      sold += stay.rooms;
    }
  }
  return sold;
}

/**
 * Active blocks covering `night` (inclusive start/end dates).
 * room_type null = all types; rooms_count null = all units of that scope.
 */
function blockedRoomsOnNight(
  blocks: AvailabilityBlockRow[],
  night: string,
  units: RoomUnitRow[],
  totalRooms: number,
): number {
  let blocked = 0;
  for (const block of blocks) {
    if (!block.active) continue;
    const start = block.start_date.slice(0, 10);
    const end = block.end_date.slice(0, 10);
    if (night < start || night > end) continue;

    const scoped = block.room_type
      ? units.filter((u) => u.type === block.room_type).length
      : totalRooms;
    const count =
      block.rooms_count == null ? scoped : Math.min(block.rooms_count, scoped);
    blocked += count;
  }
  return Math.min(blocked, totalRooms);
}

@Injectable()
export class AdminOverviewService {
  private readonly logger = new Logger(AdminOverviewService.name);

  constructor(private readonly db: DatabaseService) {}

  async getStats(now = new Date()): Promise<OverviewStats> {
    try {
      const [reservations, units, rooms, blocks] = await Promise.all([
        this.db.query<ReservationRow>(
          `SELECT reference, status, created_at, source, summary, guest
           FROM reservations
           ORDER BY created_at DESC`,
        ),
        this.db.query<RoomUnitRow>(`SELECT type FROM room_units`),
        this.db.query<RoomTitleRow>(`SELECT id, title FROM rooms`),
        this.db.query<AvailabilityBlockRow>(
          `SELECT start_date::text AS start_date,
                  end_date::text AS end_date,
                  room_type,
                  rooms_count,
                  active
           FROM availability_blocks
           WHERE active = $1`,
          [true],
        ),
      ]);

      const titles = new Map<string, string>();
      for (const row of rooms.rows) {
        const fr = row.title?.fr?.trim();
        const en = row.title?.en?.trim();
        titles.set(row.id, fr || en || row.id);
      }

      const stays: StayView[] = [];
      for (const row of reservations.rows) {
        const summary = asRecord(row.summary);
        const fromISO =
          typeof summary?.fromISO === 'string' ? summary.fromISO : '';
        const toISO = typeof summary?.toISO === 'string' ? summary.toISO : '';
        const checkIn = fromISO ? ymdUtcFromIso(fromISO) : null;
        const checkOut = toISO ? ymdUtcFromIso(toISO) : null;
        if (!checkIn || !checkOut) continue;
        stays.push({
          reference: row.reference,
          status: row.status,
          source: row.source,
          createdAtMs: new Date(row.created_at).getTime(),
          fromISO,
          toISO,
          checkIn,
          checkOut,
          rooms: roomsInBooking(summary),
          guestName: guestNameOf(row.guest),
          roomTitle: roomTitleOf(summary, titles),
          totalMAD: extractReservationTotal(row.summary),
        });
      }

      const today = utcTodayYmd(now);
      const tomorrow = addUtcDays(today, 1);
      const last24hMs = now.getTime() - 24 * 60 * 60 * 1000;
      const totalRooms = units.rows.length;

      const notCancelled = (s: StayView) => s.status !== 'cancelled';

      const arrivalsTodayList = stays.filter(
        (s) => notCancelled(s) && s.checkIn === today,
      );
      const departuresTodayList = stays.filter(
        (s) => notCancelled(s) && s.checkOut === today,
      );
      const arrivalsTomorrowList = stays.filter(
        (s) => notCancelled(s) && s.checkIn === tomorrow,
      );

      let occupiedTonight = 0;
      for (const stay of stays) {
        if (!isOccupiedStatus(stay.status)) continue;
        if (stay.checkIn <= today && today < stay.checkOut) {
          occupiedTonight += stay.rooms;
        }
      }

      const newLast24h = stays.filter((s) => s.createdAtMs >= last24hMs).length;

      const next14Nights: OverviewNightOccupancy[] = [];
      for (let i = 0; i < NEXT_NIGHTS; i += 1) {
        const dateISO = addUtcDays(today, i);
        const soldFromStays = roomsSoldOnNight(stays, dateISO);
        const blocked = blockedRoomsOnNight(
          blocks.rows,
          dateISO,
          units.rows,
          totalRooms,
        );
        // Occupied inventory: reserved rooms + blocked rooms, capped at totalRooms.
        const soldRooms = Math.min(totalRooms, soldFromStays + blocked);
        const occupancyPct =
          totalRooms > 0 ? Math.round((soldRooms / totalRooms) * 100) : 0;
        next14Nights.push({ dateISO, soldRooms, totalRooms, occupancyPct });
      }

      const lastReservations = reservations.rows
        .slice(0, LAST_RESERVATIONS_LIMIT)
        .map((row) => {
          const summary = asRecord(row.summary);
          const fromISO =
            typeof summary?.fromISO === 'string' ? summary.fromISO : '';
          const toISO = typeof summary?.toISO === 'string' ? summary.toISO : '';
          return {
            reference: row.reference,
            guestName: guestNameOf(row.guest),
            roomTitle: roomTitleOf(summary, titles),
            fromISO,
            toISO,
            status: row.status,
            totalMAD: extractReservationTotal(row.summary),
            source: row.source,
          };
        });

      return {
        kpis: {
          arrivalsToday: arrivalsTodayList.length,
          departuresToday: departuresTodayList.length,
          occupiedTonight,
          newLast24h,
        },
        arrivalsDepartures: {
          arrivalsToday: arrivalsTodayList.map(stayItem),
          departuresToday: departuresTodayList.map(stayItem),
          arrivalsTomorrow: arrivalsTomorrowList.map(stayItem),
        },
        next14Nights,
        lastReservations,
      };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`getStats() database error: ${message}`);
      throw new InternalServerErrorException('Failed to load overview stats');
    }
  }
}
