import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomInt } from 'crypto';
import { DatabaseService } from '../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RoomsService } from '../rooms/rooms.service';
import {
  extractReservationTotal,
  TransactionsService,
} from '../transactions/transactions.service';
import { RoomPriceOverridesService } from '../room-price-overrides/room-price-overrides.service';
import {
  ALLOWED_EXTRAS_IDS,
  CreateReservationDto,
  TransportDirection,
} from './dto/create-reservation.dto';
import {
  RESERVATION_SEGMENTS,
  type ReservationSegment,
} from './dto/list-reservations-query.dto';

type ReservationStatus = 'pending' | 'paid' | 'confirmed' | 'cancelled';
type ReservationType = 'rooms' | 'spa' | 'restaurant';

/** Statuts visibles dans le dashboard admin (réservations payées ou confirmées). */
const DASHBOARD_STATUSES: ReservationStatus[] = ['paid', 'confirmed'];

/** Stay / arrival segments use paid + confirmed only. */
const ACTIVE_STAY_STATUSES: ReservationStatus[] = ['paid', 'confirmed'];

export type ReservationSegmentCounts = Record<ReservationSegment, number>;

export type ReservationListPagination = {
  total: number;
  limit: number;
  offset: number;
};

export type ReservationListResult = {
  counts: ReservationSegmentCounts;
  items: ReservationRecord[];
  pagination: ReservationListPagination;
};

/**
 * Tarifs extras (MAD) — alignés sur le front `ROOM_EXTRA_PRICE_MAD`.
 * Airport / transport base = EXTRA_PRICE_MAD.airport (450); aller-retour = 2× base.
 */
const EXTRA_PRICE_MAD: Record<(typeof ALLOWED_EXTRAS_IDS)[number], number> = {
  parking: 120,
  airport: 450,
  spa: 500,
};

function parseTransportDirection(raw: unknown): TransportDirection | undefined {
  if (raw === 'aller' || raw === 'retour' || raw === 'aller-retour') {
    return raw;
  }
  return undefined;
}

function airportTransportMultiplier(
  direction: TransportDirection | undefined,
): number {
  // Missing/undefined direction → single trip (backward compatible).
  if (direction === 'aller-retour') return 2;
  return 1;
}

function computeExtrasTotalMad(
  extrasIds: string[],
  transportDirection?: TransportDirection,
): number {
  return extrasIds.reduce((sum, id) => {
    const key = id as (typeof ALLOWED_EXTRAS_IDS)[number];
    const base = EXTRA_PRICE_MAD[key] ?? 0;
    if (key === 'airport') {
      return sum + base * airportTransportMultiplier(transportDirection);
    }
    return sum + base;
  }, 0);
}

/** Hotel local calendar day for stay ISO timestamps (matches public quote dates). */
const STAY_TIME_ZONE = 'Africa/Casablanca';

interface ReservationRow {
  id: string;
  reference: string;
  status: ReservationStatus;
  type: ReservationType;
  created_at: string | Date;
  source: string | null;
  locale: string | null;
  summary: unknown;
  guest: unknown;
}

export interface ReservationRecord {
  id: string;
  reference: string;
  status: ReservationStatus;
  type: ReservationType;
  createdAt: string;
  summary: unknown;
  guest: unknown;
}

const SELECT_COLS =
  'id, reference, status, type, created_at, summary, guest';

function pad4(n: number): string {
  return String(n).padStart(4, '0');
}

function makeReference(now = new Date()): string {
  const year = now.getFullYear();
  const seq = pad4(randomInt(0, 10_000));
  return `OPH-${year}-${seq}`;
}

function toIso(value: string | Date): string {
  return typeof value === 'string' ? value : value.toISOString();
}

function formatUtcYmd(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** UTC calendar day via Date.UTC — same approach as admin-overview. */
function utcTodayYmd(now = new Date()): string {
  return formatUtcYmd(
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())),
  );
}

/**
 * UTC calendar date from summary.fromISO / toISO.
 * Postgres: (iso::timestamptz AT TIME ZONE 'UTC')::date
 */
const UTC_ARRIVAL_SQL = `CASE
  WHEN COALESCE(summary->>'fromISO', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
  THEN ((summary->>'fromISO')::timestamptz AT TIME ZONE 'UTC')::date
  ELSE NULL
END`;

