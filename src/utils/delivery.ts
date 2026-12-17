import type {
  DeliveryHourlyWindow,
  FulfillmentMethod,
  LegacyPickupWindow,
  PickupWindow,
  ReturnHourlyWindow,
  ReturnMethod,
} from '../types/rental.ts';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export const STUDIO_ORIGIN: LatLngPoint & {
  name: string;
  address: string;
} = {
  lat: -6.185611,
  lng: 106.686827,
  name: 'AM Rental',
  address: 'Jl. Cemara Raya, Blok H, No.159, Cipondoh, Tangerang, Banten, 15148',
};

export const DELIVERY_BASE_FEE_IDR = 50_000;
export const DELIVERY_PER_KM_FEE_IDR = 3_000;
export const DELIVERY_MIN_FEE_IDR = 75_000;
export const MAX_DELIVERY_DISTANCE_KM = 150;

export const DELIVERY_HOURLY_WINDOWS: DeliveryHourlyWindow[] = [
  '05:00',
  '06:00',
  '07:00',
  '08:00',
  '09:00',
  '10:00',
  '11:00',
  '12:00',
  '13:00',
  '14:00',
  '15:00',
  '16:00',
  '17:00',
  '18:00',
  '19:00',
  '20:00',
  '21:00',
];

export const RETURN_HOURLY_WINDOWS: ReturnHourlyWindow[] = [
  '06:00',
  '07:00',
  '08:00',
  '09:00',
  '10:00',
  '11:00',
  '12:00',
  '13:00',
  '14:00',
  '15:00',
  '16:00',
  '17:00',
  '18:00',
  '19:00',
  '20:00',
  '21:00',
  '22:00',
  '23:00',
  '00:00',
];

const DELIVERY_HOURLY_SET = new Set<string>(DELIVERY_HOURLY_WINDOWS);
const RETURN_HOURLY_SET = new Set<string>([...RETURN_HOURLY_WINDOWS, '24:00']);

export const PICKUP_WINDOW_LABELS_PICKUP: Record<LegacyPickupWindow, string> = {
  morning_0800: '08:00 WIB — Prep Bay Pagi (Studio)',
  midday_1200: '12:00 WIB — Pengambilan Siang (Studio)',
  afternoon_1600: '16:00 WIB — Pengambilan Sore (Studio)',
};

export const PICKUP_WINDOW_LABELS_DELIVERY: Record<LegacyPickupWindow, string> = {
  morning_0800: '08:00 WIB — Slot Kirim Pagi (08:00–10:00)',
  midday_1200: '12:00 WIB — Slot Kirim Siang (12:00–14:00)',
  afternoon_1600: '16:00 WIB — Slot Kirim Sore (16:00–18:00)',
};

export const PICKUP_WINDOW_SHORT: Record<LegacyPickupWindow, string> = {
  morning_0800: '08:00 WIB',
  midday_1200: '12:00 WIB',
  afternoon_1600: '16:00 WIB',
};

export function isValidDeliveryTimeWindow(value: unknown): value is DeliveryHourlyWindow {
  return typeof value === 'string' && DELIVERY_HOURLY_SET.has(value);
}

export function isValidReturnTimeWindow(value: unknown): value is ReturnHourlyWindow {
  return typeof value === 'string' && RETURN_HOURLY_SET.has(value);
}

export function isValidPickupWindow(value: unknown): value is PickupWindow {
  return (
    isValidDeliveryTimeWindow(value) ||
    isValidReturnTimeWindow(value) ||
    value === 'morning_0800' ||
    value === 'midday_1200' ||
    value === 'afternoon_1600'
  );
}

export function isValidFulfillmentMethod(value: unknown): value is FulfillmentMethod {
  return value === 'pickup' || value === 'delivery';
}

export function normalizeFulfillmentMethod(value: unknown): FulfillmentMethod {
  return value === 'delivery' ? 'delivery' : 'pickup';
}

export function isValidReturnMethod(value: unknown): value is ReturnMethod {
  return value === 'drop_off' || value === 'pickup';
}

export function normalizeReturnMethod(value: unknown): ReturnMethod {
  return value === 'pickup' ? 'pickup' : 'drop_off';
}

export function formatFulfillmentMethodLabel(method?: FulfillmentMethod): string {
  return method === 'delivery' ? 'Antar ke Lokasi' : 'Ambil di Rental (Pick-up)';
}

export function formatFulfillmentShortLabel(method?: FulfillmentMethod): string {
  return method === 'delivery' ? 'Antar ke Lokasi' : 'Ambil di Rental';
}

export function formatReturnMethodLabel(method?: ReturnMethod): string {
  return method === 'pickup'
    ? 'Pick up ke lokasi'
    : 'Drop by Rental (Antar ke AM Rental)';
}

