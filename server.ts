import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  QRIS_MAX_AMOUNT_IDR,
  buildMidtransChargePayload,
  detectMidtransKeyMistake,
  extractMidtransErrorMessage,
  extractPaymentInstructions,
  getMidtransBaseUrl,
  isValidEmailAddress,
  isValidOrderId,
  mapMidtransTransactionStatus,
  normalizeMidtransServerKey,
  resolveMidtransGatewayMode,
  sanitizeHeaderValue,
  verifyMidtransWebhookSignature,
  type MidtransExtractedInstructions,
  type MidtransPaymentType,
} from './src/utils/midtrans.ts';
import {
  SEED_COUPONS,
  computeCouponDiscount,
  isValidCouponCodeString,
  normalizeCouponCode,
} from './src/utils/coupons.ts';
import { verifyDeliveryQuoteServer, verifyReturnQuoteServer } from './src/utils/delivery.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

interface CachedPaymentRecord {
  payment: MidtransExtractedInstructions;
  updatedAtIso: string;
}

const MAX_PAYMENT_CACHE = 500;
const OUTBOUND_FETCH_TIMEOUT_MS = 15_000;
const paymentCache = new Map<string, CachedPaymentRecord>();

interface FirebaseClientRuntimeConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

function loadFirebaseRuntimeConfig(): FirebaseClientRuntimeConfig | null {
  try {
    const configPath = path.join(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Record<string, unknown>;
    const projectId = typeof raw.projectId === 'string' ? raw.projectId.trim() : '';
    const firestoreDatabaseId =
      typeof raw.firestoreDatabaseId === 'string' && raw.firestoreDatabaseId.trim()
        ? raw.firestoreDatabaseId.trim()
        : '(default)';
    if (!projectId) return null;
    return { projectId, firestoreDatabaseId };
  } catch {
    return null;
  }
}

const firebaseRuntimeConfig = loadFirebaseRuntimeConfig();

const rateLimitStore = new Map<string, number[]>();
const MAX_RATE_LIMIT_KEYS = 2000;

function getClientIp(req: Request): string {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  return String(ip).slice(0, 64);
}

function enforceRateLimit(
  req: Request,
  res: Response,
  bucket: string,
  maxRequests: number,
  windowMs: number,
): boolean {
  const now = Date.now();
  const key = `${bucket}:${getClientIp(req)}`;
  if (!rateLimitStore.has(key) && rateLimitStore.size >= MAX_RATE_LIMIT_KEYS) {
    const oldestKey = rateLimitStore.keys().next().value;
    if (oldestKey) rateLimitStore.delete(oldestKey);
  }
  const existing = rateLimitStore.get(key) ?? [];
  const recent = existing.filter((ts) => now - ts < windowMs);
  if (recent.length >= maxRequests) {
    rateLimitStore.set(key, recent);
    res.status(429).json({
      error: 'Terlalu banyak permintaan. Silakan tunggu sejenak sebelum mencoba lagi.',
    });
    return false;
  }
  recent.push(now);
  rateLimitStore.set(key, recent);
  return true;
}

async function verifyCloudEquipmentRate(
  equipmentId: string,
  submittedRate: number,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!firebaseRuntimeConfig) return { ok: true };
  const safeId = encodeURIComponent(equipmentId);
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseRuntimeConfig.projectId)}/databases/${encodeURIComponent(firebaseRuntimeConfig.firestoreDatabaseId)}/documents/equipment/${safeId}`;
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4_000),
    });
    if (!response.ok) {
      // Unseeded local preview catalog or transient lookup failure preserves local mode
      return { ok: true };
    }
    const doc = (await response.json()) as {
      fields?: {
        isActive?: { booleanValue?: boolean };
        dailyRate?: { integerValue?: string; doubleValue?: number };
      };
    };
    if (!doc.fields) return { ok: true };
    if (doc.fields.isActive?.booleanValue === false) {
      return { ok: false, reason: `Peralatan "${equipmentId}" sedang dinonaktifkan.` };
    }
    const rawCloudRate =
      doc.fields.dailyRate?.doubleValue ??
      (doc.fields.dailyRate?.integerValue !== undefined
        ? Number(doc.fields.dailyRate.integerValue)
        : NaN);
    if (Number.isFinite(rawCloudRate) && rawCloudRate > 0) {
      if (Math.round(rawCloudRate) !== Math.round(submittedRate)) {
        return {
          ok: false,
          reason: `Tarif harian yang dikirimkan untuk "${equipmentId}" tidak sesuai dengan harga katalog aktif.`,
        };
      }
    }
    return { ok: true };
  } catch {
    return { ok: true };
  }
}

function readFirestoreNumber(field?: { integerValue?: string; doubleValue?: number }): number {
  if (!field) return 0;
  if (typeof field.doubleValue === 'number' && Number.isFinite(field.doubleValue)) {
    return field.doubleValue;
  }
  if (field.integerValue !== undefined) {
    const parsed = Number(field.integerValue);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

async function verifyCouponDiscountServer(
  rawCouponCode: unknown,
  submittedDiscountAmount: number,
  expectedSubtotal: number,
): Promise<{ ok: true; verifiedDiscount: number } | { ok: false; reason: string }> {
  const normalized =
    typeof rawCouponCode === 'string' ? normalizeCouponCode(rawCouponCode) : '';
  if (!normalized) {
    if (submittedDiscountAmount > 0) {
      return { ok: false, reason: 'Potongan harga memerlukan kode promo yang valid.' };
    }
    return { ok: true, verifiedDiscount: 0 };
  }

  if (!isValidCouponCodeString(normalized)) {
    return { ok: false, reason: 'Format kode promo tidak valid.' };
  }

  if (firebaseRuntimeConfig) {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseRuntimeConfig.projectId)}/databases/${encodeURIComponent(firebaseRuntimeConfig.firestoreDatabaseId)}/documents/coupons/${encodeURIComponent(normalized)}`;
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(4_000),
      });
      if (response.ok) {
        const doc = (await response.json()) as {
          fields?: {
            isActive?: { booleanValue?: boolean };
            discountType?: { stringValue?: string };
            discountValue?: { integerValue?: string; doubleValue?: number };
            maxDiscountAmount?: { integerValue?: string; doubleValue?: number };
            minOrderAmount?: { integerValue?: string; doubleValue?: number };
            usageLimit?: { integerValue?: string; doubleValue?: number };
            usedCount?: { integerValue?: string; doubleValue?: number };
          };
        };
        if (doc.fields) {
          if (doc.fields.isActive?.booleanValue !== true) {
            return { ok: false, reason: `Kode promo "${normalized}" tidak aktif.` };
          }
          const usageLimit = Math.round(readFirestoreNumber(doc.fields.usageLimit));
          const usedCount = Math.round(readFirestoreNumber(doc.fields.usedCount));
          if (usageLimit > 0 && usedCount >= usageLimit) {
            return { ok: false, reason: `Kuota kode promo "${normalized}" sudah habis.` };
          }
          const expectedDiscount = computeCouponDiscount(
            {
              discountType:
                doc.fields.discountType?.stringValue === 'fixed' ? 'fixed' : 'percent',
              discountValue: readFirestoreNumber(doc.fields.discountValue),
              maxDiscountAmount: readFirestoreNumber(doc.fields.maxDiscountAmount),
              minOrderAmount: readFirestoreNumber(doc.fields.minOrderAmount),
            },
            expectedSubtotal,
          );
          if (expectedDiscount <= 0 || expectedDiscount !== submittedDiscountAmount) {
            return {
              ok: false,
              reason: `Nominal diskon untuk kode promo "${normalized}" tidak sesuai.`,
            };
          }
          return { ok: true, verifiedDiscount: expectedDiscount };
        }
      }
    } catch {
      // Fall through to seed/local validation when Firestore REST lookup is unavailable
    }
  }

  const seedCoupon = SEED_COUPONS.find((c) => c.code === normalized);
  if (seedCoupon) {
    const expectedDiscount = computeCouponDiscount(seedCoupon, expectedSubtotal);
    if (expectedDiscount <= 0 || expectedDiscount !== submittedDiscountAmount) {
      return {
        ok: false,
        reason: `Nominal diskon untuk kode promo "${normalized}" tidak sesuai.`,
      };
    }
    return { ok: true, verifiedDiscount: expectedDiscount };
  }

  // Local admin-created coupon in preview mode: still strictly bound discount below subtotal
  if (
    !Number.isFinite(submittedDiscountAmount) ||
    submittedDiscountAmount < 0 ||
    submittedDiscountAmount >= expectedSubtotal
  ) {
    return { ok: false, reason: 'Nominal diskon promo tidak valid.' };
  }
  return { ok: true, verifiedDiscount: submittedDiscountAmount };
}

