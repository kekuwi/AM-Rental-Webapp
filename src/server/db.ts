import pg from 'pg';
import { getDatabaseConnectionString } from './config.ts';

const { Pool } = pg;

export interface QueryExecutor {
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ): Promise<{ rows: R[]; rowCount?: number | null }>;
}

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS equipment (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  brand TEXT NOT NULL,
  category TEXT NOT NULL,
  sku TEXT NOT NULL,
  daily_rate BIGINT NOT NULL,
  total_units INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL,
  specs_summary TEXT NOT NULL DEFAULT '',
  mount_or_output TEXT NOT NULL DEFAULT '',
  image_key TEXT NOT NULL,
  unit_type TEXT NOT NULL DEFAULT 'pcs',
  bundle_items JSONB,
  components JSONB,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  production_title TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  contact_phone TEXT NOT NULL,
  fulfillment_method TEXT NOT NULL DEFAULT 'pickup',
  pickup_window TEXT,
  delivery_address TEXT,
  delivery_lat DOUBLE PRECISION,
  delivery_lng DOUBLE PRECISION,
  delivery_distance_km DOUBLE PRECISION,
  delivery_fee BIGINT NOT NULL DEFAULT 0,
  delivery_notes TEXT,
  return_method TEXT NOT NULL DEFAULT 'drop_off',
  return_window TEXT,
  return_address TEXT,
  return_lat DOUBLE PRECISION,
  return_lng DOUBLE PRECISION,
  return_distance_km DOUBLE PRECISION,
  return_fee BIGINT NOT NULL DEFAULT 0,
  return_notes TEXT,
  terms_accepted BOOLEAN NOT NULL DEFAULT TRUE,
  payment_method TEXT NOT NULL DEFAULT 'bank_transfer',
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  selected_dates JSONB NOT NULL,
  billable_days INTEGER NOT NULL,
  subtotal_amount BIGINT NOT NULL,
  discount_amount BIGINT NOT NULL DEFAULT 0,
  coupon_code TEXT,
  total_amount BIGINT NOT NULL,
  items_summary TEXT NOT NULL,
  line_items JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed',
  pickup_checklist JSONB,
  return_checklist JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS availability_blocks (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  equipment_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  selected_dates JSONB NOT NULL,
  quantity INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  discount_type TEXT NOT NULL,
  discount_value BIGINT NOT NULL,
  max_discount_amount BIGINT,
  min_order_amount BIGINT NOT NULL DEFAULT 0,
  usage_limit INTEGER NOT NULL DEFAULT 0,
  used_count INTEGER NOT NULL DEFAULT 0,
  valid_from TEXT,
  valid_until TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS store_settings (
  id TEXT PRIMARY KEY,
  house_name TEXT NOT NULL,
  address TEXT NOT NULL,
  operating_hours TEXT NOT NULL,
  support_email TEXT NOT NULL,
  whatsapp_number TEXT NOT NULL DEFAULT '',
  hold_duration_minutes INTEGER NOT NULL DEFAULT 10,
  max_rental_days INTEGER NOT NULL DEFAULT 60,
  coi_notice TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE store_settings ADD COLUMN IF NOT EXISTS whatsapp_number TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS payment_records (
  order_id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL DEFAULT '',
  payment_method TEXT NOT NULL DEFAULT 'bank_transfer',
  payment_status TEXT NOT NULL DEFAULT 'pending',
  payment_gateway_mode TEXT NOT NULL DEFAULT 'sandbox',
  gross_amount BIGINT NOT NULL DEFAULT 0,
  va_bank TEXT,
  va_number TEXT,
  qr_string TEXT,
  qr_image_url TEXT,
  expires_at_iso TEXT,
  raw_transaction_status TEXT NOT NULL DEFAULT 'pending',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_equipment_category ON equipment(category);
CREATE INDEX IF NOT EXISTS idx_availability_blocks_status ON availability_blocks(status);
CREATE INDEX IF NOT EXISTS idx_availability_blocks_booking_id ON availability_blocks(booking_id);
CREATE INDEX IF NOT EXISTS idx_bookings_user_id ON bookings(user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_created_at ON bookings(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_coupons_is_active ON coupons(is_active);
`;

export function resolvePgSslConfig(
  connectionString: string,
  envRejectUnauthorized = process.env.POSTGRES_SSL_REJECT_UNAUTHORIZED,
): false | { rejectUnauthorized: boolean } {
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    const sslMode = (parsed.searchParams.get('sslmode') ?? '').toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      sslMode === 'disable'
    ) {
      return false;
    }
  } catch {
    if (/sslmode=disable/i.test(connectionString)) {
      return false;
    }
  }
  return {
    rejectUnauthorized: envRejectUnauthorized !== 'false',
  };
}

let poolInstance: pg.Pool | null = null;
let poolConnectionKey = '';
let schemaPromise: Promise<void> | null = null;

export function getPool(): pg.Pool {
  const connectionString = getDatabaseConnectionString();
  if (!connectionString) {
    throw new Error('Database PostgreSQL belum dikonfigurasi (POSTGRES_URL / DATABASE_URL kosong).');
  }

  if (poolInstance && poolConnectionKey === connectionString) {
    return poolInstance;
  }

  poolInstance = new Pool({
    connectionString,
    ssl: resolvePgSslConfig(connectionString),
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });
  poolConnectionKey = connectionString;
  schemaPromise = null;
  return poolInstance;
}

export async function ensureSchema(): Promise<void> {
  const pool = getPool();
  if (!schemaPromise) {
    schemaPromise = pool
      .query(SCHEMA_SQL)
      .then(() => undefined)
      .catch((err) => {
        schemaPromise = null;
        throw err;
      });
  }
  return schemaPromise;
}

export async function withTransaction<T>(
  fn: (client: QueryExecutor) => Promise<T>,
): Promise<T> {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Preserve original transaction error
    }
    throw err;
  } finally {
    client.release();
  }
}
