import type {
  BundleComponent,
  CategoryDef,
  EquipmentComponentItem,
  EquipmentItem,
  EquipmentUnitType,
} from '../types/rental.ts';
import {
  computeLinkedSetTotalUnitsFromComponents,
  isLinkedPackageSet,
  MAX_BUNDLE_COMPONENT_QTY,
  MAX_BUNDLE_COMPONENTS,
  MAX_DAILY_RATE_IDR,
} from './availability.ts';

export const EQUIPMENT_UNIT_TYPES: Array<{
  id: EquipmentUnitType;
  label: string;
  shortLabel: string;
  stockUnitLabel: string;
}> = [
  { id: 'pcs', label: 'Per Pcs', shortLabel: 'pcs', stockUnitLabel: 'pcs' },
  { id: 'day', label: 'Per Hari', shortLabel: 'hari', stockUnitLabel: 'unit' },
  { id: 'set', label: 'Per Set', shortLabel: 'set', stockUnitLabel: 'set' },
];

export function normalizeEquipmentUnitType(value: unknown): EquipmentUnitType {
  if (value === 'day' || value === 'set') return value;
  return 'pcs';
}

export function isValidEquipmentUnitType(value: unknown): value is EquipmentUnitType {
  return value === 'pcs' || value === 'day' || value === 'set';
}

export function getStockUnitLabel(unitType?: EquipmentUnitType): string {
  const normalized = normalizeEquipmentUnitType(unitType);
  if (normalized === 'day') return 'unit';
  if (normalized === 'set') return 'set';
  return 'pcs';
}

export function slugifyCatalogId(input: string, maxLen = 40): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '');
}

export function validateCategoryForm(
  label: string,
  existing: CategoryDef[],
  editingId?: string,
): { valid: boolean; slug: string; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const trimmed = label.trim();
  const slug = editingId || slugifyCatalogId(trimmed, 40);

  if (trimmed.length < 2 || trimmed.length > 40) {
    errors.label = 'Nama kategori harus terdiri dari 2 hingga 40 karakter.';
  } else if (slug.length < 2 || !/^[a-z0-9_-]+$/.test(slug)) {
    errors.label = 'Nama kategori harus mengandung minimal 2 huruf atau angka.';
  } else if (
    !editingId &&
    existing.some(
      (cat) =>
        cat.id === slug || cat.label.toLowerCase() === trimmed.toLowerCase(),
    )
  ) {
    errors.label = 'Kategori dengan nama ini sudah ada.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    slug,
    errors,
  };
}

export function getDefaultCategory(categories: CategoryDef[]): string {
  const defaultCat = categories.find((c) => c.isDefault === true && c.isActive !== false);
  if (defaultCat) return defaultCat.id;
  const firstActive = categories.find((c) => c.isActive !== false);
  if (firstActive) return firstActive.id;
  return categories[0]?.id ?? 'cameras';
}

export function resolveSelectedCategoryId(
  currentCategory: string,
  categories: CategoryDef[],
): string {
  const trimmed = currentCategory.trim();
  if (trimmed && categories.some((cat) => cat.id === trimmed)) {
    return trimmed;
  }
  return getDefaultCategory(categories);
}

export function formatCatalogErrorMessage(
  err: unknown,
  fallback = 'Gagal menyimpan perubahan.',
): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as { error?: string; path?: string };
    if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
      const msg = parsed.error.trim();
      if (msg.toLowerCase().includes('missing or insufficient permissions')) {
        return 'Akses ditolak oleh aturan Firestore. Pastikan Anda masuk dengan akun Google admin terverifikasi dan semua kolom memenuhi batas.';
      }
      return parsed.path ? `${msg} (${parsed.path})` : msg;
    }
  } catch {
    // Not JSON, return raw error message
  }
  return raw;
}
export function normalizeCategoryOrder(categories: CategoryDef[]): CategoryDef[] {
  return categories.map((cat, index) => ({
    ...cat,
    sortOrder: index + 1,
  }));
}

