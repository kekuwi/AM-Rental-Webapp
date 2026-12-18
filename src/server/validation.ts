import type {
  BookingChecklistPhase,
  BookingPhaseChecklist,
  BookingStatus,
  CategoryDef,
  CouponCode,
  EquipmentItem,
  FulfillmentMethod,
  PaymentMethod,
  PickupWindow,
  ReturnMethod,
  StoreSettings,
} from '../types/rental.ts';
import {
  MAX_SELECTED_DATES,
  isValidPaymentMethod,
  isValidPhoneNumber,
  normalizeSelectedDates,
  validateReservationForm,
} from '../utils/availability.ts';
import { parseStoredPhaseChecklist } from '../utils/bookingChecklist.ts';
import {
  slugifyCatalogId,
  validateEquipmentForm,
} from '../utils/catalogEditor.ts';
import {
  normalizeCouponCode,
  validateCouponForm,
  validateStoreSettings,
} from '../utils/coupons.ts';
import {
  isValidDeliveryTimeWindow,
  isValidReturnTimeWindow,
  verifyDeliveryQuoteServer,
  verifyReturnQuoteServer,
} from '../utils/delivery.ts';
import { isValidEmailAddress, sanitizeHeaderValue } from '../utils/midtrans.ts';

export class ValidationError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = statusCode;
  }
}

const SAFE_SLUG_ID_RE = /^[a-zA-Z0-9_-]{2,128}$/;
const SAFE_CATEGORY_ID_RE = /^[a-z0-9_-]{2,40}$/;
const VALID_BOOKING_STATUSES = new Set<BookingStatus>([
  'confirmed',
  'checked_out',
  'returned',
  'cancelled',
]);

function firstError(errors: Record<string, string>, fallback: string): string {
  const values = Object.values(errors);
  return values[0] || fallback;
}

export function isValidEntityId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_SLUG_ID_RE.test(value);
}

export function isValidBookingStatus(value: unknown): value is BookingStatus {
  return typeof value === 'string' && VALID_BOOKING_STATUSES.has(value as BookingStatus);
}

export function isValidChecklistPhase(value: unknown): value is BookingChecklistPhase {
  return value === 'pickup' || value === 'return';
}

export function validateCategoryPayload(
  raw: unknown,
  paramId?: string,
): CategoryDef {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const label = sanitizeHeaderValue(typeof rec.label === 'string' ? rec.label : '');
  const candidateId = (paramId ?? (typeof rec.id === 'string' ? rec.id : '')).trim().toLowerCase() || slugifyCatalogId(label, 40);

  if (!SAFE_CATEGORY_ID_RE.test(candidateId)) {
    throw new ValidationError('ID kategori tidak valid (2–40 karakter huruf kecil, angka, _ atau -).');
  }
  if (label.length < 2 || label.length > 40) {
    throw new ValidationError('Nama kategori harus terdiri dari 2 hingga 40 karakter.');
  }

  const rawSort = Number(rec.sortOrder ?? 1);
  const sortOrder = Number.isFinite(rawSort)
    ? Math.max(0, Math.min(1000, Math.round(rawSort)))
    : 1;

  return {
    id: candidateId,
    label,
    sortOrder,
    isActive: rec.isActive !== false,
    ...(rec.isDefault === true ? { isDefault: true } : { isDefault: false }),
  };
}