const UTC_DEPARTURE_SQL = `CASE
  WHEN COALESCE(summary->>'toISO', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
  THEN ((summary->>'toISO')::timestamptz AT TIME ZONE 'UTC')::date
  ELSE NULL
END`;

function emptyCounts(): ReservationSegmentCounts {
  return {
    toutes: 0,
    arrivees_jour: 0,
    departs_jour: 0,
    en_sejour: 0,
    a_venir: 0,
    a_appeler: 0,
    non_payees: 0,
    payees: 0,
    annulees: 0,
  };
}

function parseCount(value: string | number | null | undefined): number {
  return Number(value ?? 0);
}

function mapRow(row: ReservationRow): ReservationRecord {
  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    type: row.type,
    createdAt: toIso(row.created_at),
    summary: row.summary,
    guest: row.guest,
  };
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: string; message?: string };
  if (e.code === '23505') return true;
  const msg = e.message?.toLowerCase?.() ?? '';
  return msg.includes('duplicate') || msg.includes('unique');
}

/** YYYY-MM-DD in hotel TZ from an ISO stay timestamp. */
function stayYmdFromIso(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    throw new BadRequestException(`Invalid stay date: ${iso}`);
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: STAY_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

@Injectable()
export class ReservationsService {
  private readonly logger = new Logger(ReservationsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly rooms: RoomsService,
    private readonly overrides: RoomPriceOverridesService,
    private readonly notifications: NotificationsService,
    private readonly transactions: TransactionsService,
  ) {}

  /**
   * Server is price authority: expected room subtotal = seasonal per-night
   * sum (same as GET /rooms/:id/quote) × rooms count — not flat CMS × nights.
   */
  private async assertSummaryPricing(dto: CreateReservationDto): Promise<void> {
    const { summary } = dto;
    const roomId = summary.roomId;

    try {
      const room = await this.rooms.findById(roomId);
      if (!room.isActive) {
        throw new BadRequestException(`Room "${roomId}" is not available`);
      }
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      if (e instanceof NotFoundException) {
        throw new BadRequestException(`Unknown room "${roomId}"`);
      }
      throw e;
    }

    const checkIn = stayYmdFromIso(summary.fromISO);
    const checkOut = stayYmdFromIso(summary.toISO);
    const roomsCount = summary.rooms.length;

    let unitSubtotal: number;
    let quoteNights: number;
    try {
      const stay = await this.overrides.computeStayQuote(
        roomId,
        checkIn,
        checkOut,
      );
      unitSubtotal = stay.roomSubtotal;
      quoteNights = stay.nights;
    } catch (e) {
      if (e instanceof NotFoundException) {
        throw new BadRequestException(`Unknown room "${roomId}"`);
      }
      if (e instanceof BadRequestException) throw e;
      throw e;
    }

    if (summary.nights !== quoteNights) {
      throw new BadRequestException(
        `Invalid nights: expected ${quoteNights} for ${checkIn}→${checkOut}`,
      );
    }

    // Room: seasonal quote × rooms, then rateType discount on TOTAL room only.
    // Extras: never discounted by rateType (airport aller-retour = 2× base 450).
    const rateType = summary.rateType ?? 'flexible';
    const expectedFlexible = Math.round(unitSubtotal * roomsCount);

    // Server seasonal flexible is authoritative; client roomSubtotalFlexibleMAD must match it.
    // non-remboursable: roomSubtotalMAD = Math.round(flexible * 0.95) on TOTAL room only.
    const expectedRoom =
      rateType === 'non-remboursable'
        ? Math.round(expectedFlexible * 0.95)
        : expectedFlexible;

    const transportDirection = parseTransportDirection(
      summary.extras?.transport?.direction,
    );
    const expectedExtras = computeExtrasTotalMad(
      summary.extrasIds,
      transportDirection,
    );
    const expectedTotal = expectedRoom + expectedExtras;

    const gotFlexible = summary.roomSubtotalFlexibleMAD;
    const gotRoom = summary.roomSubtotalMAD;
    const gotExtras = summary.extrasTotalMAD;
    const gotTotal = summary.estimatedTotalMAD;

    const flexibleMismatch =
      gotFlexible !== undefined && gotFlexible !== expectedFlexible;

    if (
      flexibleMismatch ||
      gotRoom !== expectedRoom ||
      gotExtras !== expectedExtras ||
      gotTotal !== expectedTotal
    ) {
      throw new BadRequestException(
        `summary failed validation: roomFlexible expected=${expectedFlexible} got=${gotFlexible ?? 'n/a'} | room expected=${expectedRoom} got=${gotRoom} | extras expected=${expectedExtras} got=${gotExtras} | total expected=${expectedTotal} got=${gotTotal}`,
      );
    }

    // Taxe de séjour is EUR / reception-only — never part of MAD online total.
    if (summary.taxeSejour) {
      const { perPersonEUR, persons, amountEUR, payableAt } =
        summary.taxeSejour;
      if (payableAt !== 'reception') {
        throw new BadRequestException(
          'taxeSejour.payableAt must be "reception"',
        );
      }
      if (perPersonEUR !== 2) {
        throw new BadRequestException('taxeSejour.perPersonEUR must be 2');
      }
      if (persons !== summary.guestsTotal) {
        throw new BadRequestException(
          `taxeSejour.persons must equal guestsTotal (${summary.guestsTotal})`,
        );
      }
      const expectedTaxe = Math.round(2 * persons);
      if (amountEUR !== expectedTaxe) {
        throw new BadRequestException(
          `Invalid taxeSejour.amountEUR: expected ${expectedTaxe} EUR`,
        );
      }
    }
  }

  async create(dto: CreateReservationDto): Promise<ReservationRecord> {
    this.logger.debug(
      `create() — from=${dto.summary.fromISO} to=${dto.summary.toISO}`,
    );
    await this.assertSummaryPricing(dto);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const reference = makeReference();
      this.logger.debug(`create() — tentative ${attempt + 1}, ref=${reference}`);
      try {
        const { rows } = await this.db.query<ReservationRow>(
          `INSERT INTO reservations
             (reference, status, type, source, locale, summary, guest)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)
           RETURNING ${SELECT_COLS}`,
          [
            reference,
            'pending',
            dto.type,
            dto.source ?? 'web',
            dto.locale ?? null,
            JSON.stringify(dto.summary),
            JSON.stringify(dto.guest),
          ],
        );
        const data = rows[0];
        if (!data) {
          throw new InternalServerErrorException(
            'Failed to create reservation',
          );
        }
        const row = mapRow(data);
        this.logger.log(`create() OK — id=${row.id} ref=${row.reference}`);
        try {
          const guestName =
            `${dto.guest.firstName} ${dto.guest.lastName}`.trim();
          await this.notifications.createBookingNotification({
            guestName,
            reference: row.reference,
            reservationId: row.id,
          });
        } catch (notifyErr) {
          const msg =
            notifyErr instanceof Error ? notifyErr.message : String(notifyErr);
          this.logger.warn(
            `create() — notification insert failed (reservation kept): ${msg}`,
          );
        }
        return row;
      } catch (e) {
        if (e instanceof InternalServerErrorException) throw e;
        const message = e instanceof Error ? e.message : String(e);
        this.logger.error(`create() database error: ${message}`);
        if (isUniqueViolation(e)) {
          continue;
        }
        throw new InternalServerErrorException(message);
      }
    }
    throw new InternalServerErrorException(
      'Unable to generate a unique reservation reference',
    );
  }

  /**
   * Admin list with PMS-style segment badges.
   * - `counts`: every segment under search/from/to (segment tabs do not narrow counts).
   * - `items`: filtered by selected `segment` (+ legacy status only when segment is `toutes`).
   * Stay dates use UTC (Date.UTC / timestamptz AT TIME ZONE 'UTC').
   */
  async list(query: {
    status?: ReservationStatus | 'all';
    all?: 'true' | 'false';
    segment?: ReservationSegment;
    search?: string;
    q?: string;
    from?: string;
    to?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<ReservationListResult> {
    const segment: ReservationSegment = query.segment ?? 'toutes';
    const segmentActive = segment !== 'toutes';
    // When a non-toutes segment is selected, it owns status semantics.
    const { statusEq, dashboardOnly } = segmentActive
      ? { statusEq: null as ReservationStatus | null, dashboardOnly: false }
      : this.resolveListStatus(query);

    const search = (query.search ?? query.q)?.trim() || null;
    const like = search ? `%${search.replace(/[%_]/g, '\\$&')}%` : null;
    const from = query.from ?? null;
    const to = query.to ?? null;
    const today = utcTodayYmd();
    const limit =
      query.limit !== undefined
        ? Math.min(500, Math.max(1, query.limit))
        : 5000;
    const offset = query.offset !== undefined ? Math.max(0, query.offset) : 0;

    this.logger.debug(
      `list() — segment=${segment} status=${statusEq ?? (dashboardOnly ? 'paid|confirmed' : 'all')} search=${search ?? ''} from=${from ?? ''} to=${to ?? ''} today=${today}`,
    );

    /** Shared search + stay check-in range (no status / segment). */
    const searchDateFilters = `
        (
          $1::text IS NULL
          OR reference ILIKE $1 ESCAPE '\\'
          OR COALESCE(guest->>'email', '') ILIKE $1 ESCAPE '\\'
          OR COALESCE(guest->>'firstName', '') ILIKE $1 ESCAPE '\\'
          OR COALESCE(guest->>'lastName', '') ILIKE $1 ESCAPE '\\'
          OR COALESCE(guest->>'phone', '') ILIKE $1 ESCAPE '\\'
        )
        AND (
          $2::date IS NULL
          OR (
            LEFT(COALESCE(summary->>'fromISO', ''), 10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            AND LEFT(summary->>'fromISO', 10)::date >= $2::date
          )
        )
        AND (
          $3::date IS NULL
          OR (
            LEFT(COALESCE(summary->>'fromISO', ''), 10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            AND LEFT(summary->>'fromISO', 10)::date <= $3::date
          )
        )`;

    const stayCte = `
      WITH filtered AS (
        SELECT
          id, reference, status, type, created_at, summary, guest,
          ${UTC_ARRIVAL_SQL} AS arrival_d,
          ${UTC_DEPARTURE_SQL} AS departure_d
        FROM reservations
        WHERE ${searchDateFilters}
      )`;

    try {
      type CountsRow = Record<ReservationSegment, string | number>;
      const countsResult = await this.db.query<CountsRow>(
        `${stayCte}
         SELECT
           COUNT(*)::int AS toutes,
           COUNT(*) FILTER (
             WHERE status = ANY($4::text[]) AND arrival_d = $5::date
           )::int AS arrivees_jour,
           COUNT(*) FILTER (
             WHERE status = ANY($4::text[]) AND departure_d = $5::date
           )::int AS departs_jour,
           COUNT(*) FILTER (
             WHERE status = ANY($4::text[])
               AND arrival_d IS NOT NULL
               AND departure_d IS NOT NULL
               AND arrival_d <= $5::date
               AND $5::date < departure_d
           )::int AS en_sejour,
           COUNT(*) FILTER (
             WHERE status = ANY($4::text[]) AND arrival_d > $5::date
           )::int AS a_venir,
           COUNT(*) FILTER (WHERE status = 'pending')::int AS a_appeler,
           COUNT(*) FILTER (WHERE status IN ('pending', 'confirmed'))::int AS non_payees,
           COUNT(*) FILTER (WHERE status = 'paid')::int AS payees,
           COUNT(*) FILTER (WHERE status = 'cancelled')::int AS annulees
         FROM filtered`,
        [like, from, to, ACTIVE_STAY_STATUSES, today],
      );

      const counts = emptyCounts();
      const countsRow = countsResult.rows[0];
      if (countsRow) {
        for (const key of RESERVATION_SEGMENTS) {
          counts[key] = parseCount(countsRow[key]);
        }
      }

      const itemsWhere = `
        WHERE ${searchDateFilters}
          AND ($4::text IS NULL OR status = $4)
          AND ($5::boolean IS NOT TRUE OR status = ANY($6::text[]))
          AND (
            $7::text = 'toutes'
            OR (
              $7::text = 'arrivees_jour'
              AND status = ANY($8::text[])
              AND (${UTC_ARRIVAL_SQL}) = $9::date
            )
            OR (
              $7::text = 'departs_jour'
              AND status = ANY($8::text[])
              AND (${UTC_DEPARTURE_SQL}) = $9::date
            )
            OR (
              $7::text = 'en_sejour'
              AND status = ANY($8::text[])
              AND (${UTC_ARRIVAL_SQL}) IS NOT NULL
              AND (${UTC_DEPARTURE_SQL}) IS NOT NULL
              AND (${UTC_ARRIVAL_SQL}) <= $9::date
              AND $9::date < (${UTC_DEPARTURE_SQL})
            )
            OR (
              $7::text = 'a_venir'
              AND status = ANY($8::text[])
              AND (${UTC_ARRIVAL_SQL}) > $9::date
            )
            OR ($7::text = 'a_appeler' AND status = 'pending')
            OR ($7::text = 'non_payees' AND status IN ('pending', 'confirmed'))
            OR ($7::text = 'payees' AND status = 'paid')
            OR ($7::text = 'annulees' AND status = 'cancelled')
          )`;

      const itemParams = [
        like,
        from,
        to,
        statusEq,
        dashboardOnly,
        DASHBOARD_STATUSES,
        segment,
        ACTIVE_STAY_STATUSES,
        today,
      ];

      const totalResult = await this.db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM reservations ${itemsWhere}`,
        itemParams,
      );
      const total = parseCount(totalResult.rows[0]?.count);

      const { rows } = await this.db.query<ReservationRow>(
        `SELECT ${SELECT_COLS}
         FROM reservations
         ${itemsWhere}
         ORDER BY created_at DESC
         LIMIT $10
         OFFSET $11`,
        [...itemParams, limit, offset],
      );

      this.logger.log(
        `list() OK — segment=${segment} ${rows.length}/${total} ligne(s)`,
      );
      return {
        counts,
        items: rows.map(mapRow),
        pagination: { total, limit, offset },
      };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`list() database error: ${message}`);
      throw new InternalServerErrorException(message);
    }
  }

  /** Admin detail by uuid or reference — any status, including pending. */
  async findByIdOrReference(idOrRef: string): Promise<ReservationRecord> {
    const key = idOrRef.trim();
    try {
      const { rows } = await this.db.query<ReservationRow>(
        `SELECT ${SELECT_COLS}
         FROM reservations
         WHERE id::text = $1 OR reference = $1
         LIMIT 1`,
        [key],
      );
      const data = rows[0];
      if (!data) {
        throw new NotFoundException(`Reservation "${key}" not found`);
      }
      return mapRow(data);
    } catch (e) {
      if (e instanceof NotFoundException) throw e;
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`findByIdOrReference() database error: ${message}`);
      throw new InternalServerErrorException(message);
    }
  }

  /**
   * status=pending|paid|confirmed|cancelled|all (default all).
   * Legacy ?all=false without status keeps paid+confirmed only.
   */
  private resolveListStatus(query: {
    status?: ReservationStatus | 'all';
    all?: 'true' | 'false';
  }): { statusEq: ReservationStatus | null; dashboardOnly: boolean } {
    if (query.status && query.status !== 'all') {
      return { statusEq: query.status, dashboardOnly: false };
    }
    if (query.status === 'all' || query.all === 'true') {
      return { statusEq: null, dashboardOnly: false };
    }
    if (query.all === 'false') {
      return { statusEq: null, dashboardOnly: true };
    }
    return { statusEq: null, dashboardOnly: false };
  }

  async updateStatus(
    id: string,
    status: ReservationStatus,
  ): Promise<ReservationRecord> {
    this.logger.debug(`updateStatus() — id=${id} status=${status}`);
    let data: ReservationRow | null;
    try {
      const { rows } = await this.db.query<ReservationRow>(
        `UPDATE reservations
         SET status = $1
         WHERE id = $2
         RETURNING ${SELECT_COLS}`,
        [status, id],
      );
      data = rows[0] ?? null;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const msg = message.toLowerCase();
      if (msg.includes('0 rows') || msg.includes('no rows')) {
        throw new NotFoundException('Reservation not found');
      }
      throw new InternalServerErrorException(message);
    }
    if (!data) {
      this.logger.warn(`updateStatus() — réservation introuvable id=${id}`);
      throw new NotFoundException('Reservation not found');
    }
    const row = mapRow(data);
    this.logger.log(`updateStatus() OK — ref=${row.reference} status=${row.status}`);

    if (status === 'paid') {
      try {
        const amount = extractReservationTotal(row.summary);
        if (amount === null) {
          this.logger.warn(
            `updateStatus() — no estimatedTotalMAD for reservation ${row.id}`,
          );
        } else {
          await this.transactions.recordPayment({
            reservationId: row.id,
            amount,
            method: 'manual',
          });
        }
      } catch (txErr) {
        const msg = txErr instanceof Error ? txErr.message : String(txErr);
        this.logger.warn(
          `updateStatus() — transaction insert failed (status kept): ${msg}`,
        );
      }
    }

    return row;
  }
}
