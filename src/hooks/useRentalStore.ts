import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  ADMIN_EMAIL,
  ADMIN_EMAILS,
  auth,
  googleProvider,
} from '../firebase/client';
import {
  DEFAULT_CATEGORIES,
  SEED_EQUIPMENT,
  buildSeedAvailabilityBlocks,
} from '../data/seedCatalog';
import type {
  AvailabilityBlock,
  BookingChecklistPhase,
  BookingPhaseChecklist,
  BookingRecord,
  BookingStatus,
  CategoryDef,
  CouponCode,
  EquipmentComponentItem,
  EquipmentItem,
  FulfillmentMethod,
  KitLineItem,
  PaymentMethod,
  PaymentStatus,
  PickupWindow,
  ReturnMethod,
  StoreSettings,
} from '../types/rental';
import {
  apiRequest,
  getAuthHeaders,
  uploadImageToBlob,
  type StorageConfig,
} from '../utils/apiClient';
import {
  addDaysIso,
  calculateKitPricingForDates,
  computeCatalogAvailabilityMap,
  eachDayInRange,
  expandKitItemsToComponentDemands,
  formatSelectedDatesLabel,
  getEffectiveTotalUnits,
  getPeakBookedUnitsForDates,
  getTodayLocalIso,
  isBlockActiveAt,
  isHoldExpired,
  isLinkedPackageSet,
  isValidIsoDate,
  isValidPaymentMethod,
  isValidPhoneNumber,
  normalizeSelectedDates,
  sanitizeBundleItems,
} from '../utils/availability';
import {
  canDeleteEquipment,
  getStockUnitLabel,
  isEquipmentRentable,
  isVerifiedHouseAdmin,
  normalizeEquipmentUnitType,
  resolveCloudCatalogState,
  sanitizeEquipmentComponents,
} from '../utils/catalogEditor';
import {
  resolveStatusFromChecklist,
  sanitizePhaseChecklist,
} from '../utils/bookingChecklist';
import {
  DEFAULT_STORE_SETTINGS,
  SEED_COUPONS,
  evaluateCouponForSubtotal,
  normalizeCouponCode,
  normalizeLegacyStoreSettings,
  removeCouponFromList,
  resolveCouponStoreState,
  upsertCouponInList,
} from '../utils/coupons';
import {
  isValidDeliveryTimeWindow,
  isValidReturnTimeWindow,
  verifyDeliveryQuoteServer,
  verifyReturnQuoteServer,
} from '../utils/delivery';
import { compressImageFileToDataUrl } from '../utils/imageInput';

const LOCAL_BOOKINGS_KEY = 'silverframe_local_bookings_v1';
const LOCAL_BLOCKS_KEY = 'silverframe_local_blocks_v1';
const LOCAL_EQUIPMENT_KEY = 'silverframe_local_equipment_idr_v1';
const LOCAL_CATEGORIES_KEY = 'silverframe_local_categories_v1';
const LOCAL_PAYMENT_META_KEY = 'silverframe_payment_meta_v1';
const LOCAL_COUPONS_KEY = 'silverframe_local_coupons_v1';
const LOCAL_SETTINGS_KEY = 'am_rental_local_settings_v2';
const LOCAL_EQUIPMENT_COMPONENTS_KEY = 'am_rental_equipment_components_v1';

const MAX_BLOB_UPLOAD_BYTES = 4 * 1024 * 1024;
const BOOTSTRAP_FOCUS_THROTTLE_MS = 5_000;
const BOOTSTRAP_POLL_INTERVAL_MS = 20_000;

interface StoredPaymentMeta {
  paymentStatus?: PaymentStatus;
  paymentGatewayMode?: 'sandbox' | 'production';
  vaBank?: string;
  vaNumber?: string;
  qrString?: string;
  qrImageUrl?: string;
  paymentExpiresAtIso?: string;
  paymentMessage?: string;
  subtotalAmount?: number;
  discountAmount?: number;
  couponCode?: string;
  contactPhone?: string;
  fulfillmentMethod?: FulfillmentMethod;
  pickupWindow?: PickupWindow;
  deliveryAddress?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  deliveryDistanceKm?: number;
  deliveryFee?: number;
  deliveryNotes?: string;
  returnMethod?: ReturnMethod;
  returnWindow?: PickupWindow;
  returnAddress?: string;
  returnLat?: number;
  returnLng?: number;
  returnDistanceKm?: number;
  returnFee?: number;
  returnNotes?: string;
  termsAccepted?: boolean;
}

interface BootstrapApiResponse {
  configured: boolean;
  storage: StorageConfig;
  authValid?: boolean;
  categories?: CategoryDef[];
  equipment?: EquipmentItem[];
  blocks?: AvailabilityBlock[];
  bookings?: BookingRecord[];
  coupons?: CouponCode[];
  settings?: StoreSettings | null;
}

const PAYMENT_STATUS_RANK: Record<PaymentStatus, number> = {
  pending: 1,
  expired: 2,
  failed: 2,
  paid: 3,
};

function pickAuthoritativePaymentStatus(
  serverStatus?: PaymentStatus,
  localStatus?: PaymentStatus,
): PaymentStatus | undefined {
  if (serverStatus && localStatus) {
    return PAYMENT_STATUS_RANK[serverStatus] >= PAYMENT_STATUS_RANK[localStatus]
      ? serverStatus
      : localStatus;
  }
  return serverStatus ?? localStatus;
}

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLocalJson<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

