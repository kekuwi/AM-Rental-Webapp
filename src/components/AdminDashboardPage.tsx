import { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  LayoutDashboard,
  Layers,
  Link2,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  ShoppingBag,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AvailabilityBlock,
  BookingChecklistPhase,
  BookingPhaseChecklist,
  BookingRecord,
  BookingStatus,
  BundleComponent,
  CategoryDef,
  CouponCode,
  CouponDiscountType,
  EquipmentComponentItem,
  EquipmentItem,
  EquipmentUnitType,
  StoreSettings,
} from '../types/rental';
import {
  computeCatalogAvailabilityMap,
  computeLinkedSetTotalUnitsFromComponents,
  formatCountdownMmSs,
  formatPaymentMethodLabel,
  formatRupiah,
  formatSelectedDatesLabel,
  getRemainingHoldMs,
  isHoldExpired,
  isLinkedPackageSet,
  MAX_BUNDLE_COMPONENT_QTY,
  MAX_BUNDLE_COMPONENTS,
  MAX_DAILY_RATE_IDR,
} from '../utils/availability';
import { getChecklistProgress, resolvePhaseChecklist } from '../utils/bookingChecklist';
import {
  formatFulfillmentShortLabel,
  formatReturnShortLabel,
  formatShortTimeWindow,
} from '../utils/delivery';
import {
  canDeleteCategory,
  canDeleteEquipment,
  detectImageMode,
  EQUIPMENT_UNIT_TYPES,
  formatCatalogErrorMessage,
  getDefaultCategory,
  getStockUnitLabel,
  isEquipmentRentable,
  MAX_EQUIPMENT_COMPONENT_LABEL_LEN,
  MAX_EQUIPMENT_COMPONENT_QTY,
  MAX_EQUIPMENT_COMPONENTS,
  moveCategoryInList,
  normalizeEquipmentUnitType,
  resolveSelectedCategoryId,
  validateCategoryForm,
  validateEquipmentForm,
  type EquipmentFormValues,
  type ImageSourceMode,
} from '../utils/catalogEditor';
import {
  normalizeCouponCode,
  validateCouponForm,
  validateStoreSettings,
  type CouponFormValues,
} from '../utils/coupons';
import { formatWhatsAppDisplay, normalizeWhatsAppNumber } from '../utils/whatsapp';
import type { StorageConfig } from '../utils/apiClient';
import { BookingDetailModal } from './BookingDetailModal';
import { EquipmentArtwork } from './EquipmentArtwork';

export type AdminDashboardTab =
  | 'overview'
  | 'inventory'
  | 'coupons'
  | 'orders'
  | 'settings';

interface AdminDashboardPageProps {
  initialTab?: AdminDashboardTab;
  today: string;
  nowMs: number;
  user: User | null;
  isAdmin: boolean;
  canEditCatalog: boolean;
  usingCloudCatalog: boolean;
  useCloudCoupons: boolean;
  storageConfig: StorageConfig | null;
  isSyncingCatalog: boolean;
  equipmentList: EquipmentItem[];
  categoryList: CategoryDef[];
  couponList: CouponCode[];
  storeSettings: StoreSettings;
  allBlocks: AvailabilityBlock[];
  allBookings: BookingRecord[];
  selectedDates: string[];
  paymentGatewayConfig: {
    configured: boolean;
    mode: 'sandbox' | 'production';
  } | null;
  actionBanner: string | null;
  onDismissBanner: () => void;
  onBackToStorefront: () => void;
  onSignIn: () => void;
  onSeedCloudCatalog: () => Promise<void>;
  onSeedCloudCoupons: () => Promise<void>;
  onUpsertEquipment: (item: EquipmentItem) => Promise<void>;
  onUploadEquipmentImage: (
    file: File,
  ) => Promise<{ url: string; approxBytes: number; storage: 'vercel-blob' | 'inline' }>;
  onToggleEquipmentActive: (equipment: EquipmentItem, nextActive?: boolean) => Promise<void>;
  onDeleteEquipment: (equipmentId: string) => Promise<void>;
  onUpdateEquipmentUnits: (equipment: EquipmentItem, nextUnits: number) => Promise<void>;
  onUpsertCategory: (category: CategoryDef) => Promise<void>;
  onDeleteCategory: (categoryId: string) => Promise<void>;
  onSetDefaultCategory: (categoryId: string) => Promise<void>;
  onReorderCategories: (categories: CategoryDef[]) => Promise<void>;
  onUpsertCoupon: (coupon: CouponCode) => Promise<void>;
  onToggleCouponActive: (coupon: CouponCode) => Promise<void>;
  onDeleteCoupon: (couponId: string) => Promise<void>;
  onSaveStoreSettings: (settings: StoreSettings) => Promise<void>;
  onCancelBooking: (booking: BookingRecord) => Promise<void>;
  onUpdateBookingStatusAdmin: (booking: BookingRecord, status: BookingStatus) => Promise<void>;
  onSaveBookingChecklist: (
    booking: BookingRecord,
    phase: BookingChecklistPhase,
    checklist: BookingPhaseChecklist,
  ) => Promise<void>;
  onRefreshPaymentStatus: (bookingId: string) => Promise<unknown>;
}

const NAV_ITEMS: Array<{
  id: AdminDashboardTab;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'overview', label: 'Ringkasan', icon: LayoutDashboard },
  { id: 'inventory', label: 'Inventaris', icon: Package },
  { id: 'coupons', label: 'Kupon & Promo', icon: Tag },
  { id: 'orders', label: 'Pesanan', icon: ShoppingBag },
  { id: 'settings', label: 'Pengaturan', icon: Settings },
];

const ORDER_STATUS_LABELS: Record<BookingStatus, string> = {
  confirmed: 'Penahanan Aktif',
  checked_out: 'Diambil',
  returned: 'Dikembalikan',
  cancelled: 'Dibatalkan',
};

function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? '').replace(/\r?\n/g, ' ');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function createEmptyEquipmentForm(defaultCategory: string, isPackageSet = false): EquipmentFormValues {
  return {
    title: '',
    brand: '',
    category: defaultCategory,
    sku: '',
    dailyRate: '2500000',
    totalUnits: isPackageSet ? '1' : '2',
    unitType: isPackageSet ? 'set' : 'pcs',
    summary: '',
    specsSummary: '',
    mountOrOutput: '',
    imageKey: '',
    isPackageSet,
    bundleItems: [],
    components: [],
    isActive: true,
  };
}

function createEmptyCouponForm(): CouponFormValues {
  return {
    code: '',
    title: '',
    discountType: 'percent',
    discountValue: '10',
    maxDiscountAmount: '1500000',
    minOrderAmount: '1000000',
    usageLimit: '100',
    validFrom: '',
    validUntil: '',
    isActive: true,
    notes: '',
  };
}