export function moveCategoryInList(
  categories: CategoryDef[],
  categoryId: string,
  direction: 'up' | 'down',
): CategoryDef[] {
  const idx = categories.findIndex((c) => c.id === categoryId);
  if (idx === -1) return normalizeCategoryOrder(categories);

  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= categories.length) {
    return normalizeCategoryOrder(categories);
  }

  const next = [...categories];
  const [moved] = next.splice(idx, 1);
  next.splice(targetIdx, 0, moved);
  return normalizeCategoryOrder(next);
}

export function reorderCategoryByTargetId(
  categories: CategoryDef[],
  draggedId: string,
  targetId: string,
): CategoryDef[] {
  if (draggedId === targetId) return normalizeCategoryOrder(categories);
  const fromIdx = categories.findIndex((c) => c.id === draggedId);
  const toIdx = categories.findIndex((c) => c.id === targetId);
  if (fromIdx === -1 || toIdx === -1) return normalizeCategoryOrder(categories);

  const next = [...categories];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return normalizeCategoryOrder(next);
}

export const MAX_CUSTOM_IMAGE_URL_LENGTH = 2048;
export const MAX_CUSTOM_IMAGE_DATA_URI_LENGTH = 65_000;

export type ImageSourceMode = 'upload' | 'url';

const SAFE_RASTER_DATA_URI_RE =
  /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const SAFE_LOCAL_PATH_RE = /^\/[^/][a-zA-Z0-9_\-./]*$/;
const PRESET_KEY_RE = /^[a-zA-Z0-9_-]{2,120}$/;

export function isSafeHttpUrl(value: string): boolean {
  if (!value || value.length > MAX_CUSTOM_IMAGE_URL_LENGTH || /\s/.test(value)) {
    return false;
  }
  try {
    const parsed = new URL(value);
    if (parsed.username || parsed.password) {
      return false;
    }
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isSafeHttpsImageUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_CUSTOM_IMAGE_URL_LENGTH || /\s/.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) {
      return false;
    }
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isSafeLocalImagePath(value: string): boolean {
  return value.length >= 2 && value.length <= 500 && SAFE_LOCAL_PATH_RE.test(value);
}

export function isSafeRasterDataUri(value: string): boolean {
  return (
    value.length <= MAX_CUSTOM_IMAGE_DATA_URI_LENGTH &&
    SAFE_RASTER_DATA_URI_RE.test(value)
  );
}

export function isValidEquipmentImageSource(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 2) return false;
  return (
    PRESET_KEY_RE.test(trimmed) ||
    isSafeHttpUrl(trimmed) ||
    isSafeLocalImagePath(trimmed) ||
    isSafeRasterDataUri(trimmed)
  );
}

export function detectImageMode(imageKey: string): ImageSourceMode {
  const trimmed = imageKey.trim();
  if (trimmed.startsWith('data:image/')) {
    return 'upload';
  }
  if (isSafeHttpUrl(trimmed) || isSafeLocalImagePath(trimmed)) {
    return 'url';
  }
  return 'upload';
}

export function resolveEquipmentImageSrc(
  imageKey: string,
  presetPaths: Record<string, string>,
): string | null {
  const trimmed = imageKey.trim();
  if (!trimmed) return null;
  if (presetPaths[trimmed]) {
    return presetPaths[trimmed];
  }
  if (
    isSafeHttpUrl(trimmed) ||
    isSafeLocalImagePath(trimmed) ||
    isSafeRasterDataUri(trimmed)
  ) {
    return trimmed;
  }
  return null;
}

export const MAX_EQUIPMENT_COMPONENTS = 20;
export const MAX_EQUIPMENT_COMPONENT_QTY = 50;
export const MAX_EQUIPMENT_COMPONENT_LABEL_LEN = 80;

export function sanitizeEquipmentComponents(
  raw: unknown,
): EquipmentComponentItem[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const cleaned: EquipmentComponentItem[] = [];
  const seenLabels = new Set<string>();

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const label =
      typeof rec.label === 'string'
        ? rec.label.trim().slice(0, MAX_EQUIPMENT_COMPONENT_LABEL_LEN)
        : '';
    if (!label) continue;
    const key = label.toLowerCase();
    if (seenLabels.has(key)) continue;
    const qtyRaw = Number(rec.quantity);
    const quantity = Number.isFinite(qtyRaw)
      ? Math.max(1, Math.min(MAX_EQUIPMENT_COMPONENT_QTY, Math.round(qtyRaw)))
      : 1;
    seenLabels.add(key);
    cleaned.push({ label, quantity });
    if (cleaned.length >= MAX_EQUIPMENT_COMPONENTS) break;
  }

  return cleaned.length > 0 ? cleaned : undefined;
}

