import type {
  CouponCode,
  CouponDiscountType,
  StoreSettings,
} from '../types/rental.ts';
import { formatRupiah, isValidIsoDate } from './availability.ts';
import { isValidWhatsAppInput, normalizeWhatsAppNumber } from './whatsapp.ts';

export const COUPON_CODE_RE = /^[A-Z0-9_-]{3,24}$/;
export const MIN_PAYABLE_TOTAL_IDR = 1000;

export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  id: 'store_config',
  houseName: 'AM Rental',
  address: 'Jl. Cemara Raya, Blok H, No.159, Cipondoh, Tangerang, Banten, 15148',
  operatingHours: 'Setiap Hari 05:00–21:00 WIB',
  supportEmail: 'kekuwi0910@gmail.com',
  whatsappNumber: '',
  holdDurationMinutes: 10,
  maxRentalDays: 60,
  coiNotice:
    'PIC wajib menitipkan KTP asli yang masih berlaku saat serah terima unit sebagai jaminan hingga alat lolos QC pengembalian.',
};

const LEGACY_BRAND_RE = /\b(koru|silverframe)\b/i;
const LEGACY_ADDRESS_RE = /(kemang|seward|los angeles|jakarta selatan)/i;

export function normalizeLegacyStoreSettings(
  raw: Partial<StoreSettings> | null | undefined,
): StoreSettings {
  const houseNameRaw = typeof raw?.houseName === 'string' ? raw.houseName.trim() : '';
  const addressRaw = typeof raw?.address === 'string' ? raw.address.trim() : '';
  const operatingHoursRaw =
    typeof raw?.operatingHours === 'string' ? raw.operatingHours.trim() : '';
  const supportEmailRaw =
    typeof raw?.supportEmail === 'string' ? raw.supportEmail.trim() : '';
  const coiNoticeRaw = typeof raw?.coiNotice === 'string' ? raw.coiNotice.trim() : '';

  const houseName =
    !houseNameRaw || LEGACY_BRAND_RE.test(houseNameRaw)
      ? DEFAULT_STORE_SETTINGS.houseName
      : houseNameRaw;

  const address =
    !addressRaw || LEGACY_ADDRESS_RE.test(addressRaw)
      ? DEFAULT_STORE_SETTINGS.address
      : addressRaw;

  const operatingHours =
    !operatingHoursRaw || operatingHoursRaw === 'Sen–Sab 05:00–22:00 WIB'
      ? DEFAULT_STORE_SETTINGS.operatingHours
      : operatingHoursRaw;

  const supportEmail =
    !supportEmailRaw || LEGACY_BRAND_RE.test(supportEmailRaw)
      ? DEFAULT_STORE_SETTINGS.supportEmail
      : supportEmailRaw;

  const coiNotice =
    !coiNoticeRaw ||
    LEGACY_BRAND_RE.test(coiNoticeRaw) ||
    /sertifikat asuransi/i.test(coiNoticeRaw)
      ? DEFAULT_STORE_SETTINGS.coiNotice
      : coiNoticeRaw;

  const holdDurationMinutes = Number(
    raw?.holdDurationMinutes ?? DEFAULT_STORE_SETTINGS.holdDurationMinutes,
  );
  const maxRentalDays = Number(
    raw?.maxRentalDays ?? DEFAULT_STORE_SETTINGS.maxRentalDays,
  );

  const whatsappNumber = normalizeWhatsAppNumber(raw?.whatsappNumber);

  return {
    id: 'store_config',
    houseName,
    address,
    operatingHours,
    supportEmail,
    whatsappNumber,
    holdDurationMinutes:
      Number.isFinite(holdDurationMinutes) && holdDurationMinutes >= 5 && holdDurationMinutes <= 60
        ? holdDurationMinutes
        : DEFAULT_STORE_SETTINGS.holdDurationMinutes,
    maxRentalDays:
      Number.isFinite(maxRentalDays) && maxRentalDays >= 1 && maxRentalDays <= 90
        ? maxRentalDays
        : DEFAULT_STORE_SETTINGS.maxRentalDays,
    coiNotice,
  };
}

