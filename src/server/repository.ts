import { randomBytes } from 'node:crypto';
import type {
  AvailabilityBlock,
  BlockStatus,
  BookingChecklistPhase,
  BookingPhaseChecklist,
  BookingRecord,
  BookingStatus,
  CategoryDef,
  CouponCode,
  EquipmentItem,
  KitLineItem,
  PaymentStatus,
  StoreSettings,
} from '../types/rental.ts';
import {
  calculateKitPricingForDates,
  expandKitItemsToComponentDemands,
  formatSelectedDatesLabel,
  getPeakBookedUnitsForDates,
  isLinkedPackageSet,
  isValidPaymentMethod,
  normalizeSelectedDates,
  sanitizeBundleItems,
} from '../utils/availability.ts';
import {
  parseStoredPhaseChecklist,
  resolveStatusFromChecklist,
  sanitizePhaseChecklist,
} from '../utils/bookingChecklist.ts';
import {
  canDeleteCategory,
  canDeleteEquipment,
  getStockUnitLabel,
  isEquipmentRentable,
  normalizeEquipmentUnitType,
  sanitizeEquipmentComponents,
} from '../utils/catalogEditor.ts';
import {
  evaluateCouponForSubtotal,
  normalizeCouponCode,
  normalizeLegacyStoreSettings,
} from '../utils/coupons.ts';
import {
  isValidFulfillmentMethod,
  isValidPickupWindow,
  isValidReturnMethod,
  isValidReturnTimeWindow,
} from '../utils/delivery.ts';
import type {
  MidtransExtractedInstructions,
  MidtransPaymentType,
} from '../utils/midtrans.ts';
import type { VerifiedAuthUser } from './auth.ts';
import { getWibTodayIso } from './config.ts';
import type { QueryExecutor } from './db.ts';
import {
  ValidationError,
  validateCategoryPayload,
  validateCouponPayload,
  validateEquipmentPayload,
  type ValidatedCreateBookingInput,
} from './validation.ts';

type SqlRow = Record<string, unknown>;

const VALID_PAYMENT_STATUSES = new Set<PaymentStatus>(['pending', 'paid', 'expired', 'failed']);
const VALID_BOOKING_STATUSES = new Set<BookingStatus>([
  'confirmed',
  'checked_out',
  'returned',
  'cancelled',
]);
const VALID_BLOCK_STATUSES = new Set<BlockStatus>(['confirmed', 'checked_out', 'cancelled']);

