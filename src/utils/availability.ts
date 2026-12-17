import type {
  AvailabilityBlock,
  AvailabilityState,
  BundleComponent,
  ComputedAvailability,
  DailySlot,
  EquipmentItem,
  FulfillmentMethod,
  PaymentMethod,
  ReturnMethod,
} from '../types/rental.ts';
import {
  isValidCoordinate,
  isValidDeliveryTimeWindow,
  isValidPickupWindow,
  isValidReturnMethod,
  isValidReturnTimeWindow,
  MAX_DELIVERY_DISTANCE_KM,
  STUDIO_ORIGIN,
} from './delivery.ts';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function parseIsoDateUtc(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatIsoDateUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysIso(iso: string, days: number): string {
  const dt = parseIsoDateUtc(iso);
  dt.setUTCDate(dt.getUTCDate() + days);
  return formatIsoDateUtc(dt);
}

export function getTodayLocalIso(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function clampScheduleStartDate(candidateStart: string, today: string): string {
  const safeToday = isValidIsoDate(today) ? today : getTodayLocalIso();
  if (!isValidIsoDate(candidateStart) || candidateStart < safeToday) {
    return safeToday;
  }
  return candidateStart;
}

export function shiftScheduleStartDate(
  currentStart: string,
  deltaDays: number,
  today: string,
): string {
  const safeCurrent = clampScheduleStartDate(currentStart, today);
  return clampScheduleStartDate(addDaysIso(safeCurrent, deltaDays), today);
}

export function getDaysBetweenInclusive(startDate: string, endDate: string): number {
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) return 0;
  if (endDate < startDate) return 0;
  const startMs = parseIsoDateUtc(startDate).getTime();
  const endMs = parseIsoDateUtc(endDate).getTime();
  return Math.floor((endMs - startMs) / 86_400_000) + 1;
}

export function eachDayInRange(startDate: string, endDate: string): string[] {
  const count = getDaysBetweenInclusive(startDate, endDate);
  const days: string[] = [];
  for (let i = 0; i < count; i++) {
    days.push(addDaysIso(startDate, i));
  }
  return days;
}

export const MAX_SELECTED_DATES = 60;

export function normalizeSelectedDates(dates: string[]): string[] {
  const unique = new Set<string>();
  for (const d of dates) {
    if (isValidIsoDate(d)) {
      unique.add(d);
    }
  }
  return Array.from(unique).sort().slice(0, MAX_SELECTED_DATES);
}

export function isContiguousDates(dates: string[]): boolean {
  const normalized = normalizeSelectedDates(dates);
  if (normalized.length <= 1) return true;
  const span = getDaysBetweenInclusive(
    normalized[0],
    normalized[normalized.length - 1],
  );
  return span === normalized.length;
}

export function datesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

export function blockCoversDate(
  block: Pick<AvailabilityBlock, 'startDate' | 'endDate' | 'selectedDates'>,
  date: string,
): boolean {
  if (Array.isArray(block.selectedDates) && block.selectedDates.length > 0) {
    return block.selectedDates.includes(date);
  }
  return block.startDate <= date && date <= block.endDate;
}

/**
 * Standard daily rental billing:
 * Every selected shoot day (contiguous or non-linear) is billed at 1x daily rate.
 */
export function calculateBillableDays(calendarDays: number): number {
  if (calendarDays <= 0) return 0;
  return calendarDays;
}

export interface KitPricingSummary {
  calendarDays: number;
  billableDays: number;
  dailySubtotal: number;
  standardTotal: number;
  weeklySavings: number;
  finalTotal: number;
}

export function calculateKitPricingForDates(
  items: Array<{ dailyRate: number; quantity: number }>,
  selectedDates: string[],
): KitPricingSummary {
  const normalized = normalizeSelectedDates(selectedDates);
  const calendarDays = Math.max(1, normalized.length);
  const billableDays = calculateBillableDays(calendarDays);
  const dailySubtotal = items.reduce(
    (sum, item) => sum + item.dailyRate * item.quantity,
    0,
  );
  const standardTotal = dailySubtotal * calendarDays;
  const finalTotal = dailySubtotal * billableDays;
  const weeklySavings = 0;

  return {
    calendarDays,
    billableDays,
    dailySubtotal,
    standardTotal,
    weeklySavings,
    finalTotal,
  };
}

export function calculateKitPricing(
  items: Array<{ dailyRate: number; quantity: number }>,
  startDate: string,
  endDate: string,
): KitPricingSummary {
  return calculateKitPricingForDates(items, eachDayInRange(startDate, endDate));
}

export const MAX_DAILY_RATE_IDR = 500_000_000;

export function formatRupiah(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  const normalized = Object.is(safe, -0) ? 0 : safe;
  return `Rp ${normalized.toLocaleString('id-ID')}`;
}

export const BOOKING_HOLD_DURATION_MS = 10 * 60 * 1000;

export function getHoldExpiresAtMs(
  createdAtIso?: string,
  holdDurationMs = BOOKING_HOLD_DURATION_MS,
): number | null {
  if (!createdAtIso) return null;
  const createdMs = Date.parse(createdAtIso);
  if (!Number.isFinite(createdMs)) return null;
  return createdMs + holdDurationMs;
}

export function isHoldExpired(
  item: { status: string; source?: string; createdAtIso?: string; paymentStatus?: string },
  nowMs = Date.now(),
  holdDurationMs = BOOKING_HOLD_DURATION_MS,
): boolean {
  if (
    item.status !== 'confirmed' ||
    item.source === 'seed' ||
    item.paymentStatus === 'paid'
  ) {
    return false;
  }
  const expiresAtMs = getHoldExpiresAtMs(item.createdAtIso, holdDurationMs);
  if (expiresAtMs === null) return false;
  return nowMs >= expiresAtMs;
}

export function getRemainingHoldMs(
  item: { status: string; source?: string; createdAtIso?: string; paymentStatus?: string },
  nowMs = Date.now(),
  holdDurationMs = BOOKING_HOLD_DURATION_MS,
): number | null {
  if (
    item.status !== 'confirmed' ||
    item.source === 'seed' ||
    item.paymentStatus === 'paid'
  ) {
    return null;
  }
  const expiresAtMs = getHoldExpiresAtMs(item.createdAtIso, holdDurationMs);
  if (expiresAtMs === null) return holdDurationMs;
  return Math.max(0, expiresAtMs - nowMs);
}

export function isBlockActiveAt(
  block: Pick<AvailabilityBlock, 'status' | 'source' | 'createdAtIso' | 'paymentStatus'>,
  nowMs = Date.now(),
  holdDurationMs = BOOKING_HOLD_DURATION_MS,
): boolean {
  if (block.status === 'checked_out') return true;
  if (block.status !== 'confirmed') return false;
  return !isHoldExpired(block, nowMs, holdDurationMs);
}

export function formatCountdownMmSs(remainingMs: number): string {
  const totalSeconds = Math.ceil(Math.max(0, remainingMs) / 1000);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Computes the peak concurrent booked quantity for an equipment item
 * across an arbitrary set of shoot dates (contiguous or non-linear).
 */
export function getPeakBookedUnitsForDates(
  equipmentId: string,
  blocks: AvailabilityBlock[],
  dates: string[],
  nowMs = Date.now(),
): number {
  const days = normalizeSelectedDates(dates);
  if (days.length === 0) return 0;

  const activeBlocks = blocks.filter(
    (b) => b.equipmentId === equipmentId && isBlockActiveAt(b, nowMs),
  );

  if (activeBlocks.length === 0) return 0;

  let peak = 0;
  for (const day of days) {
    let dayTotal = 0;
    for (const blk of activeBlocks) {
      if (blockCoversDate(blk, day)) {
        dayTotal += blk.quantity;
      }
    }
    if (dayTotal > peak) {
      peak = dayTotal;
    }
  }
  return peak;
}

/**
 * Computes the peak concurrent booked quantity for an equipment item
 * across every single day in [startDate, endDate].
 */
export function getPeakBookedUnits(
  equipmentId: string,
  blocks: AvailabilityBlock[],
  startDate: string,
  endDate: string,
  nowMs = Date.now(),
): number {
  return getPeakBookedUnitsForDates(
    equipmentId,
    blocks,
    eachDayInRange(startDate, endDate),
    nowMs,
  );
}

export function classifyAvailability(
  availableUnits: number,
  totalUnits: number,
): AvailabilityState {
  if (availableUnits <= 0 || totalUnits <= 0) return 'booked_out';
  if (availableUnits === 1 || availableUnits / totalUnits <= 0.35) {
    return 'low_stock';
  }
  return 'available';
}

export const MAX_BUNDLE_COMPONENTS = 12;
export const MAX_BUNDLE_COMPONENT_QTY = 50;

export function isLinkedPackageSet(
  equipment: Pick<EquipmentItem, 'bundleItems'> | null | undefined,
): boolean {
  return Boolean(equipment && Array.isArray(equipment.bundleItems) && equipment.bundleItems.length > 0);
}

export function sanitizeBundleItems(raw: unknown): BundleComponent[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const merged = new Map<string, number>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const equipmentId = typeof rec.equipmentId === 'string' ? rec.equipmentId.trim() : '';
    const quantity = Number(rec.quantity);
    if (
      equipmentId.length >= 2 &&
      equipmentId.length <= 128 &&
      Number.isInteger(quantity) &&
      quantity >= 1 &&
      quantity <= MAX_BUNDLE_COMPONENT_QTY
    ) {
      merged.set(
        equipmentId,
        Math.min(MAX_BUNDLE_COMPONENT_QTY, (merged.get(equipmentId) ?? 0) + quantity),
      );
    }
  }
  if (merged.size === 0) return undefined;
  return Array.from(merged.entries())
    .slice(0, MAX_BUNDLE_COMPONENTS)
    .map(([equipmentId, quantity]) => ({ equipmentId, quantity }));
}

export function computeLinkedSetTotalUnitsFromComponents(
  bundleItems: BundleComponent[],
  equipmentMap: Map<string, EquipmentItem>,
): number {
  if (!Array.isArray(bundleItems) || bundleItems.length === 0) return 0;
  let minSets = 50;
  for (const comp of bundleItems) {
    const compEq = equipmentMap.get(comp.equipmentId);
    if (
      !compEq ||
      isLinkedPackageSet(compEq) ||
      !Number.isInteger(comp.quantity) ||
      comp.quantity <= 0
    ) {
      return 0;
    }
    const setsFromComp = Math.floor(Math.max(0, compEq.totalUnits) / comp.quantity);
    if (setsFromComp < minSets) {
      minSets = setsFromComp;
    }
  }
  return Math.max(0, Math.min(50, minSets));
}

export function getEffectiveTotalUnits(
  equipment: EquipmentItem,
  allEquipment: EquipmentItem[] = [],
): number {
  if (!isLinkedPackageSet(equipment) || allEquipment.length === 0) {
    return equipment.totalUnits;
  }
  const eqMap = new Map(allEquipment.map((item) => [item.id, item]));
  return computeLinkedSetTotalUnitsFromComponents(equipment.bundleItems!, eqMap);
}

export function getCartComponentDemandMap(
  equipmentList: EquipmentItem[],
  kitQuantities: Record<string, number>,
): Record<string, number> {
  const eqMap = new Map(equipmentList.map((item) => [item.id, item]));
  const demand: Record<string, number> = {};

  for (const [eqId, qty] of Object.entries(kitQuantities)) {
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const eq = eqMap.get(eqId);
    if (!eq) continue;
    if (isLinkedPackageSet(eq)) {
      for (const comp of eq.bundleItems!) {
        demand[comp.equipmentId] = (demand[comp.equipmentId] ?? 0) + qty * comp.quantity;
      }
    } else {
      demand[eq.id] = (demand[eq.id] ?? 0) + qty;
    }
  }

  return demand;
}

export function expandKitItemsToComponentDemands(
  kitItems: Array<{ equipment: EquipmentItem; quantity: number }>,
): Array<{ equipmentId: string; quantity: number }> {
  const demand = new Map<string, number>();
  for (const entry of kitItems) {
    if (entry.quantity <= 0) continue;
    if (isLinkedPackageSet(entry.equipment)) {
      for (const comp of entry.equipment.bundleItems!) {
        demand.set(
          comp.equipmentId,
          (demand.get(comp.equipmentId) ?? 0) + entry.quantity * comp.quantity,
        );
      }
    } else {
      demand.set(
        entry.equipment.id,
        (demand.get(entry.equipment.id) ?? 0) + entry.quantity,
      );
    }
  }
  return Array.from(demand.entries()).map(([equipmentId, quantity]) => ({
    equipmentId,
    quantity,
  }));
}

export function computeEquipmentAvailabilityForDates(
  equipment: EquipmentItem,
  blocks: AvailabilityBlock[],
  selectedDates: string[],
  cartQuantity = 0,
  nowMs = Date.now(),
  allEquipment?: EquipmentItem[],
  cartComponentDemand?: Record<string, number>,
): ComputedAvailability {
  if (isLinkedPackageSet(equipment) && allEquipment && allEquipment.length > 0) {
    const eqMap = new Map(allEquipment.map((item) => [item.id, item]));
    const totalUnits = computeLinkedSetTotalUnitsFromComponents(
      equipment.bundleItems!,
      eqMap,
    );
    if (totalUnits <= 0) {
      return {
        totalUnits: 0,
        bookedUnits: 0,
        cartUnits: 0,
        availableUnits: 0,
        maxAddable: 0,
        status: 'booked_out',
      };
    }

    let openBeforeCartSets = totalUnits;
    let openWithOtherCartSets = totalUnits;
    let openWithAllCartSets = totalUnits;

    for (const comp of equipment.bundleItems!) {
      const compEq = eqMap.get(comp.equipmentId);
      if (!compEq) {
        return {
          totalUnits: 0,
          bookedUnits: 0,
          cartUnits: 0,
          availableUnits: 0,
          maxAddable: 0,
          status: 'booked_out',
        };
      }
      const compBooked = getPeakBookedUnitsForDates(
        compEq.id,
        blocks,
        selectedDates,
        nowMs,
      );
      const compOpenBeforeCart = Math.max(0, compEq.totalUnits - compBooked);
      const totalDemandOnComp =
        cartComponentDemand?.[compEq.id] ?? cartQuantity * comp.quantity;
      const otherDemandOnComp = Math.max(
        0,
        totalDemandOnComp - cartQuantity * comp.quantity,
      );
      const compRemainingForThisSet = Math.max(
        0,
        compOpenBeforeCart - otherDemandOnComp,
      );
      const compRemainingAfterAllCart = Math.max(
        0,
        compOpenBeforeCart - totalDemandOnComp,
      );

      openBeforeCartSets = Math.min(
        openBeforeCartSets,
        Math.floor(compOpenBeforeCart / comp.quantity),
      );
      openWithOtherCartSets = Math.min(
        openWithOtherCartSets,
        Math.floor(compRemainingForThisSet / comp.quantity),
      );
      openWithAllCartSets = Math.min(
        openWithAllCartSets,
        Math.floor(compRemainingAfterAllCart / comp.quantity),
      );
    }

    const maxAddable = Math.max(0, openWithOtherCartSets);
    const effectiveCart = Math.min(cartQuantity, maxAddable);
    const availableUnits = Math.max(0, openWithAllCartSets);
    const bookedUnits = Math.max(0, totalUnits - openBeforeCartSets);
    const status = classifyAvailability(availableUnits, totalUnits);

    return {
      totalUnits,
      bookedUnits,
      cartUnits: effectiveCart,
      availableUnits,
      maxAddable,
      status,
    };
  }

  const bookedUnits = getPeakBookedUnitsForDates(
    equipment.id,
    blocks,
    selectedDates,
    nowMs,
  );
  const availableBeforeCart = Math.max(0, equipment.totalUnits - bookedUnits);
  const totalDemandOnItem = cartComponentDemand?.[equipment.id] ?? cartQuantity;
  const otherDemandOnItem = Math.max(0, totalDemandOnItem - cartQuantity);
  const maxAddable = Math.max(0, availableBeforeCart - otherDemandOnItem);
  const effectiveCart = Math.min(cartQuantity, maxAddable);
  const availableUnits = Math.max(
    0,
    availableBeforeCart - otherDemandOnItem - effectiveCart,
  );
  const status = classifyAvailability(availableUnits, equipment.totalUnits);

  return {
    totalUnits: equipment.totalUnits,
    bookedUnits,
    cartUnits: effectiveCart,
    availableUnits,
    maxAddable,
    status,
  };
}

export function computeCatalogAvailabilityMap(
  equipmentList: EquipmentItem[],
  blocks: AvailabilityBlock[],
  selectedDates: string[],
  kitQuantities: Record<string, number>,
  nowMs = Date.now(),
): Map<string, ComputedAvailability> {
  const demand = getCartComponentDemandMap(equipmentList, kitQuantities);
  const map = new Map<string, ComputedAvailability>();
  for (const eq of equipmentList) {
    map.set(
      eq.id,
      computeEquipmentAvailabilityForDates(
        eq,
        blocks,
        selectedDates,
        kitQuantities[eq.id] ?? 0,
        nowMs,
        equipmentList,
        demand,
      ),
    );
  }
  return map;
}

export function computeEquipmentAvailability(
  equipment: EquipmentItem,
  blocks: AvailabilityBlock[],
  startDate: string,
  endDate: string,
  cartQuantity = 0,
  nowMs = Date.now(),
  allEquipment?: EquipmentItem[],
  cartComponentDemand?: Record<string, number>,
): ComputedAvailability {
  return computeEquipmentAvailabilityForDates(
    equipment,
    blocks,
    eachDayInRange(startDate, endDate),
    cartQuantity,
    nowMs,
    allEquipment,
    cartComponentDemand,
  );
}

const WEEKDAY_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

export function formatShortDateLabel(iso: string): string {
  if (!isValidIsoDate(iso)) return iso;
  const dt = parseIsoDateUtc(iso);
  return `${dt.getUTCDate()} ${MONTH_SHORT[dt.getUTCMonth()]}`;
}

export function formatSelectedDatesLabel(
  datesOrStart: string[] | string,
  fallbackEnd?: string,
): string {
  if (typeof datesOrStart === 'string') {
    if (!fallbackEnd || datesOrStart === fallbackEnd) return datesOrStart;
    return `${datesOrStart} s/d ${fallbackEnd}`;
  }
  const normalized = normalizeSelectedDates(datesOrStart);
  if (normalized.length === 0) return 'Belum ada tanggal dipilih';
  if (normalized.length === 1) return normalized[0];
  if (isContiguousDates(normalized)) {
    return `${normalized[0]} s/d ${normalized[normalized.length - 1]}`;
  }
  if (normalized.length <= 4) {
    return `${normalized.length} tanggal (${normalized.map(formatShortDateLabel).join(', ')})`;
  }
  return `${normalized.length} tanggal (${normalized.slice(0, 3).map(formatShortDateLabel).join(', ')} +${normalized.length - 3} lainnya)`;
}

export function computeDailyTimeline(
  equipment: EquipmentItem,
  blocks: AvailabilityBlock[],
  windowStartDate: string,
  numDays: number,
  nowMs = Date.now(),
  allEquipment?: EquipmentItem[],
): DailySlot[] {
  if (isLinkedPackageSet(equipment) && allEquipment && allEquipment.length > 0) {
    const eqMap = new Map(allEquipment.map((item) => [item.id, item]));
    const totalUnits = computeLinkedSetTotalUnitsFromComponents(
      equipment.bundleItems!,
      eqMap,
    );
    const componentIds = new Set(equipment.bundleItems!.map((c) => c.equipmentId));
    const relevantBlocks = blocks.filter(
      (b) => componentIds.has(b.equipmentId) && isBlockActiveAt(b, nowMs),
    );

    const slots: DailySlot[] = [];
    for (let i = 0; i < numDays; i++) {
      const date = addDaysIso(windowStartDate, i);
      const dt = parseIsoDateUtc(date);
      let availableUnits = totalUnits;

      if (totalUnits > 0) {
        for (const comp of equipment.bundleItems!) {
          const compEq = eqMap.get(comp.equipmentId);
          if (!compEq) {
            availableUnits = 0;
            break;
          }
          let compBooked = 0;
          for (const blk of relevantBlocks) {
            if (blk.equipmentId === comp.equipmentId && blockCoversDate(blk, date)) {
              compBooked += blk.quantity;
            }
          }
          const compAvail = Math.max(0, compEq.totalUnits - compBooked);
          availableUnits = Math.min(availableUnits, Math.floor(compAvail / comp.quantity));
        }
      }

      const bookedUnits = Math.max(0, totalUnits - availableUnits);
      slots.push({
        date,
        dayLabel: `${MONTH_SHORT[dt.getUTCMonth()]} ${dt.getUTCDate()}`,
        weekdayLabel: WEEKDAY_SHORT[dt.getUTCDay()],
        bookedUnits,
        availableUnits,
        totalUnits,
        status: classifyAvailability(availableUnits, totalUnits),
      });
    }
    return slots;
  }

  const activeBlocks = blocks.filter(
    (b) => b.equipmentId === equipment.id && isBlockActiveAt(b, nowMs),
  );

  const slots: DailySlot[] = [];
  for (let i = 0; i < numDays; i++) {
    const date = addDaysIso(windowStartDate, i);
    const dt = parseIsoDateUtc(date);
    let bookedUnits = 0;
    for (const blk of activeBlocks) {
      if (blockCoversDate(blk, date)) {
        bookedUnits += blk.quantity;
      }
    }
    const availableUnits = Math.max(0, equipment.totalUnits - bookedUnits);
    slots.push({
      date,
      dayLabel: `${dt.getUTCDate()} ${MONTH_SHORT[dt.getUTCMonth()]}`,
      weekdayLabel: WEEKDAY_SHORT[dt.getUTCDay()],
      bookedUnits,
      availableUnits,
      totalUnits: equipment.totalUnits,
      status: classifyAvailability(availableUnits, equipment.totalUnits),
    });
  }
  return slots;
}

export interface PaymentMethodOption {
  id: PaymentMethod;
  label: string;
  shortDesc: string;
  checkoutNote: string;
}

export const PAYMENT_METHODS: PaymentMethodOption[] = [
  {
    id: 'bank_transfer',
    label: 'Transfer Bank (BCA VA)',
    shortDesc: 'BCA Virtual Account · Midtrans',
    checkoutNote:
      'Membuat nomor BCA Virtual Account aktif melalui Midtrans Core API dengan batas waktu pembayaran 10 menit.',
  },
  {
    id: 'qris',
    label: 'QRIS Instan',
    shortDesc: 'Pindai via mobile banking atau dompet digital',
    checkoutNote:
      'Membuat kode QRIS dinamis IDR melalui Midtrans Core API yang berlaku selama 10 menit.',
  },
];

const PAYMENT_METHOD_MAP = new Map<PaymentMethod, PaymentMethodOption>(
  PAYMENT_METHODS.map((m) => [m.id, m]),
);

export function isValidPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === 'string' && PAYMENT_METHOD_MAP.has(value as PaymentMethod);
}

