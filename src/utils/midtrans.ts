import { createHash, timingSafeEqual } from 'node:crypto';

export type MidtransPaymentType = 'bank_transfer' | 'qris';

export type MidtransMappedStatus = 'pending' | 'paid' | 'expired' | 'failed';

export interface MidtransChargeInput {
  orderId: string;
  grossAmount: number;
  paymentMethod: MidtransPaymentType;
  customerName: string;
  customerEmail: string;
  productionTitle: string;
  billableDays: number;
  items: Array<{
    id: string;
    title: string;
    dailyRate: number;
    quantity: number;
  }>;
  expiryMinutes?: number;
}

export interface MidtransExtractedInstructions {
  orderId: string;
  transactionId: string;
  paymentMethod: MidtransPaymentType;
  paymentStatus: MidtransMappedStatus;
  grossAmount: number;
  vaBank?: string;
  vaNumber?: string;
  qrString?: string;
  qrImageUrl?: string;
  expiresAtIso?: string;
  rawTransactionStatus: string;
}

const SAFE_ORDER_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n\0]+/g, ' ').trim();
}

export function isValidEmailAddress(email: unknown): email is string {
  if (typeof email !== 'string') return false;
  if (/[\r\n\0]/.test(email)) return false;
  const trimmed = email.trim();
  return trimmed.length > 3 && trimmed.length <= 160 && EMAIL_RE.test(trimmed);
}

export function isValidOrderId(orderId: unknown): orderId is string {
  return typeof orderId === 'string' && SAFE_ORDER_ID_RE.test(orderId);
}

export function isSafeMidtransHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048 || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return false;
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getMidtransBaseUrl(isProduction: boolean): string {
  return isProduction
    ? 'https://api.midtrans.com'
    : 'https://api.sandbox.midtrans.com';
}

export const QRIS_MAX_AMOUNT_IDR = 10_000_000;

export function normalizeMidtransServerKey(raw?: string): string {
  return (raw ?? '').trim().replace(/^["']+|["']+$/g, '').trim();
}

export function resolveMidtransGatewayMode(
  serverKey: string,
  envIsProduction?: string,
): { isProduction: boolean; mode: 'sandbox' | 'production' } {
  const normalized = normalizeMidtransServerKey(serverKey);
  if (normalized.startsWith('SB-Mid-')) {
    return { isProduction: false, mode: 'sandbox' };
  }
  if (normalized.startsWith('Mid-')) {
    return { isProduction: true, mode: 'production' };
  }
  const isProduction = (envIsProduction ?? '').trim().toLowerCase() === 'true';
  return { isProduction, mode: isProduction ? 'production' : 'sandbox' };
}

export function detectMidtransKeyMistake(serverKey: string): string | null {
  const normalized = normalizeMidtransServerKey(serverKey);
  if (
    normalized.startsWith('SB-Mid-client-') ||
    normalized.startsWith('Mid-client-')
  ) {
    return 'MIDTRANS_SERVER_KEY tampaknya berupa Midtrans Client Key. Ganti di AI Studio Secrets dengan Midtrans Server Key Anda (diawali SB-Mid-server- atau Mid-server-).';
  }
  return null;
}

export function extractMidtransErrorMessage(
  raw: Record<string, unknown>,
  httpStatus?: number,
): string {
  const collected: string[] = [];

  const pushUnique = (msg: string) => {
    const clean = msg.trim();
    if (clean && !collected.includes(clean)) {
      collected.push(clean);
    }
  };

  if (Array.isArray(raw.validation_messages)) {
    for (const entry of raw.validation_messages) {
      if (typeof entry === 'string') pushUnique(entry);
    }
  }
  if (Array.isArray(raw.error_messages)) {
    for (const entry of raw.error_messages) {
      if (typeof entry === 'string') pushUnique(entry);
    }
  }
  if (typeof raw.status_message === 'string') {
    const statusMsg = raw.status_message.trim();
    if (
      statusMsg &&
      (collected.length === 0 ||
        !/^one or more parameters/i.test(statusMsg))
    ) {
      pushUnique(statusMsg);
    }
  }

  if (collected.length > 0) {
    return collected.join(' · ');
  }
  return httpStatus
    ? `Midtrans menolak permintaan transaksi (HTTP ${httpStatus}).`
    : 'Midtrans menolak permintaan transaksi.';
}

export function formatMidtransExpiryTimestamp(date: Date): string {
  // Midtrans expects "yyyy-MM-dd hh:mm:ss Z" — use Asia/Jakarta (+0700)
  const wibDate = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = wibDate.getUTCFullYear();
  const m = pad(wibDate.getUTCMonth() + 1);
  const d = pad(wibDate.getUTCDate());
  const hh = pad(wibDate.getUTCHours());
  const mm = pad(wibDate.getUTCMinutes());
  const ss = pad(wibDate.getUTCSeconds());
  return `${y}-${m}-${d} ${hh}:${mm}:${ss} +0700`;
}

export function buildMidtransChargePayload(
  input: MidtransChargeInput,
  now = new Date(),
): Record<string, unknown> {
  if (!isValidOrderId(input.orderId)) {
    throw new Error('Format ID pesanan tidak valid.');
  }
  const grossAmount = Math.round(input.grossAmount);
  if (!Number.isFinite(grossAmount) || grossAmount <= 0) {
    throw new Error('Jumlah total harus berupa bilangan bulat IDR positif.');
  }

  const expiryMinutes = Math.max(1, Math.min(60, Math.round(input.expiryMinutes ?? 10)));
  const cleanName = sanitizeHeaderValue(input.customerName);
  const nameParts = cleanName.split(/\s+/);
  const firstName = (nameParts[0] || 'Produser').slice(0, 50);
  const lastName = nameParts.slice(1).join(' ').slice(0, 50) || undefined;
  const safeTitle = sanitizeHeaderValue(input.productionTitle) || 'Paket AM Rental';

  const basePayload: Record<string, unknown> = {
    transaction_details: {
      order_id: input.orderId,
      gross_amount: grossAmount,
    },
    customer_details: {
      first_name: firstName,
      ...(lastName ? { last_name: lastName } : {}),
      email: input.customerEmail.trim().slice(0, 120),
    },
    item_details: [
      {
        id: input.orderId.slice(0, 48),
        price: grossAmount,
        quantity: 1,
        name: `${safeTitle} (${input.billableDays} hr)`.slice(0, 50),
      },
    ],
    custom_expiry: {
      order_time: formatMidtransExpiryTimestamp(now),
      expiry_duration: expiryMinutes,
      unit: 'minute',
    },
  };

  if (input.paymentMethod === 'bank_transfer') {
    return {
      ...basePayload,
      payment_type: 'bank_transfer',
      bank_transfer: {
        bank: 'bca',
      },
    };
  }

  return {
    ...basePayload,
    payment_type: 'qris',
    qris: {
      acquirer: 'gopay',
    },
  };
}

export function verifyMidtransWebhookSignature(params: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  serverKey: string;
  signatureKey: string;
}): boolean {
  const { orderId, statusCode, grossAmount, serverKey, signatureKey } = params;
  if (!orderId || !statusCode || !grossAmount || !serverKey || !signatureKey) {
    return false;
  }

  const expectedHex = createHash('sha512')
    .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), 'utf8');
  const providedBuf = Buffer.from(signatureKey.trim().toLowerCase(), 'utf8');

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