export function validateEquipmentPayload(
  raw: unknown,
  existingItems: EquipmentItem[],
  paramId?: string,
): EquipmentItem {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const resolvedParamId = (paramId ?? (typeof rec.id === 'string' ? rec.id : '')).trim();
  const isEdit = Boolean(resolvedParamId && existingItems.some((item) => item.id === resolvedParamId));
  const title = sanitizeHeaderValue(typeof rec.title === 'string' ? rec.title : '');

  if (resolvedParamId && !SAFE_SLUG_ID_RE.test(resolvedParamId)) {
    throw new ValidationError('ID peralatan tidak valid.');
  }

  const hasBundle = Array.isArray(rec.bundleItems) && rec.bundleItems.length > 0;
  const rawBundle = hasBundle
    ? (rec.bundleItems as unknown[]).map((entry) => {
        const c = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
        return {
          equipmentId: typeof c.equipmentId === 'string' ? c.equipmentId : '',
          quantity: Number(c.quantity),
        };
      })
    : undefined;

  const rawComponents = Array.isArray(rec.components)
    ? (rec.components as unknown[]).map((entry) => {
        const c = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
        return {
          label: typeof c.label === 'string' ? c.label : '',
          quantity: Number(c.quantity),
        };
      })
    : undefined;

  const result = validateEquipmentForm(
    {
      id: resolvedParamId || undefined,
      title,
      brand: sanitizeHeaderValue(typeof rec.brand === 'string' ? rec.brand : ''),
      category: typeof rec.category === 'string' ? rec.category.trim().toLowerCase() : '',
      sku: sanitizeHeaderValue(typeof rec.sku === 'string' ? rec.sku : ''),
      dailyRate: Math.round(Number(rec.dailyRate)),
      totalUnits: Number(rec.totalUnits ?? 0),
      unitType: typeof rec.unitType === 'string' ? rec.unitType : undefined,
      summary: typeof rec.summary === 'string' ? rec.summary.trim() : '',
      specsSummary: typeof rec.specsSummary === 'string' ? rec.specsSummary.trim() : '',
      mountOrOutput: typeof rec.mountOrOutput === 'string' ? rec.mountOrOutput.trim() : '',
      imageKey: typeof rec.imageKey === 'string' ? rec.imageKey.trim() : '',
      isPackageSet: hasBundle,
      bundleItems: rawBundle,
      components: rawComponents,
      isActive: rec.isActive !== false,
    },
    existingItems,
    Boolean(resolvedParamId) || isEdit,
  );

  if (!result.valid) {
    throw new ValidationError(firstError(result.errors, 'Data peralatan tidak valid.'));
  }

  const finalId = resolvedParamId || result.resolvedId;
  if (!SAFE_SLUG_ID_RE.test(finalId)) {
    throw new ValidationError('ID peralatan tidak valid.');
  }

  return {
    id: finalId,
    title,
    brand: sanitizeHeaderValue(typeof rec.brand === 'string' ? rec.brand : ''),
    category: typeof rec.category === 'string' ? rec.category.trim().toLowerCase() : '',
    sku: sanitizeHeaderValue(typeof rec.sku === 'string' ? rec.sku : ''),
    dailyRate: Math.round(result.parsedDailyRate),
    totalUnits: Math.round(result.parsedTotalUnits),
    unitType: result.parsedUnitType,
    summary: typeof rec.summary === 'string' ? rec.summary.trim() : '',
    specsSummary: typeof rec.specsSummary === 'string' ? rec.specsSummary.trim() : '',
    mountOrOutput: typeof rec.mountOrOutput === 'string' ? rec.mountOrOutput.trim() : '',
    imageKey: typeof rec.imageKey === 'string' ? rec.imageKey.trim() : '',
    ...(result.parsedBundleItems ? { bundleItems: result.parsedBundleItems } : {}),
    ...(result.parsedComponents ? { components: result.parsedComponents } : {}),
    isActive: rec.isActive !== false,
  };
}

