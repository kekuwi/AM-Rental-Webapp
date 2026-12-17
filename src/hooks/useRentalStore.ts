import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ADMIN_EMAIL,
  ADMIN_EMAILS,
  OperationType,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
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
  parseStoredPhaseChecklist,
  resolveStatusFromChecklist,
  sanitizePhaseChecklist,
} from '../utils/bookingChecklist';
import {
  DEFAULT_STORE_SETTINGS,
  SEED_COUPONS,
  evaluateCouponForSubtotal,
  normalizeCouponCode,
  normalizeLegacyStoreSettings,
} from '../utils/coupons';
import {
  isValidDeliveryTimeWindow,
  isValidFulfillmentMethod,
  isValidPickupWindow,
  isValidReturnMethod,
  isValidReturnTimeWindow,
  verifyDeliveryQuoteServer,
  verifyReturnQuoteServer,
} from '../utils/delivery';

function isFirestorePermissionDenied(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = 'code' in error ? String((error as { code?: unknown }).code) : '';
  const msg = 'message' in error ? String((error as { message?: unknown }).message) : '';
  return (
    code.includes('permission-denied') ||
    msg.toLowerCase().includes('missing or insufficient permissions')
  );
}

function buildFirestoreCouponPayload(coupon: CouponCode) {
  return {
    id: coupon.code,
    code: coupon.code,
    title: coupon.title,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    ...(coupon.discountType === 'percent' &&
    coupon.maxDiscountAmount !== undefined &&
    coupon.maxDiscountAmount > 0
      ? { maxDiscountAmount: coupon.maxDiscountAmount }
      : {}),
    minOrderAmount: coupon.minOrderAmount,
    usageLimit: coupon.usageLimit,
    usedCount: coupon.usedCount,
    ...(coupon.validFrom ? { validFrom: coupon.validFrom } : {}),
    ...(coupon.validUntil ? { validUntil: coupon.validUntil } : {}),
    isActive: coupon.isActive,
    ...(coupon.notes ? { notes: coupon.notes } : {}),
    updatedAt: serverTimestamp(),
  };
}

function buildFirestoreSettingsPayload(settings: StoreSettings) {
  return {
    id: 'store_config' as const,
    houseName: settings.houseName,
    address: settings.address,
    operatingHours: settings.operatingHours,
    supportEmail: settings.supportEmail,
    holdDurationMinutes: settings.holdDurationMinutes,
    maxRentalDays: settings.maxRentalDays,
    coiNotice: settings.coiNotice,
    updatedAt: serverTimestamp(),
  };
}

function buildFirestoreEquipmentPayload(
  item: EquipmentItem,
  options?: { omitComponents?: boolean },
) {
  const cleanBundle = sanitizeBundleItems(item.bundleItems);
  const cleanComponents = options?.omitComponents
    ? undefined
    : sanitizeEquipmentComponents(item.components);
  const base = {
    id: item.id,
    title: item.title,
    brand: item.brand,
    category: item.category,
    sku: item.sku,
    dailyRate: item.dailyRate,
    totalUnits: item.totalUnits,
    summary: item.summary,
    specsSummary: item.specsSummary ?? '',
    mountOrOutput: item.mountOrOutput ?? '',
    imageKey: item.imageKey,
    unitType: normalizeEquipmentUnitType(item.unitType),
    isActive: item.isActive !== false,
    updatedAt: serverTimestamp(),
  };
  return {
    ...base,
    ...(cleanBundle ? { bundleItems: cleanBundle } : {}),
    ...(cleanComponents ? { components: cleanComponents } : {}),
  };
}