export interface EquipmentFormValues {
  id?: string;
  title: string;
  brand: string;
  category: string;
  sku: string;
  dailyRate: string | number;
  totalUnits: string | number;
  unitType?: string;
  summary: string;
  specsSummary: string;
  mountOrOutput: string;
  imageKey: string;
  isPackageSet?: boolean;
  bundleItems?: BundleComponent[];
  components?: EquipmentComponentItem[];
  isActive?: boolean;
}

export function isEquipmentRentable(
  item: Pick<EquipmentItem, 'isActive' | 'bundleItems'>,
  equipmentMap?: Map<string, Pick<EquipmentItem, 'isActive'>>,
): boolean {
  if (item.isActive === false) {
    return false;
  }
  if (isLinkedPackageSet(item) && equipmentMap) {
    return item.bundleItems!.every((comp) => {
      const target = equipmentMap.get(comp.equipmentId);
      return Boolean(target && target.isActive !== false);
    });
  }
  return true;
}

export function canDeleteEquipment(
  equipmentId: string,
  equipmentList: EquipmentItem[],
): { allowed: boolean; reason?: string; referencingTitles: string[] } {
  const referencing = equipmentList.filter(
    (item) =>
      item.id !== equipmentId &&
      isLinkedPackageSet(item) &&
      item.bundleItems!.some((comp) => comp.equipmentId === equipmentId),
  );
  const referencingTitles = referencing.map((item) => item.title);
  if (referencing.length > 0) {
    return {
      allowed: false,
      reason: `Lepaskan tautan item ini dari paket set berikut terlebih dahulu: ${referencingTitles.join(', ')}.`,
      referencingTitles,
    };
  }
  return { allowed: true, referencingTitles: [] };
}