function generateId(prefix: string): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function useRentalStore() {
  const today = useMemo(() => getTodayLocalIso(), []);
  const [selectedDates, setSelectedDatesState] = useState<string[]>(() =>
    eachDayInRange(addDaysIso(today, 1), addDaysIso(today, 3)),
  );
  const startDate = selectedDates[0] ?? today;
  const endDate = selectedDates[selectedDates.length - 1] ?? startDate;

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [storageConfig, setStorageConfig] = useState<StorageConfig | null>(null);
  const [cloudEquipment, setCloudEquipment] = useState<EquipmentItem[]>([]);
  const [cloudCategories, setCloudCategories] = useState<CategoryDef[]>([]);
  const [cloudBlocks, setCloudBlocks] = useState<AvailabilityBlock[]>([]);
  const [cloudBookings, setCloudBookings] = useState<BookingRecord[]>([]);
  const [cloudCoupons, setCloudCoupons] = useState<CouponCode[]>([]);
  const [cloudSettings, setCloudSettings] = useState<StoreSettings | null>(null);
  const [cloudLoaded, setCloudLoaded] = useState(false);
  const [hasSeenCloudCatalog, setHasSeenCloudCatalog] = useState(false);

  const [localEquipment, setLocalEquipment] = useState<EquipmentItem[]>(() =>
    readLocalJson<EquipmentItem[]>(LOCAL_EQUIPMENT_KEY, SEED_EQUIPMENT),
  );
  const [localCategories, setLocalCategories] = useState<CategoryDef[]>(() =>
    readLocalJson<CategoryDef[]>(LOCAL_CATEGORIES_KEY, DEFAULT_CATEGORIES),
  );
  const [localBookings, setLocalBookings] = useState<BookingRecord[]>(() =>
    readLocalJson<BookingRecord[]>(LOCAL_BOOKINGS_KEY, []),
  );
  const [localBlocks, setLocalBlocks] = useState<AvailabilityBlock[]>(() =>
    readLocalJson<AvailabilityBlock[]>(LOCAL_BLOCKS_KEY, []),
  );
  const [localCoupons, setLocalCoupons] = useState<CouponCode[]>(() =>
    readLocalJson<CouponCode[]>(LOCAL_COUPONS_KEY, SEED_COUPONS),
  );
  const [localSettings, setLocalSettings] = useState<StoreSettings>(() =>
    normalizeLegacyStoreSettings(
      readLocalJson<StoreSettings>(LOCAL_SETTINGS_KEY, DEFAULT_STORE_SETTINGS),
    ),
  );
  const [localEquipmentComponents, setLocalEquipmentComponents] = useState<
    Record<string, EquipmentComponentItem[]>
  >(() =>
    readLocalJson<Record<string, EquipmentComponentItem[]>>(
      LOCAL_EQUIPMENT_COMPONENTS_KEY,
      {},
    ),
  );
  const [paymentMeta, setPaymentMeta] = useState<Record<string, StoredPaymentMeta>>(() =>
    readLocalJson<Record<string, StoredPaymentMeta>>(LOCAL_PAYMENT_META_KEY, {}),
  );
  const [paymentGatewayConfig, setPaymentGatewayConfig] = useState<{
    mode: 'sandbox' | 'production';
    configured: boolean;
  } | null>(null);

  const seedBlocks = useMemo(() => buildSeedAvailabilityBlocks(today), [today]);

  const [kitQuantities, setKitQuantities] = useState<Record<string, number>>({});
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSyncingCatalog, setIsSyncingCatalog] = useState(false);
  const [actionBanner, setActionBanner] = useState<string | null>(null);

  const bootstrapSeqRef = useRef(0);
  const lastBootstrapAtRef = useRef(0);
  const storageConfigRef = useRef<StorageConfig | null>(null);

  const applyStorageConfig = useCallback((next: StorageConfig) => {
    storageConfigRef.current = next;
    setStorageConfig(next);
  }, []);

  const isAdmin = isVerifiedHouseAdmin(user, ADMIN_EMAILS);
  const canEditCatalog = isAdmin;

  // Persist local guest bookings, blocks, payment metadata & local catalog edits
  useEffect(() => {
    writeLocalJson(LOCAL_BOOKINGS_KEY, localBookings);
  }, [localBookings]);

  useEffect(() => {
    writeLocalJson(LOCAL_BLOCKS_KEY, localBlocks);
  }, [localBlocks]);

  useEffect(() => {
    writeLocalJson(LOCAL_EQUIPMENT_KEY, localEquipment);
  }, [localEquipment]);

  useEffect(() => {
    writeLocalJson(LOCAL_CATEGORIES_KEY, localCategories);
  }, [localCategories]);

  useEffect(() => {
    writeLocalJson(LOCAL_COUPONS_KEY, localCoupons);
  }, [localCoupons]);

  useEffect(() => {
    writeLocalJson(LOCAL_SETTINGS_KEY, localSettings);
  }, [localSettings]);

  useEffect(() => {
    writeLocalJson(LOCAL_EQUIPMENT_COMPONENTS_KEY, localEquipmentComponents);
  }, [localEquipmentComponents]);

  useEffect(() => {
    writeLocalJson(LOCAL_PAYMENT_META_KEY, paymentMeta);
  }, [paymentMeta]);

  useEffect(() => {
    let active = true;
    fetch('/api/payments/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setPaymentGatewayConfig({
          mode: data.mode === 'production' ? 'production' : 'sandbox',
          configured: Boolean(data.configured),
        });
      })
      .catch(() => {
        // Ignore config check errors offline
      });
    return () => {
      active = false;
    };
  }, []);

  // Auth listener (Firebase Auth — Google Sign-In)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setCloudBookings([]);
      }
    });
    return unsub;
  }, []);

  const fetchBootstrap = useCallback(async (options?: { force?: boolean }) => {
    const now = Date.now();
    if (!options?.force && now - lastBootstrapAtRef.current < BOOTSTRAP_FOCUS_THROTTLE_MS) {
      return;
    }
    lastBootstrapAtRef.current = now;
    const seq = ++bootstrapSeqRef.current;

    try {
      const data = await apiRequest<BootstrapApiResponse>('/api/bootstrap');
      if (seq !== bootstrapSeqRef.current) return;

      if (data.storage) {
        applyStorageConfig(data.storage);
      }

      if (!data.configured) {
        setCloudCategories([]);
        setCloudEquipment([]);
        setCloudBlocks([]);
        setCloudBookings([]);
        setCloudCoupons([]);
        setCloudSettings(null);
        setCloudLoaded(true);
        return;
      }

      const nextCategories = Array.isArray(data.categories) ? data.categories : [];
      const nextEquipment = Array.isArray(data.equipment) ? data.equipment : [];
      const nextBlocks = Array.isArray(data.blocks) ? data.blocks : [];
      const nextBookings = Array.isArray(data.bookings) ? data.bookings : [];
      const nextCoupons = Array.isArray(data.coupons) ? data.coupons : [];

      setCloudCategories(nextCategories);
      setCloudEquipment(nextEquipment);
      setCloudBlocks(nextBlocks);
      setCloudBookings(nextBookings);
      setCloudCoupons(nextCoupons);
      setCloudSettings(data.settings ? normalizeLegacyStoreSettings(data.settings) : null);

      if (nextCategories.length > 0 || nextEquipment.length > 0) {
        setHasSeenCloudCatalog(true);
      }
      setCloudLoaded(true);
    } catch {
      if (seq !== bootstrapSeqRef.current) return;
      if (!storageConfigRef.current) {
        try {
          const status = await apiRequest<StorageConfig>('/api/storage/status');
          if (seq === bootstrapSeqRef.current) {
            applyStorageConfig(status);
          }
        } catch {
          // Ignore storage status probe failure offline
        }
      }
      setCloudLoaded(true);
    }
  }, [applyStorageConfig]);

  // Initial load and reload on auth changes
  useEffect(() => {
    if (!authReady) return;
    void fetchBootstrap({ force: true });
  }, [authReady, user?.uid, isAdmin, fetchBootstrap]);

  // Periodic sync + focus refresh only when Postgres cloud database is configured
  useEffect(() => {
    if (!storageConfig?.databaseConfigured) return;

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void fetchBootstrap();
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchBootstrap();
      }
    }, BOOTSTRAP_POLL_INTERVAL_MS);

    return () => {
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.clearInterval(interval);
    };
  }, [storageConfig?.databaseConfigured, fetchBootstrap]);

  const { usingCloudCatalog, useCloudEquipment, useCloudCategories } = useMemo(
    () =>
      resolveCloudCatalogState({
        cloudEquipmentCount: cloudEquipment.length,
        cloudCategoriesCount: cloudCategories.length,
        hasSeenCloudCatalog,
      }),
    [cloudEquipment.length, cloudCategories.length, hasSeenCloudCatalog],
  );

  const { useCloudCoupons, coupons: couponList } = useMemo(
    () =>
      resolveCouponStoreState({
        databaseConfigured: Boolean(storageConfig?.databaseConfigured),
        cloudCoupons,
        localCoupons,
      }),
    [storageConfig?.databaseConfigured, cloudCoupons, localCoupons],
  );

  const storeSettings = useMemo(
    () => (storageConfig?.databaseConfigured && cloudSettings ? cloudSettings : localSettings),
    [storageConfig?.databaseConfigured, cloudSettings, localSettings],
  );

  const equipmentList = useMemo(() => {
    const source = useCloudEquipment ? cloudEquipment : localEquipment;
    const normalized = source.map((item) => {
      const cleanBundle = sanitizeBundleItems(item.bundleItems);
      const cleanComponents =
        sanitizeEquipmentComponents(item.components) ??
        sanitizeEquipmentComponents(localEquipmentComponents[item.id]);
      const next: EquipmentItem = {
        ...item,
        unitType: normalizeEquipmentUnitType(item.unitType),
      };
      if (cleanBundle) {
        next.bundleItems = cleanBundle;
      } else {
        delete next.bundleItems;
      }
      if (cleanComponents) {
        next.components = cleanComponents;
      } else {
        delete next.components;
      }
      return next;
    });

    return normalized.map((item) =>
      isLinkedPackageSet(item)
        ? { ...item, totalUnits: getEffectiveTotalUnits(item, normalized) }
        : item,
    );
  }, [useCloudEquipment, cloudEquipment, localEquipment, localEquipmentComponents]);

  const activeEquipmentList = useMemo(() => {
    const eqMap = new Map(equipmentList.map((item) => [item.id, item]));
    return equipmentList.filter((item) => isEquipmentRentable(item, eqMap));
  }, [equipmentList]);

  const categoryList = useMemo(() => {
    const source = useCloudCategories ? cloudCategories : localCategories;
    return [...source].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label),
    );
  }, [useCloudCategories, cloudCategories, localCategories]);

  // Combine seed demo blocks (when cloud catalog isn't seeded yet), cloud blocks, and local guest blocks
  const rawBlocks = useMemo(() => {
    const base = usingCloudCatalog ? cloudBlocks : [...seedBlocks, ...cloudBlocks];
    return [...base, ...localBlocks].map((blk) => {
      const meta = blk.bookingId ? paymentMeta[blk.bookingId] : undefined;
      const mergedStatus = pickAuthoritativePaymentStatus(blk.paymentStatus, meta?.paymentStatus);
      if (!mergedStatus || mergedStatus === blk.paymentStatus) return blk;
      return {
        ...blk,
        paymentStatus: mergedStatus,
      };
    });
  }, [usingCloudCatalog, cloudBlocks, seedBlocks, localBlocks, paymentMeta]);

  const allBookings = useMemo(() => {
    const merged = [...cloudBookings, ...localBookings].map((b) => {
      const meta = paymentMeta[b.id];
      if (!meta) return b;
      const paymentStatus = pickAuthoritativePaymentStatus(b.paymentStatus, meta.paymentStatus);
      if (b.source === 'cloud') {
        return {
          ...meta,
          ...b,
          paymentStatus,
          paymentGatewayMode: b.paymentGatewayMode ?? meta.paymentGatewayMode,
          vaBank: b.vaBank ?? meta.vaBank,
          vaNumber: b.vaNumber ?? meta.vaNumber,
          qrString: b.qrString ?? meta.qrString,
          qrImageUrl: b.qrImageUrl ?? meta.qrImageUrl,
          paymentExpiresAtIso: b.paymentExpiresAtIso ?? meta.paymentExpiresAtIso,
          paymentMessage:
            paymentStatus === 'paid' ? undefined : (b.paymentMessage ?? meta.paymentMessage),
        };
      }
      return {
        ...b,
        ...meta,
        paymentStatus,
      };
    });
    return merged.sort((a, b) =>
      (b.createdAtIso ?? b.startDate).localeCompare(a.createdAtIso ?? a.startDate),
    );
  }, [cloudBookings, localBookings, paymentMeta]);

  const hasActiveTimedHold = useMemo(
    () =>
      allBookings.some((b) => b.status === 'confirmed' && !isHoldExpired(b, nowMs)) ||
      rawBlocks.some(
        (blk) =>
          blk.status === 'confirmed' &&
          blk.source !== 'seed' &&
          !isHoldExpired(blk, nowMs),
      ),
    [allBookings, rawBlocks, nowMs],
  );

  useEffect(() => {
    if (!hasActiveTimedHold) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveTimedHold]);

  const allBlocks = useMemo(
    () => rawBlocks.filter((blk) => isBlockActiveAt(blk, nowMs)),
    [rawBlocks, nowMs],
  );

  const kitItems = useMemo(() => {
    const items: Array<{ equipment: EquipmentItem; quantity: number }> = [];
    for (const eq of activeEquipmentList) {
      const qty = kitQuantities[eq.id] ?? 0;
      if (qty > 0) {
        items.push({ equipment: eq, quantity: qty });
      }
    }
    return items;
  }, [activeEquipmentList, kitQuantities]);

  const kitCount = useMemo(
    () => kitItems.reduce((sum, item) => sum + item.quantity, 0),
    [kitItems],
  );

  const kitPricing = useMemo(
    () =>
      calculateKitPricingForDates(
        kitItems.map((k) => ({
          dailyRate: k.equipment.dailyRate,
          quantity: k.quantity,
        })),
        selectedDates,
      ),
    [kitItems, selectedDates],
  );

  const setDateRange = useCallback((nextStart: string, nextEnd: string) => {
    if (!isValidIsoDate(nextStart)) return;
    const boundedEnd =
      !isValidIsoDate(nextEnd) || nextEnd < nextStart ? nextStart : nextEnd;
    const range = normalizeSelectedDates(eachDayInRange(nextStart, boundedEnd));
    setSelectedDatesState(range.length > 0 ? range : [nextStart]);
  }, []);

  const setSelectedDates = useCallback((nextDates: string[]) => {
    const normalized = normalizeSelectedDates(nextDates);
    if (normalized.length > 0) {
      setSelectedDatesState(normalized);
    }
  }, []);

  const toggleSelectedDate = useCallback((isoDate: string) => {
    if (!isValidIsoDate(isoDate)) return;
    setSelectedDatesState((prev) => {
      if (prev.includes(isoDate)) {
        if (prev.length <= 1) return prev;
        return prev.filter((d) => d !== isoDate);
      }
      return normalizeSelectedDates([...prev, isoDate]);
    });
  }, []);

  const addToKit = useCallback(
    (equipmentId: string, delta = 1) => {
      const item = activeEquipmentList.find((e) => e.id === equipmentId);
      if (!item) return;

      setKitQuantities((prev) => {
        const current = prev[equipmentId] ?? 0;
        const availMap = computeCatalogAvailabilityMap(
          activeEquipmentList,
          allBlocks,
          selectedDates,
          prev,
          nowMs,
        );
        const avail = availMap.get(equipmentId);
        if (!avail) return prev;
        const nextQty = Math.max(0, Math.min(avail.maxAddable, current + delta));
        if (nextQty === 0) {
          const copy = { ...prev };
          delete copy[equipmentId];
          return copy;
        }
        return { ...prev, [equipmentId]: nextQty };
      });
    },
    [activeEquipmentList, allBlocks, selectedDates, nowMs],
  );

  const removeFromKit = useCallback((equipmentId: string) => {
    setKitQuantities((prev) => {
      const copy = { ...prev };
      delete copy[equipmentId];
      return copy;
    });
  }, []);

  const clearKit = useCallback(() => {
    setKitQuantities({});
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal masuk dengan Google.';
      setAuthError(msg);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
  }, []);

  const uploadEquipmentImage = useCallback(
    async (
      file: File,
    ): Promise<{ url: string; approxBytes: number; storage: 'vercel-blob' | 'inline' }> => {
      if (storageConfig?.blobConfigured && isAdmin) {
        if (file.size > MAX_BLOB_UPLOAD_BYTES) {
          throw new Error('Ukuran gambar untuk Vercel Blob maksimal 4 MB.');
        }
        const uploaded = await uploadImageToBlob(file);
        return {
          url: uploaded.url,
          approxBytes: uploaded.size,
          storage: 'vercel-blob',
        };
      }
      const { dataUrl, approxBytes } = await compressImageFileToDataUrl(file);
      return {
        url: dataUrl,
        approxBytes,
        storage: 'inline',
      };
    },
    [storageConfig?.blobConfigured, isAdmin],
  );

  const seedCloudCatalog = useCallback(async () => {
    if (!isAdmin) return;
    if (!storageConfig?.databaseConfigured) {
      setActionBanner(
        'Database PostgreSQL belum terhubung. Hubungkan preset Postgres di Vercel Dashboard → Storage (POSTGRES_URL / DATABASE_URL) lalu redeploy terlebih dahulu.',
      );
      return;
    }
    setIsSyncingCatalog(true);
    try {
      const catsToSeed =
        cloudCategories.length > 0
          ? cloudCategories
          : hasSeenCloudCatalog
            ? DEFAULT_CATEGORIES
            : localCategories;
      const itemsToSeed =
        cloudEquipment.length > 0
          ? cloudEquipment
          : hasSeenCloudCatalog
            ? SEED_EQUIPMENT
            : localEquipment;

      const existingCatIds = new Set(catsToSeed.map((c) => c.id));
      const allCats = [...catsToSeed];
      for (const item of itemsToSeed) {
        if (!existingCatIds.has(item.category)) {
          const fallbackCat = DEFAULT_CATEGORIES.find((c) => c.id === item.category) ?? {
            id: item.category,
            label: item.category,
            sortOrder: allCats.length + 1,
            isActive: true,
          };
          allCats.push(fallbackCat);
          existingCatIds.add(item.category);
        }
      }

      await apiRequest('/api/admin/seed-catalog', {
        method: 'POST',
        requireAuth: true,
        body: {
          categories: allCats,
          equipment: itemsToSeed,
        },
      });
      setHasSeenCloudCatalog(true);
      await fetchBootstrap({ force: true });
      setActionBanner(
        `Katalog dan kategori disinkronkan ke ${storageConfig.databaseProvider} untuk pelacakan multi-pengguna.`,
      );
    } catch (error) {
      setActionBanner(
        error instanceof Error
          ? error.message
          : 'Gagal menyinkronkan katalog ke database cloud.',
      );
      throw error;
    } finally {
      setIsSyncingCatalog(false);
    }
  }, [
    isAdmin,
    storageConfig,
    cloudCategories,
    cloudEquipment,
    hasSeenCloudCatalog,
    localCategories,
    localEquipment,
    fetchBootstrap,
  ]);

  const upsertEquipment = useCallback(
    async (item: EquipmentItem) => {
      if (!canEditCatalog) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat mengedit item katalog.');
      }

      const cleanBundle = sanitizeBundleItems(item.bundleItems);
      const cleanComponents = sanitizeEquipmentComponents(item.components);
      const effectiveTotal = cleanBundle
        ? getEffectiveTotalUnits({ ...item, bundleItems: cleanBundle }, equipmentList)
        : item.totalUnits;
      const normalizedItem: EquipmentItem = {
        ...item,
        totalUnits: effectiveTotal,
        unitType: normalizeEquipmentUnitType(item.unitType),
      };
      if (cleanBundle) {
        normalizedItem.bundleItems = cleanBundle;
      } else {
        delete normalizedItem.bundleItems;
      }
      if (cleanComponents) {
        normalizedItem.components = cleanComponents;
      } else {
        delete normalizedItem.components;
      }

      if (normalizedItem.isActive === false) {
        setKitQuantities((prev) => {
          if (!(normalizedItem.id in prev)) return prev;
          const copy = { ...prev };
          delete copy[normalizedItem.id];
          return copy;
        });
      }

      if (isAdmin && usingCloudCatalog && storageConfig?.databaseConfigured) {
        await apiRequest(`/api/admin/equipment/${encodeURIComponent(normalizedItem.id)}`, {
          method: 'PUT',
          requireAuth: true,
          body: normalizedItem,
        });
        setHasSeenCloudCatalog(true);
        setLocalEquipmentComponents((prev) => {
          if (!(normalizedItem.id in prev)) return prev;
          const copy = { ...prev };
          delete copy[normalizedItem.id];
          return copy;
        });
        await fetchBootstrap({ force: true });
        return;
      }

      setLocalEquipmentComponents((prev) => {
        const copy = { ...prev };
        if (cleanComponents) {
          copy[normalizedItem.id] = cleanComponents;
        } else {
          delete copy[normalizedItem.id];
        }
        return copy;
      });
      setLocalEquipment((prev) => {
        const exists = prev.some((e) => e.id === normalizedItem.id);
        if (exists) {
          return prev.map((e) => (e.id === normalizedItem.id ? normalizedItem : e));
        }
        return [...prev, normalizedItem];
      });
    },
    [
      canEditCatalog,
      equipmentList,
      isAdmin,
      usingCloudCatalog,
      storageConfig?.databaseConfigured,
      fetchBootstrap,
    ],
  );

  const toggleEquipmentActive = useCallback(
    async (equipment: EquipmentItem, nextActive?: boolean) => {
      if (!isAdmin) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat mengaktifkan atau menonaktifkan produk.');
      }
      const targetActive = nextActive ?? equipment.isActive === false;
      if (equipment.isActive === targetActive) return;

      if (!targetActive) {
        setKitQuantities((prev) => {
          if (!(equipment.id in prev)) return prev;
          const copy = { ...prev };
          delete copy[equipment.id];
          return copy;
        });
      }

      if (usingCloudCatalog && storageConfig?.databaseConfigured) {
        setHasSeenCloudCatalog(true);
        await apiRequest(`/api/admin/equipment/${encodeURIComponent(equipment.id)}/active`, {
          method: 'PATCH',
          requireAuth: true,
          body: { isActive: targetActive },
        });
        await fetchBootstrap({ force: true });
      } else {
        setLocalEquipment((prev) =>
          prev.map((e) =>
            e.id === equipment.id ? { ...e, isActive: targetActive } : e,
          ),
        );
      }

      setActionBanner(
        targetActive
          ? `${equipment.title} kini aktif dan tampil di katalog sewa.`
          : `${equipment.title} telah dinonaktifkan dan disembunyikan dari penyewa.`,
      );
    },
    [isAdmin, usingCloudCatalog, storageConfig?.databaseConfigured, fetchBootstrap],
  );

  const deleteEquipment = useCallback(
    async (equipmentId: string) => {
      if (!canEditCatalog) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat menghapus item katalog.');
      }

      const deleteCheck = canDeleteEquipment(equipmentId, equipmentList);
      if (!deleteCheck.allowed) {
        throw new Error(
          deleteCheck.reason ?? 'Lepaskan tautan item ini dari paket set sebelum menghapus.',
        );
      }

      setKitQuantities((prev) => {
        if (!(equipmentId in prev)) return prev;
        const copy = { ...prev };
        delete copy[equipmentId];
        return copy;
      });

      if (isAdmin && usingCloudCatalog && storageConfig?.databaseConfigured) {
        setHasSeenCloudCatalog(true);
        await apiRequest(`/api/admin/equipment/${encodeURIComponent(equipmentId)}`, {
          method: 'DELETE',
          requireAuth: true,
        });
        await fetchBootstrap({ force: true });
        return;
      }

      setLocalEquipment((prev) => prev.filter((e) => e.id !== equipmentId));
    },
    [
      canEditCatalog,
      equipmentList,
      isAdmin,
      usingCloudCatalog,
      storageConfig?.databaseConfigured,
      fetchBootstrap,
    ],
  );

  const upsertCategory = useCallback(
    async (category: CategoryDef) => {
      if (!canEditCatalog) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat mengedit kategori.');
      }

      if (isAdmin && usingCloudCatalog && storageConfig?.databaseConfigured) {
        await apiRequest(`/api/admin/categories/${encodeURIComponent(category.id)}`, {
          method: 'PUT',
          requireAuth: true,
          body: category,
        });
        setHasSeenCloudCatalog(true);
        await fetchBootstrap({ force: true });
      }

      setLocalCategories((prev) => {
        const exists = prev.some((c) => c.id === category.id);
        const next = exists
          ? prev.map((c) => (c.id === category.id ? category : c))
          : [...prev, category];
        return next.sort((a, b) => a.sortOrder - b.sortOrder);
      });
    },
    [canEditCatalog, isAdmin, usingCloudCatalog, storageConfig?.databaseConfigured, fetchBootstrap],
  );

  const deleteCategory = useCallback(
    async (categoryId: string) => {
      if (!canEditCatalog) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat menghapus kategori.');
      }

      if (isAdmin && usingCloudCatalog && storageConfig?.databaseConfigured) {
        setHasSeenCloudCatalog(true);
        await apiRequest(`/api/admin/categories/${encodeURIComponent(categoryId)}`, {
          method: 'DELETE',
          requireAuth: true,
        });
        await fetchBootstrap({ force: true });
      }

      setLocalCategories((prev) => prev.filter((c) => c.id !== categoryId));
    },
    [canEditCatalog, isAdmin, usingCloudCatalog, storageConfig?.databaseConfigured, fetchBootstrap],
  );

  const setDefaultCategory = useCallback(
    async (categoryId: string) => {
      if (!canEditCatalog) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat menentukan kategori default.');
      }
      const updatedCategories = categoryList.map((c) => ({
        ...c,
        isDefault: c.id === categoryId,
      }));

      if (isAdmin && usingCloudCatalog && storageConfig?.databaseConfigured) {
        await apiRequest('/api/admin/categories/default', {
          method: 'POST',
          requireAuth: true,
          body: { categoryId },
        });
        setHasSeenCloudCatalog(true);
        await fetchBootstrap({ force: true });
      }

      setLocalCategories(updatedCategories);
      setActionBanner('Kategori peralatan default diperbarui.');
    },
    [
      canEditCatalog,
      categoryList,
      isAdmin,
      usingCloudCatalog,
      storageConfig?.databaseConfigured,
      fetchBootstrap,
    ],
  );

  const reorderCategories = useCallback(
    async (nextOrdered: CategoryDef[]) => {
      if (!canEditCatalog) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat mengatur ulang urutan kategori.');
      }

      if (
        isAdmin &&
        usingCloudCatalog &&
        storageConfig?.databaseConfigured &&
        cloudCategories.length > 0
      ) {
        await apiRequest('/api/admin/categories/reorder', {
          method: 'POST',
          requireAuth: true,
          body: { categories: nextOrdered },
        });
        await fetchBootstrap({ force: true });
      }

      setLocalCategories(nextOrdered);
    },
    [
      canEditCatalog,
      isAdmin,
      usingCloudCatalog,
      storageConfig?.databaseConfigured,
      cloudCategories.length,
      fetchBootstrap,
    ],
  );

  const updateEquipmentUnits = useCallback(
    async (equipment: EquipmentItem, nextUnits: number) => {
      const clamped = Math.max(0, Math.min(50, nextUnits));
      await upsertEquipment({ ...equipment, totalUnits: clamped });
    },
    [upsertEquipment],
  );

  const resolveDatabaseConfigured = useCallback(async (): Promise<boolean> => {
    if (storageConfigRef.current !== null) {
      return Boolean(storageConfigRef.current.databaseConfigured);
    }
    try {
      const status = await apiRequest<StorageConfig>('/api/storage/status');
      applyStorageConfig(status);
      return Boolean(status.databaseConfigured);
    } catch {
      return false;
    }
  }, [applyStorageConfig]);

  const upsertCoupon = useCallback(
    async (coupon: CouponCode) => {
      if (!isAdmin) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat mengelola kode promo.');
      }
      const normalizedCode = normalizeCouponCode(coupon.code);
      const normalized: CouponCode = {
        ...coupon,
        id: normalizedCode,
        code: normalizedCode,
      };

      const isCloud = await resolveDatabaseConfigured();
      if (isCloud) {
        const res = await apiRequest<{ coupon?: CouponCode }>(
          `/api/admin/coupons/${encodeURIComponent(normalized.id)}`,
          {
            method: 'PUT',
            requireAuth: true,
            body: normalized,
          },
        );
        const saved = res.coupon ?? normalized;
        setCloudCoupons((prev) => upsertCouponInList(prev, saved));
        await fetchBootstrap({ force: true });
        setActionBanner(`Kode promo ${saved.code} berhasil disimpan ke database cloud.`);
        return;
      }

      setLocalCoupons((prev) => upsertCouponInList(prev, normalized));
      setActionBanner(`Kode promo ${normalized.code} berhasil disimpan.`);
    },
    [isAdmin, resolveDatabaseConfigured, fetchBootstrap],
  );

  const toggleCouponActive = useCallback(
    async (coupon: CouponCode) => {
      await upsertCoupon({ ...coupon, isActive: !coupon.isActive });
    },
    [upsertCoupon],
  );

  const deleteCoupon = useCallback(
    async (couponId: string) => {
      if (!isAdmin) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat menghapus kode promo.');
      }
      const targetId = couponId.trim();
      const isCloud = await resolveDatabaseConfigured();
      if (isCloud) {
        await apiRequest(`/api/admin/coupons/${encodeURIComponent(targetId)}`, {
          method: 'DELETE',
          requireAuth: true,
        });
        setCloudCoupons((prev) => removeCouponFromList(prev, targetId));
        setLocalCoupons((prev) => removeCouponFromList(prev, targetId));
        await fetchBootstrap({ force: true });
        setActionBanner(`Kode promo ${targetId} telah dihapus.`);
        return;
      }
      setLocalCoupons((prev) => removeCouponFromList(prev, targetId));
      setActionBanner(`Kode promo ${targetId} telah dihapus.`);
    },
    [isAdmin, resolveDatabaseConfigured, fetchBootstrap],
  );

  const seedCloudCoupons = useCallback(async () => {
    if (!isAdmin) return;
    const isCloud = await resolveDatabaseConfigured();
    if (!isCloud) {
      setActionBanner(
        'Database PostgreSQL belum terhubung. Hubungkan preset Postgres di Vercel Dashboard → Storage (POSTGRES_URL / DATABASE_URL) terlebih dahulu.',
      );
      return;
    }
    setIsSyncingCatalog(true);
    try {
      const source = localCoupons.length > 0 ? localCoupons : SEED_COUPONS;
      const res = await apiRequest<{ coupons?: CouponCode[] }>('/api/admin/seed-coupons', {
        method: 'POST',
        requireAuth: true,
        body: { coupons: source },
      });
      if (Array.isArray(res.coupons)) {
        setCloudCoupons(res.coupons);
      }
      await fetchBootstrap({ force: true });
      setActionBanner('Daftar kupon promo disinkronkan ke database cloud.');
    } finally {
      setIsSyncingCatalog(false);
    }
  }, [isAdmin, resolveDatabaseConfigured, localCoupons, fetchBootstrap]);

  const saveStoreSettings = useCallback(
    async (nextSettings: StoreSettings) => {
      if (!isAdmin) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat mengubah pengaturan toko.');
      }
      const isCloud = await resolveDatabaseConfigured();
      if (isCloud) {
        const res = await apiRequest<{ settings?: StoreSettings }>('/api/admin/settings', {
          method: 'PUT',
          requireAuth: true,
          body: nextSettings,
        });
        if (res.settings) {
          setCloudSettings(normalizeLegacyStoreSettings(res.settings));
        }
        await fetchBootstrap({ force: true });
        setActionBanner('Pengaturan rumah sewa berhasil disimpan ke database cloud.');
        return;
      }
      setLocalSettings(nextSettings);
      setActionBanner('Pengaturan rumah sewa berhasil disimpan.');
    },
    [isAdmin, resolveDatabaseConfigured, fetchBootstrap],
  );

  const createReservation = useCallback(
    async (payload: {
      productionTitle: string;
      contactName: string;
      contactEmail: string;
      contactPhone: string;
      fulfillmentMethod?: FulfillmentMethod;
      pickupWindow?: PickupWindow;
      paymentMethod: PaymentMethod;
      couponCode?: string;
      deliveryAddress?: string;
      deliveryLat?: number;
      deliveryLng?: number;
      deliveryDistanceKm?: number;
      deliveryFee?: number;
      deliveryNotes?: string;
      returnMethod?: ReturnMethod;
      returnAddress?: string;
      returnLat?: number;
      returnLng?: number;
      returnDistanceKm?: number;
      returnFee?: number;
      returnNotes?: string;
      returnWindow?: PickupWindow;
      termsAccepted?: boolean;
    }): Promise<BookingRecord> => {
      if (!isValidPaymentMethod(payload.paymentMethod)) {
        throw new Error('Pilih metode pembayaran yang valid sebelum konfirmasi.');
      }
      const cleanContactPhone = (payload.contactPhone ?? '').trim().slice(0, 25);
      if (!isValidPhoneNumber(cleanContactPhone)) {
        throw new Error('Masukkan nomor telepon atau WhatsApp yang valid (8–15 digit).');
      }

      const deliveryVerification = verifyDeliveryQuoteServer({
        fulfillmentMethod: payload.fulfillmentMethod ?? 'pickup',
        deliveryFee: payload.deliveryFee ?? 0,
        deliveryDistanceKm: payload.deliveryDistanceKm,
        deliveryLat: payload.deliveryLat,
        deliveryLng: payload.deliveryLng,
      });
      if (!deliveryVerification.ok) {
        throw new Error(deliveryVerification.reason);
      }

      let validatedPickupWindow: PickupWindow | undefined;
      if (deliveryVerification.fulfillmentMethod === 'delivery') {
        const candidateDeliveryWindow =
          payload.pickupWindow ??
          (payload as { deliveryWindow?: PickupWindow }).deliveryWindow;
        if (!isValidDeliveryTimeWindow(candidateDeliveryWindow)) {
          throw new Error('Pilih jam pengiriman antara pukul 05:00 hingga 21:00 WIB.');
        }
        validatedPickupWindow = candidateDeliveryWindow;
      }

      const cleanDeliveryAddress =
        deliveryVerification.fulfillmentMethod === 'delivery'
          ? (payload.deliveryAddress ?? '').trim().slice(0, 240)
          : undefined;
      if (
        deliveryVerification.fulfillmentMethod === 'delivery' &&
        (!cleanDeliveryAddress || cleanDeliveryAddress.length < 4)
      ) {
        throw new Error('Alamat atau lokasi drop point wajib diisi.');
      }
      const cleanDeliveryNotes =
        deliveryVerification.fulfillmentMethod === 'delivery' &&
        payload.deliveryNotes?.trim()
          ? payload.deliveryNotes.trim().slice(0, 200)
          : undefined;

      const returnVerification = verifyReturnQuoteServer({
        returnMethod: payload.returnMethod ?? 'drop_off',
        returnFee: payload.returnFee ?? 0,
        returnDistanceKm: payload.returnDistanceKm,
        returnLat: payload.returnLat,
        returnLng: payload.returnLng,
      });
      if (!returnVerification.ok) {
        throw new Error(returnVerification.reason);
      }

      let validatedReturnWindow: PickupWindow | undefined;
      if (returnVerification.returnMethod === 'pickup') {
        if (!isValidReturnTimeWindow(payload.returnWindow)) {
          throw new Error('Pilih jam penjemputan pengembalian antara pukul 06:00 hingga 00:00 WIB.');
        }
        validatedReturnWindow = payload.returnWindow;
      }
      const cleanReturnAddress =
        returnVerification.returnMethod === 'pickup'
          ? (payload.returnAddress ?? '').trim().slice(0, 240)
          : undefined;
      if (
        returnVerification.returnMethod === 'pickup' &&
        (!cleanReturnAddress || cleanReturnAddress.length < 4)
      ) {
        throw new Error('Lokasi penjemputan pengembalian wajib diisi.');
      }
      const cleanReturnNotes =
        returnVerification.returnMethod === 'pickup' && payload.returnNotes?.trim()
          ? payload.returnNotes.trim().slice(0, 200)
          : undefined;

      setIsSubmitting(true);
      try {
        const freshNowMs = Date.now();
        const activeDates = normalizeSelectedDates(selectedDates);
        const spanStart = activeDates[0] ?? startDate;
        const spanEnd = activeDates[selectedDates.length - 1] ?? endDate;
        const physicalDemands = expandKitItemsToComponentDemands(kitItems);
        const eqById = new Map(equipmentList.map((eq) => [eq.id, eq]));

        for (const entry of kitItems) {
          if (!isEquipmentRentable(entry.equipment, eqById)) {
            throw new Error(
              `${entry.equipment.title} sedang dinonaktifkan dan tidak dapat dipesan.`,
            );
          }
        }

        for (const demand of physicalDemands) {
          const physEq = eqById.get(demand.equipmentId);
          if (!physEq || physEq.isActive === false) {
            throw new Error('Item inventaris yang direferensikan dalam kit Anda sudah tidak aktif.');
          }
          const booked = getPeakBookedUnitsForDates(
            physEq.id,
            rawBlocks,
            activeDates,
            freshNowMs,
          );
          const openUnits = Math.max(0, physEq.totalUnits - booked);
          if (demand.quantity > openUnits) {
            const stockUnit = getStockUnitLabel(normalizeEquipmentUnitType(physEq.unitType));
            throw new Error(
              `${physEq.title} hanya memiliki ${openUnits} ${stockUnit} tersedia untuk ${formatSelectedDatesLabel(activeDates)} (total permintaan kit + paket set: ${demand.quantity}).`,
            );
          }
        }

        const lineItems: KitLineItem[] = kitItems.map((entry) => ({
          equipmentId: entry.equipment.id,
          title: entry.equipment.title,
          quantity: entry.quantity,
          dailyRate: entry.equipment.dailyRate,
          unitType: normalizeEquipmentUnitType(entry.equipment.unitType),
        }));

        const pricing = calculateKitPricingForDates(lineItems, activeDates);
        let appliedCoupon: CouponCode | null = null;
        let discountAmount = 0;
        let finalTotal = pricing.finalTotal;

        if (payload.couponCode && payload.couponCode.trim()) {
          const couponEval = evaluateCouponForSubtotal(
            payload.couponCode,
            couponList,
            pricing.finalTotal,
            today,
          );
          if (!couponEval.valid) {
            throw new Error(couponEval.reason);
          }
          appliedCoupon = couponEval.coupon;
          discountAmount = couponEval.discountAmount;
          finalTotal = couponEval.finalTotal;
        }

        const deliveryRecordFields =
          deliveryVerification.fulfillmentMethod === 'delivery'
            ? {
                fulfillmentMethod: 'delivery' as const,
                ...(validatedPickupWindow ? { pickupWindow: validatedPickupWindow } : {}),
                deliveryAddress: cleanDeliveryAddress,
                deliveryLat: payload.deliveryLat,
                deliveryLng: payload.deliveryLng,
                deliveryDistanceKm: deliveryVerification.verifiedDistanceKm,
                deliveryFee: deliveryVerification.verifiedDeliveryFee,
                ...(cleanDeliveryNotes ? { deliveryNotes: cleanDeliveryNotes } : {}),
              }
            : {
                fulfillmentMethod: 'pickup' as const,
              };

        const returnRecordFields =
          returnVerification.returnMethod === 'pickup'
            ? {
                returnMethod: 'pickup' as const,
                ...(validatedReturnWindow ? { returnWindow: validatedReturnWindow } : {}),
                returnAddress: cleanReturnAddress,
                returnLat: payload.returnLat,
                returnLng: payload.returnLng,
                returnDistanceKm: returnVerification.verifiedDistanceKm,
                returnFee: returnVerification.verifiedReturnFee,
                ...(cleanReturnNotes ? { returnNotes: cleanReturnNotes } : {}),
              }
            : {
                returnMethod: 'drop_off' as const,
              };

        const initiateGatewayPayment = async (
          baseBooking: BookingRecord,
        ): Promise<BookingRecord> => {
          const activeCouponCode = baseBooking.couponCode ?? appliedCoupon?.code;
          const activeDiscount =
            typeof baseBooking.discountAmount === 'number'
              ? baseBooking.discountAmount
              : discountAmount;
          const activeSubtotal = baseBooking.subtotalAmount ?? pricing.finalTotal;

          const couponMetaFields: Partial<StoredPaymentMeta> = {
            ...(activeCouponCode && activeDiscount > 0
              ? {
                  subtotalAmount: activeSubtotal,
                  discountAmount: activeDiscount,
                  couponCode: activeCouponCode,
                }
              : {}),
            contactPhone: cleanContactPhone,
            termsAccepted: true,
            ...deliveryRecordFields,
            ...returnRecordFields,
          };

          if (paymentGatewayConfig && !paymentGatewayConfig.configured) {
            const unconfiguredMeta: StoredPaymentMeta = {
              ...couponMetaFields,
              paymentStatus: 'pending',
              paymentGatewayMode: paymentGatewayConfig.mode,
              paymentMessage:
                'MIDTRANS_SERVER_KEY belum diatur di Environment Variables. Penahanan pesanan aktif; tambahkan Midtrans Server Key untuk membuat kode BCA VA dan QRIS langsung.',
            };
            setPaymentMeta((prev) => ({
              ...prev,
              [baseBooking.id]: unconfiguredMeta,
            }));
            return { ...baseBooking, ...unconfiguredMeta };
          }

          let nextMeta: StoredPaymentMeta;
          try {
            const authHeaders = await getAuthHeaders();
            const response = await fetch('/api/payments/create', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...authHeaders,
              },
              body: JSON.stringify({
                orderId: baseBooking.id,
                grossAmount: baseBooking.totalAmount,
                paymentMethod: payload.paymentMethod,
                customerName: baseBooking.contactName,
                customerEmail: baseBooking.contactEmail,
                customerPhone: cleanContactPhone,
                productionTitle: baseBooking.productionTitle,
                billableDays: baseBooking.billableDays,
                fulfillmentMethod: deliveryVerification.fulfillmentMethod,
                ...(deliveryVerification.fulfillmentMethod === 'delivery'
                  ? {
                      deliveryAddress: cleanDeliveryAddress,
                      deliveryLat: payload.deliveryLat,
                      deliveryLng: payload.deliveryLng,
                      deliveryDistanceKm: deliveryVerification.verifiedDistanceKm,
                      deliveryFee: deliveryVerification.verifiedDeliveryFee,
                    }
                  : {}),
                returnMethod: returnVerification.returnMethod,
                ...(returnVerification.returnMethod === 'pickup'
                  ? {
                      returnAddress: cleanReturnAddress,
                      returnLat: payload.returnLat,
                      returnLng: payload.returnLng,
                      returnDistanceKm: returnVerification.verifiedDistanceKm,
                      returnFee: returnVerification.verifiedReturnFee,
                    }
                  : {}),
                ...(activeCouponCode && activeDiscount > 0
                  ? {
                      couponCode: activeCouponCode,
                      discountAmount: activeDiscount,
                    }
                  : {}),
                items: baseBooking.lineItems.map((li) => ({
                  id: li.equipmentId,
                  title: li.title,
                  dailyRate: li.dailyRate,
                  quantity: li.quantity,
                })),
              }),
            });

            const data = (await response.json()) as {
              configured?: boolean;
              mode?: 'sandbox' | 'production';
              error?: string;
              payment?: {
                paymentStatus?: PaymentStatus;
                vaBank?: string;
                vaNumber?: string;
                qrString?: string;
                qrImageUrl?: string;
                expiresAtIso?: string;
              };
            };

            if (response.ok && data.payment) {
              nextMeta = {
                ...couponMetaFields,
                paymentStatus: data.payment.paymentStatus ?? 'pending',
                paymentGatewayMode: data.mode ?? 'sandbox',
                vaBank: data.payment.vaBank,
                vaNumber: data.payment.vaNumber,
                qrString: data.payment.qrString,
                qrImageUrl: data.payment.qrImageUrl,
                paymentExpiresAtIso: data.payment.expiresAtIso,
                paymentMessage: undefined,
              };
            } else {
              nextMeta = {
                ...couponMetaFields,
                paymentStatus: 'pending',
                paymentGatewayMode: data.mode ?? 'sandbox',
                paymentMessage:
                  data.error ??
                  'Pembayaran Midtrans tidak dapat dimulai. Penahanan 10 menit Anda masih aktif.',
              };
            }
          } catch (err) {
            nextMeta = {
              ...couponMetaFields,
              paymentStatus: 'pending',
              paymentGatewayMode: paymentGatewayConfig?.mode ?? 'sandbox',
              paymentMessage:
                err instanceof Error
                  ? `Gateway pembayaran tidak dapat dijangkau (${err.message}). Penahanan 10 menit Anda masih aktif.`
                  : 'Gateway pembayaran tidak dapat dijangkau. Penahanan 10 menit Anda masih aktif.',
            };
          }

          setPaymentMeta((prev) => ({
            ...prev,
            [baseBooking.id]: nextMeta,
          }));
          return { ...baseBooking, ...nextMeta };
        };

        // Atomic PostgreSQL transaction when signed in with verified email AND cloud catalog is active
        if (
          user &&
          user.emailVerified &&
          usingCloudCatalog &&
          storageConfig?.databaseConfigured
        ) {
          const { booking: created } = await apiRequest<{ booking: BookingRecord }>(
            '/api/bookings',
            {
              method: 'POST',
              requireAuth: true,
              body: {
                productionTitle: payload.productionTitle.trim(),
                contactName: payload.contactName.trim(),
                contactEmail: payload.contactEmail.trim(),
                contactPhone: cleanContactPhone,
                termsAccepted: true,
                ...deliveryRecordFields,
                ...returnRecordFields,
                paymentMethod: payload.paymentMethod,
                selectedDates: activeDates,
                ...(appliedCoupon ? { couponCode: appliedCoupon.code } : {}),
                items: kitItems.map((entry) => ({
                  equipmentId: entry.equipment.id,
                  quantity: entry.quantity,
                })),
              },
            },
          );

          const enrichedCloud = await initiateGatewayPayment(created);
          setCloudBookings((prev) => [
            enrichedCloud,
            ...prev.filter((b) => b.id !== enrichedCloud.id),
          ]);
          void fetchBootstrap({ force: true });
          setNowMs(Date.now());
          setKitQuantities({});
          return enrichedCloud;
        }

        // Local hold persistence for guest preview or unconfigured/unseeded database
        const itemsSummary = lineItems
          .map(
            (i) =>
              `${i.quantity} ${getStockUnitLabel(normalizeEquipmentUnitType(i.unitType))} × ${i.title}`,
          )
          .join(', ')
          .slice(0, 400);
        const itemsTotalWithFees =
          finalTotal +
          deliveryVerification.verifiedDeliveryFee +
          returnVerification.verifiedReturnFee;
        const bookingId = generateId('bk');
        const nowIso = new Date().toISOString();

        const localBooking: BookingRecord = {
          id: bookingId,
          userId: user?.uid ?? 'guest-local',
          productionTitle: payload.productionTitle.trim(),
          contactName: payload.contactName.trim(),
          contactEmail: payload.contactEmail.trim(),
          contactPhone: cleanContactPhone,
          termsAccepted: true,
          ...deliveryRecordFields,
          ...returnRecordFields,
          paymentMethod: payload.paymentMethod,
          startDate: spanStart,
          endDate: spanEnd,
          selectedDates: activeDates,
          billableDays: pricing.billableDays,
          ...(appliedCoupon
            ? {
                subtotalAmount: pricing.finalTotal,
                discountAmount,
                couponCode: appliedCoupon.code,
              }
            : {}),
          totalAmount: itemsTotalWithFees,
          itemsSummary,
          lineItems,
          status: 'confirmed',
          createdAtIso: nowIso,
          source: 'local',
        };

        const newBlocks: AvailabilityBlock[] = physicalDemands.map((demand) => ({
          id: generateId('lblk'),
          bookingId,
          equipmentId: demand.equipmentId,
          ownerId: user?.uid ?? 'guest-local',
          startDate: spanStart,
          endDate: spanEnd,
          selectedDates: activeDates,
          quantity: Math.min(50, demand.quantity),
          status: 'confirmed',
          createdAtIso: nowIso,
          source: 'local',
        }));

        if (appliedCoupon) {
          setLocalCoupons((prev) =>
            prev.map((c) =>
              c.id === appliedCoupon!.id
                ? { ...c, usedCount: c.usedCount + 1 }
                : c,
            ),
          );
        }

        setLocalBookings((prev) => [localBooking, ...prev]);
        setLocalBlocks((prev) => [...prev, ...newBlocks]);
        const enrichedLocal = await initiateGatewayPayment(localBooking);
        setNowMs(Date.now());
        setKitQuantities({});
        return enrichedLocal;
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      kitItems,
      equipmentList,
      rawBlocks,
      selectedDates,
      startDate,
      endDate,
      user,
      usingCloudCatalog,
      storageConfig?.databaseConfigured,
      paymentGatewayConfig,
      couponList,
      today,
      fetchBootstrap,
    ],
  );

  const refreshBookingPaymentStatus = useCallback(
    async (bookingId: string): Promise<StoredPaymentMeta | null> => {
      try {
        const authHeaders = await getAuthHeaders();
        const res = await fetch(
          `/api/payments/${encodeURIComponent(bookingId)}/status`,
          {
            headers: {
              Accept: 'application/json',
              ...authHeaders,
            },
          },
        );
        const data = (await res.json()) as {
          mode?: 'sandbox' | 'production';
          error?: string;
          payment?: {
            paymentStatus?: PaymentStatus;
            vaBank?: string;
            vaNumber?: string;
            qrString?: string;
            qrImageUrl?: string;
            expiresAtIso?: string;
          };
        };

        if (!res.ok || !data.payment) {
          if (data.error) {
            setPaymentMeta((prev) => ({
              ...prev,
              [bookingId]: {
                ...prev[bookingId],
                paymentMessage: data.error,
              },
            }));
          }
          return null;
        }

        const updatedMeta: StoredPaymentMeta = {
          ...paymentMeta[bookingId],
          paymentStatus: data.payment.paymentStatus ?? 'pending',
          paymentGatewayMode:
            data.mode ?? paymentMeta[bookingId]?.paymentGatewayMode ?? 'sandbox',
          vaBank: data.payment.vaBank ?? paymentMeta[bookingId]?.vaBank,
          vaNumber: data.payment.vaNumber ?? paymentMeta[bookingId]?.vaNumber,
          qrString: data.payment.qrString ?? paymentMeta[bookingId]?.qrString,
          qrImageUrl: data.payment.qrImageUrl ?? paymentMeta[bookingId]?.qrImageUrl,
          paymentExpiresAtIso:
            data.payment.expiresAtIso ?? paymentMeta[bookingId]?.paymentExpiresAtIso,
          paymentMessage: undefined,
        };

        setPaymentMeta((prev) => ({
          ...prev,
          [bookingId]: updatedMeta,
        }));
        if (updatedMeta.paymentStatus === 'paid' && storageConfig?.databaseConfigured) {
          void fetchBootstrap({ force: true });
        }
        setNowMs(Date.now());
        return updatedMeta;
      } catch {
        return null;
      }
    },
    [paymentMeta, storageConfig?.databaseConfigured, fetchBootstrap],
  );

  const cancelReservation = useCallback(
    async (booking: BookingRecord) => {
      if (booking.source === 'cloud' && user && storageConfig?.databaseConfigured) {
        await apiRequest(`/api/bookings/${encodeURIComponent(booking.id)}/cancel`, {
          method: 'POST',
          requireAuth: true,
        });
        await fetchBootstrap({ force: true });
        return;
      }

      setLocalBookings((prev) =>
        prev.map((b) => (b.id === booking.id ? { ...b, status: 'cancelled' } : b)),
      );
      setLocalBlocks((prev) =>
        prev.filter((blk) => blk.bookingId !== booking.id),
      );
    },
    [user, storageConfig?.databaseConfigured, fetchBootstrap],
  );

  const updateBookingStatusAdmin = useCallback(
    async (booking: BookingRecord, nextStatus: BookingStatus) => {
      if (!isAdmin) return;

      if (booking.source === 'cloud' && storageConfig?.databaseConfigured) {
        await apiRequest(`/api/admin/bookings/${encodeURIComponent(booking.id)}/status`, {
          method: 'PATCH',
          requireAuth: true,
          body: { status: nextStatus },
        });
        await fetchBootstrap({ force: true });
        return;
      }

      const blockStatus =
        nextStatus === 'returned' || nextStatus === 'cancelled'
          ? 'cancelled'
          : nextStatus;

      setLocalBookings((prev) =>
        prev.map((b) => (b.id === booking.id ? { ...b, status: nextStatus } : b)),
      );
      setLocalBlocks((prev) =>
        blockStatus === 'cancelled'
          ? prev.filter((blk) => blk.bookingId !== booking.id)
          : prev.map((blk) =>
              blk.bookingId === booking.id ? { ...blk, status: blockStatus } : blk,
            ),
      );
    },
    [isAdmin, storageConfig?.databaseConfigured, fetchBootstrap],
  );

  const saveBookingChecklist = useCallback(
    async (
      booking: BookingRecord,
      phase: BookingChecklistPhase,
      checklist: BookingPhaseChecklist,
    ) => {
      if (!isAdmin) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat mengedit daftar periksa dan catatan pesanan.');
      }

      const sanitized = sanitizePhaseChecklist({
        ...checklist,
        updatedBy:
          checklist.updatedBy ||
          user?.displayName ||
          user?.email ||
          ADMIN_EMAIL,
      });

      if (booking.source === 'cloud' && user && user.emailVerified && storageConfig?.databaseConfigured) {
        await apiRequest(`/api/admin/bookings/${encodeURIComponent(booking.id)}/checklist`, {
          method: 'PATCH',
          requireAuth: true,
          body: { phase, checklist: sanitized },
        });
        await fetchBootstrap({ force: true });
        return;
      }

      const fieldKey = phase === 'pickup' ? 'pickupChecklist' : 'returnChecklist';
      const nextStatus = resolveStatusFromChecklist(booking.status, phase, sanitized);
      const statusChanged = nextStatus !== booking.status;

      setLocalBookings((prev) =>
        prev.map((b) =>
          b.id === booking.id
            ? {
                ...b,
                [fieldKey]: sanitized,
                ...(statusChanged ? { status: nextStatus } : {}),
              }
            : b,
        ),
      );
      if (statusChanged) {
        const blockStatus =
          nextStatus === 'returned' || nextStatus === 'cancelled'
            ? 'cancelled'
            : nextStatus;
        setLocalBlocks((prev) =>
          blockStatus === 'cancelled'
            ? prev.filter((blk) => blk.bookingId !== booking.id)
            : prev.map((blk) =>
                blk.bookingId === booking.id ? { ...blk, status: blockStatus } : blk,
              ),
        );
      }
    },
    [isAdmin, user, storageConfig?.databaseConfigured, fetchBootstrap],
  );

  return {
    today,
    startDate,
    endDate,
    selectedDates,
    setDateRange,
    setSelectedDates,
    toggleSelectedDate,
    user,
    authReady,
    authError,
    isAdmin,
    canEditCatalog,
    cloudLoaded,
    usingCloudCatalog,
    storageConfig,
    isSyncingCatalog,
    actionBanner,
    setActionBanner,
    equipmentList,
    activeEquipmentList,
    categoryList,
    couponList,
    storeSettings,
    useCloudCoupons,
    allBlocks,
    allBookings,
    nowMs,
    kitItems,
    kitQuantities,
    kitCount,
    kitPricing,
    isSubmitting,
    addToKit,
    removeFromKit,
    clearKit,
    signInWithGoogle,
    signOutUser,
    seedCloudCatalog,
    upsertEquipment,
    uploadEquipmentImage,
    toggleEquipmentActive,
    deleteEquipment,
    upsertCategory,
    deleteCategory,
    setDefaultCategory,
    reorderCategories,
    updateEquipmentUnits,
    upsertCoupon,
    toggleCouponActive,
    deleteCoupon,
    seedCloudCoupons,
    saveStoreSettings,
    createReservation,
    refreshBookingPaymentStatus,
    paymentGatewayConfig,
    cancelReservation,
    updateBookingStatusAdmin,
    saveBookingChecklist,
  };
}