export function formatReturnShortLabel(method?: ReturnMethod): string {
  return method === 'pickup' ? 'Pick up ke lokasi' : 'Drop by Rental';
}

export function formatShortTimeWindow(window?: PickupWindow | null): string {
  if (!window) return '';
  if (isValidDeliveryTimeWindow(window) || isValidReturnTimeWindow(window)) {
    return `${window} WIB`;
  }
  return PICKUP_WINDOW_SHORT[window] ?? '';
}

function formatHourAmPm(hour: string): string {
  const hourNum = Number(hour.slice(0, 2));
  if (hourNum === 0 || hourNum === 24) return '12:00 AM';
  if (hourNum < 12) return `${hourNum}:00 AM`;
  if (hourNum === 12) return '12:00 PM';
  return `${hourNum - 12}:00 PM`;
}

export function formatPickupHourOptionLabel(hour: DeliveryHourlyWindow): string {
  return `${hour} WIB (${formatHourAmPm(hour)})`;
}

export function formatDeliveryHourOptionLabel(hour: DeliveryHourlyWindow): string {
  return `${hour} WIB (${formatHourAmPm(hour)})`;
}

export function formatReturnHourOptionLabel(hour: ReturnHourlyWindow): string {
  return `${hour} WIB (${formatHourAmPm(hour)})`;
}

export function formatTimeWindowLabel(
  window?: PickupWindow | null,
  method: FulfillmentMethod = 'pickup',
): string {
  if (!window) {
    return '';
  }
  if (isValidDeliveryTimeWindow(window) || isValidReturnTimeWindow(window)) {
    return method === 'delivery'
      ? `Pukul ${window} WIB (Antar ke Lokasi)`
      : `Pukul ${window} WIB (Ambil di Rental)`;
  }
  if (method === 'delivery') {
    return PICKUP_WINDOW_LABELS_DELIVERY[window] ?? '';
  }
  return PICKUP_WINDOW_LABELS_PICKUP[window] ?? '';
}

export function isValidCoordinate(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/**
 * Computes straight-line (Haversine) distance in kilometers between two coordinates,
 * rounded to 1 decimal place.
 */
export function computeHaversineKm(a: LatLngPoint, b: LatLngPoint): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  const km = R * c;
  return Math.round(km * 10) / 10;
}

/**
 * Calculates delivery or return pickup fee in IDR from distance in km:
 * Base Rp 50.000 + Rp 3.000/km (minimum Rp 75.000) rounded up to nearest Rp 1.000.
 */
export function calculateDeliveryFeeFromDistanceKm(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) {
    return DELIVERY_MIN_FEE_IDR;
  }
  const billableKm = Math.max(0, Math.round(distanceKm * 10) / 10);
  const raw = DELIVERY_BASE_FEE_IDR + billableKm * DELIVERY_PER_KM_FEE_IDR;
  const rounded = Math.ceil(raw / 1000) * 1000;
  return Math.max(DELIVERY_MIN_FEE_IDR, rounded);
}

export function formatDurationMinutesLabel(durationMinutes?: number | null): string {
  if (typeof durationMinutes !== 'number' || !Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    return '';
  }
  const mins = Math.max(1, Math.round(durationMinutes));
  if (mins < 60) return `±${mins} mnt`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `±${hours} j ${rem} mnt` : `±${hours} jam`;
}

function verifyLocationQuoteCommon(params: {
  lat: unknown;
  lng: unknown;
  distanceKm: unknown;
  fee: unknown;
  kindLabel: string;
}):
  | { ok: true; verifiedFee: number; verifiedDistanceKm: number }
  | { ok: false; reason: string } {
  const lat = Number(params.lat);
  const lng = Number(params.lng);
  if (!isValidCoordinate(lat, lng)) {
    return {
      ok: false,
      reason: `Koordinat peta yang valid wajib disertakan untuk ${params.kindLabel}.`,
    };
  }

  const geodesicKm = computeHaversineKm(STUDIO_ORIGIN, { lat, lng });
  const suppliedKm =
    params.distanceKm !== undefined && params.distanceKm !== null
      ? Math.round(Number(params.distanceKm) * 10) / 10
      : geodesicKm;

  if (!Number.isFinite(suppliedKm) || suppliedKm < 0 || suppliedKm > MAX_DELIVERY_DISTANCE_KM) {
    return {
      ok: false,
      reason: `Jarak ${params.kindLabel} melebihi batas maksimal layanan (${MAX_DELIVERY_DISTANCE_KM} km dari ${STUDIO_ORIGIN.name}).`,
    };
  }

  // Driving route distance cannot be meaningfully shorter than 0.85x straight-line distance
  // or absurdly inflated beyond 3.5x straight-line + 15km.
  const minExpectedKm = Math.max(0, Math.round(geodesicKm * 0.85 * 10) / 10);
  const maxExpectedKm = Math.min(
    MAX_DELIVERY_DISTANCE_KM,
    Math.round((geodesicKm * 3.5 + 15) * 10) / 10,
  );
  if (suppliedKm < minExpectedKm || suppliedKm > maxExpectedKm) {
    return {
      ok: false,
      reason: `Jarak rute ${params.kindLabel} tidak konsisten dengan koordinat peta.`,
    };
  }

  const expectedFee = calculateDeliveryFeeFromDistanceKm(suppliedKm);
  const suppliedFee = Math.round(Number(params.fee));
  if (!Number.isFinite(suppliedFee) || suppliedFee !== expectedFee) {
    return {
      ok: false,
      reason: `Nominal biaya ${params.kindLabel} tidak sesuai dengan tarif jarak AM Rental.`,
    };
  }

  return {
    ok: true,
    verifiedFee: expectedFee,
    verifiedDistanceKm: suppliedKm,
  };
}