export const SEED_COUPONS: CouponCode[] = [
  {
    id: 'KORU10',
    code: 'KORU10',
    title: 'Diskon Produksi Studio 10%',
    discountType: 'percent',
    discountValue: 10,
    maxDiscountAmount: 1_500_000,
    minOrderAmount: 2_000_000,
    usageLimit: 100,
    usedCount: 0,
    isActive: true,
    notes: 'Potongan 10% hingga Rp 1.500.000 untuk sewa min. Rp 2.000.000.',
  },
  {
    id: 'INDIE250K',
    code: 'INDIE250K',
    title: 'Potongan Tetap Crew Indie Rp 250rb',
    discountType: 'fixed',
    discountValue: 250_000,
    minOrderAmount: 1_500_000,
    usageLimit: 50,
    usedCount: 0,
    isActive: true,
    notes: 'Potongan langsung Rp 250.000 untuk produksi dokumenter dan film pendek.',
  },
];

export function normalizeCouponCode(raw: string): string {
  return raw
    .toUpperCase()
    .trim()
    .replace(/[^A-Z0-9_-]+/g, '');
}

export function isValidCouponCodeString(code: unknown): code is string {
  return typeof code === 'string' && COUPON_CODE_RE.test(code);
}

export function resolveCouponStoreState(params: {
  databaseConfigured: boolean;
  cloudCoupons: CouponCode[];
  localCoupons: CouponCode[];
}): {
  useCloudCoupons: boolean;
  coupons: CouponCode[];
} {
  const useCloudCoupons = Boolean(params.databaseConfigured);
  const source = useCloudCoupons ? params.cloudCoupons : params.localCoupons;
  const coupons = [...source].sort((a, b) => a.code.localeCompare(b.code));
  return { useCloudCoupons, coupons };
}

function couponMatchesIdentifier(coupon: CouponCode, rawIdentifier: string): boolean {
  const trimmed = rawIdentifier.trim();
  if (!trimmed) return false;
  const upper = trimmed.toUpperCase();
  const normalized = normalizeCouponCode(trimmed);
  if (coupon.id === trimmed || coupon.id.trim().toUpperCase() === upper) return true;
  if (coupon.code.trim().toUpperCase() === upper) return true;
  if (normalized && normalizeCouponCode(coupon.code) === normalized) return true;
  return false;
}

export function upsertCouponInList(list: CouponCode[], coupon: CouponCode): CouponCode[] {
  const normalizedCode = normalizeCouponCode(coupon.code);
  const normalized: CouponCode = {
    ...coupon,
    id: normalizedCode || coupon.id,
    code: normalizedCode || coupon.code.trim().toUpperCase(),
  };
  let replaced = false;
  const next: CouponCode[] = [];
  for (const entry of list) {
    if (couponMatchesIdentifier(entry, normalized.code) || couponMatchesIdentifier(entry, normalized.id)) {
      if (!replaced) {
        next.push(normalized);
        replaced = true;
      }
      continue;
    }
    next.push(entry);
  }
  if (!replaced) {
    next.push(normalized);
  }
  return next;
}

export function removeCouponFromList(list: CouponCode[], couponId: string): CouponCode[] {
  return list.filter((entry) => !couponMatchesIdentifier(entry, couponId));
}

export function computeCouponDiscount(
  coupon: Pick<
    CouponCode,
    'discountType' | 'discountValue' | 'maxDiscountAmount' | 'minOrderAmount'
  >,
  subtotalAmount: number,
): number {
  const safeSubtotal = Math.max(0, Math.round(subtotalAmount));
  if (safeSubtotal <= MIN_PAYABLE_TOTAL_IDR) return 0;
  if (safeSubtotal < Math.max(0, Math.round(coupon.minOrderAmount || 0))) return 0;

  let rawDiscount = 0;
  if (coupon.discountType === 'percent') {
    const pct = Math.max(1, Math.min(90, Math.round(coupon.discountValue)));
    rawDiscount = Math.round((safeSubtotal * pct) / 100);
    const maxCap = Math.round(coupon.maxDiscountAmount ?? 0);
    if (maxCap > 0) {
      rawDiscount = Math.min(rawDiscount, maxCap);
    }
  } else {
    rawDiscount = Math.max(0, Math.round(coupon.discountValue));
  }

  // Ensure final payable total remains positive for Firestore & Midtrans (>= Rp 1.000)
  const maxAllowedDiscount = Math.max(0, safeSubtotal - MIN_PAYABLE_TOTAL_IDR);
  return Math.max(0, Math.min(rawDiscount, maxAllowedDiscount));
}

export type CouponEvaluationResult =
  | {
      valid: true;
      coupon: CouponCode;
      discountAmount: number;
      finalTotal: number;
    }
  | {
      valid: false;
      reason: string;
    };

