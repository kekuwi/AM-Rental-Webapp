import { randomUUID } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { put } from '@vercel/blob';
import {
  SEED_COUPONS,
  computeCouponDiscount,
  isValidCouponCodeString,
  normalizeCouponCode,
} from '../utils/coupons.ts';
import { verifyDeliveryQuoteServer, verifyReturnQuoteServer } from '../utils/delivery.ts';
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
} from '../utils/midtrans.ts';
import {
  requireAdmin,
  requireAuth,
  verifyFirebaseBearerToken,
  type AuthenticatedRequest,
} from './auth.ts';
import {
  getStorageStatus,
  isBlobConfigured,
  isDatabaseConfigured,
} from './config.ts';
import { ensureSchema, getPool, withTransaction } from './db.ts';
import {
  cancelBookingAtomic,
  createBookingAtomic,
  deleteCategory,
  deleteCoupon,
  deleteEquipment,
  getBookingOwnershipById,
  getBootstrapData,
  getCouponByCode,
  getEquipmentRateById,
  getPaymentRecord,
  hasAnyCoupons,
  reorderCategories,
  savePaymentRecord,
  seedCatalog,
  seedCoupons,
  setDefaultCategory,
  toggleEquipmentActive,
  updateBookingChecklistAtomic,
  updateBookingStatusAtomic,
  upsertCategory,
  upsertCoupon,
  upsertSettings,
  upsertEquipment,
} from './repository.ts';
import {
  ValidationError,
  detectImageMimeFromBuffer,
  isValidBookingStatus,
  isValidEntityId,
  validateChecklistPayload,
  validateCreateBookingPayload,
  validateSettingsPayload,
} from './validation.ts';

interface CachedPaymentRecord {
  payment: MidtransExtractedInstructions;
  updatedAtIso: string;
}

const MAX_PAYMENT_CACHE = 500;
const OUTBOUND_FETCH_TIMEOUT_MS = 15_000;
const paymentCache = new Map<string, CachedPaymentRecord>();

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

async function persistPayment(
  orderId: string,
  payment: MidtransExtractedInstructions,
  mode: 'sandbox' | 'production',
): Promise<void> {
  const normalized: MidtransExtractedInstructions = {
    ...payment,
    orderId: payment.orderId || orderId,
  };
  setCachedPayment(orderId, normalized);
  if (!isDatabaseConfigured()) return;
  try {
    await ensureSchema();
    await savePaymentRecord(getPool(), normalized, mode);
  } catch (err) {
    console.error('[payments] failed to persist record to Postgres', {
      orderId,
      message: err instanceof Error ? err.message : 'unknown error',
    });
  }
}