export interface ServerDeliveryVerificationInput {
  fulfillmentMethod?: unknown;
  deliveryFee?: unknown;
  deliveryDistanceKm?: unknown;
  deliveryLat?: unknown;
  deliveryLng?: unknown;
}

export type ServerDeliveryVerificationResult =
  | {
      ok: true;
      fulfillmentMethod: FulfillmentMethod;
      verifiedDeliveryFee: number;
      verifiedDistanceKm: number;
    }
  | {
      ok: false;
      reason: string;
    };

/**
 * Server-side verification of delivery charges for Midtrans /api/payments/create.
 * Accepts either driving route distance (Routes API) or geodesic fallback distance,
 * bounding driving distance sensibly against straight-line distance from STUDIO_ORIGIN.
 */
export function verifyDeliveryQuoteServer(
  input: ServerDeliveryVerificationInput,
): ServerDeliveryVerificationResult {
  const method = input.fulfillmentMethod;
  if (method === undefined || method === null || method === 'pickup') {
    const rawFee = Number(input.deliveryFee ?? 0);
    if (Number.isFinite(rawFee) && rawFee !== 0) {
      return {
        ok: false,
        reason: 'Biaya pengiriman harus Rp 0 untuk metode Ambil di Rental.',
      };
    }
    return {
      ok: true,
      fulfillmentMethod: 'pickup',
      verifiedDeliveryFee: 0,
      verifiedDistanceKm: 0,
    };
  }

  if (method !== 'delivery') {
    return {
      ok: false,
      reason: 'Metode pengambilan atau pengiriman tidak valid.',
    };
  }

  const verified = verifyLocationQuoteCommon({
    lat: input.deliveryLat,
    lng: input.deliveryLng,
    distanceKm: input.deliveryDistanceKm,
    fee: input.deliveryFee,
    kindLabel: 'pengiriman',
  });
  if (!verified.ok) return verified;

  return {
    ok: true,
    fulfillmentMethod: 'delivery',
    verifiedDeliveryFee: verified.verifiedFee,
    verifiedDistanceKm: verified.verifiedDistanceKm,
  };
}

export interface ServerReturnVerificationInput {
  returnMethod?: unknown;
  returnFee?: unknown;
  returnDistanceKm?: unknown;
  returnLat?: unknown;
  returnLng?: unknown;
}

export type ServerReturnVerificationResult =
  | {
      ok: true;
      returnMethod: ReturnMethod;
      verifiedReturnFee: number;
      verifiedDistanceKm: number;
    }
  | {
      ok: false;
      reason: string;
    };

export function verifyReturnQuoteServer(
  input: ServerReturnVerificationInput,
): ServerReturnVerificationResult {
  const method = input.returnMethod;
  if (method === undefined || method === null || method === 'drop_off') {
    const rawFee = Number(input.returnFee ?? 0);
    if (Number.isFinite(rawFee) && rawFee !== 0) {
      return {
        ok: false,
        reason: 'Biaya penjemputan pengembalian harus Rp 0 untuk Drop by Rental.',
      };
    }
    return {
      ok: true,
      returnMethod: 'drop_off',
      verifiedReturnFee: 0,
      verifiedDistanceKm: 0,
    };
  }

  if (method !== 'pickup') {
    return {
      ok: false,
      reason: 'Metode pengembalian peralatan tidak valid.',
    };
  }

  const verified = verifyLocationQuoteCommon({
    lat: input.returnLat,
    lng: input.returnLng,
    distanceKm: input.returnDistanceKm,
    fee: input.returnFee,
    kindLabel: 'penjemputan pengembalian',
  });
  if (!verified.ok) return verified;

  return {
    ok: true,
    returnMethod: 'pickup',
    verifiedReturnFee: verified.verifiedFee,
    verifiedDistanceKm: verified.verifiedDistanceKm,
  };
}