export function evaluateCouponForSubtotal(
  rawCode: string,
  coupons: CouponCode[],
  subtotalAmount: number,
  todayIso: string,
): CouponEvaluationResult {
  const normalized = normalizeCouponCode(rawCode);
  if (!normalized || !COUPON_CODE_RE.test(normalized)) {
    return {
      valid: false,
      reason: 'Masukkan kode kupon yang valid (3–24 karakter huruf/angka).',
    };
  }

  const coupon = coupons.find((c) => c.code.toUpperCase() === normalized);
  if (!coupon) {
    return { valid: false, reason: `Kode promo "${normalized}" tidak ditemukan.` };
  }

  if (!coupon.isActive) {
    return { valid: false, reason: `Kode promo "${coupon.code}" sedang dinonaktifkan.` };
  }

  if (coupon.validFrom && isValidIsoDate(coupon.validFrom) && todayIso < coupon.validFrom) {
    return {
      valid: false,
      reason: `Kode promo "${coupon.code}" baru berlaku mulai ${coupon.validFrom}.`,
    };
  }

  if (coupon.validUntil && isValidIsoDate(coupon.validUntil) && todayIso > coupon.validUntil) {
    return {
      valid: false,
      reason: `Kode promo "${coupon.code}" sudah berakhir pada ${coupon.validUntil}.`,
    };
  }

  if (coupon.usageLimit > 0 && coupon.usedCount >= coupon.usageLimit) {
    return {
      valid: false,
      reason: `Kuota pemakaian kode promo "${coupon.code}" sudah habis.`,
    };
  }

  const safeSubtotal = Math.max(0, Math.round(subtotalAmount));
  if (coupon.minOrderAmount > 0 && safeSubtotal < coupon.minOrderAmount) {
    return {
      valid: false,
      reason: `Minimal sewa untuk kode "${coupon.code}" adalah ${formatRupiah(coupon.minOrderAmount)}.`,
    };
  }

  const discountAmount = computeCouponDiscount(coupon, safeSubtotal);
  if (discountAmount <= 0) {
    return {
      valid: false,
      reason: `Total sewa terlalu rendah untuk menerapkan potongan "${coupon.code}".`,
    };
  }

  return {
    valid: true,
    coupon,
    discountAmount,
    finalTotal: Math.max(MIN_PAYABLE_TOTAL_IDR, safeSubtotal - discountAmount),
  };
}

export interface CouponFormValues {
  code: string;
  title: string;
  discountType: CouponDiscountType;
  discountValue: string | number;
  maxDiscountAmount: string | number;
  minOrderAmount: string | number;
  usageLimit: string | number;
  validFrom: string;
  validUntil: string;
  isActive: boolean;
  notes: string;
}