function generateServerId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${randomBytes(8).toString('hex')}`;
}

function toIsoString(value: unknown): string | undefined {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : undefined;
  }
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
  }
  return undefined;
}

function parseJsonValue<T>(value: unknown): T | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return undefined;
    }
  }
  return value as T;
}

function toOptionalNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function toPaymentStatus(value: unknown): PaymentStatus | undefined {
  if (typeof value === 'string' && VALID_PAYMENT_STATUSES.has(value as PaymentStatus)) {
    return value as PaymentStatus;
  }
  return undefined;
}

export function mapCategoryRow(row: SqlRow): CategoryDef {
  return {
    id: String(row.id ?? ''),
    label: String(row.label ?? ''),
    sortOrder: Number(row.sort_order ?? 1),
    isActive: row.is_active !== false,
    isDefault: row.is_default === true,
  };
}

export function mapEquipmentRow(row: SqlRow): EquipmentItem {
  const parsedBundle = sanitizeBundleItems(parseJsonValue(row.bundle_items));
  const parsedComponents = sanitizeEquipmentComponents(parseJsonValue(row.components));
  return {
    id: String(row.id ?? ''),
    title: String(row.title ?? ''),
    brand: String(row.brand ?? ''),
    category: String(row.category ?? 'cameras'),
    sku: String(row.sku ?? ''),
    dailyRate: Number(row.daily_rate ?? 0),
    totalUnits: Number(row.total_units ?? 0),
    summary: String(row.summary ?? ''),
    specsSummary: String(row.specs_summary ?? ''),
    mountOrOutput: String(row.mount_or_output ?? ''),
    imageKey: String(row.image_key ?? ''),
    unitType: normalizeEquipmentUnitType(row.unit_type),
    ...(parsedBundle ? { bundleItems: parsedBundle } : {}),
    ...(parsedComponents ? { components: parsedComponents } : {}),
    isActive: row.is_active !== false,
  };
}

export function mapCouponRow(row: SqlRow): CouponCode {
  const maxDiscount = toOptionalNumber(row.max_discount_amount);
  return {
    id: String(row.id ?? ''),
    code: String(row.code ?? '').toUpperCase(),
    title: String(row.title ?? ''),
    discountType: row.discount_type === 'fixed' ? 'fixed' : 'percent',
    discountValue: Number(row.discount_value ?? 0),
    ...(maxDiscount !== undefined && maxDiscount > 0 ? { maxDiscountAmount: maxDiscount } : {}),
    minOrderAmount: Number(row.min_order_amount ?? 0),
    usageLimit: Number(row.usage_limit ?? 0),
    usedCount: Number(row.used_count ?? 0),
    ...(typeof row.valid_from === 'string' && row.valid_from ? { validFrom: row.valid_from } : {}),
    ...(typeof row.valid_until === 'string' && row.valid_until ? { validUntil: row.valid_until } : {}),
    isActive: row.is_active !== false,
    ...(typeof row.notes === 'string' && row.notes ? { notes: row.notes } : {}),
  };
}

export function mapSettingsRow(row: SqlRow): StoreSettings {
  return normalizeLegacyStoreSettings({
    houseName: typeof row.house_name === 'string' ? row.house_name : undefined,
    address: typeof row.address === 'string' ? row.address : undefined,
    operatingHours: typeof row.operating_hours === 'string' ? row.operating_hours : undefined,
    supportEmail: typeof row.support_email === 'string' ? row.support_email : undefined,
    whatsappNumber: typeof row.whatsapp_number === 'string' ? row.whatsapp_number : undefined,
    holdDurationMinutes: toOptionalNumber(row.hold_duration_minutes),
    maxRentalDays: toOptionalNumber(row.max_rental_days),
    coiNotice: typeof row.coi_notice === 'string' ? row.coi_notice : undefined,
  });
}

export function mapBlockRow(
  row: SqlRow,
  viewer: { user: VerifiedAuthUser | null; isAdmin: boolean },
  preserveIdentifiers = false,
): AvailabilityBlock {
  const rawOwnerId = String(row.owner_id ?? '');
  const rawBookingId = String(row.booking_id ?? '');
  const canSeeIds =
    preserveIdentifiers ||
    viewer.isAdmin ||
    Boolean(viewer.user && viewer.user.uid === rawOwnerId);
  const rawSelected = parseJsonValue<unknown[]>(row.selected_dates);
  const selectedDates = Array.isArray(rawSelected)
    ? normalizeSelectedDates(rawSelected.map(String))
    : undefined;
  const rawStatus = String(row.status ?? 'confirmed');
  const status: BlockStatus = VALID_BLOCK_STATUSES.has(rawStatus as BlockStatus)
    ? (rawStatus as BlockStatus)
    : 'confirmed';
  const paymentStatus = toPaymentStatus(row.pr_payment_status ?? row.payment_status);

  return {
    id: String(row.id ?? ''),
    bookingId: canSeeIds ? rawBookingId : '',
    equipmentId: String(row.equipment_id ?? ''),
    ownerId: canSeeIds ? rawOwnerId : '',
    startDate: String(row.start_date ?? ''),
    endDate: String(row.end_date ?? ''),
    ...(selectedDates && selectedDates.length > 0 ? { selectedDates } : {}),
    quantity: Number(row.quantity ?? 1),
    status,
    ...(paymentStatus ? { paymentStatus } : {}),
    createdAtIso: toIsoString(row.created_at),
    source: 'cloud',
  };
}

export function mapBookingRow(row: SqlRow): BookingRecord {
  const rawSelected = parseJsonValue<unknown[]>(row.selected_dates);
  const selectedDates = Array.isArray(rawSelected)
    ? normalizeSelectedDates(rawSelected.map(String))
    : undefined;
  const rawLineItems = parseJsonValue<unknown[]>(row.line_items);
  const lineItems: KitLineItem[] = Array.isArray(rawLineItems)
    ? rawLineItems
        .filter((entry): entry is SqlRow => Boolean(entry && typeof entry === 'object'))
        .map((entry) => ({
          equipmentId: String(entry.equipmentId ?? ''),
          title: String(entry.title ?? ''),
          quantity: Number(entry.quantity ?? 1),
          dailyRate: Number(entry.dailyRate ?? 0),
          unitType: normalizeEquipmentUnitType(entry.unitType),
        }))
    : [];

  const rawStatus = String(row.status ?? 'confirmed');
  const status: BookingStatus = VALID_BOOKING_STATUSES.has(rawStatus as BookingStatus)
    ? (rawStatus as BookingStatus)
    : 'confirmed';

  const fulfillmentMethod = isValidFulfillmentMethod(row.fulfillment_method)
    ? row.fulfillment_method
    : 'pickup';
  const returnMethod = isValidReturnMethod(row.return_method)
    ? row.return_method
    : 'drop_off';
  const deliveryFee = toOptionalNumber(row.delivery_fee);
  const returnFee = toOptionalNumber(row.return_fee);
  const subtotalAmount = toOptionalNumber(row.subtotal_amount);
  const discountAmount = toOptionalNumber(row.discount_amount);
  const paymentStatus = toPaymentStatus(row.pr_payment_status);
  const gatewayMode =
    row.pr_payment_gateway_mode === 'production'
      ? 'production'
      : row.pr_payment_gateway_mode === 'sandbox'
        ? 'sandbox'
        : undefined;

  return {
    id: String(row.id ?? ''),
    userId: String(row.user_id ?? ''),
    productionTitle: String(row.production_title ?? ''),
    contactName: String(row.contact_name ?? ''),
    contactEmail: String(row.contact_email ?? ''),
    contactPhone: typeof row.contact_phone === 'string' ? row.contact_phone : undefined,
    fulfillmentMethod,
    pickupWindow: isValidPickupWindow(row.pickup_window) ? row.pickup_window : undefined,
    deliveryAddress:
      typeof row.delivery_address === 'string' && row.delivery_address
        ? row.delivery_address
        : undefined,
    deliveryLat: toOptionalNumber(row.delivery_lat),
    deliveryLng: toOptionalNumber(row.delivery_lng),
    deliveryDistanceKm: toOptionalNumber(row.delivery_distance_km),
    deliveryFee: fulfillmentMethod === 'delivery' || (deliveryFee ?? 0) > 0 ? deliveryFee : undefined,
    deliveryNotes:
      typeof row.delivery_notes === 'string' && row.delivery_notes
        ? row.delivery_notes
        : undefined,
    returnMethod,
    returnWindow: isValidReturnTimeWindow(row.return_window) ? row.return_window : undefined,
    returnAddress:
      typeof row.return_address === 'string' && row.return_address
        ? row.return_address
        : undefined,
    returnLat: toOptionalNumber(row.return_lat),
    returnLng: toOptionalNumber(row.return_lng),
    returnDistanceKm: toOptionalNumber(row.return_distance_km),
    returnFee: returnMethod === 'pickup' || (returnFee ?? 0) > 0 ? returnFee : undefined,
    returnNotes:
      typeof row.return_notes === 'string' && row.return_notes
        ? row.return_notes
        : undefined,
    termsAccepted: row.terms_accepted === true,
    paymentMethod: isValidPaymentMethod(row.payment_method)
      ? row.payment_method
      : 'bank_transfer',
    ...(paymentStatus ? { paymentStatus } : {}),
    ...(gatewayMode ? { paymentGatewayMode: gatewayMode } : {}),
    ...(typeof row.pr_va_bank === 'string' && row.pr_va_bank ? { vaBank: row.pr_va_bank } : {}),
    ...(typeof row.pr_va_number === 'string' && row.pr_va_number
      ? { vaNumber: row.pr_va_number }
      : {}),
    ...(typeof row.pr_qr_string === 'string' && row.pr_qr_string
      ? { qrString: row.pr_qr_string }
      : {}),
    ...(typeof row.pr_qr_image_url === 'string' && row.pr_qr_image_url
      ? { qrImageUrl: row.pr_qr_image_url }
      : {}),
    ...(typeof row.pr_expires_at_iso === 'string' && row.pr_expires_at_iso
      ? { paymentExpiresAtIso: row.pr_expires_at_iso }
      : {}),
    startDate: String(row.start_date ?? ''),
    endDate: String(row.end_date ?? ''),
    ...(selectedDates && selectedDates.length > 0 ? { selectedDates } : {}),
    billableDays: Number(row.billable_days ?? 1),
    ...(subtotalAmount !== undefined ? { subtotalAmount } : {}),
    ...(discountAmount !== undefined && discountAmount > 0 ? { discountAmount } : {}),
    ...(typeof row.coupon_code === 'string' && row.coupon_code
      ? { couponCode: row.coupon_code }
      : {}),
    totalAmount: Number(row.total_amount ?? 0),
    itemsSummary: String(row.items_summary ?? ''),
    lineItems,
    status,
    pickupChecklist: parseStoredPhaseChecklist(parseJsonValue(row.pickup_checklist)),
    returnChecklist: parseStoredPhaseChecklist(parseJsonValue(row.return_checklist)),
    createdAtIso: toIsoString(row.created_at),
    source: 'cloud',
  };
}

export interface PersistedPaymentRecord extends MidtransExtractedInstructions {
  paymentGatewayMode: 'sandbox' | 'production';
}

export function mapPaymentRow(row: SqlRow): PersistedPaymentRecord {
  const method: MidtransPaymentType =
    row.payment_method === 'qris' ? 'qris' : 'bank_transfer';
  return {
    orderId: String(row.order_id ?? ''),
    transactionId: String(row.transaction_id ?? ''),
    paymentMethod: method,
    paymentStatus: toPaymentStatus(row.payment_status) ?? 'pending',
    paymentGatewayMode: row.payment_gateway_mode === 'production' ? 'production' : 'sandbox',
    grossAmount: Number(row.gross_amount ?? 0),
    vaBank: typeof row.va_bank === 'string' && row.va_bank ? row.va_bank : undefined,
    vaNumber: typeof row.va_number === 'string' && row.va_number ? row.va_number : undefined,
    qrString: typeof row.qr_string === 'string' && row.qr_string ? row.qr_string : undefined,
    qrImageUrl:
      typeof row.qr_image_url === 'string' && row.qr_image_url ? row.qr_image_url : undefined,
    expiresAtIso:
      typeof row.expires_at_iso === 'string' && row.expires_at_iso
        ? row.expires_at_iso
        : undefined,
    rawTransactionStatus: String(row.raw_transaction_status ?? 'pending'),
  };
}

export interface BootstrapPayload {
  categories: CategoryDef[];
  equipment: EquipmentItem[];
  blocks: AvailabilityBlock[];
  bookings: BookingRecord[];
  coupons: CouponCode[];
  settings: StoreSettings | null;
}

const BOOKING_SELECT_WITH_PAYMENT = `
  SELECT
    b.*,
    pr.payment_status AS pr_payment_status,
    pr.payment_gateway_mode AS pr_payment_gateway_mode,
    pr.va_bank AS pr_va_bank,
    pr.va_number AS pr_va_number,
    pr.qr_string AS pr_qr_string,
    pr.qr_image_url AS pr_qr_image_url,
    pr.expires_at_iso AS pr_expires_at_iso
  FROM bookings b
  LEFT JOIN payment_records pr ON pr.order_id = b.id