export function validateCouponPayload(
  raw: unknown,
  existing: CouponCode[],
  paramId?: string,
): CouponCode {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const code = normalizeCouponCode(
    paramId || (typeof rec.code === 'string' ? rec.code : ''),
  );
  const existingMatch = existing.find((c) => c.code.toUpperCase() === code);

  const result = validateCouponForm(
    {
      code,
      title: sanitizeHeaderValue(typeof rec.title === 'string' ? rec.title : ''),
      discountType: rec.discountType === 'fixed' ? 'fixed' : 'percent',
      discountValue: Number(rec.discountValue),
      maxDiscountAmount: Number(rec.maxDiscountAmount ?? 0),
      minOrderAmount: Number(rec.minOrderAmount ?? 0),
      usageLimit: Number(rec.usageLimit ?? 0),
      validFrom: typeof rec.validFrom === 'string' ? rec.validFrom : '',
      validUntil: typeof rec.validUntil === 'string' ? rec.validUntil : '',
      isActive: rec.isActive !== false,
      notes: typeof rec.notes === 'string' ? rec.notes : '',
    },
    existing,
    Boolean(existingMatch),
  );

  if (!result.valid || !result.coupon) {
    throw new ValidationError(firstError(result.errors, 'Data kode promo tidak valid.'));
  }

  // Never let a client reset usedCount on edit; only seed may specify initial usedCount >= 0
  return {
    ...result.coupon,
    usedCount: existingMatch ? existingMatch.usedCount : Math.max(0, Math.round(Number(rec.usedCount ?? 0)) || 0),
  };
}

export function validateSettingsPayload(raw: unknown): StoreSettings {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const result = validateStoreSettings({
    houseName: typeof rec.houseName === 'string' ? rec.houseName : '',
    address: typeof rec.address === 'string' ? rec.address : '',
    operatingHours: typeof rec.operatingHours === 'string' ? rec.operatingHours : '',
    supportEmail: typeof rec.supportEmail === 'string' ? rec.supportEmail : '',
    whatsappNumber: typeof rec.whatsappNumber === 'string' ? rec.whatsappNumber : '',
    holdDurationMinutes: Number(rec.holdDurationMinutes),
    maxRentalDays: Number(rec.maxRentalDays),
    coiNotice: typeof rec.coiNotice === 'string' ? rec.coiNotice : '',
  });
  if (!result.valid || !result.settings) {
    throw new ValidationError(firstError(result.errors, 'Pengaturan toko tidak valid.'));
  }
  return result.settings;
}

export function validateChecklistPayload(raw: unknown): {
  phase: BookingChecklistPhase;
  checklist: BookingPhaseChecklist;
} {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (!isValidChecklistPhase(rec.phase)) {
    throw new ValidationError('Fase daftar periksa harus "pickup" atau "return".');
  }
  const checklist = parseStoredPhaseChecklist(rec.checklist);
  if (!checklist) {
    throw new ValidationError('Daftar periksa harus memuat minimal 1 item valid.');
  }
  return { phase: rec.phase, checklist };
}

export interface ValidatedCreateBookingInput {
  productionTitle: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  fulfillmentMethod: FulfillmentMethod;
  pickupWindow?: PickupWindow;
  deliveryAddress?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  deliveryDistanceKm: number;
  deliveryFee: number;
  deliveryNotes?: string;
  returnMethod: ReturnMethod;
  returnWindow?: PickupWindow;
  returnAddress?: string;
  returnLat?: number;
  returnLng?: number;
  returnDistanceKm: number;
  returnFee: number;
  returnNotes?: string;
  paymentMethod: PaymentMethod;
  selectedDates: string[];
  startDate: string;
  endDate: string;
  couponCode?: string;
  items: Array<{ equipmentId: string; quantity: number }>;
}