export function AdminDashboardPage({
  today,
  nowMs,
  user,
  isAdmin,
  usingCloudCatalog,
  useCloudCoupons,
  storageConfig,
  isSyncingCatalog,
  equipmentList,
  categoryList,
  couponList,
  storeSettings,
  allBlocks,
  allBookings,
  selectedDates,
  paymentGatewayConfig,
  actionBanner,
  onDismissBanner,
  onBackToStorefront,
  onSignIn,
  onSeedCloudCatalog,
  onSeedCloudCoupons,
  onUpsertEquipment,
  onUploadEquipmentImage,
  onToggleEquipmentActive,
  onDeleteEquipment,
  onUpdateEquipmentUnits,
  onUpsertCategory,
  onDeleteCategory,
  onSetDefaultCategory,
  onReorderCategories,
  onUpsertCoupon,
  onToggleCouponActive,
  onDeleteCoupon,
  onSaveStoreSettings,
  onCancelBooking,
  onUpdateBookingStatusAdmin,
  onSaveBookingChecklist,
  initialTab = 'overview',
  onRefreshPaymentStatus,
}: AdminDashboardPageProps) {
  const [activeTab, setActiveTab] = useState<AdminDashboardTab>(initialTab);
  const [localFeedback, setLocalFeedback] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  // Inventory state
  const [inventorySubTab, setInventorySubTab] = useState<'items' | 'categories'>('items');
  const [invSearch, setInvSearch] = useState('');
  const [invCategoryFilter, setInvCategoryFilter] = useState('all');
  const [invStatusFilter, setInvStatusFilter] = useState<'all' | 'active' | 'inactive' | 'bundle'>('all');
  const [rateDrafts, setRateDrafts] = useState<Record<string, string>>({});
  const [savingRowId, setSavingRowId] = useState<string | null>(null);
  const [confirmDeleteEquipId, setConfirmDeleteEquipId] = useState<string | null>(null);

  // Equipment drawer/panel form state
  const [equipFormOpen, setEquipFormOpen] = useState(false);
  const [editingEquipId, setEditingEquipId] = useState<string | null>(null);
  const [equipValues, setEquipValues] = useState<EquipmentFormValues>(() =>
    createEmptyEquipmentForm(getDefaultCategory(categoryList)),
  );
  const [equipErrors, setEquipErrors] = useState<Record<string, string>>({});
  const [equipSubmitError, setEquipSubmitError] = useState<string | null>(null);
  const [savingEquip, setSavingEquip] = useState(false);
  const [pickerEquipmentId, setPickerEquipmentId] = useState('');
  const [pickerQty, setPickerQty] = useState('1');
  const [compLabelDraft, setCompLabelDraft] = useState('');
  const [compQtyDraft, setCompQtyDraft] = useState('1');
  const [componentRowKeys, setComponentRowKeys] = useState<string[]>([]);
  const nextComponentRowKeyRef = useRef(1);
  const allocateComponentRowKey = () => `comp-row-${nextComponentRowKeyRef.current++}`;
  const [imageMode, setImageMode] = useState<ImageSourceMode>('upload');
  const [imageDrafts, setImageDrafts] = useState<{ url: string; upload: string }>({
    url: '',
    upload: '',
  });
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadMeta, setUploadMeta] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Categories state
  const [newCategoryLabel, setNewCategoryLabel] = useState('');
  const [newCategoryError, setNewCategoryError] = useState<string | null>(null);
  const [savingCategory, setSavingCategory] = useState(false);
  const [renamingCategoryId, setRenamingCategoryId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);

  // Coupons state
  const [couponSearch, setCouponSearch] = useState('');
  const [couponStatusFilter, setCouponStatusFilter] = useState<'all' | 'active' | 'inactive' | 'expired'>('all');
  const [couponFormOpen, setCouponFormOpen] = useState(false);
  const [editingCouponCode, setEditingCouponCode] = useState<string | null>(null);
  const [couponValues, setCouponValues] = useState<CouponFormValues>(() => createEmptyCouponForm());
  const [couponErrors, setCouponErrors] = useState<Record<string, string>>({});
  const [couponSubmitError, setCouponSubmitError] = useState<string | null>(null);
  const [savingCoupon, setSavingCoupon] = useState(false);
  const [confirmDeleteCouponId, setConfirmDeleteCouponId] = useState<string | null>(null);
  const [deletingCouponId, setDeletingCouponId] = useState<string | null>(null);
  const [togglingCouponId, setTogglingCouponId] = useState<string | null>(null);
  const [copiedCouponCode, setCopiedCouponCode] = useState<string | null>(null);

  // Orders state
  const [orderSearch, setOrderSearch] = useState('');
  const [orderFilter, setOrderFilter] = useState<
    'all' | 'active_hold' | 'paid' | 'checked_out' | 'returned' | 'cancelled' | 'expired'
  >('all');
  const [detailBookingId, setDetailBookingId] = useState<string | null>(null);

  // Settings state
  const [settingsForm, setSettingsForm] = useState<StoreSettings>(storeSettings);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [settingsErrors, setSettingsErrors] = useState<Record<string, string>>({});
  const [savingSettings, setSavingSettings] = useState(false);

  const effectiveSettings = settingsDirty ? settingsForm : storeSettings;

  const categoryLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categoryList) map.set(c.id, c.label);
    return map;
  }, [categoryList]);

  const equipmentMap = useMemo(
    () => new Map(equipmentList.map((e) => [e.id, e])),
    [equipmentList],
  );

  const availabilityById = useMemo(
    () =>
      computeCatalogAvailabilityMap(
        equipmentList,
        allBlocks,
        selectedDates,
        {},
        nowMs,
      ),
    [equipmentList, allBlocks, selectedDates, nowMs],
  );

  const metrics = useMemo(() => {
    let confirmedRevenue = 0;
    let activeOrdersCount = 0;
    let paidOrdersCount = 0;

    for (const bk of allBookings) {
      const expired = isHoldExpired(bk, nowMs);
      if (bk.status !== 'cancelled' && !expired && (bk.paymentStatus === 'paid' || bk.status === 'checked_out' || bk.status === 'returned')) {
        confirmedRevenue += bk.totalAmount;
      }
      if (bk.paymentStatus === 'paid') {
        paidOrdersCount += 1;
      }
      if ((bk.status === 'confirmed' && !expired) || bk.status === 'checked_out') {
        activeOrdersCount += 1;
      }
    }

    const standaloneItems = equipmentList.filter((eq) => !isLinkedPackageSet(eq));
    const totalPhysicalUnits = standaloneItems.reduce((sum, eq) => sum + eq.totalUnits, 0);
    const activeItemsCount = equipmentList.filter((eq) => eq.isActive !== false).length;
    const lowStockCount = standaloneItems.filter((eq) => eq.totalUnits <= 1).length;

    const activeCouponsCount = couponList.filter(
      (c) =>
        c.isActive &&
        (!c.validUntil || today <= c.validUntil) &&
        (c.usageLimit === 0 || c.usedCount < c.usageLimit),
    ).length;
    const totalCouponUses = couponList.reduce((sum, c) => sum + c.usedCount, 0);

    return {
      confirmedRevenue,
      activeOrdersCount,
      paidOrdersCount,
      totalPhysicalUnits,
      activeItemsCount,
      lowStockCount,
      activeCouponsCount,
      totalCouponUses,
    };
  }, [allBookings, nowMs, equipmentList, couponList, today]);

  const filteredEquipment = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    return equipmentList.filter((item) => {
      if (invCategoryFilter !== 'all' && item.category !== invCategoryFilter) return false;
      if (invStatusFilter === 'active' && item.isActive === false) return false;
      if (invStatusFilter === 'inactive' && item.isActive !== false) return false;
      if (invStatusFilter === 'bundle' && !isLinkedPackageSet(item)) return false;
      if (q) {
        const hay = `${item.title} ${item.brand} ${item.sku} ${item.mountOrOutput}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [equipmentList, invSearch, invCategoryFilter, invStatusFilter]);

  const filteredCoupons = useMemo(() => {
    const q = couponSearch.trim().toLowerCase();
    return couponList.filter((c) => {
      const isExpired = Boolean(c.validUntil && today > c.validUntil);
      if (couponStatusFilter === 'active' && (!c.isActive || isExpired)) return false;
      if (couponStatusFilter === 'inactive' && c.isActive) return false;
      if (couponStatusFilter === 'expired' && !isExpired) return false;
      if (q) {
        const hay = `${c.code} ${c.title} ${c.notes ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [couponList, couponSearch, couponStatusFilter, today]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return allBookings.filter((bk) => {
      const expired = isHoldExpired(bk, nowMs);
      if (orderFilter === 'active_hold' && (bk.status !== 'confirmed' || expired)) return false;
      if (orderFilter === 'paid' && bk.paymentStatus !== 'paid') return false;
      if (orderFilter === 'checked_out' && bk.status !== 'checked_out') return false;
      if (orderFilter === 'returned' && bk.status !== 'returned') return false;
      if (orderFilter === 'cancelled' && bk.status !== 'cancelled') return false;
      if (orderFilter === 'expired' && !expired) return false;
      if (q) {
        const hay = `${bk.id} ${bk.productionTitle} ${bk.contactName} ${bk.contactEmail} ${bk.contactPhone ?? ''} ${bk.couponCode ?? ''} ${bk.itemsSummary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allBookings, nowMs, orderFilter, orderSearch]);

  const watchlistEquipment = useMemo(
    () =>
      equipmentList.filter(
        (item) => item.isActive === false || (!isLinkedPackageSet(item) && item.totalUnits <= 1),
      ),
    [equipmentList],
  );

  const standalonePool = useMemo(
    () => equipmentList.filter((e) => !isLinkedPackageSet(e) && e.id !== editingEquipId),
    [equipmentList, editingEquipId],
  );

  const selectedDetailBooking = detailBookingId
    ? (allBookings.find((b) => b.id === detailBookingId) ?? null)
    : null;

  const currentTabTitle =
    NAV_ITEMS.find((t) => t.id === activeTab)?.label ?? 'Ringkasan';

  // --- Equipment Form Helpers ---
  const openCreateEquipment = (asPackageSet: boolean) => {
    setEditingEquipId(null);
    setEquipValues(createEmptyEquipmentForm(getDefaultCategory(categoryList), asPackageSet));
    setEquipErrors({});
    setEquipSubmitError(null);
    setImageMode('upload');
    setImageDrafts({ url: '', upload: '' });
    setUploadMeta(null);
    setUploadError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setPickerEquipmentId(standalonePool[0]?.id ?? '');
    setPickerQty('1');
    setCompLabelDraft('');
    setCompQtyDraft('1');
    setComponentRowKeys([]);
    setEquipFormOpen(true);
  };

  const openEditEquipment = (item: EquipmentItem) => {
    const mode = detectImageMode(item.imageKey);
    const linked = isLinkedPackageSet(item);
    setEditingEquipId(item.id);
    setEquipValues({
      id: item.id,
      title: item.title,
      brand: item.brand,
      category: resolveSelectedCategoryId(item.category, categoryList),
      sku: item.sku,
      dailyRate: String(item.dailyRate),
      totalUnits: String(item.totalUnits),
      unitType: normalizeEquipmentUnitType(item.unitType),
      summary: item.summary,
      specsSummary: item.specsSummary,
      mountOrOutput: item.mountOrOutput,
      imageKey: item.imageKey,
      isPackageSet: linked,
      bundleItems: item.bundleItems ? item.bundleItems.map((b) => ({ ...b })) : [],
      components: item.components ? item.components.map((c) => ({ ...c })) : [],
      isActive: item.isActive !== false,
    });
    setEquipErrors({});
    setEquipSubmitError(null);
    setImageMode(mode);
    setImageDrafts({
      url: mode === 'url' ? item.imageKey : '',
      upload: mode === 'upload' && item.imageKey.startsWith('data:image/') ? item.imageKey : '',
    });
    setUploadMeta(null);
    setUploadError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setPickerEquipmentId(
      equipmentList.find((e) => !isLinkedPackageSet(e) && e.id !== item.id)?.id ?? '',
    );
    setPickerQty('1');
    setCompLabelDraft('');
    setCompQtyDraft('1');
    setComponentRowKeys((item.components ?? []).map(() => allocateComponentRowKey()));
    setEquipFormOpen(true);
  };

  const handleImageFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file) return;
    setUploadingImage(true);
    setUploadError(null);
    try {
      const { url, approxBytes, storage } = await onUploadEquipmentImage(file);
      setImageDrafts((prev) => ({ ...prev, upload: url }));
      setEquipValues((prev) => ({ ...prev, imageKey: url }));
      setEquipErrors((prev) => {
        if (!prev.imageKey) return prev;
        const copy = { ...prev };
        delete copy.imageKey;
        return copy;
      });
      const sizeKb = Math.max(1, Math.round(approxBytes / 1024));
      setUploadMeta(
        storage === 'vercel-blob'
          ? `Vercel Blob (${sizeKb} KB)`
          : `Terunggah lokal (${sizeKb} KB)`,
      );
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Gagal memproses gambar.',
      );
    } finally {
      setUploadingImage(false);
      inputEl.value = '';
    }
  };

  const handleAddBundleComponent = () => {
    if (!pickerEquipmentId) return;
    const qty = Math.max(1, Math.min(MAX_BUNDLE_COMPONENT_QTY, Math.round(Number(pickerQty) || 1)));
    const existing = equipValues.bundleItems ?? [];
    if (existing.some((c) => c.equipmentId === pickerEquipmentId)) return;
    if (existing.length >= MAX_BUNDLE_COMPONENTS) return;
    const nextBundle: BundleComponent[] = [...existing, { equipmentId: pickerEquipmentId, quantity: qty }];
    const computedUnits = computeLinkedSetTotalUnitsFromComponents(nextBundle, equipmentMap);
    setEquipValues((prev) => ({
      ...prev,
      bundleItems: nextBundle,
      totalUnits: String(computedUnits),
    }));
  };

  const handleAddItemComponent = () => {
    const label = compLabelDraft.trim().slice(0, MAX_EQUIPMENT_COMPONENT_LABEL_LEN);
    if (!label) return;
    const qty = Math.max(
      1,
      Math.min(MAX_EQUIPMENT_COMPONENT_QTY, Math.round(Number(compQtyDraft) || 1)),
    );
    const existing = equipValues.components ?? [];
    if (existing.length >= MAX_EQUIPMENT_COMPONENTS) return;
    if (existing.some((c) => c.label.trim().toLowerCase() === label.toLowerCase())) {
      setEquipErrors((prev) => ({
        ...prev,
        components: `Komponen "${label}" sudah ada dalam daftar.`,
      }));
      return;
    }
    const nextComponents: EquipmentComponentItem[] = [
      ...existing,
      { label, quantity: qty },
    ];
    const nextRowKey = allocateComponentRowKey();
    setEquipValues((prev) => ({ ...prev, components: nextComponents }));
    setComponentRowKeys((prev) => [...prev.slice(0, existing.length), nextRowKey]);
    setEquipErrors((prev) => {
      if (!prev.components) return prev;
      const copy = { ...prev };
      delete copy.components;
      return copy;
    });
    setCompLabelDraft('');
    setCompQtyDraft('1');
  };

  const handleSubmitEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setEquipSubmitError(null);

    const effectiveCategory =
      categoryList.length > 0
        ? resolveSelectedCategoryId(equipValues.category, categoryList)
        : equipValues.category.trim();
    const valuesToValidate: EquipmentFormValues = {
      ...equipValues,
      category: effectiveCategory,
    };

    const validation = validateEquipmentForm(
      valuesToValidate,
      equipmentList,
      Boolean(editingEquipId),
    );
    if (!validation.valid) {
      setEquipErrors(validation.errors);
      return;
    }

    setEquipErrors({});
    setSavingEquip(true);
    try {
      const item: EquipmentItem = {
        id: validation.resolvedId,
        title: valuesToValidate.title.trim(),
        brand: valuesToValidate.brand.trim(),
        category: effectiveCategory,
        sku: valuesToValidate.sku.trim(),
        dailyRate: validation.parsedDailyRate,
        totalUnits: validation.parsedTotalUnits,
        unitType: validation.parsedUnitType,
        summary: valuesToValidate.summary.trim(),
        specsSummary: valuesToValidate.specsSummary.trim() || 'Sesuai standar QC rumah sewa',
        mountOrOutput: valuesToValidate.mountOrOutput.trim() || 'Standar Produksi',
        imageKey: valuesToValidate.imageKey.trim(),
        isActive: valuesToValidate.isActive !== false,
        ...(validation.parsedBundleItems ? { bundleItems: validation.parsedBundleItems } : {}),
        ...(validation.parsedComponents ? { components: validation.parsedComponents } : {}),
      };
      await onUpsertEquipment(item);
      setEquipFormOpen(false);
      setLocalFeedback(
        editingEquipId
          ? `Peralatan "${item.title}" diperbarui.`
          : `Peralatan "${item.title}" ditambahkan ke katalog.`,
      );
    } catch (err) {
      const msg = formatCatalogErrorMessage(err, 'Gagal menyimpan peralatan.');
      setEquipSubmitError(msg);
      setLocalError(msg);
    } finally {
      setSavingEquip(false);
    }
  };

  const handleSaveInlineRate = async (item: EquipmentItem) => {
    const raw = rateDrafts[item.id];
    if (raw === undefined) return;
    const nextRate = Math.round(Number(raw));
    if (!Number.isFinite(nextRate) || nextRate <= 0 || nextRate > MAX_DAILY_RATE_IDR) {
      setLocalError('Tarif harian harus antara Rp 1 hingga Rp 500.000.000.');
      return;
    }
    setSavingRowId(item.id);
    setLocalError(null);
    try {
      await onUpsertEquipment({ ...item, dailyRate: nextRate });
      setRateDrafts((prev) => {
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
      setLocalFeedback(`Tarif harian "${item.title}" diperbarui menjadi ${formatRupiah(nextRate)}.`);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Gagal memperbarui tarif.');
    } finally {
      setSavingRowId(null);
    }
  };

  // --- Category Helpers ---
  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateCategoryForm(newCategoryLabel, categoryList);
    if (!check.valid) {
      setNewCategoryError(check.errors.label ?? 'Nama kategori tidak valid.');
      return;
    }
    setSavingCategory(true);
    setNewCategoryError(null);
    try {
      await onUpsertCategory({
        id: check.slug,
        label: newCategoryLabel.trim(),
        sortOrder: categoryList.length + 1,
        isDefault: categoryList.length === 0,
        isActive: true,
      });
      setNewCategoryLabel('');
      setLocalFeedback(`Kategori "${newCategoryLabel.trim()}" ditambahkan.`);
    } catch (err) {
      setNewCategoryError(err instanceof Error ? err.message : 'Gagal menambah kategori.');
    } finally {
      setSavingCategory(false);
    }
  };

  const handleRenameCategory = async (cat: CategoryDef) => {
    const check = validateCategoryForm(renameDraft, categoryList, cat.id);
    if (!check.valid) {
      setLocalError(check.errors.label ?? 'Nama kategori tidak valid.');
      return;
    }
    try {
      await onUpsertCategory({ ...cat, label: renameDraft.trim() });
      setRenamingCategoryId(null);
      setLocalFeedback(`Kategori diperbarui menjadi "${renameDraft.trim()}".`);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Gagal memperbarui kategori.');
    }
  };

  // --- Coupon Helpers ---
  const openCreateCoupon = () => {
    setEditingCouponCode(null);
    setCouponValues(createEmptyCouponForm());
    setCouponErrors({});
    setCouponSubmitError(null);
    setCouponFormOpen(true);
  };

  const openEditCoupon = (coupon: CouponCode) => {
    setEditingCouponCode(coupon.code);
    setCouponValues({
      code: coupon.code,
      title: coupon.title,
      discountType: coupon.discountType,
      discountValue: String(coupon.discountValue),
      maxDiscountAmount: String(coupon.maxDiscountAmount ?? 0),
      minOrderAmount: String(coupon.minOrderAmount ?? 0),
      usageLimit: String(coupon.usageLimit ?? 0),
      validFrom: coupon.validFrom ?? '',
      validUntil: coupon.validUntil ?? '',
      isActive: coupon.isActive,
      notes: coupon.notes ?? '',
    });
    setCouponErrors({});
    setCouponSubmitError(null);
    setCouponFormOpen(true);
  };

  const handleSubmitCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalFeedback(null);
    setLocalError(null);
    setCouponSubmitError(null);
    const validation = validateCouponForm(
      couponValues,
      couponList,
      Boolean(editingCouponCode),
    );
    if (!validation.valid || !validation.coupon) {
      setCouponErrors(validation.errors);
      return;
    }
    setCouponErrors({});
    setSavingCoupon(true);
    try {
      await onUpsertCoupon(validation.coupon);
      setCouponFormOpen(false);
    } catch (err) {
      const msg = formatCatalogErrorMessage(err, 'Gagal menyimpan kode promo.');
      setCouponSubmitError(msg);
      setLocalError(msg);
    } finally {
      setSavingCoupon(false);
    }
  };

  const handleDeleteCoupon = async (coupon: CouponCode) => {
    setLocalFeedback(null);
    setLocalError(null);
    setDeletingCouponId(coupon.id);
    try {
      await onDeleteCoupon(coupon.id);
      if (editingCouponCode === coupon.code) {
        setCouponFormOpen(false);
        setEditingCouponCode(null);
      }
    } catch (err) {
      setLocalError(formatCatalogErrorMessage(err, 'Gagal menghapus kode promo.'));
    } finally {
      setDeletingCouponId(null);
      setConfirmDeleteCouponId(null);
    }
  };

  const handleToggleCouponActive = async (coupon: CouponCode) => {
    setLocalFeedback(null);
    setLocalError(null);
    setTogglingCouponId(coupon.id);
    try {
      await onToggleCouponActive(coupon);
    } catch (err) {
      setLocalError(formatCatalogErrorMessage(err, 'Gagal mengubah status kode promo.'));
    } finally {
      setTogglingCouponId(null);
    }
  };

  const handleSeedCloudCoupons = async () => {
    setLocalFeedback(null);
    setLocalError(null);
    try {
      await onSeedCloudCoupons();
    } catch (err) {
      setLocalError(formatCatalogErrorMessage(err, 'Gagal memuat kupon promo ke database cloud.'));
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCouponCode(code);
      window.setTimeout(() => setCopiedCouponCode(null), 1800);
    } catch {
      setLocalFeedback(`Kode promo: ${code}`);
    }
  };

  // --- CSV Export ---
  const handleExportOrdersCsv = () => {
    const header = [
      'ID Pesanan',
      'Production House Name',
      'Full Name',
      'Email',
      'Telepon / WA',
      'Tanggal Syuting',
      'Durasi (Hari)',
      'Metode Serah Terima',
      'Slot Waktu',
      'Alamat Drop Point',
      'Jarak Antar (km)',
      'Ongkos Kirim',
      'Metode Pengembalian',
      'Lokasi Pick-up Pengembalian',
      'Jarak Jemput (km)',
      'Biaya Pick-up Pengembalian',
      'Syarat & Ketentuan',
      'Metode Bayar',
      'Status Bayar',
      'Status Pesanan',
      'Kode Promo',
      'Diskon',
      'Total Akhir',
      'Ringkasan Item',
    ];
    const rows = filteredOrders.map((bk) => [
      bk.id,
      bk.productionTitle,
      bk.contactName,
      bk.contactEmail,
      bk.contactPhone ?? '-',
      bk.selectedDates?.join(' | ') || `${bk.startDate} s/d ${bk.endDate}`,
      bk.billableDays,
      formatFulfillmentShortLabel(bk.fulfillmentMethod),
      formatShortTimeWindow(bk.pickupWindow) || '-',
      bk.deliveryAddress ?? '-',
      typeof bk.deliveryDistanceKm === 'number' ? bk.deliveryDistanceKm.toFixed(1) : '0',
      bk.deliveryFee ?? 0,
      formatReturnShortLabel(bk.returnMethod),
      bk.returnAddress ?? '-',
      typeof bk.returnDistanceKm === 'number' ? bk.returnDistanceKm.toFixed(1) : '0',
      bk.returnFee ?? 0,
      bk.termsAccepted ? 'Disetujui' : '-',
      formatPaymentMethodLabel(bk.paymentMethod),
      bk.paymentStatus ?? 'pending',
      isHoldExpired(bk, nowMs) ? 'Kedaluwarsa' : ORDER_STATUS_LABELS[bk.status],
      bk.couponCode ?? '-',
      bk.discountAmount ?? 0,
      bk.totalAmount,
      bk.itemsSummary,
    ]);
    const csv = [header, ...rows]
      .map((line) => line.map(sanitizeCsvCell).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `am-rental-pesanan-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // --- Settings Save ---
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const check = validateStoreSettings(effectiveSettings);
    if (!check.valid || !check.settings) {
      setSettingsErrors(check.errors);
      return;
    }
    setSettingsErrors({});
    setSavingSettings(true);
    try {
      await onSaveStoreSettings(check.settings);
      setSettingsForm(check.settings);
      setSettingsDirty(false);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.');
    } finally {
      setSavingSettings(false);
    }
  };

  // Guard for non-admin users who visit #admin directly
  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-[#F7F7F5] text-[#141517] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white border border-[#E2E2DF] rounded-xl p-6 sm:p-8 space-y-4">
          <div className="space-y-1">
            <p className="text-xs font-mono uppercase tracking-wide text-[#B45309]">
              Akses Terbatas Admin
            </p>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#141517]">
              Dashboard Admin {storeSettings.houseName}
            </h1>
            <p className="text-sm text-[#52545A]">
              Masuk dengan akun Google admin rumah sewa yang terdaftar untuk mengelola inventaris, kode kupon promo, pesanan produksi, dan pengaturan operasional.
            </p>
          </div>
          {user && (
            <p className="text-xs font-mono bg-[#F7F7F5] border border-[#E2E2DF] rounded-lg px-3 py-2 text-[#52545A]">
              Akun saat ini ({user.email}) bukan akun admin rumah sewa.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={onSignIn}
              className="px-4 py-2.5 text-sm font-medium bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] transition-colors whitespace-nowrap"
            >
              Masuk Akun Admin
            </button>
            <button
              type="button"
              onClick={onBackToStorefront}
              className="px-4 py-2.5 text-sm font-medium border border-[#D8D8D4] bg-white text-[#141517] rounded-lg hover:bg-[#F7F7F5] transition-colors whitespace-nowrap"
            >
              Kembali ke Etalase
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-[#141517] flex flex-col lg:flex-row">
      {/* Left Vertical Rail (Desktop) */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col bg-white border-r border-[#E2E2DF] justify-between">
        <div className="p-5 space-y-6">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-[#EAEAE6]">
            <div className="min-w-0">
              <div className="font-display text-base font-bold tracking-tight text-[#141517] truncate">
                {storeSettings.houseName}
              </div>
              <div className="text-[11px] font-mono text-[#686A70]">
                Panel Manajemen Admin
              </div>
            </div>
          </div>

          <nav aria-label="Menu Dashboard Admin" className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#141517] text-white'
                      : 'text-[#52545A] hover:bg-[#F7F7F5] hover:text-[#141517]'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.id === 'orders' && metrics.activeOrdersCount > 0 && (
                    <span
                      className={`text-xs font-mono tabular-nums ${
                        active ? 'text-[#FCD34D]' : 'text-[#686A70]'
                      }`}
                    >
                      {metrics.activeOrdersCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-5 border-t border-[#EAEAE6] space-y-3">
          <div className="text-xs text-[#52545A] truncate">
            {user?.displayName || user?.email}
          </div>
          <button
            type="button"
            onClick={onBackToStorefront}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium border border-[#D8D8D4] bg-white text-[#141517] rounded-lg hover:bg-[#F7F7F5] transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Kembali ke Etalase
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Breadcrumb Bar */}
        <header className="sticky top-0 z-20 bg-white border-b border-[#E2E2DF] px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToStorefront}
              className="lg:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-[#D8D8D4] rounded-lg text-[#141517] hover:bg-[#F7F7F5] whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Etalase
            </button>
            <div className="text-xs sm:text-sm text-[#686A70] truncate">
              <span>{storeSettings.houseName}</span>
              <span className="mx-1.5">/</span>
              <span className="text-[#52545A]">Admin</span>
              <span className="mx-1.5">/</span>
              <span className="font-semibold text-[#141517]">{currentTabTitle}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {!usingCloudCatalog && (
              <button
                type="button"
                disabled={isSyncingCatalog}
                onClick={() => void onSeedCloudCatalog()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#B45309] text-white rounded-lg hover:bg-[#92400E] disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingCatalog ? 'animate-spin' : ''}`} />
                {isSyncingCatalog ? 'Menyinkronkan...' : 'Sinkronkan Katalog'}
              </button>
            )}
            <button
              type="button"
              onClick={onBackToStorefront}
              className="hidden lg:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#D8D8D4] bg-white text-[#141517] rounded-lg hover:bg-[#F7F7F5] transition-colors whitespace-nowrap"
            >
              Lihat Etalase Publik
            </button>
          </div>
        </header>

        {/* Mobile Section Switcher */}
        <div className="lg:hidden bg-white border-b border-[#E2E2DF] px-4 py-2 flex items-center gap-2 overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                  active ? 'bg-[#141517] text-white' : 'bg-[#F7F7F5] text-[#52545A]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <main className="p-4 sm:p-6 space-y-6 max-w-[1360px] w-full mx-auto">
          {/* Status & Alerts */}

          {(actionBanner || localFeedback) && (
            <div className="bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-4">
              <span>{localFeedback ?? actionBanner}</span>
              <button
                type="button"
                onClick={() => {
                  setLocalFeedback(null);
                  onDismissBanner();
                }}
                className="font-semibold underline whitespace-nowrap"
              >
                Tutup
              </button>
            </div>
          )}

          {localError && (
            <div
              role="alert"
              className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-4"
            >
              <span>{localError}</span>
              <button
                type="button"
                onClick={() => setLocalError(null)}
                className="font-semibold underline whitespace-nowrap"
              >
                Tutup
              </button>
            </div>
          )}

          {/* ================= TAB 1: OVERVIEW ================= */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div>
                  <h1 className="font-display text-2xl font-bold tracking-tight text-[#141517]">
                    Ringkasan Operasional Rumah Sewa
                  </h1>
                  <p className="text-sm text-[#52545A]">
                    Pantau pendapatan terkonfirmasi, antrean serah-terima peralatan, stok menipis, dan performa kode promo.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('inventory');
                      openCreateEquipment(false);
                    }}
                    className="px-3.5 py-2 text-xs font-medium bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] transition-colors whitespace-nowrap"
                  >
                    + Tambah Peralatan
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('coupons');
                      openCreateCoupon();
                    }}
                    className="px-3.5 py-2 text-xs font-medium border border-[#D8D8D4] bg-white text-[#141517] rounded-lg hover:bg-[#EFEFED] transition-colors whitespace-nowrap"
                  >
                    + Buat Kupon Promo
                  </button>
                </div>
              </div>

              {/* 4 KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-white border border-[#E2E2DF] rounded-xl p-5 space-y-1.5">
                  <div className="text-xs font-medium text-[#686A70]">
                    Pendapatan Terkonfirmasi
                  </div>
                  <div className="font-display text-2xl font-bold tabular-nums text-[#141517]">
                    {formatRupiah(metrics.confirmedRevenue)}
                  </div>
                  <div className="text-xs text-[#52545A] font-mono tabular-nums">
                    {metrics.paidOrdersCount} pesanan lunas tercatat
                  </div>
                </div>

                <div className="bg-white border border-[#E2E2DF] rounded-xl p-5 space-y-1.5">
                  <div className="text-xs font-medium text-[#686A70]">
                    Pesanan Aktif &amp; Diambil
                  </div>
                  <div className="font-display text-2xl font-bold tabular-nums text-[#141517]">
                    {metrics.activeOrdersCount}
                  </div>
                  <div className="text-xs text-[#52545A] font-mono tabular-nums">
                    Dari total {allBookings.length} riwayat pesanan
                  </div>
                </div>

                <div className="bg-white border border-[#E2E2DF] rounded-xl p-5 space-y-1.5">
                  <div className="text-xs font-medium text-[#686A70]">
                    Unit Peralatan Mandiri
                  </div>
                  <div className="font-display text-2xl font-bold tabular-nums text-[#141517]">
                    {metrics.totalPhysicalUnits}
                  </div>
                  <div className="text-xs text-[#52545A] font-mono tabular-nums">
                    {metrics.activeItemsCount}/{equipmentList.length} paket aktif ·{' '}
                    {metrics.lowStockCount} stok ≤ 1
                  </div>
                </div>

                <div className="bg-white border border-[#E2E2DF] rounded-xl p-5 space-y-1.5">
                  <div className="text-xs font-medium text-[#686A70]">
                    Kupon Promo Aktif
                  </div>
                  <div className="font-display text-2xl font-bold tabular-nums text-[#141517]">
                    {metrics.activeCouponsCount}
                  </div>
                  <div className="text-xs text-[#52545A] font-mono tabular-nums">
                    {metrics.totalCouponUses} total penggunaan promo
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
                {/* Recent & Active Orders Queue */}
                <div className="xl:col-span-2 bg-white border border-[#E2E2DF] rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2 border-b border-[#EAEAE6] pb-3">
                    <h2 className="font-display text-base font-bold text-[#141517]">
                      Antrean Pesanan &amp; Serah Terima
                    </h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('orders')}
                      className="text-xs font-medium text-[#B45309] hover:underline whitespace-nowrap"
                    >
                      Kelola Semua Pesanan
                    </button>
                  </div>

                  {allBookings.length === 0 ? (
                    <div className="py-8 text-center text-xs text-[#686A70]">
                      Belum ada pesanan masuk saat ini.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#EAEAE6]">
                      {allBookings.slice(0, 6).map((bk) => {
                        const expired = isHoldExpired(bk, nowMs);
                        const isActiveHold = bk.status === 'confirmed' && !expired;
                        return (
                          <div
                            key={bk.id}
                            className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="font-mono text-[#686A70]">{bk.id}</span>
                                <span className="font-semibold text-[#141517]">
                                  {bk.productionTitle}
                                </span>
                                {bk.couponCode && (
                                  <span className="font-mono text-[#047857]">
                                    Promo {bk.couponCode}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-[#52545A] truncate">
                                {bk.contactName} · {bk.itemsSummary}
                              </div>
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <div className="text-right font-mono text-xs tabular-nums">
                                <div className="font-semibold text-[#141517]">
                                  {formatRupiah(bk.totalAmount)}
                                </div>
                                <div className="text-[11px] text-[#686A70]">
                                  {expired
                                    ? 'Kedaluwarsa'
                                    : bk.paymentStatus === 'paid' && bk.status === 'confirmed'
                                      ? 'Lunas'
                                      : ORDER_STATUS_LABELS[bk.status]}
                                </div>
                              </div>
                              {bk.source === 'cloud' && isActiveHold && (
                                <button
                                  type="button"
                                  onClick={() => void onUpdateBookingStatusAdmin(bk, 'checked_out')}
                                  className="px-2.5 py-1.5 text-xs font-medium bg-[#141517] text-white rounded-md hover:bg-[#2A2C30] whitespace-nowrap"
                                >
                                  Serahkan
                                </button>
                              )}
                              {bk.source === 'cloud' && bk.status === 'checked_out' && (
                                <button
                                  type="button"
                                  onClick={() => void onUpdateBookingStatusAdmin(bk, 'returned')}
                                  className="px-2.5 py-1.5 text-xs font-medium bg-[#047857] text-white rounded-md hover:bg-[#065F46] whitespace-nowrap"
                                >
                                  Kembali
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setDetailBookingId(bk.id)}
                                className="px-2.5 py-1.5 text-xs font-medium border border-[#D8D8D4] rounded-md text-[#141517] hover:bg-[#F7F7F5] whitespace-nowrap"
                              >
                                Detail
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Low Stock & Inactive Watchlist */}
                <div className="bg-white border border-[#E2E2DF] rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2 border-b border-[#EAEAE6] pb-3">
                    <h2 className="font-display text-base font-bold text-[#141517]">
                      Perhatian Stok &amp; Nonaktif
                    </h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('inventory')}
                      className="text-xs font-medium text-[#B45309] hover:underline whitespace-nowrap"
                    >
                      Lihat Katalog
                    </button>
                  </div>

                  {watchlistEquipment.length === 0 ? (
                    <div className="py-8 text-center text-xs text-[#686A70]">
                      Semua peralatan aktif memiliki stok memadai (&gt; 1 unit).
                    </div>
                  ) : (
                    <div className="divide-y divide-[#EAEAE6]">
                      {watchlistEquipment.slice(0, 6).map((item) => {
                        const linked = isLinkedPackageSet(item);
                        return (
                          <div
                            key={item.id}
                            className="py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[#141517] truncate">
                                {item.title}
                              </div>
                              <div className="text-[11px] font-mono text-[#686A70]">
                                {item.isActive === false ? 'Nonaktif' : `${item.totalUnits} ${getStockUnitLabel(item.unitType)}`}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {item.isActive === false && (
                                <button
                                  type="button"
                                  onClick={() => void onToggleEquipmentActive(item, true)}
                                  className="px-2 py-1 text-[11px] font-medium border border-[#D8D8D4] rounded hover:bg-[#F7F7F5]"
                                >
                                  Aktifkan
                                </button>
                              )}
                              {!linked && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => void onUpdateEquipmentUnits(item, item.totalUnits - 1)}
                                    className="w-6 h-6 border border-[#D8D8D4] rounded text-xs font-mono hover:bg-[#F7F7F5]"
                                  >
                                    -
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void onUpdateEquipmentUnits(item, item.totalUnits + 1)}
                                    className="w-6 h-6 border border-[#D8D8D4] rounded text-xs font-mono hover:bg-[#F7F7F5]"
                                  >
                                    +
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ================= TAB 2: INVENTORY ================= */}
          {activeTab === 'inventory' && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold tracking-tight text-[#141517]">
                    Manajemen Inventaris &amp; Kategori
                  </h1>
                  <p className="text-sm text-[#52545A]">
                    Tambah atau edit peralatan, kelola stok fisik, buat paket set tertaut, dan atur kategori departemen.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <div className="flex items-center p-1 bg-white border border-[#E2E2DF] rounded-lg">
                    <button
                      type="button"
                      onClick={() => setInventorySubTab('items')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        inventorySubTab === 'items'
                          ? 'bg-[#141517] text-white'
                          : 'text-[#52545A] hover:text-[#141517]'
                      }`}
                    >
                      Peralatan ({equipmentList.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setInventorySubTab('categories')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        inventorySubTab === 'categories'
                          ? 'bg-[#141517] text-white'
                          : 'text-[#52545A] hover:text-[#141517]'
                      }`}
                    >
                      Kategori ({categoryList.length})
                    </button>
                  </div>

                  {inventorySubTab === 'items' && (
                    <>
                      <button
                        type="button"
                        onClick={() => openCreateEquipment(false)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] transition-colors whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Tambah Peralatan
                      </button>
                      <button
                        type="button"
                        onClick={() => openCreateEquipment(true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-[#D8D8D4] bg-white text-[#141517] rounded-lg hover:bg-[#EFEFED] transition-colors whitespace-nowrap"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        Buat Paket Set
                      </button>
                    </>
                  )}
                </div>
              </div>

              {inventorySubTab === 'items' ? (
                <div className="bg-white border border-[#E2E2DF] rounded-xl overflow-hidden">
                  {/* Filters Toolbar */}
                  <div className="p-4 border-b border-[#EAEAE6] flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <input
                      type="search"
                      value={invSearch}
                      onChange={(e) => setInvSearch(e.target.value)}
                      placeholder="Cari nama produk, merek, atau SKU..."
                      className="w-full md:w-72 h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg focus-visible:outline-2 focus-visible:outline-[#B45309]"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={invCategoryFilter}
                        onChange={(e) => setInvCategoryFilter(e.target.value)}
                        className="h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                      >
                        <option value="all">Semua Departemen</option>
                        {categoryList.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.label}
                          </option>
                        ))}
                      </select>

                      <select
                        value={invStatusFilter}
                        onChange={(e) =>
                          setInvStatusFilter(
                            e.target.value as 'all' | 'active' | 'inactive' | 'bundle',
                          )
                        }
                        className="h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                      >
                        <option value="all">Semua Status</option>
                        <option value="active">Aktif</option>
                        <option value="inactive">Nonaktif</option>
                        <option value="bundle">Paket Set Tertaut</option>
                      </select>
                    </div>
                  </div>

                  {/* Inventory Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#EAEAE6] bg-[#FAFAF8] text-[11px] font-mono uppercase tracking-wide text-[#686A70]">
                          <th className="py-3 px-4">Produk</th>
                          <th className="py-3 px-4">Departemen</th>
                          <th className="py-3 px-4">Tarif Harian</th>
                          <th className="py-3 px-4">Stok &amp; Tersedia</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4 text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EAEAE6] text-xs">
                        {filteredEquipment.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-10 text-center text-[#686A70]">
                              Tidak ada peralatan yang cocok dengan filter ini.
                            </td>
                          </tr>
                        ) : (
                          filteredEquipment.map((item) => {
                            const linked = isLinkedPackageSet(item);
                            const avail = availabilityById.get(item.id);
                            const rentable = isEquipmentRentable(item, equipmentMap);
                            const draftRate = rateDrafts[item.id] ?? String(item.dailyRate);
                            const rateChanged = draftRate !== String(item.dailyRate);
                            const stockUnit = getStockUnitLabel(item.unitType);

                            return (
                              <tr key={item.id} className="hover:bg-[#FAFAF8]">
                                <td className="py-3 px-4">
                                  <div className="flex items-center gap-3 min-w-[220px]">
                                    <div className="w-12 h-9 rounded-md overflow-hidden border border-[#E2E2DF] shrink-0">
                                      <EquipmentArtwork
                                        imageKey={item.imageKey}
                                        title={item.title}
                                        sku={item.sku}
                                        compact
                                      />
                                    </div>
                                    <div className="min-w-0">
                                      <div className="font-semibold text-[#141517] truncate max-w-[260px]">
                                        {item.title}
                                      </div>
                                      <div className="text-[11px] font-mono text-[#686A70]">
                                        {item.brand} · {item.sku}
                                        {linked ? ` · ${item.bundleItems!.length} tautan` : ''}
                                        {item.components && item.components.length > 0
                                          ? ` · ${item.components.length} komponen`
                                          : ''}
                                      </div>
                                    </div>
                                  </div>
                                </td>

                                <td className="py-3 px-4 text-[#52545A] whitespace-nowrap">
                                  {categoryLabelMap.get(item.category) ?? item.category}
                                </td>

                                <td className="py-3 px-4 whitespace-nowrap">
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="number"
                                      min={1}
                                      step="any"
                                      aria-label={`Tarif harian ${item.title}`}
                                      value={draftRate}
                                      onChange={(e) =>
                                        setRateDrafts((prev) => ({
                                          ...prev,
                                          [item.id]: e.target.value,
                                        }))
                                      }
                                      className="w-28 h-8 px-2 text-xs font-mono tabular-nums bg-white border border-[#D8D8D4] rounded-md"
                                    />
                                    {rateChanged && (
                                      <button
                                        type="button"
                                        disabled={savingRowId === item.id}
                                        onClick={() => void handleSaveInlineRate(item)}
                                        className="h-8 px-2 text-[11px] font-medium bg-[#141517] text-white rounded-md hover:bg-[#2A2C30]"
                                      >
                                        Simpan
                                      </button>
                                    )}
                                  </div>
                                </td>

                                <td className="py-3 px-4 whitespace-nowrap">
                                  {linked ? (
                                    <div className="text-[11px] font-mono text-[#52545A] tabular-nums">
                                      {item.totalUnits} {stockUnit} (sinkron otomatis)
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-2">
                                      <div className="inline-flex items-center border border-[#D8D8D4] rounded-md bg-white">
                                        <button
                                          type="button"
                                          aria-label={`Kurangi stok ${item.title}`}
                                          onClick={() =>
                                            void onUpdateEquipmentUnits(item, item.totalUnits - 1)
                                          }
                                          className="w-7 h-7 flex items-center justify-center hover:bg-[#F7F7F5]"
                                        >
                                          -
                                        </button>
                                        <span className="px-2 font-mono font-semibold tabular-nums">
                                          {item.totalUnits}
                                        </span>
                                        <button
                                          type="button"
                                          aria-label={`Tambah stok ${item.title}`}
                                          onClick={() =>
                                            void onUpdateEquipmentUnits(item, item.totalUnits + 1)
                                          }
                                          className="w-7 h-7 flex items-center justify-center hover:bg-[#F7F7F5]"
                                        >
                                          +
                                        </button>
                                      </div>
                                      <span className="text-[11px] font-mono tabular-nums text-[#686A70]">
                                        ({avail?.availableUnits ?? item.totalUnits} bebas)
                                      </span>
                                    </div>
                                  )}
                                </td>

                                <td className="py-3 px-4 whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => void onToggleEquipmentActive(item)}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                                      item.isActive === false
                                        ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                                        : rentable
                                          ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
                                          : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                                    }`}
                                  >
                                    {item.isActive === false ? (
                                      <>
                                        <EyeOff className="w-3 h-3" />
                                        Nonaktif
                                      </>
                                    ) : (
                                      <>
                                        <Eye className="w-3 h-3" />
                                        Aktif
                                      </>
                                    )}
                                  </button>
                                </td>

                                <td className="py-3 px-4 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => openEditEquipment(item)}
                                      className="px-2.5 py-1.5 border border-[#D8D8D4] bg-white text-[#141517] rounded-md hover:bg-[#F7F7F5] inline-flex items-center gap-1"
                                    >
                                      <Pencil className="w-3 h-3" />
                                      Edit
                                    </button>
                                    {confirmDeleteEquipId === item.id ? (
                                      <div className="inline-flex items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            void onDeleteEquipment(item.id)
                                              .then(() => {
                                                setConfirmDeleteEquipId(null);
                                                setLocalFeedback(`"${item.title}" dihapus.`);
                                              })
                                              .catch((err) => {
                                                setConfirmDeleteEquipId(null);
                                                setLocalError(
                                                  err instanceof Error
                                                    ? err.message
                                                    : 'Gagal menghapus item.',
                                                );
                                              });
                                          }}
                                          className="px-2.5 py-1.5 bg-[#B91C1C] text-white rounded-md hover:bg-[#991B1B]"
                                        >
                                          Hapus
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteEquipId(null)}
                                          className="px-2 py-1.5 border border-[#D8D8D4] rounded-md text-[#52545A]"
                                        >
                                          Batal
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        aria-label={`Hapus ${item.title}`}
                                        onClick={() => {
                                          const check = canDeleteEquipment(item.id, equipmentList);
                                          if (!check.allowed) {
                                            setLocalError(check.reason ?? 'Tidak dapat dihapus.');
                                            return;
                                          }
                                          setConfirmDeleteEquipId(item.id);
                                        }}
                                        className="p-1.5 border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] rounded-md hover:bg-[#FEE2E2]"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                /* Categories Management Sub-Tab */
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  <div className="bg-white border border-[#E2E2DF] rounded-xl p-5 space-y-4 h-fit">
                    <h2 className="font-display text-base font-bold text-[#141517]">
                      Tambah Kategori Departemen
                    </h2>
                    <form onSubmit={handleAddCategory} noValidate className="space-y-3">
                      <div>
                        <label
                          htmlFor="admin-new-cat"
                          className="block text-xs font-medium text-[#52545A] mb-1"
                        >
                          Nama Kategori
                        </label>
                        <input
                          id="admin-new-cat"
                          type="text"
                          value={newCategoryLabel}
                          onChange={(e) => {
                            setNewCategoryLabel(e.target.value);
                            if (newCategoryError) setNewCategoryError(null);
                          }}
                          placeholder="cth. Drone & Aerial"
                          className="w-full h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                        />
                        {newCategoryError && (
                          <p className="mt-1 text-xs text-[#B91C1C]">{newCategoryError}</p>
                        )}
                      </div>
                      <button
                        type="submit"
                        disabled={savingCategory}
                        className="w-full py-2 px-4 text-xs font-medium bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] disabled:opacity-50"
                      >
                        {savingCategory ? 'Menyimpan...' : 'Tambah Kategori'}
                      </button>
                    </form>
                  </div>

                  <div className="lg:col-span-2 bg-white border border-[#E2E2DF] rounded-xl divide-y divide-[#EAEAE6]">
                    {categoryList.map((cat, idx) => {
                      const itemCount = equipmentList.filter(
                        (e) => e.category === cat.id,
                      ).length;
                      const isRenaming = renamingCategoryId === cat.id;

                      return (
                        <div
                          key={cat.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            {isRenaming ? (
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={renameDraft}
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  className="h-8 px-2.5 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-md"
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleRenameCategory(cat)}
                                  className="px-2.5 py-1 text-xs font-medium bg-[#141517] text-white rounded-md"
                                >
                                  Simpan
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRenamingCategoryId(null)}
                                  className="px-2.5 py-1 text-xs border border-[#D8D8D4] rounded-md"
                                >
                                  Batal
                                </button>
                              </div>
                            ) : (
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="text-sm font-semibold text-[#141517]">
                                    {cat.label}
                                  </span>
                                  {cat.isDefault && (
                                    <span className="text-[11px] font-mono text-[#B45309]">
                                      · Default Etalase
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] font-mono text-[#686A70]">
                                  slug: {cat.id} · {itemCount} paket peralatan
                                </div>
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              aria-label={`Naikkan urutan ${cat.label}`}
                              onClick={() =>
                                void onReorderCategories(
                                  moveCategoryInList(categoryList, cat.id, 'up'),
                                )
                              }
                              className="p-1.5 border border-[#D8D8D4] rounded-md hover:bg-[#F7F7F5] disabled:opacity-40"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === categoryList.length - 1}
                              aria-label={`Turunkan urutan ${cat.label}`}
                              onClick={() =>
                                void onReorderCategories(
                                  moveCategoryInList(categoryList, cat.id, 'down'),
                                )
                              }
                              className="p-1.5 border border-[#D8D8D4] rounded-md hover:bg-[#F7F7F5] disabled:opacity-40"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            {!cat.isDefault && (
                              <button
                                type="button"
                                onClick={() => void onSetDefaultCategory(cat.id)}
                                className="px-2.5 py-1.5 text-xs border border-[#D8D8D4] rounded-md hover:bg-[#F7F7F5]"
                              >
                                Jadikan Default
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingCategoryId(cat.id);
                                setRenameDraft(cat.label);
                              }}
                              className="px-2.5 py-1.5 text-xs border border-[#D8D8D4] rounded-md hover:bg-[#F7F7F5]"
                            >
                              Ubah Nama
                            </button>
                            {confirmDeleteCatId === cat.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    void onDeleteCategory(cat.id).then(() => {
                                      setConfirmDeleteCatId(null);
                                      setLocalFeedback(`Kategori "${cat.label}" dihapus.`);
                                    });
                                  }}
                                  className="px-2.5 py-1.5 text-xs bg-[#B91C1C] text-white rounded-md"
                                >
                                  Hapus
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteCatId(null)}
                                  className="px-2 py-1.5 text-xs border border-[#D8D8D4] rounded-md"
                                >
                                  Batal
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  const check = canDeleteCategory(cat.id, equipmentList);
                                  if (!check.allowed) {
                                    setLocalError(check.reason ?? 'Kategori masih terpakai.');
                                    return;
                                  }
                                  setConfirmDeleteCatId(cat.id);
                                }}
                                className="p-1.5 border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] rounded-md hover:bg-[#FEE2E2]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================= TAB 3: COUPONS & PROMOTIONS ================= */}
          {activeTab === 'coupons' && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold tracking-tight text-[#141517]">
                    Kupon &amp; Kode Promo Produksi
                  </h1>
                  <p className="text-sm text-[#52545A]">
                    Buat kode diskon persentase atau nominal tetap, atur batas minimal sewa, masa berlaku, dan pantau pemakaiannya.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {useCloudCoupons && couponList.length === 0 && (
                    <button
                      type="button"
                      disabled={isSyncingCatalog}
                      onClick={() => void handleSeedCloudCoupons()}
                      className="px-3.5 py-2 text-xs font-medium border border-[#D8D8D4] bg-white text-[#141517] rounded-lg hover:bg-[#EFEFED] disabled:opacity-50 whitespace-nowrap"
                    >
                      Muat Kupon Contoh ke Cloud
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={openCreateCoupon}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Buat Kupon Promo
                  </button>
                </div>
              </div>

              <div className="bg-white border border-[#E2E2DF] rounded-xl overflow-hidden">
                <div className="p-4 border-b border-[#EAEAE6] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <input
                    type="search"
                    value={couponSearch}
                    onChange={(e) => setCouponSearch(e.target.value)}
                    placeholder="Cari kode promo atau nama kampanye..."
                    className="w-full sm:w-72 h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  />
                  <select
                    value={couponStatusFilter}
                    onChange={(e) =>
                      setCouponStatusFilter(
                        e.target.value as 'all' | 'active' | 'inactive' | 'expired',
                      )
                    }
                    className="h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  >
                    <option value="all">Semua Kupon</option>
                    <option value="active">Aktif</option>
                    <option value="inactive">Nonaktif</option>
                    <option value="expired">Kedaluwarsa</option>
                  </select>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#EAEAE6] bg-[#FAFAF8] text-[11px] font-mono uppercase tracking-wide text-[#686A70]">
                        <th className="py-3 px-4">Kode Promo</th>
                        <th className="py-3 px-4">Kampanye</th>
                        <th className="py-3 px-4">Potongan</th>
                        <th className="py-3 px-4">Min. Order</th>
                        <th className="py-3 px-4">Kuota</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EAEAE6] text-xs">
                      {filteredCoupons.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-10 text-center text-[#686A70]">
                            {couponList.length === 0
                              ? useCloudCoupons
                                ? 'Belum ada kode promo di database cloud. Buat kupon baru atau muat kupon contoh.'
                                : 'Belum ada kode promo. Klik "Buat Kupon Promo" untuk menambahkan.'
                              : 'Belum ada kode promo yang sesuai filter.'}
                          </td>
                        </tr>
                      ) : (
                        filteredCoupons.map((coupon) => {
                          const isExpired = Boolean(coupon.validUntil && today > coupon.validUntil);
                          return (
                            <tr key={coupon.id} className="hover:bg-[#FAFAF8]">
                              <td className="py-3 px-4 whitespace-nowrap">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-[#141517]">
                                    {coupon.code}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Salin kode ${coupon.code}`}
                                    onClick={() => void handleCopyCode(coupon.code)}
                                    className="p-1 text-[#686A70] hover:text-[#141517] rounded"
                                  >
                                    {copiedCouponCode === coupon.code ? (
                                      <Check className="w-3.5 h-3.5 text-[#047857]" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </div>
                              </td>

                              <td className="py-3 px-4">
                                <div className="font-semibold text-[#141517]">
                                  {coupon.title}
                                </div>
                                <div className="text-[11px] text-[#686A70]">
                                  {coupon.validFrom || coupon.validUntil
                                    ? `Berlaku ${coupon.validFrom || 'kapan saja'} s/d ${coupon.validUntil || 'seterusnya'}`
                                    : coupon.notes || 'Berlaku tanpa batas tanggal'}
                                </div>
                              </td>

                              <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap">
                                {coupon.discountType === 'percent' ? (
                                  <div>
                                    <span className="font-semibold text-[#B45309]">
                                      {coupon.discountValue}%
                                    </span>
                                    {coupon.maxDiscountAmount && coupon.maxDiscountAmount > 0 && (
                                      <div className="text-[11px] text-[#686A70]">
                                        Maks {formatRupiah(coupon.maxDiscountAmount)}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="font-semibold text-[#B45309]">
                                    {formatRupiah(coupon.discountValue)}
                                  </span>
                                )}
                              </td>

                              <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap text-[#52545A]">
                                {coupon.minOrderAmount > 0
                                  ? formatRupiah(coupon.minOrderAmount)
                                  : 'Tanpa minimal'}
                              </td>

                              <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap text-[#52545A]">
                                {coupon.usedCount} /{' '}
                                {coupon.usageLimit > 0 ? coupon.usageLimit : '∞'}
                              </td>

                              <td className="py-3 px-4 whitespace-nowrap">
                                <button
                                  type="button"
                                  disabled={togglingCouponId === coupon.id}
                                  onClick={() => void handleToggleCouponActive(coupon)}
                                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium border disabled:opacity-50 ${
                                    isExpired
                                      ? 'border-[#E2E2DF] bg-[#F7F7F5] text-[#686A70]'
                                      : coupon.isActive
                                        ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
                                        : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                                  }`}
                                >
                                  {isExpired
                                    ? 'Kedaluwarsa'
                                    : coupon.isActive
                                      ? 'Aktif'
                                      : 'Nonaktif'}
                                </button>
                              </td>

                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openEditCoupon(coupon)}
                                    className="px-2.5 py-1.5 border border-[#D8D8D4] bg-white text-[#141517] rounded-md hover:bg-[#F7F7F5]"
                                  >
                                    Edit
                                  </button>
                                  {confirmDeleteCouponId === coupon.id ? (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={deletingCouponId === coupon.id}
                                        onClick={() => void handleDeleteCoupon(coupon)}
                                        className="px-2.5 py-1.5 bg-[#B91C1C] text-white rounded-md disabled:opacity-50"
                                      >
                                        {deletingCouponId === coupon.id ? 'Menghapus...' : 'Hapus'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={deletingCouponId === coupon.id}
                                        onClick={() => setConfirmDeleteCouponId(null)}
                                        className="px-2 py-1.5 border border-[#D8D8D4] rounded-md disabled:opacity-50"
                                      >
                                        Batal
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      aria-label={`Hapus kupon ${coupon.code}`}
                                      onClick={() => setConfirmDeleteCouponId(coupon.id)}
                                      className="p-1.5 border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] rounded-md hover:bg-[#FEE2E2]"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ================= TAB 4: ORDERS & CHECKOUT OPS ================= */}
          {activeTab === 'orders' && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold tracking-tight text-[#141517]">
                    Manajemen Pesanan &amp; Serah Terima
                  </h1>
                  <p className="text-sm text-[#52545A]">
                    Filter pesanan produksi, kelola daftar periksa pengambilan/pengembalian, ubah status sewa, atau ekspor laporan CSV.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={filteredOrders.length === 0}
                  onClick={handleExportOrdersCsv}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-[#D8D8D4] bg-white text-[#141517] rounded-lg hover:bg-[#EFEFED] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Unduh CSV ({filteredOrders.length})
                </button>
              </div>

              <div className="bg-white border border-[#E2E2DF] rounded-xl overflow-hidden">
                <div className="p-4 border-b border-[#EAEAE6] flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <input
                    type="search"
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="Cari ID pesanan, judul produksi, produser, atau promo..."
                    className="w-full md:w-80 h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        ['all', 'Semua'],
                        ['active_hold', 'Penahanan Aktif'],
                        ['paid', 'Lunas'],
                        ['checked_out', 'Diambil'],
                        ['returned', 'Dikembalikan'],
                        ['cancelled', 'Dibatalkan'],
                        ['expired', 'Kedaluwarsa'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setOrderFilter(id)}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                          orderFilter === id
                            ? 'bg-[#141517] text-white'
                            : 'bg-[#F7F7F5] text-[#52545A] hover:text-[#141517]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#EAEAE6] bg-[#FAFAF8] text-[11px] font-mono uppercase tracking-wide text-[#686A70]">
                        <th className="py-3 px-4">ID &amp; Tanggal</th>
                        <th className="py-3 px-4">Production House &amp; Full Name</th>
                        <th className="py-3 px-4">Item &amp; Checklist</th>
                        <th className="py-3 px-4">Total &amp; Promo</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EAEAE6] text-xs">
                      {filteredOrders.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-10 text-center text-[#686A70]">
                            Tidak ada pesanan yang cocok dengan filter ini.
                          </td>
                        </tr>
                      ) : (
                        filteredOrders.map((bk) => {
                          const expired = isHoldExpired(bk, nowMs);
                          const remainingMs = getRemainingHoldMs(bk, nowMs);
                          const isPaid = bk.paymentStatus === 'paid';
                          const isActiveHold = bk.status === 'confirmed' && !expired;
                          const pickupProg = getChecklistProgress(
                            resolvePhaseChecklist(bk, 'pickup', equipmentList),
                          );
                          const returnProg = getChecklistProgress(
                            resolvePhaseChecklist(bk, 'return', equipmentList),
                          );

                          return (
                            <tr key={bk.id} className="hover:bg-[#FAFAF8]">
                              <td className="py-3 px-4 whitespace-nowrap font-mono">
                                <div className="font-semibold text-[#141517]">{bk.id}</div>
                                <div className="text-[11px] text-[#686A70] tabular-nums">
                                  {bk.selectedDates && bk.selectedDates.length > 0
                                    ? formatSelectedDatesLabel(bk.selectedDates)
                                    : `${bk.startDate} s/d ${bk.endDate}`}
                                </div>
                              </td>

                              <td className="py-3 px-4">
                                <div className="font-semibold text-[#141517]">
                                  {bk.productionTitle}
                                </div>
                                <div className="text-[11px] text-[#52545A]">
                                  {bk.contactName} · {bk.contactEmail}
                                </div>
                                {bk.contactPhone && (
                                  <div className="text-[11px] font-mono text-[#52545A]">
                                    {bk.contactPhone}
                                  </div>
                                )}
                              </td>

                              <td className="py-3 px-4">
                                <div className="text-[#141517] truncate max-w-[260px]">
                                  {bk.itemsSummary}
                                </div>
                                <div className="text-[11px] font-mono tabular-nums text-[#686A70]">
                                  {formatFulfillmentShortLabel(bk.fulfillmentMethod)}
                                  {formatShortTimeWindow(bk.pickupWindow)
                                    ? ` · ${formatShortTimeWindow(bk.pickupWindow)}`
                                    : ''}
                                  {bk.fulfillmentMethod === 'delivery' &&
                                  typeof bk.deliveryDistanceKm === 'number'
                                    ? ` · ${bk.deliveryDistanceKm.toFixed(1)} km`
                                    : ''}{' '}
                                  · Kembali: {formatReturnShortLabel(bk.returnMethod)}
                                  {bk.returnMethod === 'pickup' && formatShortTimeWindow(bk.returnWindow)
                                    ? ` · ${formatShortTimeWindow(bk.returnWindow)}`
                                    : ''}{' '}
                                  · Ambil {pickupProg.checkedCount}/{pickupProg.totalCount} · Kembali{' '}
                                  {returnProg.checkedCount}/{returnProg.totalCount}
                                </div>
                                {bk.fulfillmentMethod === 'delivery' &&
                                  bk.deliveryAddress && (
                                    <div
                                      title={bk.deliveryAddress}
                                      className="text-[11px] text-[#52545A] truncate max-w-[260px]"
                                    >
                                      Antar: {bk.deliveryAddress}
                                    </div>
                                  )}
                                {bk.returnMethod === 'pickup' &&
                                  bk.returnAddress && (
                                    <div
                                      title={bk.returnAddress}
                                      className="text-[11px] text-[#52545A] truncate max-w-[260px]"
                                    >
                                      Jemput: {bk.returnAddress}
                                    </div>
                                  )}
                              </td>

                              <td className="py-3 px-4 whitespace-nowrap font-mono tabular-nums">
                                <div className="font-semibold text-[#141517]">
                                  {formatRupiah(bk.totalAmount)}
                                </div>
                                {bk.fulfillmentMethod === 'delivery' &&
                                typeof bk.deliveryFee === 'number' &&
                                bk.deliveryFee > 0 ? (
                                  <div className="text-[11px] text-[#B45309]">
                                    Ongkir {formatRupiah(bk.deliveryFee)}
                                  </div>
                                ) : null}
                                {bk.returnMethod === 'pickup' &&
                                typeof bk.returnFee === 'number' &&
                                bk.returnFee > 0 ? (
                                  <div className="text-[11px] text-[#B45309]">
                                    Jemput {formatRupiah(bk.returnFee)}
                                  </div>
                                ) : null}
                                {bk.couponCode && bk.discountAmount ? (
                                  <div className="text-[11px] text-[#047857]">
                                    {bk.couponCode} (-{formatRupiah(bk.discountAmount)})
                                  </div>
                                ) : (
                                  <div className="text-[11px] text-[#686A70]">
                                    {formatPaymentMethodLabel(bk.paymentMethod)}
                                  </div>
                                )}
                              </td>

                              <td className="py-3 px-4 whitespace-nowrap">
                                <div
                                  className={`font-semibold ${
                                    expired
                                      ? 'text-[#686A70]'
                                      : bk.status === 'cancelled'
                                        ? 'text-[#B91C1C]'
                                        : bk.status === 'checked_out'
                                          ? 'text-[#B45309]'
                                          : 'text-[#047857]'
                                  }`}
                                >
                                  {expired
                                    ? 'Kedaluwarsa'
                                    : isPaid && bk.status === 'confirmed'
                                      ? 'Lunas · Terkunci'
                                      : ORDER_STATUS_LABELS[bk.status]}
                                </div>
                                {isActiveHold && !isPaid && remainingMs !== null && (
                                  <div className="text-[11px] font-mono tabular-nums text-[#B45309]">
                                    Sisa {formatCountdownMmSs(remainingMs)}
                                  </div>
                                )}
                              </td>

                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setDetailBookingId(bk.id)}
                                    className="px-2.5 py-1.5 border border-[#D8D8D4] bg-white text-[#141517] rounded-md hover:bg-[#F7F7F5]"
                                  >
                                    Detail
                                  </button>
                                  {isActiveHold && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void onUpdateBookingStatusAdmin(bk, 'checked_out')
                                      }
                                      className="px-2.5 py-1.5 bg-[#141517] text-white rounded-md hover:bg-[#2A2C30]"
                                    >
                                      Serahkan Alat
                                    </button>
                                  )}
                                  {bk.status === 'checked_out' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void onUpdateBookingStatusAdmin(bk, 'returned')
                                      }
                                      className="px-2.5 py-1.5 bg-[#047857] text-white rounded-md hover:bg-[#065F46]"
                                    >
                                      Tandai Kembali
                                    </button>
                                  )}
                                  {isActiveHold && (
                                    <button
                                      type="button"
                                      onClick={() => void onCancelBooking(bk)}
                                      className="px-2.5 py-1.5 border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] rounded-md hover:bg-[#FEE2E2]"
                                    >
                                      Batalkan
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ================= TAB 5: SETTINGS & INTEGRATIONS ================= */}
          {activeTab === 'settings' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold tracking-tight text-[#141517]">
                  Pengaturan Rumah Sewa &amp; Operasional
                </h1>
                <p className="text-sm text-[#52545A]">
                  Atur profil studio, alamat prep, durasi penahanan pesanan, dan pantau kesiapan integrasi gateway serta cloud.
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <form
                  onSubmit={handleSaveSettings}
                  noValidate
                  className="lg:col-span-2 bg-white border border-[#E2E2DF] rounded-xl p-6 space-y-4"
                >
                  <h2 className="font-display text-base font-bold text-[#141517] border-b border-[#EAEAE6] pb-3">
                    Identitas &amp; Kebijakan Studio
                  </h2>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#52545A] mb-1">
                        Nama Rumah Sewa
                      </label>
                      <input
                        type="text"
                        value={effectiveSettings.houseName}
                        onChange={(e) => {
                          setSettingsDirty(true);
                          setSettingsForm({
                            ...effectiveSettings,
                            houseName: e.target.value,
                          });
                        }}
                        className="w-full h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                      />
                      {settingsErrors.houseName && (
                        <p className="mt-1 text-xs text-[#B91C1C]">
                          {settingsErrors.houseName}
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#52545A] mb-1">
                        Email Dukungan Operasional
                      </label>
                      <input
                        type="email"
                        value={effectiveSettings.supportEmail}
                        onChange={(e) => {
                          setSettingsDirty(true);
                          setSettingsForm({
                            ...effectiveSettings,
                            supportEmail: e.target.value,
                          });
                        }}
                        className="w-full h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                      />
                      {settingsErrors.supportEmail && (
                        <p className="mt-1 text-xs text-[#B91C1C]">
                          {settingsErrors.supportEmail}
                        </p>
                      )}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="settings-whatsapp-number"
                      className="block text-xs font-medium text-[#52545A] mb-1"
                    >
                      Nomor WhatsApp Admin
                    </label>
                    <input
                      id="settings-whatsapp-number"
                      type="tel"
                      inputMode="tel"
                      placeholder="cth. 0812-3456-7890"
                      value={effectiveSettings.whatsappNumber ?? ''}
                      onChange={(e) => {
                        setSettingsDirty(true);
                        setSettingsForm({
                          ...effectiveSettings,
                          whatsappNumber: e.target.value,
                        });
                      }}
                      className="w-full h-9 px-3 text-xs font-mono bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                    />
                    {settingsErrors.whatsappNumber ? (
                      <p className="mt-1 text-xs text-[#B91C1C]">
                        {settingsErrors.whatsappNumber}
                      </p>
                    ) : normalizeWhatsAppNumber(effectiveSettings.whatsappNumber) ? (
                      <p className="mt-1 text-[11px] text-[#047857]">
                        Aktif di bagian Kontak: {formatWhatsAppDisplay(effectiveSettings.whatsappNumber)}
                      </p>
                    ) : (
                      <p className="mt-1 text-[11px] text-[#686A70]">
                        Isi nomor aktif untuk menampilkan tombol chat WhatsApp langsung di halaman utama.
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#52545A] mb-1">
                        Alamat &amp; Lokasi Prep Bay
                      </label>
                      <input
                        type="text"
                        value={effectiveSettings.address}
                        onChange={(e) => {
                          setSettingsDirty(true);
                          setSettingsForm({
                            ...effectiveSettings,
                            address: e.target.value,
                          });
                        }}
                        className="w-full h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                      />
                      {settingsErrors.address && (
                        <p className="mt-1 text-xs text-[#B91C1C]">
                          {settingsErrors.address}
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#52545A] mb-1">
                        Jam Operasional Prep
                      </label>
                      <input
                        type="text"
                        value={effectiveSettings.operatingHours}
                        onChange={(e) => {
                          setSettingsDirty(true);
                          setSettingsForm({
                            ...effectiveSettings,
                            operatingHours: e.target.value,
                          });
                        }}
                        className="w-full h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                      />
                      {settingsErrors.operatingHours && (
                        <p className="mt-1 text-xs text-[#B91C1C]">
                          {settingsErrors.operatingHours}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#52545A] mb-1">
                        Durasi Penahanan Pesanan (Menit)
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={60}
                        value={effectiveSettings.holdDurationMinutes}
                        onChange={(e) => {
                          setSettingsDirty(true);
                          setSettingsForm({
                            ...effectiveSettings,
                            holdDurationMinutes: Number(e.target.value),
                          });
                        }}
                        className="w-full h-9 px-3 text-xs font-mono bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                      />
                      {settingsErrors.holdDurationMinutes && (
                        <p className="mt-1 text-xs text-[#B91C1C]">
                          {settingsErrors.holdDurationMinutes}
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#52545A] mb-1">
                        Maksimal Durasi Sewa (Hari)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={90}
                        value={effectiveSettings.maxRentalDays}
                        onChange={(e) => {
                          setSettingsDirty(true);
                          setSettingsForm({
                            ...effectiveSettings,
                            maxRentalDays: Number(e.target.value),
                          });
                        }}
                        className="w-full h-9 px-3 text-xs font-mono bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                      />
                      {settingsErrors.maxRentalDays && (
                        <p className="mt-1 text-xs text-[#B91C1C]">
                          {settingsErrors.maxRentalDays}
                        </p>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#52545A] mb-1">
                      Catatan Syarat Asuransi (COI) di Footer &amp; Syarat Sewa
                    </label>
                    <textarea
                      rows={3}
                      value={effectiveSettings.coiNotice}
                      onChange={(e) => {
                        setSettingsDirty(true);
                        setSettingsForm({
                          ...effectiveSettings,
                          coiNotice: e.target.value,
                        });
                      }}
                      className="w-full p-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                    />
                    {settingsErrors.coiNotice && (
                      <p className="mt-1 text-xs text-[#B91C1C]">
                        {settingsErrors.coiNotice}
                      </p>
                    )}
                  </div>

                  <div className="pt-2 flex justify-end">
                    <button
                      type="submit"
                      disabled={savingSettings}
                      className="px-4 py-2 text-xs font-medium bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] disabled:opacity-50"
                    >
                      {savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan Studio'}
                    </button>
                  </div>
                </form>

                {/* Integrations & Maintenance */}
                <div className="space-y-4">
                  <div className="bg-white border border-[#E2E2DF] rounded-xl p-5 space-y-3">
                    <h2 className="font-display text-base font-bold text-[#141517] border-b border-[#EAEAE6] pb-3">
                      Status Integrasi Sistem
                    </h2>
                    <div className="space-y-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[#52545A]">Database Vercel Storage</span>
                        <span className="font-mono font-semibold text-[#141517]">
                          {storageConfig?.databaseConfigured
                            ? `Aktif (${storageConfig.databaseProvider})`
                            : 'Belum Terhubung'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#52545A]">Katalog &amp; Inventaris</span>
                        <span className="font-mono font-semibold text-[#141517]">
                          {usingCloudCatalog
                            ? 'Aktif (Cloud)'
                            : storageConfig?.databaseConfigured
                              ? 'Siap Disinkronkan'
                              : 'Lokal / Demo'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#52545A]">Kupon &amp; Pengaturan</span>
                        <span className="font-mono font-semibold text-[#141517]">
                          {useCloudCoupons
                            ? 'Aktif (Cloud)'
                            : usingCloudCatalog
                              ? 'Siap Disinkronkan'
                              : 'Lokal / Demo'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#52545A]">Penyimpanan Gambar (Blob)</span>
                        <span className="font-mono font-semibold text-[#141517]">
                          {storageConfig?.blobConfigured
                            ? 'Aktif (Vercel Blob)'
                            : 'Inline Lokal (Fallback)'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#52545A]">Gateway Midtrans</span>
                        <span className="font-mono font-semibold text-[#141517]">
                          {paymentGatewayConfig?.configured
                            ? `Aktif (${paymentGatewayConfig.mode})`
                            : 'Belum Dikonfigurasi'}
                        </span>
                      </div>
                    </div>

                    <div
                      className={`mt-3 rounded-lg border p-3.5 space-y-2 text-xs ${
                        storageConfig && !storageConfig.databaseConfigured
                          ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                          : 'bg-[#F7F7F5] border-[#EAEAE6] text-[#374151]'
                      }`}
                    >
                      <span className="block font-semibold text-[#141517]">
                        Panduan Koneksi Vercel Storage &amp; Database
                      </span>
                      <ol className="list-decimal pl-4 space-y-1 text-[11px] leading-relaxed">
                        <li>
                          Buka proyek Anda di <strong>Vercel Dashboard → Storage</strong>, lalu klik <strong>Create Database</strong>.
                        </li>
                        <li>
                          Pilih preset PostgreSQL (seperti <strong>Neon</strong>, <strong>Supabase</strong>, atau <strong>Prisma Postgres</strong>) agar variabel{' '}
                          <code className="font-mono font-semibold">POSTGRES_URL</code> /{' '}
                          <code className="font-mono font-semibold">DATABASE_URL</code> terpasang otomatis.
                        </li>
                        <li>
                          (Opsional) Buat store <strong>Vercel Blob</strong> agar variabel{' '}
                          <code className="font-mono font-semibold">BLOB_READ_WRITE_TOKEN</code> aktif untuk unggahan foto produk hingga 4 MB.
                        </li>
                        <li>
                          Lakukan <strong>Redeploy</strong>, lalu klik <strong>Sinkronkan Katalog ke Cloud</strong>. Skema tabel di{' '}
                          <code className="font-mono font-semibold">db/schema.sql</code> dibuat otomatis saat permintaan pertama.
                        </li>
                      </ol>
                    </div>
                  </div>

                  {!usingCloudCatalog && (
                    <div className="bg-white border border-[#E2E2DF] rounded-xl p-5 space-y-3">
                      <h2 className="font-display text-base font-bold text-[#141517]">
                        Pemeliharaan Data
                      </h2>
                      <p className="text-xs text-[#52545A]">
                        {storageConfig?.databaseConfigured
                          ? 'Database cloud sudah terhubung. Sinkronkan katalog bawaan ke PostgreSQL agar seluruh perangkat mendapatkan jadwal dan stok langsung.'
                          : 'Hubungkan PostgreSQL melalui Vercel Storage terlebih dahulu, lalu sinkronkan katalog ke cloud.'}
                      </p>
                      <button
                        type="button"
                        disabled={isSyncingCatalog}
                        onClick={() => void onSeedCloudCatalog()}
                        className="w-full py-2 px-3 text-xs font-medium bg-[#B45309] text-white rounded-lg hover:bg-[#92400E] disabled:opacity-50"
                      >
                        {isSyncingCatalog ? 'Menyinkronkan...' : 'Sinkronkan Katalog ke Cloud'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* ================= SLIDE-OVER: ADD/EDIT EQUIPMENT ================= */}
      {equipFormOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={editingEquipId ? 'Edit Peralatan' : 'Tambah Peralatan'}
          className="fixed inset-0 z-50 bg-black/50 flex justify-end"
          onClick={() => setEquipFormOpen(false)}
        >
          <div
            className="w-full max-w-xl bg-white h-full overflow-y-auto p-6 space-y-5 border-l border-[#E2E2DF]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#EAEAE6] pb-3">
              <div>
                <h2 className="font-display text-lg font-bold text-[#141517]">
                  {editingEquipId
                    ? 'Edit Paket Peralatan'
                    : equipValues.isPackageSet
                      ? 'Buat Paket Set Tertaut'
                      : 'Tambah Peralatan Baru'}
                </h2>
                <p className="text-xs text-[#686A70]">
                  Perubahan langsung tersimpan ke katalog etalase.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEquipFormOpen(false)}
                aria-label="Tutup form peralatan"
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-[#F7F7F5]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitEquipment} noValidate className="space-y-4">
              {equipSubmitError && (
                <div
                  role="alert"
                  className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-lg px-3.5 py-2.5 text-xs"
                >
                  {equipSubmitError}
                </div>
              )}

              {!equipSubmitError && Object.keys(equipErrors).length > 0 && (
                <div
                  role="alert"
                  className="bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded-lg px-3.5 py-2.5 text-xs"
                >
                  Periksa kembali kolom bertanda merah sebelum menyimpan produk ke katalog.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    Nama Produk / Paket
                  </label>
                  <input
                    type="text"
                    value={equipValues.title}
                    onChange={(e) =>
                      setEquipValues((prev) => ({ ...prev, title: e.target.value }))
                    }
                    placeholder="cth. Sony FX6 Full-Frame Kit"
                    className="w-full h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  />
                  {equipErrors.title && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{equipErrors.title}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    Merek
                  </label>
                  <input
                    type="text"
                    value={equipValues.brand}
                    onChange={(e) =>
                      setEquipValues((prev) => ({ ...prev, brand: e.target.value }))
                    }
                    placeholder="cth. Sony"
                    className="w-full h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  />
                  {equipErrors.brand && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{equipErrors.brand}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    Departemen
                  </label>
                  <select
                    value={resolveSelectedCategoryId(equipValues.category, categoryList)}
                    onChange={(e) =>
                      setEquipValues((prev) => ({ ...prev, category: e.target.value }))
                    }
                    className="w-full h-9 px-2.5 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  >
                    {categoryList.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.label}
                      </option>
                    ))}
                  </select>
                  {equipErrors.category && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{equipErrors.category}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    Kode SKU
                  </label>
                  <input
                    type="text"
                    value={equipValues.sku}
                    onChange={(e) =>
                      setEquipValues((prev) => ({ ...prev, sku: e.target.value }))
                    }
                    placeholder="CAM-FX6-01"
                    className="w-full h-9 px-3 text-xs font-mono bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  />
                  {equipErrors.sku && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{equipErrors.sku}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    Satuan Harga
                  </label>
                  <select
                    value={equipValues.unitType ?? 'pcs'}
                    onChange={(e) =>
                      setEquipValues((prev) => ({
                        ...prev,
                        unitType: e.target.value as EquipmentUnitType,
                      }))
                    }
                    className="w-full h-9 px-2.5 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  >
                    {EQUIPMENT_UNIT_TYPES.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                  {equipErrors.unitType && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{equipErrors.unitType}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    Tarif Harian (IDR)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={MAX_DAILY_RATE_IDR}
                    step="any"
                    value={equipValues.dailyRate}
                    onChange={(e) =>
                      setEquipValues((prev) => ({ ...prev, dailyRate: e.target.value }))
                    }
                    className="w-full h-9 px-3 text-xs font-mono bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  />
                  {equipErrors.dailyRate && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{equipErrors.dailyRate}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    {equipValues.isPackageSet ? 'Stok Paket Set (Otomatis)' : 'Total Unit Fisik'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={1}
                    disabled={Boolean(equipValues.isPackageSet)}
                    value={equipValues.totalUnits}
                    onChange={(e) =>
                      setEquipValues((prev) => ({ ...prev, totalUnits: e.target.value }))
                    }
                    className="w-full h-9 px-3 text-xs font-mono bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg disabled:opacity-60"
                  />
                  {equipErrors.totalUnits && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{equipErrors.totalUnits}</p>
                  )}
                </div>
              </div>

              {equipValues.isPackageSet && (
                <div className="p-3.5 bg-[#F7F7F5] border border-[#E2E2DF] rounded-xl space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#141517]">
                    <Link2 className="w-3.5 h-3.5 text-[#B45309]" />
                    <span>Komponen Inventaris Tertaut</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={pickerEquipmentId}
                      onChange={(e) => setPickerEquipmentId(e.target.value)}
                      className="flex-1 h-8 px-2 text-xs bg-white border border-[#D8D8D4] rounded-md"
                    >
                      <option value="">Pilih peralatan mandiri...</option>
                      {standalonePool.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.title} ({item.totalUnits} stok)
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      max={MAX_BUNDLE_COMPONENT_QTY}
                      value={pickerQty}
                      onChange={(e) => setPickerQty(e.target.value)}
                      className="w-16 h-8 px-2 text-xs font-mono bg-white border border-[#D8D8D4] rounded-md"
                    />
                    <button
                      type="button"
                      onClick={handleAddBundleComponent}
                      className="h-8 px-3 text-xs font-medium bg-[#141517] text-white rounded-md"
                    >
                      Tautkan
                    </button>
                  </div>
                  {(equipValues.bundleItems ?? []).length > 0 && (
                    <ul className="divide-y divide-[#EAEAE6] border border-[#E2E2DF] rounded-lg bg-white">
                      {(equipValues.bundleItems ?? []).map((comp) => {
                        const target = equipmentMap.get(comp.equipmentId);
                        return (
                          <li
                            key={comp.equipmentId}
                            className="px-3 py-2 flex items-center justify-between text-xs"
                          >
                            <span className="truncate">
                              {comp.quantity}× {target?.title ?? comp.equipmentId}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const next = (equipValues.bundleItems ?? []).filter(
                                  (b) => b.equipmentId !== comp.equipmentId,
                                );
                                const nextUnits = computeLinkedSetTotalUnitsFromComponents(
                                  next,
                                  equipmentMap,
                                );
                                setEquipValues((prev) => ({
                                  ...prev,
                                  bundleItems: next,
                                  totalUnits: String(nextUnits),
                                }));
                              }}
                              className="text-[#B91C1C] hover:underline"
                            >
                              Lepas
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {equipErrors.bundleItems && (
                    <p className="text-xs text-[#B91C1C]">{equipErrors.bundleItems}</p>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#52545A] mb-1">
                  Deskripsi Singkat
                </label>
                <textarea
                  rows={2}
                  value={equipValues.summary}
                  onChange={(e) =>
                    setEquipValues((prev) => ({ ...prev, summary: e.target.value }))
                  }
                  placeholder="Ringkasan kesiapan paket untuk produksi..."
                  className="w-full p-2.5 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                />
                {equipErrors.summary && (
                  <p className="mt-1 text-xs text-[#B91C1C]">{equipErrors.summary}</p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    Spesifikasi Utama
                  </label>
                  <input
                    type="text"
                    value={equipValues.specsSummary}
                    onChange={(e) =>
                      setEquipValues((prev) => ({ ...prev, specsSummary: e.target.value }))
                    }
                    placeholder="cth. 4K 120fps · Dual Native ISO"
                    className="w-full h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  />
                  {equipErrors.specsSummary && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{equipErrors.specsSummary}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    Mount / Output
                  </label>
                  <input
                    type="text"
                    value={equipValues.mountOrOutput}
                    onChange={(e) =>
                      setEquipValues((prev) => ({ ...prev, mountOrOutput: e.target.value }))
                    }
                    placeholder="cth. E-Mount / SDI 12G"
                    className="w-full h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  />
                  {equipErrors.mountOrOutput && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{equipErrors.mountOrOutput}</p>
                  )}
                </div>
              </div>

              {/* Optional Item Components & Accessories Checklist */}
              <div className="p-3.5 bg-[#F7F7F5] border border-[#E2E2DF] rounded-xl space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-[#141517]">
                      Komponen / Kelengkapan Item{' '}
                      <span className="font-normal text-[#686A70]">(Opsional)</span>
                    </div>
                    <p className="text-[11px] text-[#52545A] mt-0.5">
                      Isi daftar aksesoris atau bagian unit (misal: Baterai, Charger, Tas). Jika diisi, daftar ini otomatis jadi checklist di panel pesanan.
                    </p>
                  </div>
                  {(equipValues.components?.length ?? 0) > 0 && (
                    <span className="text-[11px] font-mono text-[#686A70] shrink-0">
                      {equipValues.components!.length}/{MAX_EQUIPMENT_COMPONENTS}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={compLabelDraft}
                    maxLength={MAX_EQUIPMENT_COMPONENT_LABEL_LEN}
                    onChange={(e) => setCompLabelDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddItemComponent();
                      }
                    }}
                    placeholder="Nama komponen, cth. Baterai NP-FZ100"
                    className="flex-1 h-8 px-2.5 text-xs bg-white border border-[#D8D8D4] rounded-md"
                  />
                  <input
                    type="number"
                    min={1}
                    max={MAX_EQUIPMENT_COMPONENT_QTY}
                    aria-label="Jumlah komponen"
                    value={compQtyDraft}
                    onChange={(e) => setCompQtyDraft(e.target.value)}
                    className="w-16 h-8 px-2 text-xs font-mono bg-white border border-[#D8D8D4] rounded-md"
                  />
                  <button
                    type="button"
                    disabled={
                      !compLabelDraft.trim() ||
                      (equipValues.components?.length ?? 0) >= MAX_EQUIPMENT_COMPONENTS
                    }
                    onClick={handleAddItemComponent}
                    className="h-8 px-3 text-xs font-medium bg-[#141517] text-white rounded-md hover:bg-[#2A2C30] disabled:opacity-45 whitespace-nowrap"
                  >
                    + Tambah
                  </button>
                </div>

                {(equipValues.components ?? []).length > 0 && (
                  <ul className="divide-y divide-[#EAEAE6] border border-[#E2E2DF] rounded-lg bg-white">
                    {(equipValues.components ?? []).map((comp, idx) => (
                      <li
                        key={componentRowKeys[idx] ?? `comp-row-fallback-${idx}`}
                        className="px-2.5 py-2 flex items-center gap-2 text-xs"
                      >
                        <input
                          type="number"
                          min={1}
                          max={MAX_EQUIPMENT_COMPONENT_QTY}
                          aria-label={`Jumlah ${comp.label.trim() || `komponen ${idx + 1}`}`}
                          value={comp.quantity}
                          onChange={(e) => {
                            const nextQty = Math.max(
                              1,
                              Math.min(
                                MAX_EQUIPMENT_COMPONENT_QTY,
                                Math.round(Number(e.target.value) || 1),
                              ),
                            );
                            setEquipValues((prev) => ({
                              ...prev,
                              components: (prev.components ?? []).map((entry, entryIdx) =>
                                entryIdx === idx ? { ...entry, quantity: nextQty } : entry,
                              ),
                            }));
                          }}
                          className="w-14 h-7 px-2 text-xs font-mono bg-[#F7F7F5] border border-[#D8D8D4] rounded"
                        />
                        <input
                          type="text"
                          value={comp.label}
                          maxLength={MAX_EQUIPMENT_COMPONENT_LABEL_LEN}
                          aria-label={`Nama komponen ${idx + 1}`}
                          onChange={(e) => {
                            const nextLabel = e.target.value;
                            setEquipValues((prev) => ({
                              ...prev,
                              components: (prev.components ?? []).map((entry, entryIdx) =>
                                entryIdx === idx ? { ...entry, label: nextLabel } : entry,
                              ),
                            }));
                            setEquipErrors((prev) => {
                              if (!prev.components) return prev;
                              const copy = { ...prev };
                              delete copy.components;
                              return copy;
                            });
                          }}
                          className="flex-1 h-7 px-2 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setEquipValues((prev) => ({
                              ...prev,
                              components: (prev.components ?? []).filter(
                                (_, entryIdx) => entryIdx !== idx,
                              ),
                            }));
                            setComponentRowKeys((prev) =>
                              prev.filter((_, entryIdx) => entryIdx !== idx),
                            );
                            setEquipErrors((prev) => {
                              if (!prev.components) return prev;
                              const copy = { ...prev };
                              delete copy.components;
                              return copy;
                            });
                          }}
                          aria-label={`Hapus komponen ${comp.label.trim() || idx + 1}`}
                          className="text-xs text-[#B91C1C] hover:underline px-1.5 shrink-0"
                        >
                          Hapus
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                {equipErrors.components && (
                  <p className="text-xs text-[#B91C1C]">{equipErrors.components}</p>
                )}
              </div>

              {/* Product Image Picker */}
              <div className="p-3.5 bg-[#F7F7F5] border border-[#E2E2DF] rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#141517]">
                    Foto atau Skema Produk
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setImageMode('upload');
                        if (imageDrafts.upload) {
                          setEquipValues((p) => ({ ...p, imageKey: imageDrafts.upload }));
                        }
                      }}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded ${
                        imageMode === 'upload'
                          ? 'bg-[#141517] text-white'
                          : 'bg-white border border-[#D8D8D4] text-[#52545A]'
                      }`}
                    >
                      Unggah Foto
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setImageMode('url');
                        if (imageDrafts.url) {
                          setEquipValues((p) => ({ ...p, imageKey: imageDrafts.url }));
                        }
                      }}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded ${
                        imageMode === 'url'
                          ? 'bg-[#141517] text-white'
                          : 'bg-white border border-[#D8D8D4] text-[#52545A]'
                      }`}
                    >
                      URL / Kunci Preset
                    </button>
                  </div>
                </div>

                {imageMode === 'upload' ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={(e) => void handleImageFileSelect(e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingImage}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-[#D8D8D4] bg-white rounded-lg hover:bg-[#EFEFED]"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingImage
                        ? storageConfig?.blobConfigured
                          ? 'Mengunggah...'
                          : 'Mengompres...'
                        : 'Pilih Gambar'}
                    </button>
                    {uploadMeta && (
                      <span className="text-[11px] font-mono text-[#047857]">
                        {uploadMeta}
                      </span>
                    )}
                    {uploadError && (
                      <span className="text-[11px] text-[#B91C1C]">{uploadError}</span>
                    )}
                  </div>
                ) : (
                  <input
                    type="text"
                    value={equipValues.imageKey}
                    onChange={(e) => {
                      const val = e.target.value;
                      setImageDrafts((prev) => ({ ...prev, url: val }));
                      setEquipValues((prev) => ({ ...prev, imageKey: val }));
                    }}
                    placeholder="https://... atau kunci skema (cth. schematic_gimbal)"
                    className="w-full h-9 px-3 text-xs font-mono bg-white border border-[#D8D8D4] rounded-lg"
                  />
                )}
                {equipValues.imageKey.trim().length >= 2 && (
                  <div className="flex items-center gap-3 pt-1">
                    <div className="w-16 h-12 rounded-md overflow-hidden border border-[#D8D8D4] bg-white shrink-0">
                      <EquipmentArtwork
                        imageKey={equipValues.imageKey.trim()}
                        title={equipValues.title || 'Pratinjau Produk'}
                        sku={equipValues.sku || 'SKU'}
                        compact
                      />
                    </div>
                    <span className="text-[11px] text-[#52545A]">
                      Pratinjau visual siap disimpan.
                    </span>
                  </div>
                )}
                {equipErrors.imageKey && (
                  <p className="text-xs text-[#B91C1C]">{equipErrors.imageKey}</p>
                )}
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-[#141517]">
                <input
                  type="checkbox"
                  checked={equipValues.isActive !== false}
                  onChange={(e) =>
                    setEquipValues((prev) => ({ ...prev, isActive: e.target.checked }))
                  }
                  className="accent-[#047857]"
                />
                Aktif dan tampil di etalase publik
              </label>

              {equipSubmitError && (
                <div
                  role="alert"
                  className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-lg px-3.5 py-2.5 text-xs"
                >
                  {equipSubmitError}
                </div>
              )}

              <div className="pt-3 border-t border-[#EAEAE6] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEquipFormOpen(false)}
                  className="px-4 py-2 text-xs font-medium border border-[#D8D8D4] rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingEquip}
                  className="px-4 py-2 text-xs font-medium bg-[#B45309] text-white rounded-lg hover:bg-[#92400E] disabled:opacity-50"
                >
                  {savingEquip
                    ? 'Menyimpan...'
                    : editingEquipId
                      ? 'Simpan Perubahan'
                      : 'Tambahkan ke Katalog'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= SLIDE-OVER: CREATE/EDIT COUPON ================= */}
      {couponFormOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={editingCouponCode ? 'Edit Kupon Promo' : 'Buat Kupon Promo'}
          className="fixed inset-0 z-50 bg-black/50 flex justify-end"
          onClick={() => setCouponFormOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-white h-full overflow-y-auto p-6 space-y-5 border-l border-[#E2E2DF]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#EAEAE6] pb-3">
              <div>
                <h2 className="font-display text-lg font-bold text-[#141517]">
                  {editingCouponCode
                    ? `Edit Kupon ${editingCouponCode}`
                    : 'Buat Kupon Promo Baru'}
                </h2>
                <p className="text-xs text-[#686A70]">
                  Atur kode voucher yang dapat digunakan penyewa di Tas Kit.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCouponFormOpen(false)}
                aria-label="Tutup form kupon"
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-[#F7F7F5]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitCoupon} noValidate className="space-y-4">
              {couponSubmitError && (
                <div
                  role="alert"
                  className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-lg px-3.5 py-2.5 text-xs"
                >
                  {couponSubmitError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    Kode Promo
                  </label>
                  <input
                    type="text"
                    disabled={Boolean(editingCouponCode)}
                    value={couponValues.code}
                    onChange={(e) =>
                      setCouponValues((prev) => ({
                        ...prev,
                        code: normalizeCouponCode(e.target.value),
                      }))
                    }
                    placeholder="AM20"
                    className="w-full h-9 px-3 text-xs font-mono uppercase bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg disabled:opacity-60"
                  />
                  {couponErrors.code && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{couponErrors.code}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    Nama Kampanye
                  </label>
                  <input
                    type="text"
                    value={couponValues.title}
                    onChange={(e) =>
                      setCouponValues((prev) => ({ ...prev, title: e.target.value }))
                    }
                    placeholder="cth. Promo Akhir Pekan"
                    className="w-full h-9 px-3 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  />
                  {couponErrors.title && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{couponErrors.title}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    Jenis Diskon
                  </label>
                  <select
                    value={couponValues.discountType}
                    onChange={(e) =>
                      setCouponValues((prev) => ({
                        ...prev,
                        discountType: e.target.value as CouponDiscountType,
                      }))
                    }
                    className="w-full h-9 px-2.5 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  >
                    <option value="percent">Persentase (%)</option>
                    <option value="fixed">Nominal Tetap (IDR)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    {couponValues.discountType === 'percent'
                      ? 'Persentase Diskon (%)'
                      : 'Nominal Potongan (IDR)'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    step="any"
                    value={couponValues.discountValue}
                    onChange={(e) =>
                      setCouponValues((prev) => ({
                        ...prev,
                        discountValue: e.target.value,
                      }))
                    }
                    className="w-full h-9 px-3 text-xs font-mono bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  />
                  {couponErrors.discountValue && (
                    <p className="mt-1 text-xs text-[#B91C1C]">
                      {couponErrors.discountValue}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {couponValues.discountType === 'percent' && (
                  <div>
                    <label className="block text-xs font-medium text-[#52545A] mb-1">
                      Maks. Diskon (IDR)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={couponValues.maxDiscountAmount}
                      onChange={(e) =>
                        setCouponValues((prev) => ({
                          ...prev,
                          maxDiscountAmount: e.target.value,
                        }))
                      }
                      className="w-full h-9 px-3 text-xs font-mono bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                    />
                    {couponErrors.maxDiscountAmount && (
                      <p className="mt-1 text-xs text-[#B91C1C]">
                        {couponErrors.maxDiscountAmount}
                      </p>
                    )}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    Min. Order (IDR)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={couponValues.minOrderAmount}
                    onChange={(e) =>
                      setCouponValues((prev) => ({
                        ...prev,
                        minOrderAmount: e.target.value,
                      }))
                    }
                    className="w-full h-9 px-3 text-xs font-mono bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  />
                  {couponErrors.minOrderAmount && (
                    <p className="mt-1 text-xs text-[#B91C1C]">
                      {couponErrors.minOrderAmount}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    Kuota Pakai (0 = ∞)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={couponValues.usageLimit}
                    onChange={(e) =>
                      setCouponValues((prev) => ({
                        ...prev,
                        usageLimit: e.target.value,
                      }))
                    }
                    className="w-full h-9 px-3 text-xs font-mono bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  />
                  {couponErrors.usageLimit && (
                    <p className="mt-1 text-xs text-[#B91C1C]">
                      {couponErrors.usageLimit}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    Berlaku Dari (Opsional)
                  </label>
                  <input
                    type="date"
                    value={couponValues.validFrom}
                    onChange={(e) =>
                      setCouponValues((prev) => ({ ...prev, validFrom: e.target.value }))
                    }
                    className="w-full h-9 px-3 text-xs font-mono bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  />
                  {couponErrors.validFrom && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{couponErrors.validFrom}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52545A] mb-1">
                    Berlaku Sampai (Opsional)
                  </label>
                  <input
                    type="date"
                    value={couponValues.validUntil}
                    onChange={(e) =>
                      setCouponValues((prev) => ({ ...prev, validUntil: e.target.value }))
                    }
                    className="w-full h-9 px-3 text-xs font-mono bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                  />
                  {couponErrors.validUntil && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{couponErrors.validUntil}</p>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#52545A] mb-1">
                  Catatan Promo (Opsional)
                </label>
                <textarea
                  rows={2}
                  value={couponValues.notes}
                  onChange={(e) =>
                    setCouponValues((prev) => ({ ...prev, notes: e.target.value }))
                  }
                  placeholder="Keterangan singkat syarat pemakaian promo..."
                  className="w-full p-2.5 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-[#141517]">
                <input
                  type="checkbox"
                  checked={couponValues.isActive}
                  onChange={(e) =>
                    setCouponValues((prev) => ({ ...prev, isActive: e.target.checked }))
                  }
                  className="accent-[#047857]"
                />
                Kupon aktif dan dapat digunakan di checkout
              </label>

              <div className="pt-3 border-t border-[#EAEAE6] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCouponFormOpen(false)}
                  className="px-4 py-2 text-xs font-medium border border-[#D8D8D4] rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingCoupon}
                  className="px-4 py-2 text-xs font-medium bg-[#B45309] text-white rounded-lg hover:bg-[#92400E] disabled:opacity-50"
                >
                  {savingCoupon
                    ? 'Menyimpan...'
                    : editingCouponCode
                      ? 'Simpan Kupon'
                      : 'Aktifkan Kupon'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Booking Checklist & Payment Modal inside Admin Dashboard */}
      <BookingDetailModal
        booking={selectedDetailBooking}
        equipmentList={equipmentList}
        nowMs={nowMs}
        isAdmin={isAdmin}
        onClose={() => setDetailBookingId(null)}
        onSaveChecklist={onSaveBookingChecklist}
        onCancelBooking={onCancelBooking}
        onRefreshPaymentStatus={onRefreshPaymentStatus}
        onUpdateStatusAdmin={onUpdateBookingStatusAdmin}
      />
    </div>
  );
}