const LOCAL_BOOKINGS_KEY = 'silverframe_local_bookings_v1';
const LOCAL_BLOCKS_KEY = 'silverframe_local_blocks_v1';
const LOCAL_EQUIPMENT_KEY = 'silverframe_local_equipment_idr_v1';
const LOCAL_CATEGORIES_KEY = 'silverframe_local_categories_v1';
const LOCAL_PAYMENT_META_KEY = 'silverframe_payment_meta_v1';
const LOCAL_COUPONS_KEY = 'silverframe_local_coupons_v1';
const LOCAL_SETTINGS_KEY = 'am_rental_local_settings_v2';
const LOCAL_EQUIPMENT_COMPONENTS_KEY = 'am_rental_equipment_components_v1';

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

  const [cloudEquipment, setCloudEquipment] = useState<EquipmentItem[]>([]);
  const [cloudCategories, setCloudCategories] = useState<CategoryDef[]>([]);
  const [cloudBlocks, setCloudBlocks] = useState<AvailabilityBlock[]>([]);
  const [cloudBookings, setCloudBookings] = useState<BookingRecord[]>([]);
  const [cloudCoupons, setCloudCoupons] = useState<CouponCode[]>([]);
  const [hasSeenCloudCoupons, setHasSeenCloudCoupons] = useState(false);
  const [couponsCloudBlocked, setCouponsCloudBlocked] = useState(false);
  const [cloudSettings, setCloudSettings] = useState<StoreSettings | null>(null);
  const [settingsCloudBlocked, setSettingsCloudBlocked] = useState(false);
  const [bookingsCloudBlocked, setBookingsCloudBlocked] = useState(false);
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

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Live Firestore listener for active categories
  useEffect(() => {
    const q = query(
      collection(db, 'categories'),
      where('isActive', '==', true),
      limit(50),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const items: CategoryDef[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: String(data.id ?? d.id),
              label: String(data.label ?? d.id),
              sortOrder: Number(data.sortOrder ?? 99),
              isActive: Boolean(data.isActive),
              isDefault: data.isDefault === true,
            };
          })
          .sort((a, b) => a.sortOrder - b.sortOrder);
        setCloudCategories(items);
        if (items.length > 0) {
          setHasSeenCloudCatalog(true);
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'categories');
      },
    );
    return unsub;
  }, []);

  // Live Firestore listener for equipment catalog (admins see active + deactivated; renters see active only)
  useEffect(() => {
    const q = isAdmin
      ? query(collection(db, 'equipment'), limit(50))
      : query(
          collection(db, 'equipment'),
          where('isActive', '==', true),
          limit(50),
        );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const items: EquipmentItem[] = snap.docs.map((d) => {
          const data = d.data();
          const parsedBundle = sanitizeBundleItems(data.bundleItems);
          const parsedComponents = sanitizeEquipmentComponents(data.components);
          return {
            id: String(data.id ?? d.id),
            title: String(data.title ?? ''),
            brand: String(data.brand ?? ''),
            category: String(data.category ?? 'cameras'),
            sku: String(data.sku ?? ''),
            dailyRate: Number(data.dailyRate ?? 0),
            totalUnits: Number(data.totalUnits ?? 1),
            summary: String(data.summary ?? ''),
            specsSummary: String(data.specsSummary ?? ''),
            mountOrOutput: String(data.mountOrOutput ?? ''),
            imageKey: String(data.imageKey ?? ''),
            unitType: normalizeEquipmentUnitType(data.unitType),
            ...(parsedBundle ? { bundleItems: parsedBundle } : {}),
            ...(parsedComponents ? { components: parsedComponents } : {}),
            isActive: data.isActive !== false,
          };
        });
        setCloudEquipment(items);
        if (items.length > 0) {
          setHasSeenCloudCatalog(true);
        }
        setCloudLoaded(true);
      },
      (error) => {
        setCloudLoaded(true);
        handleFirestoreError(error, OperationType.LIST, 'equipment');
      },
    );
    return unsub;
  }, [authReady, isAdmin]);

  // Live Firestore listener for active availability blocks
  useEffect(() => {
    const q = query(
      collection(db, 'availability_blocks'),
      where('status', 'in', ['confirmed', 'checked_out']),
      limit(100),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows: AvailabilityBlock[] = snap.docs.map((d) => {
          const data = d.data();
          const createdTs = data.createdAt?.toDate?.();
          const parsedSelectedDates = Array.isArray(data.selectedDates)
            ? normalizeSelectedDates(data.selectedDates.map(String))
            : undefined;
          return {
            id: d.id,
            bookingId: String(data.bookingId ?? ''),
            equipmentId: String(data.equipmentId ?? ''),
            ownerId: String(data.ownerId ?? ''),
            startDate: String(data.startDate ?? ''),
            endDate: String(data.endDate ?? ''),
            selectedDates:
              parsedSelectedDates && parsedSelectedDates.length > 0
                ? parsedSelectedDates
                : undefined,
            quantity: Number(data.quantity ?? 1),
            status: (data.status as AvailabilityBlock['status']) ?? 'confirmed',
            createdAtIso: createdTs ? createdTs.toISOString() : undefined,
            source: 'cloud',
          };
        });
        setCloudBlocks(rows);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'availability_blocks');
      },
    );
    return unsub;
  }, []);

  // Live Firestore listener for current user's bookings (gated on authReady + uid)
  useEffect(() => {
    if (!authReady || !user?.uid) {
      setCloudBookings([]);
      return;
    }

    const q = isAdmin
      ? query(collection(db, 'bookings'), limit(50))
      : query(
          collection(db, 'bookings'),
          where('userId', '==', user.uid),
          limit(50),
        );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows: BookingRecord[] = snap.docs.map((d) => {
          const data = d.data();
          const createdTs = data.createdAt?.toDate?.();
          const parsedSelectedDates = Array.isArray(data.selectedDates)
            ? normalizeSelectedDates(data.selectedDates.map(String))
            : undefined;
          return {
            id: d.id,
            userId: String(data.userId ?? ''),
            productionTitle: String(data.productionTitle ?? ''),
            contactName: String(data.contactName ?? ''),
            contactEmail: String(data.contactEmail ?? ''),
            contactPhone:
              typeof data.contactPhone === 'string' ? data.contactPhone : undefined,
            fulfillmentMethod: isValidFulfillmentMethod(data.fulfillmentMethod)
              ? data.fulfillmentMethod
              : 'pickup',
            pickupWindow: isValidPickupWindow(data.pickupWindow)
              ? data.pickupWindow
              : undefined,
            deliveryAddress:
              typeof data.deliveryAddress === 'string' ? data.deliveryAddress : undefined,
            deliveryLat:
              typeof data.deliveryLat === 'number' && Number.isFinite(data.deliveryLat)
                ? data.deliveryLat
                : undefined,
            deliveryLng:
              typeof data.deliveryLng === 'number' && Number.isFinite(data.deliveryLng)
                ? data.deliveryLng
                : undefined,
            deliveryDistanceKm:
              typeof data.deliveryDistanceKm === 'number' &&
              Number.isFinite(data.deliveryDistanceKm)
                ? data.deliveryDistanceKm
                : undefined,
            deliveryFee:
              typeof data.deliveryFee === 'number' && Number.isFinite(data.deliveryFee)
                ? data.deliveryFee
                : undefined,
            deliveryNotes:
              typeof data.deliveryNotes === 'string' ? data.deliveryNotes : undefined,
            returnMethod: isValidReturnMethod(data.returnMethod)
              ? data.returnMethod
              : undefined,
            returnWindow: isValidReturnTimeWindow(data.returnWindow)
              ? data.returnWindow
              : undefined,
            returnAddress:
              typeof data.returnAddress === 'string' ? data.returnAddress : undefined,
            returnLat:
              typeof data.returnLat === 'number' && Number.isFinite(data.returnLat)
                ? data.returnLat
                : undefined,
            returnLng:
              typeof data.returnLng === 'number' && Number.isFinite(data.returnLng)
                ? data.returnLng
                : undefined,
            returnDistanceKm:
              typeof data.returnDistanceKm === 'number' &&
              Number.isFinite(data.returnDistanceKm)
                ? data.returnDistanceKm
                : undefined,
            returnFee:
              typeof data.returnFee === 'number' && Number.isFinite(data.returnFee)
                ? data.returnFee
                : undefined,
            returnNotes:
              typeof data.returnNotes === 'string' ? data.returnNotes : undefined,
            termsAccepted:
              typeof data.termsAccepted === 'boolean' ? data.termsAccepted : undefined,
            paymentMethod: isValidPaymentMethod(data.paymentMethod)
              ? data.paymentMethod
              : 'bank_transfer',
            startDate: String(data.startDate ?? ''),
            endDate: String(data.endDate ?? ''),
            selectedDates:
              parsedSelectedDates && parsedSelectedDates.length > 0
                ? parsedSelectedDates
                : undefined,
            billableDays: Number(data.billableDays ?? 1),
            subtotalAmount:
              typeof data.subtotalAmount === 'number' && Number.isFinite(data.subtotalAmount)
                ? data.subtotalAmount
                : undefined,
            discountAmount:
              typeof data.discountAmount === 'number' && Number.isFinite(data.discountAmount)
                ? data.discountAmount
                : undefined,
            couponCode: typeof data.couponCode === 'string' ? data.couponCode : undefined,
            totalAmount: Number(data.totalAmount ?? 0),
            itemsSummary: String(data.itemsSummary ?? ''),
            lineItems: Array.isArray(data.lineItems)
              ? (data.lineItems as KitLineItem[])
              : [],
            status: (data.status as BookingStatus) ?? 'confirmed',
            pickupChecklist: parseStoredPhaseChecklist(data.pickupChecklist),
            returnChecklist: parseStoredPhaseChecklist(data.returnChecklist),
            createdAtIso: createdTs ? createdTs.toISOString() : undefined,
            source: 'cloud',
          };
        });
        setCloudBookings(rows);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'bookings');
      },
    );
    return unsub;
  }, [authReady, user?.uid, isAdmin]);

  // Live Firestore listener for promotional coupons (graceful fallback if rules not yet deployed)
  useEffect(() => {
    const q = isAdmin
      ? query(collection(db, 'coupons'), limit(50))
      : query(
          collection(db, 'coupons'),
          where('isActive', '==', true),
          limit(50),
        );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setCouponsCloudBlocked(false);
        const items: CouponCode[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: String(data.id ?? d.id),
            code: String(data.code ?? d.id).toUpperCase(),
            title: String(data.title ?? ''),
            discountType: data.discountType === 'fixed' ? 'fixed' : 'percent',
            discountValue: Number(data.discountValue ?? 0),
            maxDiscountAmount:
              data.maxDiscountAmount !== undefined
                ? Number(data.maxDiscountAmount)
                : undefined,
            minOrderAmount: Number(data.minOrderAmount ?? 0),
            usageLimit: Number(data.usageLimit ?? 0),
            usedCount: Number(data.usedCount ?? 0),
            validFrom: typeof data.validFrom === 'string' ? data.validFrom : undefined,
            validUntil: typeof data.validUntil === 'string' ? data.validUntil : undefined,
            isActive: data.isActive !== false,
            notes: typeof data.notes === 'string' ? data.notes : undefined,
          };
        });
        setCloudCoupons(items);
        if (items.length > 0) {
          setHasSeenCloudCoupons(true);
        }
      },
      (error) => {
        if (isFirestorePermissionDenied(error)) {
          setCouponsCloudBlocked(true);
          return;
        }
        handleFirestoreError(error, OperationType.LIST, 'coupons');
      },
    );
    return unsub;
  }, [authReady, isAdmin]);

  // Live Firestore listener for store operational settings (graceful fallback if rules not yet deployed)
  useEffect(() => {
    const ref = doc(db, 'settings', 'store_config');
    const unsub = onSnapshot(
      ref,
      (snap) => {
        setSettingsCloudBlocked(false);
        if (!snap.exists()) {
          setCloudSettings(null);
          return;
        }
        const data = snap.data();
        setCloudSettings(
          normalizeLegacyStoreSettings({
            houseName: typeof data.houseName === 'string' ? data.houseName : undefined,
            address: typeof data.address === 'string' ? data.address : undefined,
            operatingHours:
              typeof data.operatingHours === 'string' ? data.operatingHours : undefined,
            supportEmail:
              typeof data.supportEmail === 'string' ? data.supportEmail : undefined,
            holdDurationMinutes:
              typeof data.holdDurationMinutes === 'number'
                ? data.holdDurationMinutes
                : undefined,
            maxRentalDays:
              typeof data.maxRentalDays === 'number' ? data.maxRentalDays : undefined,
            coiNotice: typeof data.coiNotice === 'string' ? data.coiNotice : undefined,
          }),
        );
      },
      (error) => {
        if (isFirestorePermissionDenied(error)) {
          setSettingsCloudBlocked(true);
          return;
        }
        handleFirestoreError(error, OperationType.GET, 'settings/store_config');
      },
    );
    return unsub;
  }, []);

  const { usingCloudCatalog, useCloudEquipment, useCloudCategories } = useMemo(
    () =>
      resolveCloudCatalogState({
        cloudEquipmentCount: cloudEquipment.length,
        cloudCategoriesCount: cloudCategories.length,
        hasSeenCloudCatalog,
      }),
    [cloudEquipment.length, cloudCategories.length, hasSeenCloudCatalog],
  );

  const useCloudCoupons =
    !couponsCloudBlocked && (cloudCoupons.length > 0 || hasSeenCloudCoupons);

  const couponList = useMemo(() => {
    const source = useCloudCoupons ? cloudCoupons : localCoupons;
    return [...source].sort((a, b) => a.code.localeCompare(b.code));
  }, [useCloudCoupons, cloudCoupons, localCoupons]);

  const storeSettings = useMemo(
    () => (!settingsCloudBlocked && cloudSettings ? cloudSettings : localSettings),
    [settingsCloudBlocked, cloudSettings, localSettings],
  );

  const rulesDeployNeeded =
    isAdmin &&
    usingCloudCatalog &&
    (couponsCloudBlocked || settingsCloudBlocked || bookingsCloudBlocked);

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
      const meta = paymentMeta[blk.bookingId];
      if (!meta?.paymentStatus) return blk;
      return {
        ...blk,
        paymentStatus: meta.paymentStatus,
      };
    });
  }, [usingCloudCatalog, cloudBlocks, seedBlocks, localBlocks, paymentMeta]);

  const allBookings = useMemo(() => {
    const merged = [...cloudBookings, ...localBookings].map((b) => {
      const meta = paymentMeta[b.id];
      if (!meta) return b;
      return {
        ...b,
        ...meta,
      };
    });
    return merged.sort((a, b) => (b.createdAtIso ?? b.startDate).localeCompare(a.createdAtIso ?? a.startDate));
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

  const seedCloudCatalog = useCallback(async () => {
    if (!isAdmin) return;
    setIsSyncingCatalog(true);
    try {
      const batch = writeBatch(db);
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

      for (const cat of allCats) {
        batch.set(doc(db, 'categories', cat.id), {
          ...cat,
          updatedAt: serverTimestamp(),
        });
      }
      for (const item of itemsToSeed) {
        batch.set(
          doc(db, 'equipment', item.id),
          buildFirestoreEquipmentPayload(item),
        );
      }
      await batch.commit();
      setHasSeenCloudCatalog(true);
      setActionBanner('Katalog dan kategori disinkronkan ke Firestore untuk pelacakan multi-pengguna waktu nyata.');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'equipment');
    } finally {
      setIsSyncingCatalog(false);
    }
  }, [isAdmin, cloudCategories, cloudEquipment, hasSeenCloudCatalog, localCategories, localEquipment]);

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

      if (isAdmin && usingCloudCatalog) {
        try {
          await setDoc(
            doc(db, 'equipment', normalizedItem.id),
            buildFirestoreEquipmentPayload(normalizedItem),
          );
          setHasSeenCloudCatalog(true);
          setLocalEquipmentComponents((prev) => {
            if (!(normalizedItem.id in prev)) return prev;
            const copy = { ...prev };
            delete copy[normalizedItem.id];
            return copy;
          });
        } catch (error) {
          if (isFirestorePermissionDenied(error) && cleanComponents) {
            try {
              await setDoc(
                doc(db, 'equipment', normalizedItem.id),
                buildFirestoreEquipmentPayload(normalizedItem, {
                  omitComponents: true,
                }),
              );
              setHasSeenCloudCatalog(true);
              setLocalEquipmentComponents((prev) => ({
                ...prev,
                [normalizedItem.id]: cleanComponents,
              }));
              setActionBanner(
                `Produk "${normalizedItem.title}" tersimpan ke cloud. Daftar komponennya disimpan lokal (deploy firestore.rules untuk sinkronisasi cloud).`,
              );
              return;
            } catch (fallbackErr) {
              handleFirestoreError(
                fallbackErr,
                OperationType.WRITE,
                `equipment/${normalizedItem.id}`,
              );
            }
          }
          handleFirestoreError(error, OperationType.WRITE, `equipment/${normalizedItem.id}`);
        }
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
    [canEditCatalog, equipmentList, isAdmin, usingCloudCatalog],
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

      if (usingCloudCatalog) {
        try {
          setHasSeenCloudCatalog(true);
          await updateDoc(doc(db, 'equipment', equipment.id), {
            isActive: targetActive,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `equipment/${equipment.id}`);
        }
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
    [isAdmin, usingCloudCatalog],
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

      if (isAdmin && usingCloudCatalog) {
        try {
          setHasSeenCloudCatalog(true);
          await deleteDoc(doc(db, 'equipment', equipmentId));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, `equipment/${equipmentId}`);
        }
        return;
      }

      setLocalEquipment((prev) => prev.filter((e) => e.id !== equipmentId));
    },
    [canEditCatalog, equipmentList, isAdmin, usingCloudCatalog],
  );

  const upsertCategory = useCallback(
    async (category: CategoryDef) => {
      if (!canEditCatalog) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat mengedit kategori.');
      }

      if (isAdmin && usingCloudCatalog) {
        try {
          await setDoc(doc(db, 'categories', category.id), {
            id: category.id,
            label: category.label,
            sortOrder: category.sortOrder,
            isActive: category.isActive,
            ...(category.isDefault !== undefined
              ? { isDefault: Boolean(category.isDefault) }
              : {}),
            updatedAt: serverTimestamp(),
          });
          setHasSeenCloudCatalog(true);
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `categories/${category.id}`);
        }
      }

      setLocalCategories((prev) => {
        const exists = prev.some((c) => c.id === category.id);
        const next = exists
          ? prev.map((c) => (c.id === category.id ? category : c))
          : [...prev, category];
        return next.sort((a, b) => a.sortOrder - b.sortOrder);
      });
    },
    [canEditCatalog, isAdmin, usingCloudCatalog],
  );

  const deleteCategory = useCallback(
    async (categoryId: string) => {
      if (!canEditCatalog) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat menghapus kategori.');
      }

      if (isAdmin && usingCloudCatalog) {
        try {
          setHasSeenCloudCatalog(true);
          await deleteDoc(doc(db, 'categories', categoryId));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, `categories/${categoryId}`);
        }
      }

      setLocalCategories((prev) => prev.filter((c) => c.id !== categoryId));
    },
    [canEditCatalog, isAdmin, usingCloudCatalog],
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

      if (isAdmin && usingCloudCatalog) {
        try {
          const batch = writeBatch(db);
          for (const cat of updatedCategories) {
            batch.set(doc(db, 'categories', cat.id), {
              ...cat,
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
          setHasSeenCloudCatalog(true);
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'categories');
        }
      }

      setLocalCategories(updatedCategories);
      setActionBanner('Kategori peralatan default diperbarui.');
    },
    [canEditCatalog, categoryList, isAdmin, usingCloudCatalog],
  );

  const reorderCategories = useCallback(
    async (nextOrdered: CategoryDef[]) => {
      if (!canEditCatalog) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat mengatur ulang urutan kategori.');
      }

      if (isAdmin && usingCloudCatalog && cloudCategories.length > 0) {
        const currentOrderById = new Map(
          cloudCategories.map((c) => [c.id, c.sortOrder]),
        );
        const batch = writeBatch(db);
        let changedCount = 0;

        for (const cat of nextOrdered) {
          if (!currentOrderById.has(cat.id)) {
            batch.set(doc(db, 'categories', cat.id), {
              ...cat,
              updatedAt: serverTimestamp(),
            });
            changedCount++;
          } else if (currentOrderById.get(cat.id) !== cat.sortOrder) {
            batch.update(doc(db, 'categories', cat.id), {
              sortOrder: cat.sortOrder,
              updatedAt: serverTimestamp(),
            });
            changedCount++;
          }
        }

        if (changedCount === 0) return;
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'categories');
        }
      }

      setLocalCategories(nextOrdered);
    },
    [canEditCatalog, isAdmin, usingCloudCatalog, cloudCategories],
  );

  const updateEquipmentUnits = useCallback(
    async (equipment: EquipmentItem, nextUnits: number) => {
      const clamped = Math.max(0, Math.min(50, nextUnits));
      await upsertEquipment({ ...equipment, totalUnits: clamped });
    },
    [upsertEquipment],
  );

  const upsertCoupon = useCallback(
    async (coupon: CouponCode) => {
      if (!isAdmin) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat mengelola kode promo.');
      }
      const normalized: CouponCode = {
        ...coupon,
        id: normalizeCouponCode(coupon.code),
        code: normalizeCouponCode(coupon.code),
      };

      if (usingCloudCatalog && !couponsCloudBlocked) {
        try {
          await setDoc(
            doc(db, 'coupons', normalized.id),
            buildFirestoreCouponPayload(normalized),
          );
          setHasSeenCloudCoupons(true);
          setActionBanner(`Kode promo ${normalized.code} berhasil disimpan ke cloud.`);
          return;
        } catch (error) {
          if (isFirestorePermissionDenied(error)) {
            setCouponsCloudBlocked(true);
          } else {
            handleFirestoreError(error, OperationType.WRITE, `coupons/${normalized.id}`);
          }
        }
      }

      setLocalCoupons((prev) => {
        const exists = prev.some((c) => c.id === normalized.id);
        return exists
          ? prev.map((c) => (c.id === normalized.id ? normalized : c))
          : [...prev, normalized];
      });
      setActionBanner(
        couponsCloudBlocked
          ? `Kode promo ${normalized.code} disimpan lokal (deploy firestore.rules untuk sinkronisasi cloud).`
          : `Kode promo ${normalized.code} berhasil disimpan.`,
      );
    },
    [isAdmin, usingCloudCatalog, couponsCloudBlocked],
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
      if (usingCloudCatalog && !couponsCloudBlocked) {
        try {
          await deleteDoc(doc(db, 'coupons', couponId));
          setActionBanner(`Kode promo ${couponId} telah dihapus.`);
          return;
        } catch (error) {
          if (isFirestorePermissionDenied(error)) {
            setCouponsCloudBlocked(true);
          } else {
            handleFirestoreError(error, OperationType.DELETE, `coupons/${couponId}`);
          }
        }
      }
      setLocalCoupons((prev) => prev.filter((c) => c.id !== couponId));
      setActionBanner(`Kode promo ${couponId} telah dihapus.`);
    },
    [isAdmin, usingCloudCatalog, couponsCloudBlocked],
  );

  const seedCloudCoupons = useCallback(async () => {
    if (!isAdmin || couponsCloudBlocked) return;
    setIsSyncingCatalog(true);
    try {
      const source = localCoupons.length > 0 ? localCoupons : SEED_COUPONS;
      const batch = writeBatch(db);
      for (const coupon of source) {
        batch.set(
          doc(db, 'coupons', coupon.code),
          buildFirestoreCouponPayload(coupon),
        );
      }
      await batch.commit();
      setHasSeenCloudCoupons(true);
      setActionBanner('Daftar kupon promo disinkronkan ke Firestore.');
    } catch (error) {
      if (isFirestorePermissionDenied(error)) {
        setCouponsCloudBlocked(true);
        setActionBanner(
          'Aturan Firestore untuk kupon belum dideploy. Kupon tetap berjalan di penyimpanan lokal.',
        );
      } else {
        handleFirestoreError(error, OperationType.WRITE, 'coupons');
      }
    } finally {
      setIsSyncingCatalog(false);
    }
  }, [isAdmin, couponsCloudBlocked, localCoupons]);

  const saveStoreSettings = useCallback(
    async (nextSettings: StoreSettings) => {
      if (!isAdmin) {
        throw new Error('Hanya Admin Rumah Sewa yang dapat mengubah pengaturan toko.');
      }
      if (usingCloudCatalog && !settingsCloudBlocked) {
        try {
          await setDoc(
            doc(db, 'settings', 'store_config'),
            buildFirestoreSettingsPayload(nextSettings),
          );
          setActionBanner('Pengaturan rumah sewa berhasil disimpan ke cloud.');
          return;
        } catch (error) {
          if (isFirestorePermissionDenied(error)) {
            setSettingsCloudBlocked(true);
          } else {
            handleFirestoreError(error, OperationType.WRITE, 'settings/store_config');
          }
        }
      }
      setLocalSettings(nextSettings);
      setActionBanner(
        settingsCloudBlocked
          ? 'Pengaturan disimpan lokal (deploy firestore.rules untuk sinkronisasi cloud).'
          : 'Pengaturan rumah sewa berhasil disimpan.',
      );
    },
    [isAdmin, usingCloudCatalog, settingsCloudBlocked],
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
        // Re-verify real-time physical & linked set availability right before committing
        const freshNowMs = Date.now();
        const activeDates = normalizeSelectedDates(selectedDates);
        const spanStart = activeDates[0] ?? startDate;
        const spanEnd = activeDates[activeDates.length - 1] ?? endDate;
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
          const couponMetaFields: Partial<StoredPaymentMeta> = {
            ...(appliedCoupon
              ? {
                  subtotalAmount: pricing.finalTotal,
                  discountAmount,
                  couponCode: appliedCoupon.code,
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
                'MIDTRANS_SERVER_KEY belum diatur di AI Studio Secrets. Penahanan pesanan aktif secara lokal; tambahkan Server Key Sandbox Midtrans Anda untuk membuat kode BCA VA dan QRIS langsung.',
            };
            setPaymentMeta((prev) => ({
              ...prev,
              [baseBooking.id]: unconfiguredMeta,
            }));
            return { ...baseBooking, ...unconfiguredMeta };
          }

          let nextMeta: StoredPaymentMeta;
          try {
            const response = await fetch('/api/payments/create', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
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
                ...(appliedCoupon
                  ? {
                      couponCode: appliedCoupon.code,
                      discountAmount,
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

        // Use atomic Firestore batch if signed in with verified email AND cloud catalog is active
        if (user && user.emailVerified && usingCloudCatalog) {
          const canWriteCouponFieldsToCloud =
            !couponsCloudBlocked && !settingsCloudBlocked;
          const batch = writeBatch(db);
          const bookingRef = doc(db, 'bookings', bookingId);

          batch.set(bookingRef, {
            userId: user.uid,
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
            ...(appliedCoupon && canWriteCouponFieldsToCloud
              ? {
                  subtotalAmount: pricing.finalTotal,
                  discountAmount,
                  couponCode: appliedCoupon.code,
                }
              : {}),
            totalAmount: itemsTotalWithFees,
            itemsSummary,
            lineItems: lineItems.slice(0, 10),
            status: 'confirmed',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          for (const demand of physicalDemands) {
            const blockId = generateId('blk');
            batch.set(doc(db, 'availability_blocks', blockId), {
              bookingId,
              equipmentId: demand.equipmentId,
              ownerId: user.uid,
              startDate: spanStart,
              endDate: spanEnd,
              selectedDates: activeDates,
              quantity: Math.min(50, demand.quantity),
              status: 'confirmed',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }

          if (
            appliedCoupon &&
            canWriteCouponFieldsToCloud &&
            cloudCoupons.some((c) => c.id === appliedCoupon!.id)
          ) {
            batch.update(doc(db, 'coupons', appliedCoupon.id), {
              usedCount: increment(1),
              updatedAt: serverTimestamp(),
            });
          }

          let committedToCloud = false;
          try {
            await batch.commit();
            committedToCloud = true;
            setBookingsCloudBlocked(false);
          } catch (error) {
            if (isFirestorePermissionDenied(error)) {
              console.error(
                'Firestore Error (fallback ke simpan lokal): ',
                JSON.stringify({
                  error: error instanceof Error ? error.message : String(error),
                  operationType: OperationType.WRITE,
                  path: `bookings/${bookingId}`,
                  userId: user.uid,
                }),
              );
              setBookingsCloudBlocked(true);
              setActionBanner(
                'Pesanan disimpan sementara di penyimpanan lokal (penahanan & pembayaran tetap aktif). Publish ulang firestore.rules di Firebase Console agar pesanan antar & kurir tersinkron ke cloud.',
              );
            } else {
              handleFirestoreError(error, OperationType.WRITE, `bookings/${bookingId}`);
            }
          }

          if (committedToCloud) {
            if (appliedCoupon) {
              setLocalCoupons((prev) =>
                prev.map((c) =>
                  c.id === appliedCoupon!.id
                    ? { ...c, usedCount: c.usedCount + 1 }
                    : c,
                ),
              );
            }

            const created: BookingRecord = {
              id: bookingId,
              userId: user.uid,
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
              createdAtIso: new Date().toISOString(),
              source: 'cloud',
            };
            const enrichedCloud = await initiateGatewayPayment(created);
            setNowMs(Date.now());
            setKitQuantities({});
            return enrichedCloud;
          }
        }

        // Local hold persistence for guest preview or unseeded catalog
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
      paymentGatewayConfig,
      couponList,
      cloudCoupons,
      couponsCloudBlocked,
      settingsCloudBlocked,
      today,
    ],
  );

  const refreshBookingPaymentStatus = useCallback(
    async (bookingId: string): Promise<StoredPaymentMeta | null> => {
      try {
        const res = await fetch(
          `/api/payments/${encodeURIComponent(bookingId)}/status`,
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
          paymentGatewayMode: data.mode ?? paymentMeta[bookingId]?.paymentGatewayMode ?? 'sandbox',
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
        setNowMs(Date.now());
        return updatedMeta;
      } catch {
        return null;
      }
    },
    [paymentMeta],
  );

  const cancelReservation = useCallback(
    async (booking: BookingRecord) => {
      if (booking.source === 'cloud' && user) {
        const relatedBlocks = cloudBlocks.filter(
          (b) => b.bookingId === booking.id && b.status !== 'cancelled',
        );
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'bookings', booking.id), {
            status: 'cancelled',
            updatedAt: serverTimestamp(),
          });
          for (const blk of relatedBlocks) {
            batch.update(doc(db, 'availability_blocks', blk.id), {
              status: 'cancelled',
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `bookings/${booking.id}`);
        }
        return;
      }

      setLocalBookings((prev) =>
        prev.map((b) => (b.id === booking.id ? { ...b, status: 'cancelled' } : b)),
      );
      setLocalBlocks((prev) =>
        prev.filter((blk) => blk.bookingId !== booking.id),
      );
    },
    [user, cloudBlocks],
  );

  const updateBookingStatusAdmin = useCallback(
    async (booking: BookingRecord, nextStatus: BookingStatus) => {
      if (!isAdmin) return;
      const blockStatus =
        nextStatus === 'returned' || nextStatus === 'cancelled'
          ? 'cancelled'
          : nextStatus;

      if (booking.source === 'cloud') {
        const relatedBlocks = cloudBlocks.filter((b) => b.bookingId === booking.id);
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'bookings', booking.id), {
            status: nextStatus,
            updatedAt: serverTimestamp(),
          });
          for (const blk of relatedBlocks) {
            batch.update(doc(db, 'availability_blocks', blk.id), {
              status: blockStatus,
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `bookings/${booking.id}`);
        }
        return;
      }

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
    [isAdmin, cloudBlocks],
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
      const fieldKey = phase === 'pickup' ? 'pickupChecklist' : 'returnChecklist';
      const nextStatus = resolveStatusFromChecklist(booking.status, phase, sanitized);
      const statusChanged = nextStatus !== booking.status;

      if (booking.source === 'cloud' && user && user.emailVerified) {
        try {
          if (statusChanged) {
            const relatedBlocks = cloudBlocks.filter((b) => b.bookingId === booking.id);
            const blockStatus =
              nextStatus === 'returned' || nextStatus === 'cancelled'
                ? 'cancelled'
                : nextStatus;
            const batch = writeBatch(db);
            batch.update(doc(db, 'bookings', booking.id), {
              [fieldKey]: sanitized,
              status: nextStatus,
              updatedAt: serverTimestamp(),
            });
            for (const blk of relatedBlocks) {
              batch.update(doc(db, 'availability_blocks', blk.id), {
                status: blockStatus,
                updatedAt: serverTimestamp(),
              });
            }
            await batch.commit();
          } else {
            await updateDoc(doc(db, 'bookings', booking.id), {
              [fieldKey]: sanitized,
              updatedAt: serverTimestamp(),
            });
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `bookings/${booking.id}`);
        }
        return;
      }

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
    [isAdmin, user, cloudBlocks],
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
    isSyncingCatalog,
    actionBanner,
    setActionBanner,
    equipmentList,
    activeEquipmentList,
    categoryList,
    couponList,
    storeSettings,
    useCloudCoupons,
    bookingsCloudBlocked,
    rulesDeployNeeded,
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
