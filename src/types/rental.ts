export type EquipmentCategory = string;

export interface CategoryDef {
  id: string;
  label: string;
  sortOrder: number;
  isActive: boolean;
  isDefault?: boolean;
}

export type LegacyPickupWindow = 'morning_0800' | 'midday_1200' | 'afternoon_1600';

export type DeliveryHourlyWindow =
  | '05:00'
  | '06:00'
  | '07:00'
  | '08:00'
  | '09:00'
  | '10:00'
  | '11:00'
  | '12:00'
  | '13:00'
  | '14:00'
  | '15:00'
  | '16:00'
  | '17:00'
  | '18:00'
  | '19:00'
  | '20:00'
  | '21:00';

export type ReturnHourlyWindow =
  | '06:00'
  | '07:00'
  | '08:00'
  | '09:00'
  | '10:00'
  | '11:00'
  | '12:00'
  | '13:00'
  | '14:00'
  | '15:00'
  | '16:00'
  | '17:00'
  | '18:00'
  | '19:00'
  | '20:00'
  | '21:00'
  | '22:00'
  | '23:00'
  | '00:00'
  | '24:00';

export type PickupWindow = DeliveryHourlyWindow | ReturnHourlyWindow | LegacyPickupWindow;

export type FulfillmentMethod = 'pickup' | 'delivery';

export type ReturnMethod = 'drop_off' | 'pickup';

export type PaymentMethod = 'bank_transfer' | 'qris';

export type PaymentStatus = 'pending' | 'paid' | 'expired' | 'failed';

export type BookingStatus = 'confirmed' | 'checked_out' | 'returned' | 'cancelled';

export type BlockStatus = 'confirmed' | 'checked_out' | 'cancelled';

export type AvailabilityState = 'available' | 'low_stock' | 'booked_out';

export type EquipmentUnitType = 'pcs' | 'day' | 'set';

export interface BundleComponent {
  equipmentId: string;
  quantity: number;
}

export interface EquipmentComponentItem {
  label: string;
  quantity: number;
}

export interface EquipmentItem {
  id: string;
  title: string;
  brand: string;
  category: EquipmentCategory;
  sku: string;
  dailyRate: number;
  totalUnits: number;
  summary: string;
  specsSummary: string;
  mountOrOutput: string;
  imageKey: string;
  unitType?: EquipmentUnitType;
  bundleItems?: BundleComponent[];
  components?: EquipmentComponentItem[];
  isActive: boolean;
}

export interface AvailabilityBlock {
  id: string;
  bookingId: string;
  equipmentId: string;
  ownerId: string;
  startDate: string; // YYYY-MM-DD inclusive
  endDate: string;   // YYYY-MM-DD inclusive
  selectedDates?: string[]; // Sorted unique YYYY-MM-DD dates when non-linear or explicit
  quantity: number;
  status: BlockStatus;
  paymentStatus?: PaymentStatus;
  createdAtIso?: string;
  source?: 'cloud' | 'seed' | 'local';
}

export interface KitLineItem {
  equipmentId: string;
  title: string;
  quantity: number;
  dailyRate: number;
  unitType?: EquipmentUnitType;
}

export type BookingChecklistPhase = 'pickup' | 'return';

export interface BookingChecklistItemState {
  key: string;
  label: string;
  checked: boolean;
  note?: string;
}

export interface BookingPhaseChecklist {
  items: BookingChecklistItemState[];
  notes?: string;
  completedAtIso?: string;
  updatedBy?: string;
}

export type CouponDiscountType = 'percent' | 'fixed';

export interface CouponCode {
  id: string;
  code: string;
  title: string;
  discountType: CouponDiscountType;
  discountValue: number;
  maxDiscountAmount?: number;
  minOrderAmount: number;
  usageLimit: number;
  usedCount: number;
  validFrom?: string;
  validUntil?: string;
  isActive: boolean;
  notes?: string;
}

export interface StoreSettings {
  id: 'store_config';
  houseName: string;
  address: string;
  operatingHours: string;
  supportEmail: string;
  whatsappNumber?: string;
  holdDurationMinutes: number;
  maxRentalDays: number;
  coiNotice: string;
}

export interface BookingRecord {
  id: string;
  userId: string;
  productionTitle: string;
  contactName: string;
  contactEmail: string;
  contactPhone?: string;
  pickupWindow?: PickupWindow;
  fulfillmentMethod?: FulfillmentMethod;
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
  paymentMethod?: PaymentMethod;
  paymentStatus?: PaymentStatus;
  paymentGatewayMode?: 'sandbox' | 'production';
  vaBank?: string;
  vaNumber?: string;
  qrString?: string;
  qrImageUrl?: string;
  paymentExpiresAtIso?: string;
  paymentMessage?: string;
  startDate: string;
  endDate: string;
  selectedDates?: string[];
  billableDays: number;
  subtotalAmount?: number;
  discountAmount?: number;
  couponCode?: string;
  totalAmount: number;
  itemsSummary: string;
  lineItems: KitLineItem[];
  status: BookingStatus;
  pickupChecklist?: BookingPhaseChecklist;
  returnChecklist?: BookingPhaseChecklist;
  createdAtIso?: string;
  source?: 'cloud' | 'local';
}

export interface ComputedAvailability {
  totalUnits: number;
  bookedUnits: number;
  cartUnits: number;
  availableUnits: number;
  maxAddable: number;
  status: AvailabilityState;
}

export interface DailySlot {
  date: string;
  dayLabel: string;
  weekdayLabel: string;
  bookedUnits: number;
  availableUnits: number;
  totalUnits?: number;
  status: AvailabilityState;
}