export function validateCouponForm(
  values: CouponFormValues,
  existing: CouponCode[],
  isEdit: boolean,
): {
  valid: boolean;
  coupon?: CouponCode;
  errors: Record<string, string>;
} {
  const errors: Record<string, string> = {};
  const code = normalizeCouponCode(values.code);
  const title = values.title.trim();
  const discountType: CouponDiscountType =
    values.discountType === 'fixed' ? 'fixed' : 'percent';
  const discountValue = Math.round(Number(values.discountValue));
  const maxDiscountAmount = Math.round(Number(values.maxDiscountAmount || 0));
  const minOrderAmount = Math.round(Number(values.minOrderAmount || 0));
  const usageLimit = Math.round(Number(values.usageLimit || 0));
  const validFrom = values.validFrom.trim();
  const validUntil = values.validUntil.trim();
  const notes = values.notes.trim().slice(0, 200);

  if (!COUPON_CODE_RE.test(code)) {
    errors.code = 'Kode promo harus 3–24 karakter (huruf kapital, angka, _ atau -).';
  } else if (!isEdit && existing.some((c) => c.code.toUpperCase() === code)) {
    errors.code = `Kode promo "${code}" sudah terdaftar.`;
  }

  if (title.length < 2 || title.length > 80) {
    errors.title = 'Nama promo harus terdiri dari 2 hingga 80 karakter.';
  }

  if (discountType === 'percent') {
    if (!Number.isFinite(discountValue) || discountValue < 1 || discountValue > 90) {
      errors.discountValue = 'Persentase diskon harus antara 1% hingga 90%.';
    }
    if (
      !Number.isFinite(maxDiscountAmount) ||
      maxDiscountAmount < 0 ||
      maxDiscountAmount > 100_000_000
    ) {
      errors.maxDiscountAmount = 'Batas maksimal diskon antara Rp 0 hingga Rp 100.000.000.';
    }
  } else {
    if (
      !Number.isFinite(discountValue) ||
      discountValue < 1000 ||
      discountValue > 100_000_000
    ) {
      errors.discountValue = 'Potongan nominal harus antara Rp 1.000 hingga Rp 100.000.000.';
    }
  }

  if (!Number.isFinite(minOrderAmount) || minOrderAmount < 0 || minOrderAmount > 500_000_000) {
    errors.minOrderAmount = 'Minimal transaksi harus antara Rp 0 hingga Rp 500.000.000.';
  }

  if (!Number.isFinite(usageLimit) || usageLimit < 0 || usageLimit > 10_000) {
    errors.usageLimit = 'Batas pemakaian harus antara 0 (tak terbatas) hingga 10.000.';
  }

  if (validFrom && !isValidIsoDate(validFrom)) {
    errors.validFrom = 'Format tanggal mulai tidak valid (YYYY-MM-DD).';
  }
  if (validUntil && !isValidIsoDate(validUntil)) {
    errors.validUntil = 'Format tanggal berakhir tidak valid (YYYY-MM-DD).';
  }
  if (validFrom && validUntil && isValidIsoDate(validFrom) && isValidIsoDate(validUntil) && validUntil < validFrom) {
    errors.validUntil = 'Tanggal berakhir tidak boleh sebelum tanggal mulai.';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  const prevExisting = existing.find((c) => c.code === code);
  const coupon: CouponCode = {
    id: code,
    code,
    title,
    discountType,
    discountValue,
    ...(discountType === 'percent' && maxDiscountAmount > 0
      ? { maxDiscountAmount }
      : {}),
    minOrderAmount,
    usageLimit,
    usedCount: isEdit && prevExisting ? prevExisting.usedCount : 0,
    ...(validFrom ? { validFrom } : {}),
    ...(validUntil ? { validUntil } : {}),
    isActive: Boolean(values.isActive),
    ...(notes ? { notes } : {}),
  };

  return { valid: true, coupon, errors };
}

export function validateStoreSettings(input: Partial<StoreSettings>): {
  valid: boolean;
  settings?: StoreSettings;
  errors: Record<string, string>;
} {
  const errors: Record<string, string> = {};
  const houseName = (input.houseName ?? '').trim();
  const address = (input.address ?? '').trim();
  const operatingHours = (input.operatingHours ?? '').trim();
  const supportEmail = (input.supportEmail ?? '').trim();
  const rawWhatsapp = typeof input.whatsappNumber === 'string' ? input.whatsappNumber.trim() : '';
  const whatsappNumber = rawWhatsapp ? normalizeWhatsAppNumber(rawWhatsapp) : '';
  const holdDurationMinutes = Math.round(Number(input.holdDurationMinutes ?? 10));
  const maxRentalDays = Math.round(Number(input.maxRentalDays ?? 60));
  const coiNotice = (input.coiNotice ?? '').trim();

  if (houseName.length < 2 || houseName.length > 80) {
    errors.houseName = 'Nama rumah sewa harus 2–80 karakter.';
  }
  if (address.length < 2 || address.length > 160) {
    errors.address = 'Alamat studio harus 2–160 karakter.';
  }
  if (operatingHours.length < 2 || operatingHours.length > 120) {
    errors.operatingHours = 'Jam operasional harus 2–120 karakter.';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail) || supportEmail.length > 160) {
    errors.supportEmail = 'Masukkan email dukungan yang valid.';
  }
  if (!isValidWhatsAppInput(rawWhatsapp)) {
    errors.whatsappNumber =
      'Nomor WhatsApp tidak valid (gunakan 10–15 digit, cth. 0812-3456-7890 atau +6281234567890).';
  }
  if (!Number.isFinite(holdDurationMinutes) || holdDurationMinutes < 5 || holdDurationMinutes > 60) {
    errors.holdDurationMinutes = 'Durasi hold harus antara 5 hingga 60 menit.';
  }
  if (!Number.isFinite(maxRentalDays) || maxRentalDays < 1 || maxRentalDays > 90) {
    errors.maxRentalDays = 'Maksimal hari sewa harus antara 1 hingga 90 hari.';
  }
  if (coiNotice.length < 2 || coiNotice.length > 300) {
    errors.coiNotice = 'Catatan persyaratan COI harus 2–300 karakter.';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    settings: {
      id: 'store_config',
      houseName,
      address,
      operatingHours,
      supportEmail,
      whatsappNumber,
      holdDurationMinutes,
      maxRentalDays,
      coiNotice,
    },
    errors,
  };
}