function setCachedPayment(orderId: string, payment: MidtransExtractedInstructions): void {
  if (paymentCache.size >= MAX_PAYMENT_CACHE && !paymentCache.has(orderId)) {
    const oldestKey = paymentCache.keys().next().value;
    if (oldestKey) {
      paymentCache.delete(oldestKey);
    }
  }
  paymentCache.set(orderId, {
    payment,
    updatedAtIso: new Date().toISOString(),
  });
}

function getMidtransServerKey(): string {
  return normalizeMidtransServerKey(process.env.MIDTRANS_SERVER_KEY);
}

function getMidtransGatewayConfig(): {
  serverKey: string;
  isProduction: boolean;
  mode: 'sandbox' | 'production';
} {
  const serverKey = getMidtransServerKey();
  const resolved = resolveMidtransGatewayMode(
    serverKey,
    process.env.MIDTRANS_IS_PRODUCTION,
  );
  return { serverKey, ...resolved };
}

function buildMidtransAuthHeader(serverKey: string): string {
  return `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`;
}

async function startServer(): Promise<void> {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/payments/config', (_req: Request, res: Response) => {
    const { serverKey, mode } = getMidtransGatewayConfig();
    res.json({
      provider: 'midtrans',
      mode,
      configured: serverKey.length > 0,
      supportedBanks: ['bca'],
      supportedMethods: ['bank_transfer', 'qris'],
    });
  });

  app.post('/api/payments/create', async (req: Request, res: Response) => {
    if (!enforceRateLimit(req, res, 'payments_create', 20, 10 * 60_000)) {
      return;
    }

    const { serverKey, isProduction, mode } = getMidtransGatewayConfig();
    if (!serverKey) {
      res.status(503).json({
        configured: false,
        mode,
        error:
          'MIDTRANS_SERVER_KEY belum diatur di AI Studio Secrets. Hold pemesanan aktif secara lokal; tambahkan Midtrans Server Key untuk membuat kode BCA VA dan QRIS langsung.',
      });
      return;
    }

    const keyMistake = detectMidtransKeyMistake(serverKey);
    if (keyMistake) {
      res.status(400).json({
        configured: true,
        mode,
        error: keyMistake,
      });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const orderId = body?.orderId;
    const paymentMethod = body?.paymentMethod;
    const grossAmount = Math.round(Number(body?.grossAmount));
    const customerName = sanitizeHeaderValue(
      typeof body?.customerName === 'string' ? body.customerName : '',
    ).slice(0, 100);
    const customerEmail =
      typeof body?.customerEmail === 'string' ? body.customerEmail.trim() : '';
    const productionTitle = sanitizeHeaderValue(
      typeof body?.productionTitle === 'string' ? body.productionTitle : 'Paket AM Rental',
    ).slice(0, 120);
    const rawBillableDays = Number(body?.billableDays ?? 1);
    const billableDays = Math.round(rawBillableDays);

    if (!isValidOrderId(orderId)) {
      res.status(400).json({ configured: true, error: 'Format orderId tidak valid.' });
      return;
    }

    const existingCached = paymentCache.get(orderId)?.payment;
    if (existingCached) {
      const expiresMs = existingCached.expiresAtIso ? Date.parse(existingCached.expiresAtIso) : NaN;
      const isPendingActive =
        existingCached.paymentStatus === 'pending' &&
        (!Number.isFinite(expiresMs) || Date.now() < expiresMs);
      if (existingCached.paymentStatus === 'paid' || isPendingActive) {
        res.status(409).json({
          configured: true,
          mode,
          error: 'Transaksi pembayaran untuk orderId ini sudah ada.',
        });
        return;
      }
    }

    if (paymentMethod !== 'bank_transfer' && paymentMethod !== 'qris') {
      res.status(400).json({
        configured: true,
        error: 'Hanya bank_transfer (BCA VA) dan qris yang didukung melalui Midtrans Core API.',
      });
      return;
    }

    if (!Number.isFinite(rawBillableDays) || billableDays < 1 || billableDays > 60) {
      res.status(400).json({
        configured: true,
        mode,
        error: 'Jumlah hari sewa harus antara 1 hingga 60.',
      });
      return;
    }

    if (!Number.isFinite(grossAmount) || grossAmount <= 0 || grossAmount > 10_000_000_000) {
      res.status(400).json({
        configured: true,
        mode,
        error: 'grossAmount harus berupa bilangan bulat IDR positif.',
      });
      return;
    }

    if (paymentMethod === 'qris' && grossAmount > QRIS_MAX_AMOUNT_IDR) {
      res.status(400).json({
        configured: true,
        mode,
        error:
          'Pembayaran QRIS dibatasi maksimal Rp 10.000.000 per transaksi oleh Bank Indonesia. Silakan gunakan Transfer Bank (BCA VA) untuk pesanan di atas Rp 10.000.000.',
      });
      return;
    }

    if (customerName.length < 2 || !isValidEmailAddress(customerEmail)) {
      res.status(400).json({
        configured: true,
        mode,
        error: 'Nama pelanggan dan email yang valid wajib diisi.',
      });
      return;
    }

    if (productionTitle.length < 2) {
      res.status(400).json({
        configured: true,
        mode,
        error: 'Judul produksi minimal 2 karakter.',
      });
      return;
    }

    const rawItems = Array.isArray(body?.items) ? body.items : [];
    if (rawItems.length === 0 || rawItems.length > 20) {
      res.status(400).json({
        configured: true,
        mode,
        error: 'Diperlukan antara 1 hingga 20 item peralatan.',
      });
      return;
    }

    const items: Array<{ id: string; title: string; dailyRate: number; quantity: number }> = [];
    for (const entry of rawItems) {
      const rec = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
      const id = typeof rec.id === 'string' ? rec.id.trim() : '';
      const title = sanitizeHeaderValue(typeof rec.title === 'string' ? rec.title : 'Peralatan').slice(0, 50);
      const dailyRate = Math.round(Number(rec.dailyRate));
      const quantity = Math.round(Number(rec.quantity));
      if (
        !/^[a-zA-Z0-9_-]{2,128}$/.test(id) ||
        !Number.isFinite(dailyRate) ||
        dailyRate <= 0 ||
        dailyRate > 500_000_000 ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 50
      ) {
        res.status(400).json({
          configured: true,
          mode,
          error: 'Setiap item harus memiliki ID valid, tarif harian positif, dan jumlah antara 1 hingga 50.',
        });
        return;
      }
      items.push({ id, title: title || 'Peralatan', dailyRate, quantity });
    }

    const expectedSubtotal =
      items.reduce((sum, item) => sum + item.dailyRate * item.quantity, 0) * billableDays;
    const rawDiscountAmount = Math.round(Number(body?.discountAmount ?? 0));
    const couponCheck = await verifyCouponDiscountServer(
      body?.couponCode,
      Number.isFinite(rawDiscountAmount) ? Math.max(0, rawDiscountAmount) : 0,
      expectedSubtotal,
    );
    if (!couponCheck.ok) {
      res.status(400).json({
        configured: true,
        mode,
        error: couponCheck.reason,
      });
      return;
    }

    const deliveryCheck = verifyDeliveryQuoteServer({
      fulfillmentMethod: body?.fulfillmentMethod,
      deliveryFee: body?.deliveryFee,
      deliveryDistanceKm: body?.deliveryDistanceKm,
      deliveryLat: body?.deliveryLat,
      deliveryLng: body?.deliveryLng,
    });
    if (!deliveryCheck.ok) {
      res.status(400).json({
        configured: true,
        mode,
        error: deliveryCheck.reason,
      });
      return;
    }

    const returnCheck = verifyReturnQuoteServer({
      returnMethod: body?.returnMethod,
      returnFee: body?.returnFee,
      returnDistanceKm: body?.returnDistanceKm,
      returnLat: body?.returnLat,
      returnLng: body?.returnLng,
    });
    if (!returnCheck.ok) {
      res.status(400).json({
        configured: true,
        mode,
        error: returnCheck.reason,
      });
      return;
    }

    const expectedTotal =
      expectedSubtotal -
      couponCheck.verifiedDiscount +
      deliveryCheck.verifiedDeliveryFee +
      returnCheck.verifiedReturnFee;
    if (expectedTotal <= 0 || expectedTotal !== grossAmount) {
      res.status(400).json({
        configured: true,
        mode,
        error: 'Total nominal tidak sesuai dengan perhitungan harga item, promo, ongkos antar/jemput, dan hari sewa.',
      });
      return;
    }

    const catalogChecks = await Promise.all(
      items.map((item) => verifyCloudEquipmentRate(item.id, item.dailyRate)),
    );
    const failedCatalogCheck = catalogChecks.find((check) => !check.ok);
    if (failedCatalogCheck && !failedCatalogCheck.ok) {
      res.status(400).json({
        configured: true,
        mode,
        error: failedCatalogCheck.reason,
      });
      return;
    }

    let chargePayload: Record<string, unknown>;
    try {
      chargePayload = buildMidtransChargePayload({
        orderId,
        grossAmount,
        paymentMethod: paymentMethod as MidtransPaymentType,
        customerName,
        customerEmail,
        productionTitle,
        billableDays,
        items,
        expiryMinutes: 10,
      });
    } catch (err) {
      res.status(400).json({
        configured: true,
        mode,
        error: err instanceof Error ? err.message : 'Parameter transaksi tidak valid.',
      });
      return;
    }

    try {
      const response = await fetch(`${getMidtransBaseUrl(isProduction)}/v2/charge`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: buildMidtransAuthHeader(serverKey),
        },
        body: JSON.stringify(chargePayload),
        signal: AbortSignal.timeout(OUTBOUND_FETCH_TIMEOUT_MS),
      });

      const rawText = await response.text();
      let rawData: Record<string, unknown> = {};
      try {
        rawData = (rawText ? JSON.parse(rawText) : {}) as Record<string, unknown>;
      } catch {
        rawData = {};
      }
      const statusCodeNum = Number(rawData.status_code ?? response.status);

      if (!response.ok || statusCodeNum >= 400) {
        const errorMsg =
          Object.keys(rawData).length > 0
            ? extractMidtransErrorMessage(rawData, response.status)
            : rawText.trim()
              ? `Midtrans HTTP ${response.status}: ${rawText.trim().slice(0, 200)}`
              : `Midtrans menolak permintaan transaksi (HTTP ${response.status}).`;
        console.error('[midtrans/create] charge rejected', {
          mode,
          paymentMethod,
          httpStatus: response.status,
          midtransStatusCode: rawData.status_code,
          errorMsg,
        });
        res.status(response.status >= 400 ? response.status : 502).json({
          configured: true,
          mode,
          error: errorMsg,
        });
        return;
      }

      const extracted = extractPaymentInstructions(
        rawData,
        paymentMethod as MidtransPaymentType,
      );
      setCachedPayment(orderId, extracted);

      res.json({
        configured: true,
        mode,
        payment: extracted,
      });
    } catch {
      res.status(502).json({
        configured: true,
        mode,
        error: 'Tidak dapat menghubungi layanan pembayaran Midtrans saat ini.',
      });
    }
  });

  app.get('/api/payments/:orderId/status', async (req: Request, res: Response) => {
    if (!enforceRateLimit(req, res, 'payments_status', 120, 60_000)) {
      return;
    }

    const orderId = String(req.params.orderId ?? '');
    if (!isValidOrderId(orderId)) {
      res.status(400).json({ configured: true, error: 'Format orderId tidak valid.' });
      return;
    }

    const { serverKey, isProduction, mode } = getMidtransGatewayConfig();
    if (!serverKey) {
      res.status(503).json({
        configured: false,
        mode,
        error: 'MIDTRANS_SERVER_KEY belum dikonfigurasi.',
      });
      return;
    }

    const cached = paymentCache.get(orderId)?.payment;

    try {
      const response = await fetch(
        `${getMidtransBaseUrl(isProduction)}/v2/${encodeURIComponent(orderId)}/status`,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Authorization: buildMidtransAuthHeader(serverKey),
          },
          signal: AbortSignal.timeout(OUTBOUND_FETCH_TIMEOUT_MS),
        },
      );

      const rawText = await response.text();
      let rawData: Record<string, unknown> = {};
      try {
        rawData = (rawText ? JSON.parse(rawText) : {}) as Record<string, unknown>;
      } catch {
        rawData = {};
      }
      const statusCodeNum = Number(rawData.status_code ?? response.status);

      if (!response.ok || statusCodeNum >= 400) {
        if (cached) {
          res.json({ configured: true, mode, payment: cached });
          return;
        }
        res.status(statusCodeNum === 404 ? 404 : 502).json({
          configured: true,
          mode,
          error:
            Object.keys(rawData).length > 0
              ? extractMidtransErrorMessage(rawData, response.status)
              : 'Gagal mengambil status transaksi dari Midtrans.',
        });
        return;
      }

      const fresh = extractPaymentInstructions(
        rawData,
        cached?.paymentMethod ?? 'bank_transfer',
      );
      const merged: MidtransExtractedInstructions = {
        ...cached,
        ...fresh,
        vaBank: fresh.vaBank ?? cached?.vaBank,
        vaNumber: fresh.vaNumber ?? cached?.vaNumber,
        qrString: fresh.qrString ?? cached?.qrString,
        qrImageUrl: fresh.qrImageUrl ?? cached?.qrImageUrl,
        expiresAtIso: fresh.expiresAtIso ?? cached?.expiresAtIso,
      };
      setCachedPayment(orderId, merged);

      res.json({
        configured: true,
        mode,
        payment: merged,
      });
    } catch {
      if (cached) {
        res.json({ configured: true, mode, payment: cached });
        return;
      }
      res.status(502).json({
        configured: true,
        mode,
        error: 'Tidak dapat menghubungi layanan status Midtrans saat ini.',
      });
    }
  });

  app.post('/api/payments/webhook', (req: Request, res: Response) => {
    const serverKey = getMidtransServerKey();
    if (!serverKey) {
      res.status(503).json({
        configured: false,
        error: 'MIDTRANS_SERVER_KEY is not configured.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const orderId = typeof body.order_id === 'string' ? body.order_id : '';
    const statusCode =
      typeof body.status_code === 'string' || typeof body.status_code === 'number'
        ? String(body.status_code)
        : '';
    const grossAmount =
      typeof body.gross_amount === 'string' || typeof body.gross_amount === 'number'
        ? String(body.gross_amount)
        : '';
    const signatureKey = typeof body.signature_key === 'string' ? body.signature_key : '';

    if (!isValidOrderId(orderId) || !statusCode || !grossAmount || !signatureKey) {
      res.status(400).json({ error: 'Missing required Midtrans notification fields.' });
      return;
    }

    const isValidSig = verifyMidtransWebhookSignature({
      orderId,
      statusCode,
      grossAmount,
      serverKey,
      signatureKey,
    });

    if (!isValidSig) {
      res.status(401).json({ error: 'Invalid Midtrans webhook signature.' });
      return;
    }

    const existing = paymentCache.get(orderId)?.payment;
    if (
      existing &&
      existing.grossAmount > 0 &&
      Math.round(Number(grossAmount)) !== Math.round(existing.grossAmount)
    ) {
      res.status(400).json({ error: 'Webhook gross_amount mismatch.' });
      return;
    }

    const transactionStatus =
      typeof body.transaction_status === 'string' ? body.transaction_status : 'pending';
    const fraudStatus =
      typeof body.fraud_status === 'string' ? body.fraud_status : undefined;
    const mappedStatus = mapMidtransTransactionStatus(transactionStatus, fraudStatus);

    const extracted = extractPaymentInstructions(
      body,
      existing?.paymentMethod ?? 'bank_transfer',
    );
    setCachedPayment(orderId, {
      ...existing,
      ...extracted,
      paymentStatus: mappedStatus,
      vaBank: extracted.vaBank ?? existing?.vaBank,
      vaNumber: extracted.vaNumber ?? existing?.vaNumber,
      qrString: extracted.qrString ?? existing?.qrString,
      qrImageUrl: extracted.qrImageUrl ?? existing?.qrImageUrl,
      expiresAtIso: extracted.expiresAtIso ?? existing?.expiresAtIso,
    });

    res.status(200).json({
      ok: true,
      orderId,
      paymentStatus: mappedStatus,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server: httpServer },
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    const { mode } = getMidtransGatewayConfig();
    console.log(`AM Rental server listening on http://0.0.0.0:${PORT} (${mode})`);
  });
}

void startServer();
