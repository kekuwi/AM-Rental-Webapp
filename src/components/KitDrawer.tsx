import { useEffect, useState } from 'react';
import { Building2, Minus, Plus, RotateCcw, Trash2, Truck, X } from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AvailabilityBlock,
  BookingRecord,
  ComputedAvailability,
  CouponCode,
  DeliveryHourlyWindow,
  EquipmentItem,
  FulfillmentMethod,
  PaymentMethod,
  PickupWindow,
  ReturnHourlyWindow,
  ReturnMethod,
  StoreSettings,
} from '../types/rental';
import {
  computeEquipmentAvailabilityForDates,
  formatCountdownMmSs,
  formatPaymentMethodLabel,
  formatRupiah,
  formatSelectedDatesLabel,
  getRemainingHoldMs,
  isHoldExpired,
  isLinkedPackageSet,
  PAYMENT_METHODS,
  validateReservationForm,
  type KitPricingSummary,
} from '../utils/availability';
import { getStockUnitLabel, normalizeEquipmentUnitType } from '../utils/catalogEditor';
import {
  DEFAULT_STORE_SETTINGS,
  evaluateCouponForSubtotal,
  normalizeCouponCode,
} from '../utils/coupons';
import {
  DELIVERY_HOURLY_WINDOWS,
  RETURN_HOURLY_WINDOWS,
  formatDeliveryHourOptionLabel,
  formatFulfillmentMethodLabel,
  formatReturnHourOptionLabel,
  formatReturnMethodLabel,
  formatShortTimeWindow,
  formatTimeWindowLabel,
  STUDIO_ORIGIN,
} from '../utils/delivery';
import {
  DeliveryDropPointPicker,
  type DeliveryDropPointSelection,
} from './DeliveryDropPointPicker';
import { PaymentInstructionBox } from './PaymentInstructionBox';
import { TermsModal } from './TermsModal';

interface KitDrawerProps {
  open: boolean;
  onClose: () => void;
  today: string;
  startDate: string;
  endDate: string;
  selectedDates: string[];
  kitItems: Array<{ equipment: EquipmentItem; quantity: number }>;
  availabilityById?: Map<string, ComputedAvailability>;
  allBlocks: AvailabilityBlock[];
  bookings: BookingRecord[];
  pricing: KitPricingSummary;
  couponList: CouponCode[];
  storeSettings?: StoreSettings;
  nowMs: number;
  user: User | null;
  isSubmitting: boolean;
  onUpdateQty: (equipmentId: string, delta: number) => void;
  onRemoveItem: (equipmentId: string) => void;
  onSubmitReservation: (payload: {
    productionTitle: string;
    contactName: string;
    contactEmail: string;
    contactPhone: string;
    fulfillmentMethod: FulfillmentMethod;
    pickupWindow?: PickupWindow;
    paymentMethod: PaymentMethod;
    couponCode?: string;
    deliveryAddress?: string;
    deliveryLat?: number;
    deliveryLng?: number;
    deliveryDistanceKm?: number;
    deliveryFee?: number;
    deliveryNotes?: string;
    returnMethod: ReturnMethod;
    returnAddress?: string;
    returnLat?: number;
    returnLng?: number;
    returnDistanceKm?: number;
    returnFee?: number;
    returnNotes?: string;
    returnWindow?: PickupWindow;
    termsAccepted: boolean;
  }) => Promise<BookingRecord>;
  onRefreshPaymentStatus: (bookingId: string) => Promise<unknown>;
  onViewBookings: () => void;
}