export function validateCreateBookingPayload(raw: unknown): ValidatedCreateBookingInput {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

  if (rec.termsAccepted !== true) {
    throw new ValidationError('Syarat dan ketentuan sewa wajib disetujui sebelum melanjutkan.');
  }

  const productionTitle = sanitizeHeaderValue(
    typeof rec.productionTitle === 'string' ? rec.productionTitle : '',
  );
  const contactName = sanitizeHeaderValue(
    typeof rec.contactName === 'string' ? rec.contactName : '',
  );
  const contactEmail = typeof rec.contactEmail === 'string' ? rec.contactEmail.trim() : '';
  const contactPhone = typeof rec.contactPhone === 'string' ? rec.contactPhone.trim().slice(0, 25) : '';

  if (!isValidEmailAddress(contactEmail)) {
    throw new ValidationError('Masukkan alamat email produksi yang valid.');
  }
  if (!isValidPhoneNumber(contactPhone)) {
    throw new ValidationError('Masukkan nomor telepon / WhatsApp aktif yang valid (8–15 digit).');
  }
  if (!isValidPaymentMethod(rec.paymentMethod)) {
    throw new ValidationError('Pilih metode pembayaran yang valid.');
  }

  const rawSelectedDates = Array.isArray(rec.selectedDates)
    ? rec.selectedDates.map((d) => (typeof d === 'string' ? d.trim() : ''))
    : [];
  const selectedDates = normalizeSelectedDates(rawSelectedDates);
  if (
    selectedDates.length === 0 ||
    selectedDates.length > MAX_SELECTED_DATES ||
    selectedDates.length !== rawSelectedDates.length
  ) {
    throw new ValidationError('Pilih antara 1 hingga 60 tanggal syuting yang valid.');
  }
  const startDate = selectedDates[0];
  const endDate = selectedDates[selectedDates.length - 1];

  const rawItems = Array.isArray(rec.items) ? rec.items : [];
  if (rawItems.length === 0 || rawItems.length > 10) {
    throw new ValidationError('Reservasi harus memuat antara 1 hingga 10 jenis peralatan.');
  }

  const mergedItems = new Map<string, number>();
  for (const entry of rawItems) {
    const itemRec = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    const equipmentId = typeof itemRec.equipmentId === 'string' ? itemRec.equipmentId.trim() : '';
    const quantity = Number(itemRec.quantity);
    if (
      !SAFE_SLUG_ID_RE.test(equipmentId) ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 50
    ) {
      throw new ValidationError('Setiap item harus memiliki ID valid dan jumlah antara 1 hingga 50.');
    }
    const nextQty = (mergedItems.get(equipmentId) ?? 0) + quantity;
    if (nextQty > 50) {
      throw new ValidationError('Jumlah maksimal per item adalah 50 unit.');
    }
    mergedItems.set(equipmentId, nextQty);
  }
  const items = Array.from(mergedItems.entries()).map(([equipmentId, quantity]) => ({
    equipmentId,
    quantity,
  }));

  const deliveryCheck = verifyDeliveryQuoteServer({
    fulfillmentMethod: rec.fulfillmentMethod ?? 'pickup',
    deliveryFee: rec.deliveryFee ?? 0,
    deliveryDistanceKm: rec.deliveryDistanceKm,
    deliveryLat: rec.deliveryLat,
    deliveryLng: rec.deliveryLng,
  });
  if (!deliveryCheck.ok) {
    throw new ValidationError(deliveryCheck.reason);
  }

  const returnCheck = verifyReturnQuoteServer({
    returnMethod: rec.returnMethod ?? 'drop_off',
    returnFee: rec.returnFee ?? 0,
    returnDistanceKm: rec.returnDistanceKm,
    returnLat: rec.returnLat,
    returnLng: rec.returnLng,
  });
  if (!returnCheck.ok) {
    throw new ValidationError(returnCheck.reason);
  }

  const formCheck = validateReservationForm({
    productionTitle,
    contactName,
    contactEmail,
    contactPhone,
    startDate,
    endDate,
    selectedDates,
    itemsCount: items.length,
    paymentMethod: rec.paymentMethod,
    fulfillmentMethod: deliveryCheck.fulfillmentMethod,
    deliveryWindow: typeof rec.pickupWindow === 'string' ? rec.pickupWindow : undefined,
    deliveryAddress: typeof rec.deliveryAddress === 'string' ? rec.deliveryAddress : undefined,
    deliveryLat: typeof rec.deliveryLat === 'number' ? rec.deliveryLat : undefined,
    deliveryLng: typeof rec.deliveryLng === 'number' ? rec.deliveryLng : undefined,
    deliveryDistanceKm:
      deliveryCheck.fulfillmentMethod === 'delivery'
        ? deliveryCheck.verifiedDistanceKm
        : undefined,
    deliveryNotes: typeof rec.deliveryNotes === 'string' ? rec.deliveryNotes : undefined,
    returnMethod: returnCheck.returnMethod,
    returnWindow: typeof rec.returnWindow === 'string' ? rec.returnWindow : undefined,
    returnAddress: typeof rec.returnAddress === 'string' ? rec.returnAddress : undefined,
    returnLat: typeof rec.returnLat === 'number' ? rec.returnLat : undefined,
    returnLng: typeof rec.returnLng === 'number' ? rec.returnLng : undefined,
    returnDistanceKm:
      returnCheck.returnMethod === 'pickup'
        ? returnCheck.verifiedDistanceKm
        : undefined,
    returnNotes: typeof rec.returnNotes === 'string' ? rec.returnNotes : undefined,
  });
  if (!formCheck.valid) {
    throw new ValidationError(firstError(formCheck.errors, 'Data reservasi tidak valid.'));
  }

  const pickupWindow =
    deliveryCheck.fulfillmentMethod === 'delivery' && isValidDeliveryTimeWindow(rec.pickupWindow)
      ? rec.pickupWindow
      : undefined;
  const returnWindow =
    returnCheck.returnMethod === 'pickup' && isValidReturnTimeWindow(rec.returnWindow)
      ? rec.returnWindow
      : undefined;

  const rawCoupon = typeof rec.couponCode === 'string' ? rec.couponCode.trim() : '';

  return {
    productionTitle,
    contactName,
    contactEmail,
    contactPhone,
    fulfillmentMethod: deliveryCheck.fulfillmentMethod,
    ...(pickupWindow ? { pickupWindow } : {}),
    ...(deliveryCheck.fulfillmentMethod === 'delivery'
      ? {
          deliveryAddress: (rec.deliveryAddress as string).trim().slice(0, 240),
          deliveryLat: Number(rec.deliveryLat),
          deliveryLng: Number(rec.deliveryLng),
          ...(typeof rec.deliveryNotes === 'string' && rec.deliveryNotes.trim()
            ? { deliveryNotes: rec.deliveryNotes.trim().slice(0, 200) }
            : {}),
        }
      : {}),
    deliveryDistanceKm: deliveryCheck.verifiedDistanceKm,
    deliveryFee: deliveryCheck.verifiedDeliveryFee,
    returnMethod: returnCheck.returnMethod,
    ...(returnWindow ? { returnWindow } : {}),
    ...(returnCheck.returnMethod === 'pickup'
      ? {
          returnAddress: (rec.returnAddress as string).trim().slice(0, 240),
          returnLat: Number(rec.returnLat),
          returnLng: Number(rec.returnLng),
          ...(typeof rec.returnNotes === 'string' && rec.returnNotes.trim()
            ? { returnNotes: rec.returnNotes.trim().slice(0, 200) }
            : {}),
        }
      : {}),
    returnDistanceKm: returnCheck.verifiedDistanceKm,
    returnFee: returnCheck.verifiedReturnFee,
    paymentMethod: rec.paymentMethod,
    selectedDates,
    startDate,
    endDate,
    ...(rawCoupon ? { couponCode: rawCoupon.slice(0, 32) } : {}),
    items,
  };
}

export interface DetectedImageMime {
  mime: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
  ext: 'png' | 'jpg' | 'gif' | 'webp';
}

export function detectImageMimeFromBuffer(buf: Uint8Array): DetectedImageMime | null {
  if (!buf || buf.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }

  // GIF87a or GIF89a
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return { mime: 'image/gif', ext: 'gif' };
  }

  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }

  return null;
}