export function mapMidtransTransactionStatus(
  transactionStatus: string,
  fraudStatus?: string,
): MidtransMappedStatus {
  const normalized = transactionStatus.toLowerCase();
  if (normalized === 'settlement') return 'paid';
  if (normalized === 'capture') {
    return !fraudStatus || fraudStatus.toLowerCase() === 'accept' ? 'paid' : 'pending';
  }
  if (normalized === 'expire') return 'expired';
  if (normalized === 'cancel' || normalized === 'deny' || normalized === 'failure') {
    return 'failed';
  }
  return 'pending';
}

export function parseMidtransExpiryIso(expiryTime?: string): string | undefined {
  if (!expiryTime || typeof expiryTime !== 'string') return undefined;
  const trimmed = expiryTime.trim();
  // Midtrans returns "2026-12-08 20:15:00" in Asia/Jakarta (+07:00) if no offset is present
  const isoCandidate = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}+07:00`
    : trimmed;
  const ms = Date.parse(isoCandidate);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

export function extractPaymentInstructions(
  raw: Record<string, unknown>,
  fallbackMethod: MidtransPaymentType,
): MidtransExtractedInstructions {
  const orderId = String(raw.order_id ?? '');
  const transactionId = String(raw.transaction_id ?? '');
  const rawStatus = String(raw.transaction_status ?? 'pending');
  const fraudStatus =
    typeof raw.fraud_status === 'string' ? raw.fraud_status : undefined;
  const grossAmount = Math.round(Number(raw.gross_amount ?? 0));

  const vaNumbers = Array.isArray(raw.va_numbers)
    ? (raw.va_numbers as Array<{ bank?: unknown; va_number?: unknown }>)
    : [];
  const bcaEntry =
    vaNumbers.find((v) => String(v.bank ?? '').toLowerCase() === 'bca') ??
    vaNumbers[0];

  const actions = Array.isArray(raw.actions)
    ? (raw.actions as Array<{ name?: unknown; url?: unknown }>)
    : [];
  const qrAction = actions.find(
    (a) => String(a.name ?? '') === 'generate-qr-code',
  );

  const paymentTypeRaw = String(raw.payment_type ?? '');
  const resolvedMethod: MidtransPaymentType =
    paymentTypeRaw === 'qris'
      ? 'qris'
      : paymentTypeRaw === 'bank_transfer'
        ? 'bank_transfer'
        : fallbackMethod;

  return {
    orderId,
    transactionId,
    paymentMethod: resolvedMethod,
    paymentStatus: mapMidtransTransactionStatus(rawStatus, fraudStatus),
    grossAmount,
    vaBank: bcaEntry?.bank ? String(bcaEntry.bank).toUpperCase() : undefined,
    vaNumber: bcaEntry?.va_number ? String(bcaEntry.va_number) : undefined,
    qrString: typeof raw.qr_string === 'string' ? raw.qr_string : undefined,
    qrImageUrl:
      isSafeMidtransHttpsUrl(qrAction?.url) ? qrAction.url.trim() : undefined,
    expiresAtIso: parseMidtransExpiryIso(
      typeof raw.expiry_time === 'string' ? raw.expiry_time : undefined,
    ),
    rawTransactionStatus: rawStatus,
  };
}