export function formatPaymentMethodLabel(method?: PaymentMethod): string {
  if (!method) return 'Transfer Bank (BCA VA)';
  return PAYMENT_METHOD_MAP.get(method)?.label ?? 'Transfer Bank (BCA VA)';
}

export function isValidPhoneNumber(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < 8 || trimmed.length > 25) return false;
  if (!/^[+\d][\d\s\-().]{7,24}$/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

export interface ReservationFormInput {
  productionTitle: string;
  contactName: string;
  contactEmail: string;
  contactPhone?: string;
  startDate: string;
  endDate: string;
  selectedDates?: string[];
  itemsCount: number;
  paymentMethod?: string;
  fulfillmentMethod?: FulfillmentMethod;
  deliveryWindow?: string;
  deliveryAddress?: string;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  deliveryDistanceKm?: number | null;
  deliveryNotes?: string;
  returnMethod?: ReturnMethod;
  returnWindow?: string;
  returnAddress?: string;
  returnLat?: number | null;
  returnLng?: number | null;
  returnDistanceKm?: number | null;
  returnNotes?: string;
}

export function validateReservationForm(input: ReservationFormInput): {
  valid: boolean;
  errors: Record<string, string>;
} {
  const errors: Record<string, string> = {};

  if (!input.productionTitle || input.productionTitle.trim().length < 2) {
    errors.productionTitle = 'Masukkan nama production house (min. 2 karakter).';
  } else if (input.productionTitle.trim().length > 120) {
    errors.productionTitle = 'Nama production house maksimal 120 karakter.';
  }

  if (!input.contactName || input.contactName.trim().length < 2) {
    errors.contactName = 'Masukkan Full Name / nama lengkap kontak (min. 2 karakter).';
  } else if (input.contactName.trim().length > 100) {
    errors.contactName = 'Full Name maksimal 100 karakter.';
  }

  const email = input.contactEmail.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
    errors.contactEmail = 'Masukkan alamat email produksi yang valid.';
  }

  if (!isValidPhoneNumber(input.contactPhone)) {
    errors.contactPhone =
      'Masukkan nomor telepon / WhatsApp aktif yang valid (8–15 digit, cth. 0812-3456-7890).';
  }

  if (input.selectedDates !== undefined) {
    const normalized = normalizeSelectedDates(input.selectedDates);
    if (
      normalized.length === 0 ||
      normalized.length > MAX_SELECTED_DATES ||
      normalized.length !== input.selectedDates.length
    ) {
      errors.dates = 'Pilih antara 1 hingga 60 tanggal syuting yang valid.';
    }
  } else if (!isValidIsoDate(input.startDate) || !isValidIsoDate(input.endDate)) {
    errors.dates = 'Pilih tanggal pengambilan dan pengembalian yang valid.';
  } else if (input.endDate < input.startDate) {
    errors.dates = 'Tanggal pengembalian harus sama dengan atau setelah tanggal pengambilan.';
  }

  if (input.itemsCount <= 0) {
    errors.items = 'Tambahkan minimal satu peralatan ke tas kit Anda.';
  } else if (input.itemsCount > 10) {
    errors.items =
      'Maksimal 10 jenis item per reservasi. Hapus sebagian item atau bagi menjadi dua pesanan terpisah.';
  }

  if (input.paymentMethod !== undefined && !isValidPaymentMethod(input.paymentMethod)) {
    errors.paymentMethod = 'Pilih metode pembayaran yang valid.';
  }

  if (input.fulfillmentMethod === 'delivery') {
    if (!isValidDeliveryTimeWindow(input.deliveryWindow)) {
      errors.deliveryWindow = 'Pilih jam pengantaran antara pukul 05:00 hingga 21:00 WIB.';
    }
    const hasCoords = isValidCoordinate(input.deliveryLat, input.deliveryLng);
    const addr = (input.deliveryAddress ?? '').trim();
    if (!hasCoords) {
      errors.delivery = 'Pilih titik drop point pengantaran pada peta terlebih dahulu.';
    } else if (addr.length < 4 || addr.length > 240) {
      errors.delivery = 'Alamat atau nama lokasi drop point wajib diisi (4–240 karakter).';
    } else if (
      typeof input.deliveryDistanceKm === 'number' &&
      input.deliveryDistanceKm > MAX_DELIVERY_DISTANCE_KM
    ) {
      errors.delivery = `Lokasi antar melebihi jarak layanan maksimal (${MAX_DELIVERY_DISTANCE_KM} km dari ${STUDIO_ORIGIN.name}).`;
    }
    if (input.deliveryNotes && input.deliveryNotes.trim().length > 200) {
      errors.deliveryNotes = 'Catatan kurir maksimal 200 karakter.';
    }
  }

  if (input.returnMethod !== undefined && !isValidReturnMethod(input.returnMethod)) {
    errors.returnMethod = 'Pilih metode pengembalian peralatan yang valid.';
  } else if (input.returnMethod === 'pickup') {
    if (!isValidReturnTimeWindow(input.returnWindow)) {
      errors.returnWindow = 'Pilih jam penjemputan pengembalian antara pukul 06:00 hingga 00:00 WIB.';
    }
    const hasCoords = isValidCoordinate(input.returnLat, input.returnLng);
    const addr = (input.returnAddress ?? '').trim();
    if (!hasCoords) {
      errors.returnLocation = 'Pilih lokasi penjemputan pengembalian pada peta terlebih dahulu.';
    } else if (addr.length < 4 || addr.length > 240) {
      errors.returnLocation = 'Alamat lokasi penjemputan pengembalian wajib diisi (4–240 karakter).';
    } else if (
      typeof input.returnDistanceKm === 'number' &&
      input.returnDistanceKm > MAX_DELIVERY_DISTANCE_KM
    ) {
      errors.returnLocation = `Lokasi penjemputan melebihi jarak layanan maksimal (${MAX_DELIVERY_DISTANCE_KM} km dari ${STUDIO_ORIGIN.name}).`;
    }
    if (input.returnNotes && input.returnNotes.trim().length > 200) {
      errors.returnNotes = 'Catatan penjemputan maksimal 200 karakter.';
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}