export function validateEquipmentForm(
  values: EquipmentFormValues,
  existingItems: EquipmentItem[],
  isEdit: boolean,
): {
  valid: boolean;
  resolvedId: string;
  parsedDailyRate: number;
  parsedTotalUnits: number;
  parsedUnitType: EquipmentUnitType;
  parsedBundleItems?: BundleComponent[];
  parsedComponents?: EquipmentComponentItem[];
  errors: Record<string, string>;
} {
  const errors: Record<string, string> = {};
  const title = values.title.trim();
  const brand = values.brand.trim();
  const category = values.category.trim();
  const sku = values.sku.trim();
  const summary = values.summary.trim();
  const specsSummary = values.specsSummary.trim();
  const mountOrOutput = values.mountOrOutput.trim();
  const imageKey = values.imageKey.trim();

  const resolvedId = isEdit && values.id
    ? values.id
    : slugifyCatalogId(title, 64);

  if (title.length < 2 || title.length > 120) {
    errors.title = 'Judul paket harus terdiri dari 2 hingga 120 karakter.';
  } else if (!isEdit && (resolvedId.length < 2 || !/^[a-zA-Z0-9_-]+$/.test(resolvedId))) {
    errors.title = 'Judul harus menghasilkan slug valid (minimal 2 huruf/angka).';
  } else if (!isEdit && existingItems.some((item) => item.id === resolvedId)) {
    errors.title = 'Paket peralatan dengan slug judul ini sudah ada.';
  }

  if (brand.length < 2 || brand.length > 60) {
    errors.brand = 'Merek harus terdiri dari 2 hingga 60 karakter.';
  }

  if (!/^[a-z0-9_-]{2,40}$/.test(category)) {
    errors.category = 'Pilih kategori yang valid.';
  }

  if (sku.length < 2 || sku.length > 40) {
    errors.sku = 'Kode SKU harus terdiri dari 2 hingga 40 karakter.';
  }

  const parsedDailyRate = Number(values.dailyRate);
  if (
    !Number.isFinite(parsedDailyRate) ||
    parsedDailyRate <= 0 ||
    parsedDailyRate > MAX_DAILY_RATE_IDR
  ) {
    errors.dailyRate = 'Tarif harian harus antara Rp 1 hingga Rp 500.000.000.';
  }

  const isPackageSet = Boolean(values.isPackageSet) ||
    (values.isPackageSet === undefined &&
      Array.isArray(values.bundleItems) &&
      values.bundleItems.length > 0);

  let parsedBundleItems: BundleComponent[] | undefined;
  let parsedTotalUnits = Number(values.totalUnits);

  if (isPackageSet) {
    const deleteCheck = isEdit
      ? canDeleteEquipment(resolvedId, existingItems)
      : { allowed: true, referencingTitles: [] };
    if (!deleteCheck.allowed) {
      errors.bundleItems =
        'Item yang sudah terpakai di dalam paket set lain tidak dapat diubah menjadi paket set.';
    } else {
      const rawComponents = Array.isArray(values.bundleItems) ? values.bundleItems : [];
      if (rawComponents.length === 0) {
        errors.bundleItems = 'Tambahkan minimal 1 item inventaris untuk ditautkan ke paket set ini.';
      } else if (rawComponents.length > MAX_BUNDLE_COMPONENTS) {
        errors.bundleItems = `Paket set maksimal dapat menautkan ${MAX_BUNDLE_COMPONENTS} item inventaris.`;
      } else {
        const eqMap = new Map(existingItems.map((item) => [item.id, item]));
        const seen = new Set<string>();
        const cleaned: BundleComponent[] = [];

        for (const comp of rawComponents) {
          const compId = comp.equipmentId.trim();
          const compQty = Number(comp.quantity);
          if (!compId) {
            errors.bundleItems = 'Pilih item inventaris yang valid untuk setiap baris komponen.';
            break;
          }
          if (compId === resolvedId) {
            errors.bundleItems = 'Paket set tidak dapat merujuk pada dirinya sendiri.';
            break;
          }
          if (seen.has(compId)) {
            errors.bundleItems = 'Setiap item inventaris hanya dapat ditambahkan sekali dalam satu paket set.';
            break;
          }
          const target = eqMap.get(compId);
          if (!target) {
            errors.bundleItems = `Item inventaris tertaut "${compId}" tidak lagi tersedia.`;
            break;
          }
          if (isLinkedPackageSet(target)) {
            errors.bundleItems = `"${target.title}" sudah berupa paket set. Hanya item inventaris mandiri yang dapat ditautkan.`;
            break;
          }
          if (
            !Number.isInteger(compQty) ||
            compQty < 1 ||
            compQty > MAX_BUNDLE_COMPONENT_QTY
          ) {
            errors.bundleItems = `Jumlah per set harus bilangan bulat dari 1 hingga ${MAX_BUNDLE_COMPONENT_QTY}.`;
            break;
          }
          seen.add(compId);
          cleaned.push({ equipmentId: compId, quantity: compQty });
        }

        if (!errors.bundleItems) {
          parsedBundleItems = cleaned;
          parsedTotalUnits = computeLinkedSetTotalUnitsFromComponents(cleaned, eqMap);
        }
      }
    }
  } else {
    if (
      !Number.isInteger(parsedTotalUnits) ||
      parsedTotalUnits < 0 ||
      parsedTotalUnits > 50
    ) {
      errors.totalUnits = 'Total unit harus berupa bilangan bulat antara 0 hingga 50.';
    }
  }

  if (summary.length < 4 || summary.length > 300) {
    errors.summary = 'Deskripsi harus terdiri dari 4 hingga 300 karakter.';
  }

  if (specsSummary.length > 200) {
    errors.specsSummary = 'Ringkasan spesifikasi maksimal 200 karakter.';
  }

  if (mountOrOutput.length > 80) {
    errors.mountOrOutput = 'Mount/output maksimal 80 karakter.';
  }

  if (!isValidEquipmentImageSource(imageKey)) {
    if (imageKey.startsWith('data:image/')) {
      errors.imageKey =
        'Gambar yang diunggah harus berformat PNG, JPEG, WebP, atau GIF di bawah 65 KB setelah dikompresi.';
    } else if (/^(https?:|\/)/i.test(imageKey)) {
      errors.imageKey = 'Masukkan URL gambar http(s) atau path lokal yang valid (maks. 2048 karakter).';
    } else {
      errors.imageKey = 'Unggah foto produk atau masukkan URL gambar yang valid.';
    }
  }

  const rawUnitType = values.unitType ?? (isPackageSet ? 'set' : 'pcs');
  if (!isValidEquipmentUnitType(rawUnitType)) {
    errors.unitType = 'Pilih satu satuan harga: Per Pcs, Per Hari, atau Per Set.';
  }
  const parsedUnitType: EquipmentUnitType = normalizeEquipmentUnitType(rawUnitType);

  let parsedComponents: EquipmentComponentItem[] | undefined;
  if (Array.isArray(values.components) && values.components.length > 0) {
    if (values.components.length > MAX_EQUIPMENT_COMPONENTS) {
      errors.components = `Maksimal ${MAX_EQUIPMENT_COMPONENTS} komponen per item peralatan.`;
    } else {
      const seenCompLabels = new Set<string>();
      const validComponents: EquipmentComponentItem[] = [];
      for (const comp of values.components) {
        const label = typeof comp.label === 'string' ? comp.label.trim() : '';
        const qty = Number(comp.quantity);
        if (label.length === 0) {
          errors.components = 'Isi nama komponen atau hapus baris komponen yang kosong.';
          break;
        }
        if (label.length > MAX_EQUIPMENT_COMPONENT_LABEL_LEN) {
          errors.components = `Nama komponen maksimal ${MAX_EQUIPMENT_COMPONENT_LABEL_LEN} karakter.`;
          break;
        }
        if (
          !Number.isInteger(qty) ||
          qty < 1 ||
          qty > MAX_EQUIPMENT_COMPONENT_QTY
        ) {
          errors.components = `Jumlah komponen harus bilangan bulat antara 1 hingga ${MAX_EQUIPMENT_COMPONENT_QTY}.`;
          break;
        }
        const normalizedKey = label.toLowerCase();
        if (seenCompLabels.has(normalizedKey)) {
          errors.components = `Komponen "${label}" sudah tercatat. Gabungkan jumlahnya di satu baris.`;
          break;
        }
        seenCompLabels.add(normalizedKey);
        validComponents.push({ label, quantity: qty });
      }
      if (!errors.components && validComponents.length > 0) {
        parsedComponents = validComponents;
      }
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    resolvedId,
    parsedDailyRate,
    parsedTotalUnits,
    parsedUnitType,
    parsedBundleItems,
    parsedComponents,
    errors,
  };
}

export function canDeleteCategory(
  categoryId: string,
  equipmentList: EquipmentItem[],
): { allowed: boolean; reason?: string } {
  const count = equipmentList.filter((item) => item.category === categoryId).length;
  if (count > 0) {
    return {
      allowed: false,
      reason: `Pindahkan atau hapus ${count} item peralatan dalam kategori ini terlebih dahulu.`,
    };
  }
  return { allowed: true };
}

export function isVerifiedHouseAdmin(
  user: { email?: string | null; emailVerified?: boolean } | null | undefined,
  adminEmail: string | string[],
): boolean {
  if (!user || !user.email || !user.emailVerified) {
    return false;
  }
  const email = user.email.trim().toLowerCase();
  if (Array.isArray(adminEmail)) {
    return adminEmail.some((a) => a.trim().toLowerCase() === email);
  }
  return email === adminEmail.trim().toLowerCase();
}

export function resolveCloudCatalogState(params: {
  cloudEquipmentCount: number;
  cloudCategoriesCount: number;
  hasSeenCloudCatalog: boolean;
}): {
  usingCloudCatalog: boolean;
  useCloudEquipment: boolean;
  useCloudCategories: boolean;
} {
  const usingCloudCatalog =
    params.cloudEquipmentCount > 0 ||
    params.cloudCategoriesCount > 0 ||
    params.hasSeenCloudCatalog;

  return {
    usingCloudCatalog,
    useCloudEquipment: usingCloudCatalog,
    useCloudCategories: usingCloudCatalog,
  };
}