export function KitDrawer({
  open,
  onClose,
  today,
  startDate,
  endDate,
  selectedDates,
  kitItems,
  availabilityById,
  allBlocks,
  bookings,
  pricing,
  couponList,
  storeSettings = DEFAULT_STORE_SETTINGS,
  nowMs,
  user,
  isSubmitting,
  onUpdateQty,
  onRemoveItem,
  onSubmitReservation,
  onRefreshPaymentStatus,
  onViewBookings,
}: KitDrawerProps) {
  const [productionTitle, setProductionTitle] = useState('');
  const [contactName, setContactName] = useState(user?.displayName ?? '');
  const [contactEmail, setContactEmail] = useState(user?.email ?? '');
  const [contactPhone, setContactPhone] = useState('');
  const [fulfillmentMethod, setFulfillmentMethod] = useState<FulfillmentMethod>('pickup');
  const [deliveryWindow, setDeliveryWindow] = useState<DeliveryHourlyWindow>('08:00');
  const [deliverySelection, setDeliverySelection] =
    useState<DeliveryDropPointSelection | null>(null);
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [returnMethod, setReturnMethod] = useState<ReturnMethod>('drop_off');
  const [returnSelection, setReturnSelection] =
    useState<DeliveryDropPointSelection | null>(null);
  const [returnNotes, setReturnNotes] = useState('');
  const [returnWindow, setReturnWindow] = useState<ReturnHourlyWindow>('17:00');
  const [termsModalOpen, setTermsModalOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('bank_transfer');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCouponCode, setAppliedCouponCode] = useState<string | null>(null);
  const [couponFeedback, setCouponFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmedBooking, setConfirmedBooking] = useState<BookingRecord | null>(null);

  const liveConfirmedBooking = confirmedBooking
    ? (bookings.find((b) => b.id === confirmedBooking.id) ?? confirmedBooking)
    : null;

  const shouldPollPayment = Boolean(
    open &&
      liveConfirmedBooking &&
      (liveConfirmedBooking.paymentMethod === 'bank_transfer' ||
        liveConfirmedBooking.paymentMethod === 'qris') &&
      liveConfirmedBooking.paymentStatus === 'pending' &&
      !isHoldExpired(liveConfirmedBooking, nowMs) &&
      (liveConfirmedBooking.vaNumber ||
        liveConfirmedBooking.qrString ||
        liveConfirmedBooking.qrImageUrl),
  );
  const activeBookingId = liveConfirmedBooking?.id;

  useEffect(() => {
    if (!shouldPollPayment || !activeBookingId) return;
    let inFlight = false;
    const timer = window.setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      void onRefreshPaymentStatus(activeBookingId).finally(() => {
        inFlight = false;
      });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [shouldPollPayment, activeBookingId, onRefreshPaymentStatus]);

  if (!open) return null;

  const selectedPaymentOption =
    PAYMENT_METHODS.find((m) => m.id === paymentMethod) ?? PAYMENT_METHODS[0];

  const appliedCouponEval = appliedCouponCode
    ? evaluateCouponForSubtotal(appliedCouponCode, couponList, pricing.finalTotal, today)
    : null;
  const activeDiscountAmount =
    appliedCouponEval && appliedCouponEval.valid ? appliedCouponEval.discountAmount : 0;
  const activeCoupon =
    appliedCouponEval && appliedCouponEval.valid ? appliedCouponEval.coupon : null;
  const deliveryFee =
    fulfillmentMethod === 'delivery' && deliverySelection ? deliverySelection.feeIdr : 0;
  const returnFee =
    returnMethod === 'pickup' && returnSelection ? returnSelection.feeIdr : 0;
  const payableTotal =
    Math.max(0, pricing.finalTotal - activeDiscountAmount) + deliveryFee + returnFee;
  const holdMinutes = storeSettings.holdDurationMinutes || 10;

  const handleApplyCoupon = (rawCode?: string) => {
    const code = normalizeCouponCode(rawCode ?? couponInput);
    setCouponInput(code);
    const result = evaluateCouponForSubtotal(code, couponList, pricing.finalTotal, today);
    if (!result.valid) {
      setAppliedCouponCode(null);
      setCouponFeedback({ type: 'error', text: result.reason });
      return;
    }
    setAppliedCouponCode(result.coupon.code);
    setCouponFeedback({
      type: 'success',
      text: `Promo ${result.coupon.code} diterapkan (-${formatRupiah(result.discountAmount)}).`,
    });
  };

  const handleClearCoupon = () => {
    setAppliedCouponCode(null);
    setCouponInput('');
    setCouponFeedback(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    const effectiveName = contactName || user?.displayName || '';
    const effectiveEmail = contactEmail || user?.email || '';

    const validation = validateReservationForm({
      productionTitle,
      contactName: effectiveName,
      contactEmail: effectiveEmail,
      contactPhone,
      startDate,
      endDate,
      selectedDates,
      itemsCount: kitItems.length,
      paymentMethod,
      fulfillmentMethod,
      deliveryWindow: fulfillmentMethod === 'delivery' ? deliveryWindow : undefined,
      deliveryAddress: deliverySelection?.address,
      deliveryLat: deliverySelection?.lat ?? null,
      deliveryLng: deliverySelection?.lng ?? null,
      deliveryDistanceKm: deliverySelection?.distanceKm ?? null,
      deliveryNotes,
      returnMethod,
      returnWindow: returnMethod === 'pickup' ? returnWindow : undefined,
      returnAddress: returnSelection?.address,
      returnLat: returnSelection?.lat ?? null,
      returnLng: returnSelection?.lng ?? null,
      returnDistanceKm: returnSelection?.distanceKm ?? null,
      returnNotes,
    });

    if (!validation.valid) {
      setErrors(validation.errors);
      return;
    }

    if (appliedCouponCode && appliedCouponEval && !appliedCouponEval.valid) {
      setSubmitError(appliedCouponEval.reason);
      return;
    }

    setErrors({});
    try {
      const created = await onSubmitReservation({
        productionTitle,
        contactName: effectiveName,
        contactEmail: effectiveEmail,
        contactPhone: contactPhone.trim(),
        fulfillmentMethod,
        ...(fulfillmentMethod === 'delivery' ? { pickupWindow: deliveryWindow } : {}),
        paymentMethod,
        ...(activeCoupon ? { couponCode: activeCoupon.code } : {}),
        ...(fulfillmentMethod === 'delivery' && deliverySelection
          ? {
              deliveryAddress: deliverySelection.address.trim(),
              deliveryLat: deliverySelection.lat,
              deliveryLng: deliverySelection.lng,
              deliveryDistanceKm: deliverySelection.distanceKm,
              deliveryFee: deliverySelection.feeIdr,
              ...(deliveryNotes.trim() ? { deliveryNotes: deliveryNotes.trim() } : {}),
            }
          : {}),
        returnMethod,
        ...(returnMethod === 'pickup' ? { returnWindow } : {}),
        ...(returnMethod === 'pickup' && returnSelection
          ? {
              returnAddress: returnSelection.address.trim(),
              returnLat: returnSelection.lat,
              returnLng: returnSelection.lng,
              returnDistanceKm: returnSelection.distanceKm,
              returnFee: returnSelection.feeIdr,
              ...(returnNotes.trim() ? { returnNotes: returnNotes.trim() } : {}),
            }
          : {}),
        termsAccepted: true,
      });
      setConfirmedBooking(created);
      setProductionTitle('');
      setContactPhone('');
      setAppliedCouponCode(null);
      setCouponInput('');
      setCouponFeedback(null);
      setFulfillmentMethod('pickup');
      setDeliveryWindow('08:00');
      setDeliverySelection(null);
      setDeliveryNotes('');
      setReturnMethod('drop_off');
      setReturnSelection(null);
      setReturnNotes('');
      setReturnWindow('17:00');
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Tidak dapat menyelesaikan reservasi.',
      );
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Tas Kit dan Checkout Reservasi"
      className="fixed inset-0 z-50 bg-black/50 flex justify-end"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white h-full overflow-y-auto flex flex-col justify-between border-l border-[#E2E2DF]"
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          <div className="px-6 py-4 border-b border-[#EAEAE6] flex items-center justify-between sticky top-0 bg-white z-10">
            <div>
              <h2 className="font-display text-lg font-bold text-[#141517]">
                Tas Kit
              </h2>
              <p className="text-xs font-mono tabular-nums text-[#52545A]">
                {formatSelectedDatesLabel(selectedDates)} · {pricing.calendarDays} hari
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setConfirmedBooking(null);
                onClose();
              }}
              aria-label="Tutup Tas Kit"
              className="w-9 h-9 flex items-center justify-center rounded-lg text-[#52545A] hover:bg-[#F7F7F5] hover:text-[#141517] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-6 space-y-6">
            {liveConfirmedBooking ? (
              <div className="border border-[#A7F3D0] bg-[#ECFDF5] rounded-xl p-5 space-y-3">
                <p className="text-xs font-mono uppercase tracking-wide text-[#065F46]">
                  Reservasi Dikonfirmasi · {liveConfirmedBooking.id}
                </p>
                <h3 className="font-display text-lg font-bold text-[#141517]">
                  {liveConfirmedBooking.productionTitle}
                </h3>
                <p className="text-sm text-[#374151]">
                  {liveConfirmedBooking.itemsSummary}
                </p>
                <div className="text-xs font-mono tabular-nums text-[#52545A] space-y-1 pt-2 border-t border-[#A7F3D0]">
                  {liveConfirmedBooking.contactPhone && (
                    <div>Telepon / WA: {liveConfirmedBooking.contactPhone}</div>
                  )}
                  <div>
                    Tanggal:{' '}
                    {liveConfirmedBooking.selectedDates &&
                    liveConfirmedBooking.selectedDates.length > 0
                      ? formatSelectedDatesLabel(liveConfirmedBooking.selectedDates)
                      : `${liveConfirmedBooking.startDate} s/d ${liveConfirmedBooking.endDate}`}{' '}
                    ({liveConfirmedBooking.billableDays} hari)
                  </div>
                  {liveConfirmedBooking.couponCode &&
                    typeof liveConfirmedBooking.discountAmount === 'number' &&
                    liveConfirmedBooking.discountAmount > 0 && (
                      <div>
                        Promo {liveConfirmedBooking.couponCode}: -
                        {formatRupiah(liveConfirmedBooking.discountAmount)} (dari{' '}
                        {formatRupiah(
                          liveConfirmedBooking.subtotalAmount ??
                            liveConfirmedBooking.totalAmount +
                              liveConfirmedBooking.discountAmount,
                        )}
                        )
                      </div>
                    )}
                  <div>
                    Total Paket: {formatRupiah(liveConfirmedBooking.totalAmount)}
                  </div>
                  <div>
                    Serah Terima Awal:{' '}
                    {formatFulfillmentMethodLabel(liveConfirmedBooking.fulfillmentMethod)}
                    {liveConfirmedBooking.pickupWindow
                      ? ` · ${formatTimeWindowLabel(
                          liveConfirmedBooking.pickupWindow,
                          liveConfirmedBooking.fulfillmentMethod ?? 'pickup',
                        )}`
                      : ''}
                  </div>
                  {liveConfirmedBooking.fulfillmentMethod === 'delivery' &&
                    liveConfirmedBooking.deliveryAddress && (
                      <div>
                        Drop Point Kirim: {liveConfirmedBooking.deliveryAddress}
                        {typeof liveConfirmedBooking.deliveryDistanceKm === 'number'
                          ? ` (${liveConfirmedBooking.deliveryDistanceKm.toFixed(1)} km · Ongkir ${formatRupiah(liveConfirmedBooking.deliveryFee ?? 0)})`
                          : ''}
                      </div>
                    )}
                  <div>
                    Pengembalian:{' '}
                    {formatReturnMethodLabel(liveConfirmedBooking.returnMethod)}
                    {liveConfirmedBooking.returnMethod === 'pickup' &&
                    liveConfirmedBooking.returnWindow
                      ? ` · Pukul ${formatShortTimeWindow(liveConfirmedBooking.returnWindow)}`
                      : ''}
                    {liveConfirmedBooking.returnMethod === 'pickup' &&
                    liveConfirmedBooking.returnAddress
                      ? ` · ${liveConfirmedBooking.returnAddress}${
                          typeof liveConfirmedBooking.returnDistanceKm === 'number'
                            ? ` (${liveConfirmedBooking.returnDistanceKm.toFixed(1)} km · Jemput ${formatRupiah(liveConfirmedBooking.returnFee ?? 0)})`
                            : ''
                        }`
                      : ''}
                  </div>
                  <div>
                    Pembayaran:{' '}
                    {formatPaymentMethodLabel(liveConfirmedBooking.paymentMethod)}
                  </div>
                  <div>
                    Batas Penahanan:{' '}
                    {liveConfirmedBooking.paymentStatus === 'paid'
                      ? 'Pembayaran lunas · peralatan dikunci untuk tanggal syuting Anda'
                      : isHoldExpired(liveConfirmedBooking, nowMs)
                        ? 'Kedaluwarsa · unit dikembalikan ke stok peralatan'
                        : `Aktif selama ${formatCountdownMmSs(getRemainingHoldMs(liveConfirmedBooking, nowMs) ?? 0)} (batas tahan ${holdMinutes} menit)`}
                  </div>
                  <div>
                    Penyimpanan:{' '}
                    {liveConfirmedBooking.source === 'cloud'
                      ? 'Tersinkron langsung ke peralatan cloud'
                      : user?.emailVerified
                        ? 'Tersimpan lokal (penahanan & pembayaran aktif; hubungkan Vercel Postgres untuk sinkronisasi cloud)'
                        : 'Tersimpan lokal (masuk dengan Google untuk sinkronisasi antar perangkat)'}
                  </div>
                </div>

                <PaymentInstructionBox
                  booking={liveConfirmedBooking}
                  nowMs={nowMs}
                  onRefreshPaymentStatus={onRefreshPaymentStatus}
                />

                <div className="pt-2 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmedBooking(null);
                      onClose();
                      onViewBookings();
                    }}
                    className="px-4 py-2 text-xs font-medium bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] transition-colors"
                  >
                    Lihat di Pesanan
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmedBooking(null)}
                    className="px-4 py-2 text-xs font-medium border border-[#D8D8D4] bg-white text-[#141517] rounded-lg hover:bg-[#F7F7F5] transition-colors"
                  >
                    Buat Kit Lain
                  </button>
                </div>
              </div>
            ) : kitItems.length === 0 ? (
              <div className="py-12 text-center space-y-2 border border-dashed border-[#D8D8D4] rounded-xl px-6">
                <p className="text-sm font-medium text-[#141517]">
                  Tas kit Anda masih kosong
                </p>
                <p className="text-xs text-[#686A70]">
                  Pilih tanggal ambil dan kembali, lalu tambahkan audio, perlengkapan stunt, atau gear sinema dari katalog.
                </p>
              </div>
            ) : (
              <>
                {/* Itemized List */}
                <ul className="divide-y divide-[#EAEAE6] border border-[#E2E2DF] rounded-xl overflow-hidden">
                  {kitItems.map(({ equipment, quantity }) => {
                    const avail =
                      availabilityById?.get(equipment.id) ??
                      computeEquipmentAvailabilityForDates(
                        equipment,
                        allBlocks,
                        selectedDates,
                        quantity,
                        nowMs,
                      );
                    const atMax = quantity >= avail.maxAddable;
                    const unitType = normalizeEquipmentUnitType(equipment.unitType);
                    const stockUnit = getStockUnitLabel(unitType);
                    const linkedSet = isLinkedPackageSet(equipment);

                    return (
                      <li
                        key={equipment.id}
                        className="p-4 bg-white flex items-center justify-between gap-4"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#141517] truncate">
                            {equipment.title}
                          </p>
                          <p className="text-xs font-mono tabular-nums text-[#52545A]">
                            {formatRupiah(equipment.dailyRate)}/{unitType === 'day' ? 'hari' : unitType} · Maks{' '}
                            {avail.maxAddable} {stockUnit} tersedia
                            {linkedSet ? ` · Tertaut (${equipment.bundleItems!.length} item)` : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="flex items-center border border-[#D8D8D4] rounded-lg bg-[#F7F7F5]">
                            <button
                              type="button"
                              aria-label={`Kurangi jumlah ${equipment.title}`}
                              onClick={() => onUpdateQty(equipment.id, -1)}
                              className="w-8 h-8 flex items-center justify-center text-[#141517] hover:bg-[#EFEFED] rounded-l-lg"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="px-2 min-w-[3.75rem] text-center text-xs font-mono font-semibold tabular-nums whitespace-nowrap">
                              {quantity} {stockUnit}
                            </span>
                            <button
                              type="button"
                              disabled={atMax}
                              aria-label={`Tambah jumlah ${equipment.title}`}
                              onClick={() => onUpdateQty(equipment.id, 1)}
                              className="w-8 h-8 flex items-center justify-center text-[#141517] hover:bg-[#EFEFED] disabled:opacity-40 disabled:cursor-not-allowed rounded-r-lg"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <button
                            type="button"
                            aria-label={`Hapus ${equipment.title}`}
                            onClick={() => onRemoveItem(equipment.id)}
                            className="w-8 h-8 flex items-center justify-center text-[#686A70] hover:text-[#B91C1C] rounded-lg hover:bg-[#FEF2F2] transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {/* Promo Coupon Box */}
                <div className="bg-white border border-[#E2E2DF] rounded-xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="kit-coupon-code"
                      className="text-xs font-semibold text-[#141517]"
                    >
                      Kode Kupon / Promo
                    </label>
                    {appliedCouponCode && (
                      <button
                        type="button"
                        onClick={handleClearCoupon}
                        className="text-xs font-medium text-[#B91C1C] hover:underline"
                      >
                        Hapus Kupon
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id="kit-coupon-code"
                      type="text"
                      value={couponInput}
                      onChange={(e) => {
                        setCouponInput(e.target.value.toUpperCase());
                        if (couponFeedback) setCouponFeedback(null);
                      }}
                      placeholder="Masukkan kode promo"
                      className="flex-1 h-9 px-3 text-xs font-mono uppercase bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg focus-visible:outline-2 focus-visible:outline-[#B45309]"
                    />
                    <button
                      type="button"
                      onClick={() => handleApplyCoupon()}
                      className="h-9 px-3.5 text-xs font-medium bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] transition-colors whitespace-nowrap shrink-0"
                    >
                      Terapkan
                    </button>
                  </div>
                  {appliedCouponEval && !appliedCouponEval.valid && (
                    <p className="text-xs text-[#B91C1C]">{appliedCouponEval.reason}</p>
                  )}
                  {couponFeedback && (
                    <p
                      className={`text-xs ${
                        couponFeedback.type === 'success'
                          ? 'text-[#047857]'
                          : 'text-[#B91C1C]'
                      }`}
                    >
                      {couponFeedback.text}
                    </p>
                  )}
                </div>

                {/* Pricing Breakdown */}
                <div className="bg-[#F7F7F5] border border-[#E2E2DF] rounded-xl p-4 space-y-2 text-sm">
                  <div className="flex justify-between text-[#52545A]">
                    <span>Tarif harian kit</span>
                    <span className="font-mono tabular-nums">
                      {formatRupiah(pricing.dailySubtotal)} / hari
                    </span>
                  </div>
                  <div className="flex justify-between text-[#52545A]">
                    <span>Durasi ({pricing.calendarDays} hari)</span>
                    <span className="font-mono tabular-nums">
                      × {pricing.billableDays}
                    </span>
                  </div>
                  {activeCoupon && activeDiscountAmount > 0 && (
                    <>
                      <div className="flex justify-between text-[#52545A]">
                        <span>Subtotal Peralatan</span>
                        <span className="font-mono tabular-nums">
                          {formatRupiah(pricing.finalTotal)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[#047857] font-medium">
                        <span>Diskon Promo ({activeCoupon.code})</span>
                        <span className="font-mono tabular-nums">
                          -{formatRupiah(activeDiscountAmount)}
                        </span>
                      </div>
                    </>
                  )}
                  <div className="flex justify-between text-[#52545A]">
                    <span>
                      {fulfillmentMethod === 'delivery'
                        ? `Biaya Pengiriman${deliverySelection ? ` (${deliverySelection.distanceKm.toFixed(1)} km)` : ''}`
                        : 'Ambil di Rental'}
                    </span>
                    <span className="font-mono tabular-nums">
                      {fulfillmentMethod === 'delivery'
                        ? deliverySelection
                          ? formatRupiah(deliverySelection.feeIdr)
                          : 'Pilih titik di peta'
                        : 'Gratis'}
                    </span>
                  </div>
                  <div className="flex justify-between text-[#52545A]">
                    <span>
                      {returnMethod === 'pickup'
                        ? `Biaya Pick-up Pengembalian${returnSelection ? ` (${returnSelection.distanceKm.toFixed(1)} km)` : ''}`
                        : 'Pengembalian (Drop by Rental)'}
                    </span>
                    <span className="font-mono tabular-nums">
                      {returnMethod === 'pickup'
                        ? returnSelection
                          ? formatRupiah(returnSelection.feeIdr)
                          : 'Pilih lokasi di peta'
                        : 'Gratis'}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-[#DFDFDC] flex justify-between font-semibold text-[#141517]">
                    <span>Estimasi Total Sewa</span>
                    <span className="font-mono text-base tabular-nums">
                      {formatRupiah(payableTotal)}
                    </span>
                  </div>
                </div>

                {/* Reservation Form */}
                <form onSubmit={handleSubmit} noValidate className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[#141517]">
                      Detail Reservasi Produksi
                    </h3>
                  </div>

                  <div>
                    <label
                      htmlFor="res-production"
                      className="block text-xs font-medium text-[#52545A] mb-1"
                    >
                      Production House Name
                    </label>
                    <input
                      id="res-production"
                      type="text"
                      value={productionTitle}
                      onChange={(e) => setProductionTitle(e.target.value)}
                      placeholder="cth. PT Nusantara Pictures"
                      className="w-full h-10 px-3 text-sm bg-white border border-[#D8D8D4] rounded-lg focus-visible:outline-2 focus-visible:outline-[#B45309]"
                    />
                    {errors.productionTitle && (
                      <p className="mt-1 text-xs text-[#B91C1C]">
                        {errors.productionTitle}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="res-name"
                        className="block text-xs font-medium text-[#52545A] mb-1"
                      >
                        Full Name
                      </label>
                      <input
                        id="res-name"
                        type="text"
                        value={contactName || user?.displayName || ''}
                        onChange={(e) => setContactName(e.target.value)}
                        placeholder="Full name"
                        className="w-full h-10 px-3 text-sm bg-white border border-[#D8D8D4] rounded-lg focus-visible:outline-2 focus-visible:outline-[#B45309]"
                      />
                      {errors.contactName && (
                        <p className="mt-1 text-xs text-[#B91C1C]">
                          {errors.contactName}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="res-email"
                        className="block text-xs font-medium text-[#52545A] mb-1"
                      >
                        Email Kontak
                      </label>
                      <input
                        id="res-email"
                        type="email"
                        value={contactEmail || user?.email || ''}
                        onChange={(e) => setContactEmail(e.target.value)}
                        placeholder="produser@studio.com"
                        className="w-full h-10 px-3 text-sm bg-white border border-[#D8D8D4] rounded-lg focus-visible:outline-2 focus-visible:outline-[#B45309]"
                      />
                      {errors.contactEmail && (
                        <p className="mt-1 text-xs text-[#B91C1C]">
                          {errors.contactEmail}
                        </p>
                      )}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="res-phone"
                      className="block text-xs font-medium text-[#52545A] mb-1"
                    >
                      Nomor Telepon / WhatsApp Aktif
                    </label>
                    <input
                      id="res-phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      placeholder="cth. 0812-3456-7890"
                      className="w-full h-10 px-3 text-sm bg-white border border-[#D8D8D4] rounded-lg focus-visible:outline-2 focus-visible:outline-[#B45309]"
                    />
                    {errors.contactPhone && (
                      <p className="mt-1 text-xs text-[#B91C1C]">
                        {errors.contactPhone}
                      </p>
                    )}
                  </div>

                  {/* Fulfillment Method (Pick-up vs Delivery) */}
                  <fieldset className="space-y-2">
                    <legend className="block text-xs font-medium text-[#52545A]">
                      Metode Pengambilan atau Pengiriman
                    </legend>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label
                        data-testid="fulfillment-pickup-option"
                        className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                          fulfillmentMethod === 'pickup'
                            ? 'border-[#B45309] bg-[#FFFBEB]'
                            : 'border-[#D8D8D4] bg-white hover:bg-[#F7F7F5]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="fulfillmentMethod"
                          value="pickup"
                          checked={fulfillmentMethod === 'pickup'}
                          onChange={() => {
                            setFulfillmentMethod('pickup');
                            setErrors((prev) => {
                              const next = { ...prev };
                              delete next.delivery;
                              delete next.deliveryNotes;
                              delete next.deliveryWindow;
                              return next;
                            });
                          }}
                          className="mt-0.5 accent-[#B45309]"
                        />
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5 text-xs font-semibold text-[#141517]">
                            <Building2 className="w-3.5 h-3.5 text-[#B45309]" />
                            Ambil di Rental (Pick-up)
                          </span>
                          <span className="block text-[11px] text-[#52545A] mt-0.5">
                            Gratis · Ambil langsung di AM Rental
                          </span>
                        </span>
                      </label>

                      <label
                        data-testid="fulfillment-delivery-option"
                        className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                          fulfillmentMethod === 'delivery'
                            ? 'border-[#B45309] bg-[#FFFBEB]'
                            : 'border-[#D8D8D4] bg-white hover:bg-[#F7F7F5]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="fulfillmentMethod"
                          value="delivery"
                          checked={fulfillmentMethod === 'delivery'}
                          onChange={() => {
                            setFulfillmentMethod('delivery');
                            setErrors((prev) => {
                              const next = { ...prev };
                              delete next.pickupWindow;
                              return next;
                            });
                          }}
                          className="mt-0.5 accent-[#B45309]"
                        />
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5 text-xs font-semibold text-[#141517]">
                            <Truck className="w-3.5 h-3.5 text-[#B45309]" />
                            Antar ke Lokasi
                          </span>
                          <span className="block text-[11px] text-[#52545A] mt-0.5">
                            {deliverySelection
                              ? `${deliverySelection.distanceKm.toFixed(1)} km · ${formatRupiah(deliverySelection.feeIdr)}`
                              : 'Pilih jam antar (05:00–21:00) & titik drop point'}
                          </span>
                        </span>
                      </label>
                    </div>
                  </fieldset>



                  {/* Hourly Delivery Time & Drop Point (shown when fulfillmentMethod === 'delivery') */}
                  {fulfillmentMethod === 'delivery' && (
                    <div className="space-y-4">
                      <div>
                        <label
                          htmlFor="res-delivery-time"
                          className="block text-xs font-medium text-[#52545A] mb-1"
                        >
                          Jam Pengantaran ke Lokasi (05:00 – 21:00 WIB)
                        </label>
                        <select
                          id="res-delivery-time"
                          value={deliveryWindow}
                          onChange={(e) =>
                            setDeliveryWindow(e.target.value as DeliveryHourlyWindow)
                          }
                          className="w-full h-10 px-3 text-sm bg-white border border-[#D8D8D4] rounded-lg focus-visible:outline-2 focus-visible:outline-[#B45309]"
                        >
                          {DELIVERY_HOURLY_WINDOWS.map((hour) => (
                            <option key={hour} value={hour}>
                              {formatDeliveryHourOptionLabel(hour)}
                            </option>
                          ))}
                        </select>
                        {errors.deliveryWindow && (
                          <p className="mt-1 text-xs text-[#B91C1C]">
                            {errors.deliveryWindow}
                          </p>
                        )}
                      </div>

                      <DeliveryDropPointPicker
                        idPrefix="delivery"
                        value={deliverySelection}
                        deliveryNotes={deliveryNotes}
                        error={errors.delivery || errors.deliveryNotes}
                        onChange={setDeliverySelection}
                        onChangeNotes={setDeliveryNotes}
                      />
                    </div>
                  )}

                  {/* Return Option (Drop by Rental vs Pick-up) */}
                  <fieldset className="space-y-2">
                    <legend className="block text-xs font-medium text-[#52545A]">
                      Metode Pengembalian Alat
                    </legend>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label
                        data-testid="return-dropoff-option"
                        className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                          returnMethod === 'drop_off'
                            ? 'border-[#B45309] bg-[#FFFBEB]'
                            : 'border-[#D8D8D4] bg-white hover:bg-[#F7F7F5]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="returnMethod"
                          value="drop_off"
                          checked={returnMethod === 'drop_off'}
                          onChange={() => {
                            setReturnMethod('drop_off');
                            setErrors((prev) => {
                              const next = { ...prev };
                              delete next.returnLocation;
                              delete next.returnNotes;
                              delete next.returnWindow;
                              return next;
                            });
                          }}
                          className="mt-0.5 accent-[#B45309]"
                        />
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5 text-xs font-semibold text-[#141517]">
                            <RotateCcw className="w-3.5 h-3.5 text-[#B45309]" />
                            Drop by Rental
                          </span>
                          <span className="block text-[11px] text-[#52545A] mt-0.5">
                            Gratis · Antar kembali ke {STUDIO_ORIGIN.name}
                          </span>
                        </span>
                      </label>

                      <label
                        data-testid="return-pickup-option"
                        className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                          returnMethod === 'pickup'
                            ? 'border-[#B45309] bg-[#FFFBEB]'
                            : 'border-[#D8D8D4] bg-white hover:bg-[#F7F7F5]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="returnMethod"
                          value="pickup"
                          checked={returnMethod === 'pickup'}
                          onChange={() => setReturnMethod('pickup')}
                          className="mt-0.5 accent-[#B45309]"
                        />
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5 text-xs font-semibold text-[#141517]">
                            <Truck className="w-3.5 h-3.5 text-[#B45309]" />
                            Pick up ke lokasi
                          </span>
                          <span className="block text-[11px] text-[#52545A] mt-0.5">
                            {returnSelection
                              ? `${returnSelection.distanceKm.toFixed(1)} km · ${formatRupiah(returnSelection.feeIdr)}`
                              : 'Wajib tentukan lokasi penjemputan alat'}
                          </span>
                        </span>
                      </label>
                    </div>
                  </fieldset>

                  {returnMethod === 'pickup' && (
                    <div className="space-y-4">
                      <div>
                        <label
                          htmlFor="res-return-time"
                          className="block text-xs font-medium text-[#52545A] mb-1"
                        >
                          Jam Penjemputan Pengembalian (06:00 – 00:00 WIB)
                        </label>
                        <select
                          id="res-return-time"
                          value={returnWindow}
                          onChange={(e) =>
                            setReturnWindow(e.target.value as ReturnHourlyWindow)
                          }
                          className="w-full h-10 px-3 text-sm bg-white border border-[#D8D8D4] rounded-lg focus-visible:outline-2 focus-visible:outline-[#B45309]"
                        >
                          {RETURN_HOURLY_WINDOWS.map((hour) => (
                            <option key={hour} value={hour}>
                              {formatReturnHourOptionLabel(hour)}
                            </option>
                          ))}
                        </select>
                        {errors.returnWindow && (
                          <p className="mt-1 text-xs text-[#B91C1C]">
                            {errors.returnWindow}
                          </p>
                        )}
                      </div>

                      <DeliveryDropPointPicker
                        idPrefix="return"
                        title="Pilih Lokasi Penjemputan Pengembalian (Pick-up)"
                        pointActionNoun="penjemputan pengembalian"
                        feeRowLabel="Biaya Pick-up Pengembalian"
                        emptyMessage="Belum ada lokasi jemput dipilih. Cari alamat di atas atau klik titik penjemputan alat pada peta."
                        addressLabel="Alamat Lengkap / Lokasi Pick-up Pengembalian"
                        addressPlaceholder="Cari atau klik peta untuk lokasi penjemputan pengembalian..."
                        notesLabel="Catatan Penjemputan Pengembalian (Opsional)"
                        notesPlaceholder="cth. Alat dikemas di lobby studio, hubungi PIC wrap..."
                        outOfRadiusMessage={`Jarak penjemputan melebihi radius maksimal ${150} km. Silakan pilih titik lebih dekat atau gunakan Drop by Rental.`}
                        quickFillLabel={
                          fulfillmentMethod === 'delivery' && deliverySelection
                            ? 'Gunakan lokasi pengantaran'
                            : undefined
                        }
                        onQuickFill={
                          fulfillmentMethod === 'delivery' && deliverySelection
                            ? () => {
                                setReturnSelection({ ...deliverySelection });
                                if (!returnNotes && deliveryNotes) {
                                  setReturnNotes(deliveryNotes);
                                }
                              }
                            : undefined
                        }
                        value={returnSelection}
                        deliveryNotes={returnNotes}
                        error={errors.returnLocation || errors.returnNotes}
                        onChange={setReturnSelection}
                        onChangeNotes={setReturnNotes}
                      />
                    </div>
                  )}

                  {/* Payment Method */}
                  <fieldset className="space-y-2">
                    <legend className="block text-xs font-medium text-[#52545A]">
                      Metode Pembayaran
                    </legend>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {PAYMENT_METHODS.map((option) => {
                        const selected = paymentMethod === option.id;
                        return (
                          <label
                            key={option.id}
                            className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                              selected
                                ? 'border-[#B45309] bg-[#FFFBEB]'
                                : 'border-[#D8D8D4] bg-white hover:bg-[#F7F7F5]'
                            }`}
                          >
                            <input
                              type="radio"
                              name="paymentMethod"
                              value={option.id}
                              checked={selected}
                              onChange={() => setPaymentMethod(option.id)}
                              className="mt-0.5 accent-[#B45309]"
                            />
                            <span className="min-w-0">
                              <span className="block text-xs font-semibold text-[#141517]">
                                {option.label}
                              </span>
                              <span className="block text-[11px] text-[#52545A]">
                                {option.shortDesc}
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-[#52545A] bg-[#F7F7F5] border border-[#EAEAE6] rounded-lg px-3 py-2">
                      {selectedPaymentOption.checkoutNote}
                    </p>
                    {paymentMethod === 'qris' && payableTotal > 10_000_000 && (
                      <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11px] text-[#92400E] flex flex-wrap items-center justify-between gap-2">
                        <span>
                          QRIS dibatasi maksimal Rp 10.000.000 per transaksi oleh Bank Indonesia. Gunakan Transfer Bank (BCA VA) untuk total ini.
                        </span>
                        <button
                          type="button"
                          onClick={() => setPaymentMethod('bank_transfer')}
                          className="font-semibold underline hover:text-[#78350F] whitespace-nowrap"
                        >
                          Alihkan ke BCA VA
                        </button>
                      </div>
                    )}
                    {errors.paymentMethod && (
                      <p className="text-xs text-[#B91C1C]">{errors.paymentMethod}</p>
                    )}
                  </fieldset>

                  {/* Terms & Conditions Acknowledgement Paragraph */}
                  <div className="bg-[#F7F7F5] border border-[#E2E2DF] rounded-xl p-4 text-xs text-[#374151] leading-relaxed">
                    Dengan melanjutkan reservasi, Anda setuju dengan seluruh{' '}
                    <button
                      type="button"
                      data-testid="open-terms-modal-btn"
                      onClick={() => setTermsModalOpen(true)}
                      className="font-semibold text-[#B45309] underline underline-offset-2 hover:text-[#92400E]"
                    >
                      Syarat &amp; Ketentuan
                    </button>
                    {' '}AM Rental, termasuk jam sewa 05.00–00.00 WIB &amp; biaya keterlambatan, batas penahanan order {holdMinutes} menit sebelum bayar, titip KTP asli sebagai jaminan saat serah terima, serta tanggung jawab kelengkapan komponen dan kondisi alat sampai kembali.
                  </div>

                  {submitError && (
                    <div
                      role="alert"
                      className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]"
                    >
                      {submitError}
                    </div>
                  )}

                  <p className="text-[11px] text-[#52545A]">
                    Penahanan pesanan mengunci peralatan Anda selama {holdMinutes} menit dan dilepaskan otomatis jika tidak diselesaikan.
                  </p>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full py-3 px-4 text-sm font-semibold bg-[#B45309] text-white rounded-lg hover:bg-[#92400E] disabled:opacity-50 transition-colors"
                  >
                    {isSubmitting
                      ? `Mengunci Penahanan ${holdMinutes} Menit...`
                      : `Konfirmasi Reservasi (${formatRupiah(payableTotal)})`}
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      </div>

      <TermsModal
        open={termsModalOpen}
        onClose={() => setTermsModalOpen(false)}
        storeSettings={storeSettings}
      />
    </div>
  );
}