`;

export async function getBootstrapData(
  exec: QueryExecutor,
  viewer: { user: VerifiedAuthUser | null; isAdmin: boolean },
): Promise<BootstrapPayload> {
  const { user, isAdmin } = viewer;

  const categoriesPromise = isAdmin
    ? exec.query<SqlRow>(
        'SELECT * FROM categories ORDER BY sort_order ASC, label ASC LIMIT 100',
      )
    : exec.query<SqlRow>(
        'SELECT * FROM categories WHERE is_active = TRUE ORDER BY sort_order ASC, label ASC LIMIT 100',
      );

  const equipmentPromise = isAdmin
    ? exec.query<SqlRow>('SELECT * FROM equipment ORDER BY title ASC LIMIT 200')
    : exec.query<SqlRow>(
        'SELECT * FROM equipment WHERE is_active = TRUE ORDER BY title ASC LIMIT 200',
      );

  const blocksPromise = exec.query<SqlRow>(
    `SELECT ab.*, pr.payment_status AS pr_payment_status
     FROM availability_blocks ab
     LEFT JOIN payment_records pr ON pr.order_id = ab.booking_id
     WHERE ab.status IN ('confirmed', 'checked_out')
     ORDER BY ab.created_at DESC
     LIMIT 500`,
  );

  const couponsPromise = isAdmin
    ? exec.query<SqlRow>('SELECT * FROM coupons ORDER BY code ASC LIMIT 100')
    : exec.query<SqlRow>(
        'SELECT * FROM coupons WHERE is_active = TRUE ORDER BY code ASC LIMIT 100',
      );

  const settingsPromise = exec.query<SqlRow>(
    'SELECT * FROM store_settings WHERE id = $1 LIMIT 1',
    ['store_config'],
  );

  const bookingsPromise = isAdmin
    ? exec.query<SqlRow>(
        `${BOOKING_SELECT_WITH_PAYMENT} ORDER BY b.created_at DESC LIMIT 200`,
      )
    : user && user.emailVerified
      ? exec.query<SqlRow>(
          `${BOOKING_SELECT_WITH_PAYMENT} WHERE b.user_id = $1 ORDER BY b.created_at DESC LIMIT 100`,
          [user.uid],
        )
      : Promise.resolve({ rows: [] as SqlRow[] });

  const [catRes, eqRes, blkRes, cpnRes, setRes, bkRes] = await Promise.all([
    categoriesPromise,
    equipmentPromise,
    blocksPromise,
    couponsPromise,
    settingsPromise,
    bookingsPromise,
  ]);

  return {
    categories: catRes.rows.map(mapCategoryRow),
    equipment: eqRes.rows.map(mapEquipmentRow),
    blocks: blkRes.rows.map((row) => mapBlockRow(row, viewer)),
    coupons: cpnRes.rows.map(mapCouponRow),
    settings: setRes.rows[0] ? mapSettingsRow(setRes.rows[0]) : null,
    bookings: bkRes.rows.map(mapBookingRow),
  };
}

export async function listAllEquipment(exec: QueryExecutor): Promise<EquipmentItem[]> {
  const res = await exec.query<SqlRow>('SELECT * FROM equipment ORDER BY title ASC LIMIT 200');
  return res.rows.map(mapEquipmentRow);
}

export async function listAllCoupons(exec: QueryExecutor): Promise<CouponCode[]> {
  const res = await exec.query<SqlRow>('SELECT * FROM coupons ORDER BY code ASC LIMIT 100');
  return res.rows.map(mapCouponRow);
}

export async function upsertCategoryRow(exec: QueryExecutor, cat: CategoryDef): Promise<void> {
  await exec.query(
    `INSERT INTO categories (id, label, sort_order, is_active, is_default, updated_at)
     VALUES ($1, $2, $3, $4, $5, NOW())
     ON CONFLICT (id) DO UPDATE SET
       label = EXCLUDED.label,
       sort_order = EXCLUDED.sort_order,
       is_active = EXCLUDED.is_active,
       is_default = EXCLUDED.is_default,
       updated_at = NOW()`,
    [cat.id, cat.label, cat.sortOrder, cat.isActive !== false, cat.isDefault === true],
  );
}

export async function upsertEquipmentRow(exec: QueryExecutor, item: EquipmentItem): Promise<void> {
  await exec.query(
    `INSERT INTO equipment (
       id, title, brand, category, sku, daily_rate, total_units,
       summary, specs_summary, mount_or_output, image_key, unit_type,
       bundle_items, components, is_active, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14::jsonb, $15, NOW())
     ON CONFLICT (id) DO UPDATE SET
       title = EXCLUDED.title,
       brand = EXCLUDED.brand,
       category = EXCLUDED.category,
       sku = EXCLUDED.sku,
       daily_rate = EXCLUDED.daily_rate,
       total_units = EXCLUDED.total_units,
       summary = EXCLUDED.summary,
       specs_summary = EXCLUDED.specs_summary,
       mount_or_output = EXCLUDED.mount_or_output,
       image_key = EXCLUDED.image_key,
       unit_type = EXCLUDED.unit_type,
       bundle_items = EXCLUDED.bundle_items,
       components = EXCLUDED.components,
       is_active = EXCLUDED.is_active,
       updated_at = NOW()`,
    [
      item.id,
      item.title,
      item.brand,
      item.category,
      item.sku,
      Math.round(item.dailyRate),
      Math.round(item.totalUnits),
      item.summary,
      item.specsSummary ?? '',
      item.mountOrOutput ?? '',
      item.imageKey,
      normalizeEquipmentUnitType(item.unitType),
      item.bundleItems && item.bundleItems.length > 0 ? JSON.stringify(item.bundleItems) : null,
      item.components && item.components.length > 0 ? JSON.stringify(item.components) : null,
      item.isActive !== false,
    ],
  );
}

export async function seedCatalog(
  client: QueryExecutor,
  rawCategories: unknown[],
  rawEquipment: unknown[],
): Promise<{ categoriesCount: number; equipmentCount: number }> {
  if (rawCategories.length > 100 || rawEquipment.length > 100) {
    throw new ValidationError('Maksimal 100 kategori dan 100 item peralatan per sinkronisasi.');
  }

  let seenDefault = false;
  const validatedCategories = rawCategories.map((entry) => {
    const cat = validateCategoryPayload(entry);
    if (cat.isDefault) {
      if (seenDefault) {
        return { ...cat, isDefault: false };
      }
      seenDefault = true;
    }
    return cat;
  });

  if (seenDefault) {
    await client.query('UPDATE categories SET is_default = FALSE');
  }
  for (const cat of validatedCategories) {
    await upsertCategoryRow(client, cat);
  }

  const existingEquipment = await listAllEquipment(client);
  const workingById = new Map<string, EquipmentItem>(
    existingEquipment.map((item) => [item.id, item]),
  );

  // Validate standalone items first so linked package sets can reference them cleanly
  const standaloneRaw: unknown[] = [];
  const bundleRaw: unknown[] = [];
  for (const entry of rawEquipment) {
    const rec = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    if (Array.isArray(rec.bundleItems) && rec.bundleItems.length > 0) {
      bundleRaw.push(entry);
    } else {
      standaloneRaw.push(entry);
    }
  }

  const validatedItems: EquipmentItem[] = [];
  for (const entry of [...standaloneRaw, ...bundleRaw]) {
    const item = validateEquipmentPayload(entry, Array.from(workingById.values()));
    workingById.set(item.id, item);
    validatedItems.push(item);
  }

  for (const item of validatedItems) {
    await upsertEquipmentRow(client, item);
  }

  return {
    categoriesCount: validatedCategories.length,
    equipmentCount: validatedItems.length,
  };
}

export async function upsertEquipment(
  client: QueryExecutor,
  paramId: string,
  raw: unknown,
): Promise<EquipmentItem> {
  const existing = await listAllEquipment(client);
  const validated = validateEquipmentPayload(raw, existing, paramId);
  await upsertEquipmentRow(client, validated);
  return validated;
}

export async function toggleEquipmentActive(
  exec: QueryExecutor,
  equipmentId: string,
  isActive: boolean,
): Promise<void> {
  const res = await exec.query(
    'UPDATE equipment SET is_active = $2, updated_at = NOW() WHERE id = $1 RETURNING id',
    [equipmentId, isActive],
  );
  if (res.rows.length === 0) {
    throw new ValidationError('Peralatan tidak ditemukan.', 404);
  }
}

export async function deleteEquipment(
  client: QueryExecutor,
  equipmentId: string,
): Promise<void> {
  const existing = await listAllEquipment(client);
  const check = canDeleteEquipment(equipmentId, existing);
  if (!check.allowed) {
    throw new ValidationError(
      check.reason ?? 'Lepaskan tautan item ini dari paket set terlebih dahulu.',
      409,
    );
  }
  await client.query('DELETE FROM equipment WHERE id = $1', [equipmentId]);
}

export async function upsertCategory(
  client: QueryExecutor,
  paramId: string,
  raw: unknown,
): Promise<CategoryDef> {
  const validated = validateCategoryPayload(raw, paramId);
  if (validated.isDefault) {
    await client.query('UPDATE categories SET is_default = FALSE WHERE id <> $1', [validated.id]);
  }
  await upsertCategoryRow(client, validated);
  return validated;
}

export async function deleteCategory(
  client: QueryExecutor,
  categoryId: string,
): Promise<void> {
  const existing = await listAllEquipment(client);
  const check = canDeleteCategory(categoryId, existing);
  if (!check.allowed) {
    throw new ValidationError(
      check.reason ?? 'Pindahkan atau hapus peralatan dalam kategori ini terlebih dahulu.',
      409,
    );
  }
  await client.query('DELETE FROM categories WHERE id = $1', [categoryId]);
}

export async function setDefaultCategory(
  client: QueryExecutor,
  categoryId: string,
): Promise<void> {
  const exists = await client.query<SqlRow>(
    'SELECT id FROM categories WHERE id = $1 LIMIT 1',
    [categoryId],
  );
  if (exists.rows.length === 0) {
    throw new ValidationError('Kategori tidak ditemukan.', 404);
  }
  await client.query('UPDATE categories SET is_default = FALSE, updated_at = NOW()');
  await client.query(
    'UPDATE categories SET is_default = TRUE, updated_at = NOW() WHERE id = $1',
    [categoryId],
  );
}

export async function reorderCategories(
  client: QueryExecutor,
  rawCategories: unknown[],
): Promise<void> {
  if (rawCategories.length === 0 || rawCategories.length > 100) {
    throw new ValidationError('Daftar kategori tidak valid (1–100 item).');
  }
  for (let i = 0; i < rawCategories.length; i++) {
    const cat = validateCategoryPayload(rawCategories[i]);
    await client.query(
      `INSERT INTO categories (id, label, sort_order, is_active, is_default, updated_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       ON CONFLICT (id) DO UPDATE SET
         sort_order = EXCLUDED.sort_order,
         updated_at = NOW()`,
      [cat.id, cat.label, i + 1, cat.isActive !== false, cat.isDefault === true],
    );
  }
}

export async function upsertCouponRow(exec: QueryExecutor, coupon: CouponCode): Promise<void> {
  await exec.query(
    `INSERT INTO coupons (
       id, code, title, discount_type, discount_value, max_discount_amount,
       min_order_amount, usage_limit, used_count, valid_from, valid_until,
       is_active, notes, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW())
     ON CONFLICT (id) DO UPDATE SET
       code = EXCLUDED.code,
       title = EXCLUDED.title,
       discount_type = EXCLUDED.discount_type,
       discount_value = EXCLUDED.discount_value,
       max_discount_amount = EXCLUDED.max_discount_amount,
       min_order_amount = EXCLUDED.min_order_amount,
       usage_limit = EXCLUDED.usage_limit,
       valid_from = EXCLUDED.valid_from,
       valid_until = EXCLUDED.valid_until,
       is_active = EXCLUDED.is_active,
       notes = EXCLUDED.notes,
       updated_at = NOW()`,
    [
      coupon.code,
      coupon.code,
      coupon.title,
      coupon.discountType,
      Math.round(coupon.discountValue),
      coupon.discountType === 'percent' && coupon.maxDiscountAmount && coupon.maxDiscountAmount > 0
        ? Math.round(coupon.maxDiscountAmount)
        : null,
      Math.round(coupon.minOrderAmount),
      Math.round(coupon.usageLimit),
      Math.round(coupon.usedCount),
      coupon.validFrom || null,
      coupon.validUntil || null,
      coupon.isActive !== false,
      coupon.notes || null,
    ],
  );
}

export async function seedCoupons(
  client: QueryExecutor,
  rawCoupons: unknown[],
): Promise<CouponCode[]> {
  if (rawCoupons.length > 100) {
    throw new ValidationError('Maksimal 100 kupon promo per sinkronisasi.');
  }
  const existing = await listAllCoupons(client);
  const working = new Map(existing.map((c) => [c.code.toUpperCase(), c]));
  for (const entry of rawCoupons) {
    const coupon = validateCouponPayload(entry, Array.from(working.values()));
    const prev = working.get(coupon.code.toUpperCase());
    if (prev && prev.id !== coupon.code) {
      await client.query('DELETE FROM coupons WHERE id = $1', [prev.id]);
    }
    working.set(coupon.code.toUpperCase(), coupon);
    await upsertCouponRow(client, coupon);
  }
  return Array.from(working.values()).sort((a, b) => a.code.localeCompare(b.code));
}

export async function upsertCoupon(
  client: QueryExecutor,
  paramId: string,
  raw: unknown,
): Promise<CouponCode> {
  const existing = await listAllCoupons(client);
  const coupon = validateCouponPayload(raw, existing, paramId);
  for (const prev of existing) {
    if (
      prev.id !== coupon.code &&
      (prev.id.toUpperCase() === coupon.code || prev.code.toUpperCase() === coupon.code)
    ) {
      await client.query('DELETE FROM coupons WHERE id = $1', [prev.id]);
    }
  }
  await upsertCouponRow(client, coupon);
  return coupon;
}

export async function deleteCoupon(exec: QueryExecutor, couponId: string): Promise<void> {
  const trimmed = couponId.trim();
  if (!trimmed || trimmed.length > 128) {
    throw new ValidationError('Kode promo tidak valid.');
  }
  const normalized = normalizeCouponCode(trimmed) || trimmed.toUpperCase();
  await exec.query(
    'DELETE FROM coupons WHERE id = $1 OR UPPER(id) = $2 OR UPPER(code) = $2',
    [trimmed, normalized],
  );
}

export async function upsertSettings(
  exec: QueryExecutor,
  settings: StoreSettings,
): Promise<StoreSettings> {
  await exec.query(
    `INSERT INTO store_settings (
       id, house_name, address, operating_hours, support_email, whatsapp_number,
       hold_duration_minutes, max_rental_days, coi_notice, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
     ON CONFLICT (id) DO UPDATE SET
       house_name = EXCLUDED.house_name,
       address = EXCLUDED.address,
       operating_hours = EXCLUDED.operating_hours,
       support_email = EXCLUDED.support_email,
       whatsapp_number = EXCLUDED.whatsapp_number,
       hold_duration_minutes = EXCLUDED.hold_duration_minutes,
       max_rental_days = EXCLUDED.max_rental_days,
       coi_notice = EXCLUDED.coi_notice,
       updated_at = NOW()`,
    [
      'store_config',
      settings.houseName,
      settings.address,
      settings.operatingHours,
      settings.supportEmail,
      settings.whatsappNumber ?? '',
      settings.holdDurationMinutes,
      settings.maxRentalDays,
      settings.coiNotice,
    ],
  );
  return settings;
}

export async function createBookingAtomic(
  client: QueryExecutor,
  authUser: VerifiedAuthUser,
  input: ValidatedCreateBookingInput,
  now = new Date(),
): Promise<BookingRecord> {
  const requestedIds = Array.from(new Set(input.items.map((i) => i.equipmentId))).sort();
  const reqEqRes = await client.query<SqlRow>(
    'SELECT * FROM equipment WHERE id = ANY($1::text[])',
    [requestedIds],
  );
  const requestedMap = new Map<string, EquipmentItem>(
    reqEqRes.rows.map((r) => {
      const eq = mapEquipmentRow(r);
      return [eq.id, eq];
    }),
  );

  const kitEntries: Array<{ equipment: EquipmentItem; quantity: number }> = [];
  const physicalIdSet = new Set<string>();
  for (const item of input.items) {
    const eq = requestedMap.get(item.equipmentId);
    if (!eq) {
      throw new ValidationError(`Peralatan "${item.equipmentId}" tidak ditemukan di katalog.`, 404);
    }
    if (eq.isActive === false) {
      throw new ValidationError(`${eq.title} sedang dinonaktifkan dan tidak dapat dipesan.`, 409);
    }
    if (isLinkedPackageSet(eq)) {
      for (const comp of eq.bundleItems!) {
        physicalIdSet.add(comp.equipmentId);
      }
    } else {
      physicalIdSet.add(eq.id);
    }
    kitEntries.push({ equipment: eq, quantity: item.quantity });
  }

  const physicalIds = Array.from(physicalIdSet).sort();
  const lockedPhysRes = await client.query<SqlRow>(
    'SELECT * FROM equipment WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE',
    [physicalIds],
  );
  const fullEqMap = new Map<string, EquipmentItem>(requestedMap);
  for (const row of lockedPhysRes.rows) {
    const eq = mapEquipmentRow(row);
    fullEqMap.set(eq.id, eq);
  }

  for (const entry of kitEntries) {
    const refreshed = fullEqMap.get(entry.equipment.id) ?? entry.equipment;
    entry.equipment = refreshed;
    if (!isEquipmentRentable(refreshed, fullEqMap)) {
      throw new ValidationError(`${refreshed.title} sedang dinonaktifkan dan tidak dapat dipesan.`, 409);
    }
  }

  const physicalDemands = expandKitItemsToComponentDemands(kitEntries);
  const blocksRes = await client.query<SqlRow>(
    `SELECT ab.id, ab.booking_id, ab.equipment_id, ab.owner_id, ab.start_date, ab.end_date,
            ab.selected_dates, ab.quantity, ab.status, ab.created_at,
            pr.payment_status AS pr_payment_status
     FROM availability_blocks ab
     LEFT JOIN payment_records pr ON pr.order_id = ab.booking_id
     WHERE ab.equipment_id = ANY($1::text[])
       AND ab.status IN ('confirmed', 'checked_out')`,
    [physicalIds],
  );
  const activeBlocks = blocksRes.rows.map((row) =>
    mapBlockRow(row, { user: authUser, isAdmin: true }, true),
  );
  const nowMs = now.getTime();

  for (const demand of physicalDemands) {
    const physEq = fullEqMap.get(demand.equipmentId);
    if (!physEq || physEq.isActive === false) {
      throw new ValidationError('Item inventaris yang direferensikan dalam kit Anda sudah tidak aktif.', 409);
    }
    const booked = getPeakBookedUnitsForDates(
      physEq.id,
      activeBlocks,
      input.selectedDates,
      nowMs,
    );
    const openUnits = Math.max(0, physEq.totalUnits - booked);
    if (demand.quantity > openUnits) {
      const stockUnit = getStockUnitLabel(normalizeEquipmentUnitType(physEq.unitType));
      throw new ValidationError(
        `${physEq.title} hanya memiliki ${openUnits} ${stockUnit} tersedia untuk ${formatSelectedDatesLabel(input.selectedDates)} (total permintaan kit + paket set: ${demand.quantity}).`,
        409,
      );
    }
  }

  const lineItems: KitLineItem[] = kitEntries.map((entry) => ({
    equipmentId: entry.equipment.id,
    title: entry.equipment.title,
    quantity: entry.quantity,
    dailyRate: entry.equipment.dailyRate,
    unitType: normalizeEquipmentUnitType(entry.equipment.unitType),
  }));

  const pricing = calculateKitPricingForDates(lineItems, input.selectedDates);
  const subtotalAmount = pricing.finalTotal;
  let appliedCoupon: CouponCode | null = null;
  let discountAmount = 0;
  let discountedItemsTotal = subtotalAmount;

  if (input.couponCode) {
    const normalizedCode = normalizeCouponCode(input.couponCode);
    const couponRes = await client.query<SqlRow>(
      'SELECT * FROM coupons WHERE UPPER(code) = $1 FOR UPDATE',
      [normalizedCode],
    );
    if (couponRes.rows.length === 0) {
      throw new ValidationError(`Kode promo "${normalizedCode || input.couponCode}" tidak ditemukan.`);
    }
    const coupon = mapCouponRow(couponRes.rows[0]);
    const evalResult = evaluateCouponForSubtotal(
      normalizedCode,
      [coupon],
      subtotalAmount,
      getWibTodayIso(now),
    );
    if (!evalResult.valid) {
      throw new ValidationError(evalResult.reason);
    }
    appliedCoupon = evalResult.coupon;
    discountAmount = evalResult.discountAmount;
    discountedItemsTotal = evalResult.finalTotal;
  }

  const totalAmount = discountedItemsTotal + input.deliveryFee + input.returnFee;
  const itemsSummary = lineItems
    .map(
      (i) =>
        `${i.quantity} ${getStockUnitLabel(normalizeEquipmentUnitType(i.unitType))} × ${i.title}`,
    )
    .join(', ')
    .slice(0, 400);

  const bookingId = generateServerId('bk');
  const nowIso = now.toISOString();

  await client.query(
    `INSERT INTO bookings (
       id, user_id, production_title, contact_name, contact_email, contact_phone,
       fulfillment_method, pickup_window, delivery_address, delivery_lat, delivery_lng,
       delivery_distance_km, delivery_fee, delivery_notes,
       return_method, return_window, return_address, return_lat, return_lng,
       return_distance_km, return_fee, return_notes,
       terms_accepted, payment_method, start_date, end_date, selected_dates,
       billable_days, subtotal_amount, discount_amount, coupon_code, total_amount,
       items_summary, line_items, status, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6,
       $7, $8, $9, $10, $11,
       $12, $13, $14,
       $15, $16, $17, $18, $19,
       $20, $21, $22,
       $23, $24, $25, $26, $27::jsonb,
       $28, $29, $30, $31, $32,
       $33, $34::jsonb, $35, $36, $36
     )`,
    [
      bookingId,
      authUser.uid,
      input.productionTitle,
      input.contactName,
      input.contactEmail,
      input.contactPhone,
      input.fulfillmentMethod,
      input.pickupWindow ?? null,
      input.deliveryAddress ?? null,
      input.deliveryLat ?? null,
      input.deliveryLng ?? null,
      input.fulfillmentMethod === 'delivery' ? input.deliveryDistanceKm : null,
      input.deliveryFee,
      input.deliveryNotes ?? null,
      input.returnMethod,
      input.returnWindow ?? null,
      input.returnAddress ?? null,
      input.returnLat ?? null,
      input.returnLng ?? null,
      input.returnMethod === 'pickup' ? input.returnDistanceKm : null,
      input.returnFee,
      input.returnNotes ?? null,
      true,
      input.paymentMethod,
      input.startDate,
      input.endDate,
      JSON.stringify(input.selectedDates),
      pricing.billableDays,
      subtotalAmount,
      discountAmount,
      appliedCoupon ? appliedCoupon.code : null,
      totalAmount,
      itemsSummary,
      JSON.stringify(lineItems),
      'confirmed',
      nowIso,
    ],
  );

  for (const demand of physicalDemands) {
    const blockId = generateServerId('blk');
    await client.query(
      `INSERT INTO availability_blocks (
         id, booking_id, equipment_id, owner_id, start_date, end_date,
         selected_dates, quantity, status, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, 'confirmed', $9, $9)`,
      [
        blockId,
        bookingId,
        demand.equipmentId,
        authUser.uid,
        input.startDate,
        input.endDate,
        JSON.stringify(input.selectedDates),
        Math.min(50, demand.quantity),
        nowIso,
      ],
    );
  }

  if (appliedCoupon) {
    await client.query(
      'UPDATE coupons SET used_count = used_count + 1, updated_at = NOW() WHERE id = $1',
      [appliedCoupon.id],
    );
  }

  return {
    id: bookingId,
    userId: authUser.uid,
    productionTitle: input.productionTitle,
    contactName: input.contactName,
    contactEmail: input.contactEmail,
    contactPhone: input.contactPhone,
    fulfillmentMethod: input.fulfillmentMethod,
    ...(input.pickupWindow ? { pickupWindow: input.pickupWindow } : {}),
    ...(input.fulfillmentMethod === 'delivery'
      ? {
          deliveryAddress: input.deliveryAddress,
          deliveryLat: input.deliveryLat,
          deliveryLng: input.deliveryLng,
          deliveryDistanceKm: input.deliveryDistanceKm,
          deliveryFee: input.deliveryFee,
          ...(input.deliveryNotes ? { deliveryNotes: input.deliveryNotes } : {}),
        }
      : {}),
    returnMethod: input.returnMethod,
    ...(input.returnWindow ? { returnWindow: input.returnWindow } : {}),
    ...(input.returnMethod === 'pickup'
      ? {
          returnAddress: input.returnAddress,
          returnLat: input.returnLat,
          returnLng: input.returnLng,
          returnDistanceKm: input.returnDistanceKm,
          returnFee: input.returnFee,
          ...(input.returnNotes ? { returnNotes: input.returnNotes } : {}),
        }
      : {}),
    termsAccepted: true,
    paymentMethod: input.paymentMethod,
    startDate: input.startDate,
    endDate: input.endDate,
    selectedDates: input.selectedDates,
    billableDays: pricing.billableDays,
    ...(appliedCoupon
      ? {
          subtotalAmount,
          discountAmount,
          couponCode: appliedCoupon.code,
        }
      : {}),
    totalAmount,
    itemsSummary,
    lineItems,
    status: 'confirmed',
    createdAtIso: nowIso,
    source: 'cloud',
  };
}

export async function cancelBookingAtomic(
  client: QueryExecutor,
  bookingId: string,
  authUser: VerifiedAuthUser,
): Promise<void> {
  const res = await client.query<SqlRow>(
    'SELECT id, user_id, status FROM bookings WHERE id = $1 FOR UPDATE',
    [bookingId],
  );
  if (res.rows.length === 0) {
    throw new ValidationError('Pesanan tidak ditemukan.', 404);
  }
  const ownerId = String(res.rows[0].user_id ?? '');
  if (!authUser.isAdmin && ownerId !== authUser.uid) {
    throw new ValidationError('Akses ditolak. Anda tidak berwenang membatalkan pesanan ini.', 403);
  }
  const currentStatus = String(res.rows[0].status ?? '');
  if (!authUser.isAdmin && currentStatus !== 'confirmed') {
    throw new ValidationError('Hanya pesanan berstatus dikonfirmasi yang dapat dibatalkan.', 409);
  }

  await client.query(
    `UPDATE bookings SET status = 'cancelled', updated_at = NOW() WHERE id = $1`,
    [bookingId],
  );
  await client.query(
    `UPDATE availability_blocks SET status = 'cancelled', updated_at = NOW() WHERE booking_id = $1`,
    [bookingId],
  );
}

export async function updateBookingStatusAtomic(
  client: QueryExecutor,
  bookingId: string,
  nextStatus: BookingStatus,
): Promise<void> {
  const res = await client.query<SqlRow>(
    'SELECT id FROM bookings WHERE id = $1 FOR UPDATE',
    [bookingId],
  );
  if (res.rows.length === 0) {
    throw new ValidationError('Pesanan tidak ditemukan.', 404);
  }
  const blockStatus: BlockStatus =
    nextStatus === 'returned' || nextStatus === 'cancelled' ? 'cancelled' : nextStatus;

  await client.query(
    'UPDATE bookings SET status = $2, updated_at = NOW() WHERE id = $1',
    [bookingId, nextStatus],
  );
  await client.query(
    'UPDATE availability_blocks SET status = $2, updated_at = NOW() WHERE booking_id = $1',
    [bookingId, blockStatus],
  );
}

export async function updateBookingChecklistAtomic(
  client: QueryExecutor,
  bookingId: string,
  phase: BookingChecklistPhase,
  checklist: BookingPhaseChecklist,
  updatedBy: string,
): Promise<{ status: BookingStatus; checklist: BookingPhaseChecklist }> {
  const res = await client.query<SqlRow>(
    'SELECT id, status FROM bookings WHERE id = $1 FOR UPDATE',
    [bookingId],
  );
  if (res.rows.length === 0) {
    throw new ValidationError('Pesanan tidak ditemukan.', 404);
  }
  const rawStatus = String(res.rows[0].status ?? 'confirmed');
  const currentStatus: BookingStatus = VALID_BOOKING_STATUSES.has(rawStatus as BookingStatus)
    ? (rawStatus as BookingStatus)
    : 'confirmed';

  const sanitized = sanitizePhaseChecklist({
    ...checklist,
    updatedBy: updatedBy.slice(0, 120),
  });
  const nextStatus = resolveStatusFromChecklist(currentStatus, phase, sanitized);
  const statusChanged = nextStatus !== currentStatus;

  if (phase === 'pickup') {
    await client.query(
      'UPDATE bookings SET pickup_checklist = $2::jsonb, status = $3, updated_at = NOW() WHERE id = $1',
      [bookingId, JSON.stringify(sanitized), nextStatus],
    );
  } else {
    await client.query(
      'UPDATE bookings SET return_checklist = $2::jsonb, status = $3, updated_at = NOW() WHERE id = $1',
      [bookingId, JSON.stringify(sanitized), nextStatus],
    );
  }

  if (statusChanged) {
    const blockStatus: BlockStatus =
      nextStatus === 'returned' || nextStatus === 'cancelled' ? 'cancelled' : nextStatus;
    await client.query(
      'UPDATE availability_blocks SET status = $2, updated_at = NOW() WHERE booking_id = $1',
      [bookingId, blockStatus],
    );
  }

  return { status: nextStatus, checklist: sanitized };
}

export async function getEquipmentRateById(
  exec: QueryExecutor,
  equipmentId: string,
): Promise<{ isActive: boolean; dailyRate: number } | null> {
  const res = await exec.query<SqlRow>(
    'SELECT is_active, daily_rate FROM equipment WHERE id = $1 LIMIT 1',
    [equipmentId],
  );
  if (res.rows.length === 0) return null;
  return {
    isActive: res.rows[0].is_active !== false,
    dailyRate: Number(res.rows[0].daily_rate ?? 0),
  };
}

export async function getCouponByCode(
  exec: QueryExecutor,
  code: string,
): Promise<CouponCode | null> {
  const res = await exec.query<SqlRow>(
    'SELECT * FROM coupons WHERE UPPER(code) = $1 LIMIT 1',
    [normalizeCouponCode(code)],
  );
  return res.rows[0] ? mapCouponRow(res.rows[0]) : null;
}

export async function hasAnyCoupons(exec: QueryExecutor): Promise<boolean> {
  const res = await exec.query<SqlRow>('SELECT 1 FROM coupons LIMIT 1');
  return res.rows.length > 0;
}

export async function getBookingOwnershipById(
  exec: QueryExecutor,
  bookingId: string,
): Promise<{ id: string; userId: string; totalAmount: number } | null> {
  const res = await exec.query<SqlRow>(
    'SELECT id, user_id, total_amount FROM bookings WHERE id = $1 LIMIT 1',
    [bookingId],
  );
  if (res.rows.length === 0) return null;
  return {
    id: String(res.rows[0].id ?? ''),
    userId: String(res.rows[0].user_id ?? ''),
    totalAmount: Number(res.rows[0].total_amount ?? 0),
  };
}

export async function savePaymentRecord(
  exec: QueryExecutor,
  payment: MidtransExtractedInstructions,
  mode: 'sandbox' | 'production',
): Promise<void> {
  await exec.query(
    `INSERT INTO payment_records (
       order_id, transaction_id, payment_method, payment_status, payment_gateway_mode,
       gross_amount, va_bank, va_number, qr_string, qr_image_url, expires_at_iso,
       raw_transaction_status, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
     ON CONFLICT (order_id) DO UPDATE SET
       transaction_id = COALESCE(NULLIF(EXCLUDED.transaction_id, ''), payment_records.transaction_id),
       payment_method = EXCLUDED.payment_method,
       payment_status = EXCLUDED.payment_status,
       payment_gateway_mode = EXCLUDED.payment_gateway_mode,
       gross_amount = CASE WHEN EXCLUDED.gross_amount > 0 THEN EXCLUDED.gross_amount ELSE payment_records.gross_amount END,
       va_bank = COALESCE(EXCLUDED.va_bank, payment_records.va_bank),
       va_number = COALESCE(EXCLUDED.va_number, payment_records.va_number),
       qr_string = COALESCE(EXCLUDED.qr_string, payment_records.qr_string),
       qr_image_url = COALESCE(EXCLUDED.qr_image_url, payment_records.qr_image_url),
       expires_at_iso = COALESCE(EXCLUDED.expires_at_iso, payment_records.expires_at_iso),
       raw_transaction_status = EXCLUDED.raw_transaction_status,
       updated_at = NOW()`,
    [
      payment.orderId,
      payment.transactionId || '',
      payment.paymentMethod,
      payment.paymentStatus,
      mode,
      Math.round(payment.grossAmount || 0),
      payment.vaBank ?? null,
      payment.vaNumber ?? null,
      payment.qrString ?? null,
      payment.qrImageUrl ?? null,
      payment.expiresAtIso ?? null,
      payment.rawTransactionStatus || 'pending',
    ],
  );
}

export async function getPaymentRecord(
  exec: QueryExecutor,
  orderId: string,
): Promise<PersistedPaymentRecord | null> {
  const res = await exec.query<SqlRow>(
    'SELECT * FROM payment_records WHERE order_id = $1 LIMIT 1',
    [orderId],
  );
  return res.rows[0] ? mapPaymentRow(res.rows[0]) : null;
}