async function loadPayment(orderId: string): Promise<MidtransExtractedInstructions | undefined> {
  if (isDatabaseConfigured()) {
    try {
      await ensureSchema();
      const row = await getPaymentRecord(getPool(), orderId);
      if (row) {
        setCachedPayment(orderId, row);
        return row;
      }
    } catch {
      // Fall back to in-memory cache if transient DB read fails
    }
  }
  return paymentCache.get(orderId)?.payment;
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

async function verifyCatalogEquipmentRate(
  equipmentId: string,
  submittedRate: number,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!isDatabaseConfigured()) return { ok: true };
  try {
    await ensureSchema();
    const record = await getEquipmentRateById(getPool(), equipmentId);
    if (!record) return { ok: true };
    if (!record.isActive) {
      return { ok: false, reason: `Peralatan "${equipmentId}" sedang dinonaktifkan.` };
    }
    if (Number.isFinite(record.dailyRate) && record.dailyRate > 0) {
      if (Math.round(record.dailyRate) !== Math.round(submittedRate)) {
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

async function verifyCouponDiscountForPayment(
  rawCouponCode: unknown,
  submittedDiscountAmount: number,
  expectedSubtotal: number,
  isExistingCloudBooking: boolean,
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

  if (isDatabaseConfigured()) {
    try {
      await ensureSchema();
      const dbCoupon = await getCouponByCode(getPool(), normalized);
      if (dbCoupon) {
        if (!dbCoupon.isActive) {
          return { ok: false, reason: `Kode promo "${normalized}" tidak aktif.` };
        }
        // When booking was just created atomically, usedCount was already incremented
        if (
          !isExistingCloudBooking &&
          dbCoupon.usageLimit > 0 &&
          dbCoupon.usedCount >= dbCoupon.usageLimit
        ) {
          return { ok: false, reason: `Kuota kode promo "${normalized}" sudah habis.` };
        }
        const expectedDiscount = computeCouponDiscount(dbCoupon, expectedSubtotal);
        if (expectedDiscount <= 0 || expectedDiscount !== submittedDiscountAmount) {
          return {
            ok: false,
            reason: `Nominal diskon untuk kode promo "${normalized}" tidak sesuai.`,
          };
        }
        return { ok: true, verifiedDiscount: expectedDiscount };
      }
      if (isExistingCloudBooking || (await hasAnyCoupons(getPool()))) {
        return { ok: false, reason: `Kode promo "${normalized}" tidak ditemukan.` };
      }
    } catch {
      // Fall through to seed validation when DB is unreachable during local preview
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

  if (
    !Number.isFinite(submittedDiscountAmount) ||
    submittedDiscountAmount < 0 ||
    submittedDiscountAmount >= expectedSubtotal
  ) {
    return { ok: false, reason: 'Nominal diskon promo tidak valid.' };
  }
  return { ok: true, verifiedDiscount: submittedDiscountAmount };
}

function sendRouteError(res: Response, err: unknown, fallbackMessage: string): void {
  if (err instanceof ValidationError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  console.error('[api] unhandled error', {
    message: err instanceof Error ? err.message : 'unknown error',
  });
  res.status(500).json({ error: fallbackMessage });
}

function requireDatabaseConfigured(_req: Request, res: Response, next: NextFunction): void {
  if (!isDatabaseConfigured()) {
    res.status(503).json({
      configured: false,
      error:
        'Database PostgreSQL belum terhubung. Tambahkan POSTGRES_URL atau DATABASE_URL melalui Vercel Storage.',
    });
    return;
  }
  next();
}

export function createApiApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  const defaultJsonParser = express.json({ limit: '256kb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/api/admin/seed-catalog' || req.path === '/api/uploads/image') {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  // ---- Storage & Bootstrap ----
  app.get('/api/storage/status', (_req: Request, res: Response) => {
    res.json(getStorageStatus());
  });

  app.get('/api/bootstrap', async (req: Request, res: Response) => {
    if (!enforceRateLimit(req, res, 'bootstrap', 180, 60_000)) {
      return;
    }
    const storage = getStorageStatus();
    if (!storage.databaseConfigured) {
      res.json({ configured: false, storage });
      return;
    }
    try {
      await ensureSchema();
      const authHeader = req.header('authorization');
      const authUser = authHeader ? await verifyFirebaseBearerToken(authHeader) : null;
      const data = await getBootstrapData(getPool(), {
        user: authUser,
        isAdmin: Boolean(authUser?.isAdmin),
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        configured: true,
        storage,
        authValid: authHeader ? Boolean(authUser) : undefined,
        ...data,
      });
    } catch (err) {
      sendRouteError(res, err, 'Gagal memuat data katalog dari database cloud.');
    }
  });

  // ---- Bookings ----
  app.post(
    '/api/bookings',
    requireAuth,
    requireDatabaseConfigured,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!enforceRateLimit(req, res, 'bookings_create', 20, 10 * 60_000)) {
        return;
      }
      try {
        const validated = validateCreateBookingPayload(req.body);
        const booking = await withTransaction((client) =>
          createBookingAtomic(client, req.authUser!, validated),
        );
        res.status(201).json({ booking });
      } catch (err) {
        sendRouteError(res, err, 'Gagal membuat reservasi. Silakan coba lagi.');
      }
    },
  );

  app.post(
    '/api/bookings/:id/cancel',
    requireAuth,
    requireDatabaseConfigured,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!enforceRateLimit(req, res, 'bookings_cancel', 30, 10 * 60_000)) {
        return;
      }
      const bookingId = String(req.params.id ?? '');
      if (!isValidOrderId(bookingId)) {
        res.status(400).json({ error: 'ID pesanan tidak valid.' });
        return;
      }
      try {
        await withTransaction((client) =>
          cancelBookingAtomic(client, bookingId, req.authUser!),
        );
        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'Gagal membatalkan pesanan.');
      }
    },
  );

  // ---- Admin Routes ----
  app.post(
    '/api/admin/seed-catalog',
    requireAdmin,
    requireDatabaseConfigured,
    express.json({ limit: '2mb' }),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!enforceRateLimit(req, res, 'admin_seed', 15, 10 * 60_000)) {
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const categories = Array.isArray(body.categories) ? body.categories : null;
      const equipment = Array.isArray(body.equipment) ? body.equipment : null;
      if (!categories || !equipment) {
        res.status(400).json({ error: 'Daftar categories dan equipment wajib berupa array.' });
        return;
      }
      try {
        const result = await withTransaction((client) =>
          seedCatalog(client, categories, equipment),
        );
        res.json({ ok: true, ...result });
      } catch (err) {
        sendRouteError(res, err, 'Gagal menyinkronkan katalog ke database cloud.');
      }
    },
  );

  app.put(
    '/api/admin/equipment/:id',
    requireAdmin,
    requireDatabaseConfigured,
    async (req: AuthenticatedRequest, res: Response) => {
      const id = String(req.params.id ?? '');
      if (!isValidEntityId(id)) {
        res.status(400).json({ error: 'ID peralatan tidak valid.' });
        return;
      }
      try {
        const item = await withTransaction((client) => upsertEquipment(client, id, req.body));
        res.json({ item });
      } catch (err) {
        sendRouteError(res, err, 'Gagal menyimpan data peralatan.');
      }
    },
  );

  app.patch(
    '/api/admin/equipment/:id/active',
    requireAdmin,
    requireDatabaseConfigured,
    async (req: AuthenticatedRequest, res: Response) => {
      const id = String(req.params.id ?? '');
      if (!isValidEntityId(id)) {
        res.status(400).json({ error: 'ID peralatan tidak valid.' });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (typeof body.isActive !== 'boolean') {
        res.status(400).json({ error: 'Nilai isActive harus berupa boolean.' });
        return;
      }
      try {
        await ensureSchema();
        await toggleEquipmentActive(getPool(), id, body.isActive);
        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'Gagal mengubah status aktif peralatan.');
      }
    },
  );

  app.delete(
    '/api/admin/equipment/:id',
    requireAdmin,
    requireDatabaseConfigured,
    async (req: AuthenticatedRequest, res: Response) => {
      const id = String(req.params.id ?? '');
      if (!isValidEntityId(id)) {
        res.status(400).json({ error: 'ID peralatan tidak valid.' });
        return;
      }
      try {
        await withTransaction((client) => deleteEquipment(client, id));
        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'Gagal menghapus peralatan.');
      }
    },
  );

  app.put(
    '/api/admin/categories/:id',
    requireAdmin,
    requireDatabaseConfigured,
    async (req: AuthenticatedRequest, res: Response) => {
      const id = String(req.params.id ?? '').toLowerCase();
      try {
        const category = await withTransaction((client) => upsertCategory(client, id, req.body));
        res.json({ category });
      } catch (err) {
        sendRouteError(res, err, 'Gagal menyimpan kategori.');
      }
    },
  );

  app.delete(
    '/api/admin/categories/:id',
    requireAdmin,
    requireDatabaseConfigured,
    async (req: AuthenticatedRequest, res: Response) => {
      const id = String(req.params.id ?? '').toLowerCase();
      if (!/^[a-z0-9_-]{2,40}$/.test(id)) {
        res.status(400).json({ error: 'ID kategori tidak valid.' });
        return;
      }
      try {
        await withTransaction((client) => deleteCategory(client, id));
        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'Gagal menghapus kategori.');
      }
    },
  );

  app.post(
    '/api/admin/categories/default',
    requireAdmin,
    requireDatabaseConfigured,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const categoryId = typeof body.categoryId === 'string' ? body.categoryId.trim().toLowerCase() : '';
      if (!/^[a-z0-9_-]{2,40}$/.test(categoryId)) {
        res.status(400).json({ error: 'ID kategori tidak valid.' });
        return;
      }
      try {
        await withTransaction((client) => setDefaultCategory(client, categoryId));
        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'Gagal memperbarui kategori default.');
      }
    },
  );

  app.post(
    '/api/admin/categories/reorder',
    requireAdmin,
    requireDatabaseConfigured,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const categories = Array.isArray(body.categories) ? body.categories : null;
      if (!categories) {
        res.status(400).json({ error: 'Daftar categories wajib berupa array.' });
        return;
      }
      try {
        await withTransaction((client) => reorderCategories(client, categories));
        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'Gagal mengatur ulang urutan kategori.');
      }
    },
  );

  app.post(
    '/api/admin/seed-coupons',
    requireAdmin,
    requireDatabaseConfigured,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const coupons = Array.isArray(body.coupons) ? body.coupons : null;
      if (!coupons) {
        res.status(400).json({ error: 'Daftar coupons wajib berupa array.' });
        return;
      }
      try {
        const count = await withTransaction((client) => seedCoupons(client, coupons));
        res.json({ ok: true, count });
      } catch (err) {
        sendRouteError(res, err, 'Gagal menyinkronkan kupon promo.');
      }
    },
  );

  app.put(
    '/api/admin/coupons/:id',
    requireAdmin,
    requireDatabaseConfigured,
    async (req: AuthenticatedRequest, res: Response) => {
      const id = String(req.params.id ?? '');
      try {
        const coupon = await withTransaction((client) => upsertCoupon(client, id, req.body));
        res.json({ coupon });
      } catch (err) {
        sendRouteError(res, err, 'Gagal menyimpan kode promo.');
      }
    },
  );

  app.delete(
    '/api/admin/coupons/:id',
    requireAdmin,
    requireDatabaseConfigured,
    async (req: AuthenticatedRequest, res: Response) => {
      const id = String(req.params.id ?? '');
      try {
        await ensureSchema();
        await deleteCoupon(getPool(), id);
        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'Gagal menghapus kode promo.');
      }
    },
  );

  app.put(
    '/api/admin/settings',
    requireAdmin,
    requireDatabaseConfigured,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const validated = validateSettingsPayload(req.body);
        await ensureSchema();
        const settings = await upsertSettings(getPool(), validated);
        res.json({ settings });
      } catch (err) {
        sendRouteError(res, err, 'Gagal menyimpan pengaturan toko.');
      }
    },
  );

  app.patch(
    '/api/admin/bookings/:id/status',
    requireAdmin,
    requireDatabaseConfigured,
    async (req: AuthenticatedRequest, res: Response) => {
      const bookingId = String(req.params.id ?? '');
      if (!isValidOrderId(bookingId)) {
        res.status(400).json({ error: 'ID pesanan tidak valid.' });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (!isValidBookingStatus(body.status)) {
        res.status(400).json({ error: 'Status pesanan tidak valid.' });
        return;
      }
      try {
        await withTransaction((client) =>
          updateBookingStatusAtomic(client, bookingId, body.status as 'confirmed' | 'checked_out' | 'returned' | 'cancelled'),
        );
        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'Gagal memperbarui status pesanan.');
      }
    },
  );

  app.patch(
    '/api/admin/bookings/:id/checklist',
    requireAdmin,
    requireDatabaseConfigured,
    async (req: AuthenticatedRequest, res: Response) => {
      const bookingId = String(req.params.id ?? '');
      if (!isValidOrderId(bookingId)) {
        res.status(400).json({ error: 'ID pesanan tidak valid.' });
        return;
      }
      try {
        const { phase, checklist } = validateChecklistPayload(req.body);
        const result = await withTransaction((client) =>
          updateBookingChecklistAtomic(
            client,
            bookingId,
            phase,
            checklist,
            req.authUser!.email,
          ),
        );
        res.json({ ok: true, ...result });
      } catch (err) {
        sendRouteError(res, err, 'Gagal menyimpan daftar periksa pesanan.');
      }
    },
  );

  // ---- Vercel Blob Image Upload ----
  app.post(
    '/api/uploads/image',
    requireAdmin,
    express.raw({
      type: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
      limit: '4mb',
    }),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!enforceRateLimit(req, res, 'uploads_image', 40, 10 * 60_000)) {
        return;
      }
      if (!isBlobConfigured()) {
        res.status(503).json({
          configured: false,
          error: 'Vercel Blob (BLOB_READ_WRITE_TOKEN) belum dikonfigurasi.',
        });
        return;
      }
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'Berkas gambar kosong atau tipe konten tidak didukung.' });
        return;
      }
      const detected = detectImageMimeFromBuffer(body);
      if (!detected) {
        res.status(400).json({
          error: 'Format gambar tidak valid. Gunakan berkas PNG, JPEG, WebP, atau GIF asli.',
        });
        return;
      }
      try {
        const blob = await put(`equipment/${randomUUID()}.${detected.ext}`, body, {
          access: 'public',
          addRandomSuffix: true,
          contentType: detected.mime,
        });
        res.status(201).json({
          url: blob.url,
          size: body.length,
          contentType: detected.mime,
        });
      } catch (err) {
        sendRouteError(res, err, 'Gagal mengunggah gambar ke Vercel Blob.');
      }
    },
  );

  // ---- Midtrans Payments ----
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
          'MIDTRANS_SERVER_KEY belum diatur di Environment Variables. Hold pemesanan aktif; tambahkan Midtrans Server Key untuk membuat kode BCA VA dan QRIS langsung.',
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

    let isExistingCloudBooking = false;
    if (isDatabaseConfigured()) {
      try {
        await ensureSchema();
        const existingBooking = await getBookingOwnershipById(getPool(), orderId);
        if (existingBooking) {
          isExistingCloudBooking = true;
          const authUser = await verifyFirebaseBearerToken(req.header('authorization'));
          if (!authUser || (authUser.uid !== existingBooking.userId && !authUser.isAdmin)) {
            res.status(403).json({
              configured: true,
              mode,
              error: 'Akses ditolak untuk pesanan ini.',
            });
            return;
          }
          if (Math.round(existingBooking.totalAmount) !== grossAmount) {
            res.status(400).json({
              configured: true,
              mode,
              error: 'Total nominal tidak sesuai dengan pesanan tersimpan.',
            });
            return;
          }
        }
      } catch (err) {
        sendRouteError(res, err, 'Gagal memverifikasi pesanan di database.');
        return;
      }
    }

    const existingCached = await loadPayment(orderId);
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
    const couponCheck = await verifyCouponDiscountForPayment(
      body?.couponCode,
      Number.isFinite(rawDiscountAmount) ? Math.max(0, rawDiscountAmount) : 0,
      expectedSubtotal,
      isExistingCloudBooking,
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
      items.map((item) => verifyCatalogEquipmentRate(item.id, item.dailyRate)),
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
      await persistPayment(orderId, extracted, mode);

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

    if (isDatabaseConfigured()) {
      try {
        await ensureSchema();
        const existingBooking = await getBookingOwnershipById(getPool(), orderId);
        if (existingBooking) {
          const authUser = await verifyFirebaseBearerToken(req.header('authorization'));
          if (!authUser || (authUser.uid !== existingBooking.userId && !authUser.isAdmin)) {
            res.status(403).json({
              configured: true,
              mode,
              error: 'Akses ditolak untuk status pembayaran pesanan ini.',
            });
            return;
          }
        }
      } catch {
        // Continue to cached/Midtrans check if transient ownership lookup fails
      }
    }

    const cached = await loadPayment(orderId);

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
        orderId: fresh.orderId || orderId,
        vaBank: fresh.vaBank ?? cached?.vaBank,
        vaNumber: fresh.vaNumber ?? cached?.vaNumber,
        qrString: fresh.qrString ?? cached?.qrString,
        qrImageUrl: fresh.qrImageUrl ?? cached?.qrImageUrl,
        expiresAtIso: fresh.expiresAtIso ?? cached?.expiresAtIso,
      };
      await persistPayment(orderId, merged, mode);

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

  app.post('/api/payments/webhook', async (req: Request, res: Response) => {
    const { serverKey, mode } = getMidtransGatewayConfig();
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

    const existing = await loadPayment(orderId);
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
    await persistPayment(
      orderId,
      {
        ...existing,
        ...extracted,
        orderId,
        paymentStatus: mappedStatus,
        vaBank: extracted.vaBank ?? existing?.vaBank,
        vaNumber: extracted.vaNumber ?? existing?.vaNumber,
        qrString: extracted.qrString ?? existing?.qrString,
        qrImageUrl: extracted.qrImageUrl ?? existing?.qrImageUrl,
        expiresAtIso: extracted.expiresAtIso ?? existing?.expiresAtIso,
      },
      mode,
    );

    res.status(200).json({
      ok: true,
      orderId,
      paymentStatus: mappedStatus,
    });
  });

  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith('/api/')) {
      next(err);
      return;
    }
    const errObj = err as { type?: string; status?: number } | null;
    if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
      res.status(413).json({ error: 'Ukuran data yang dikirim terlalu besar.' });
      return;
    }
    if (errObj?.type === 'entity.parse.failed' || errObj?.status === 400) {
      res.status(400).json({ error: 'Format JSON tidak valid.' });
      return;
    }
    sendRouteError(res, err, 'Terjadi kesalahan internal server.');
  });

  return app;
}
