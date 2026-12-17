import { useEffect, useMemo, useState } from 'react';
import { Check, ClipboardCheck, RotateCcw, X } from 'lucide-react';
import type {
  BookingChecklistPhase,
  BookingPhaseChecklist,
  BookingRecord,
  BookingStatus,
  EquipmentItem,
} from '../types/rental';
import {
  formatCountdownMmSs,
  formatPaymentMethodLabel,
  formatRupiah,
  formatSelectedDatesLabel,
  getRemainingHoldMs,
  isHoldExpired,
} from '../utils/availability';
import {
  canEditBookingChecklist,
  getChecklistProgress,
  resolvePhaseChecklist,
  resolveStatusFromChecklist,
  sanitizePhaseChecklist,
} from '../utils/bookingChecklist';
import { getStockUnitLabel, normalizeEquipmentUnitType } from '../utils/catalogEditor';
import {
  formatFulfillmentMethodLabel,
  formatReturnMethodLabel,
  formatShortTimeWindow,
  formatTimeWindowLabel,
  STUDIO_ORIGIN,
} from '../utils/delivery';
import { PaymentInstructionBox } from './PaymentInstructionBox';

interface BookingDetailModalProps {
  booking: BookingRecord | null;
  equipmentList: EquipmentItem[];
  nowMs: number;
  isAdmin: boolean;
  onClose: () => void;
  onSaveChecklist: (
    booking: BookingRecord,
    phase: BookingChecklistPhase,
    checklist: BookingPhaseChecklist,
  ) => Promise<void>;
  onCancelBooking: (booking: BookingRecord) => Promise<void>;
  onRefreshPaymentStatus: (bookingId: string) => Promise<unknown>;
  onUpdateStatusAdmin: (booking: BookingRecord, status: BookingStatus) => Promise<void>;
}

const STATUS_LABEL: Record<BookingStatus, { label: string; cls: string }> = {
  confirmed: { label: 'Penahanan Aktif', cls: 'text-[#047857]' },
  checked_out: { label: 'Diambil', cls: 'text-[#B45309]' },
  returned: { label: 'Dikembalikan', cls: 'text-[#52545A]' },
  cancelled: { label: 'Dibatalkan', cls: 'text-[#B91C1C]' },
};

export function BookingDetailModal({
  booking,
  equipmentList,
  nowMs,
  isAdmin,
  onClose,
  onSaveChecklist,
  onCancelBooking,
  onRefreshPaymentStatus,
  onUpdateStatusAdmin,
}: BookingDetailModalProps) {
  const [activePhase, setActivePhase] = useState<BookingChecklistPhase>('pickup');
  const [draftChecklist, setDraftChecklist] = useState<BookingPhaseChecklist | null>(null);
  const [notesDirty, setNotesDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const pickupResolved = useMemo(
    () =>
      booking ? resolvePhaseChecklist(booking, 'pickup', equipmentList) : null,
    [booking, equipmentList],
  );
  const returnResolved = useMemo(
    () =>
      booking ? resolvePhaseChecklist(booking, 'return', equipmentList) : null,
    [booking, equipmentList],
  );

  useEffect(() => {
    if (!booking) return;
    setActivePhase(booking.status === 'checked_out' || booking.status === 'returned' ? 'return' : 'pickup');
    setNotesDirty(false);
    setSaveNotice(null);
    setSaveError(null);
  }, [booking?.id]);

  const activeResolved = activePhase === 'pickup' ? pickupResolved : returnResolved;

  useEffect(() => {
    if (activeResolved) {
      setDraftChecklist(activeResolved);
      setNotesDirty(false);
    }
  }, [activePhase, activeResolved]);

  if (!booking || !pickupResolved || !returnResolved || !draftChecklist) {
    return null;
  }

  const expired = isHoldExpired(booking, nowMs);
  const remainingMs = getRemainingHoldMs(booking, nowMs);
  const isPaid = booking.paymentStatus === 'paid';
  const isActiveHold = booking.status === 'confirmed' && !expired;
  const canEditChecklist = canEditBookingChecklist(isAdmin);

  const statusMeta = expired
    ? { label: 'Penahanan Kedaluwarsa', cls: 'text-[#686A70]' }
    : isPaid && booking.status === 'confirmed'
      ? { label: 'Lunas · Terkunci', cls: 'text-[#047857]' }
      : STATUS_LABEL[booking.status];

  const pickupProgress = getChecklistProgress(
    activePhase === 'pickup' ? draftChecklist : pickupResolved,
  );
  const returnProgress = getChecklistProgress(
    activePhase === 'return' ? draftChecklist : returnResolved,
  );
  const activeProgress =
    activePhase === 'pickup' ? pickupProgress : returnProgress;

  const hasPaymentBox =
    (booking.paymentMethod === 'bank_transfer' || booking.paymentMethod === 'qris') &&
    Boolean(
      booking.vaNumber ||
        booking.qrString ||
        booking.qrImageUrl ||
        booking.paymentMessage,
    );

  const persistPhaseChecklist = async (next: BookingPhaseChecklist, message: string) => {
    if (!canEditChecklist) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      const allDone =
        next.items.length > 0 && next.items.every((entry) => entry.checked);
      const payload = sanitizePhaseChecklist({
        ...next,
        completedAtIso: allDone
          ? next.completedAtIso || new Date().toISOString()
          : undefined,
      });
      const nextStatus = resolveStatusFromChecklist(booking.status, activePhase, payload);
      setDraftChecklist(payload);
      await onSaveChecklist(booking, activePhase, payload);
      setNotesDirty(false);
      if (nextStatus !== booking.status) {
        setSaveNotice(
          nextStatus === 'checked_out'
            ? 'Semua item pengambilan dicentang · Status berubah menjadi Diambil (Picked Up)'
            : 'Semua item pengembalian dicentang · Status berubah menjadi Dikembalikan (Returned)',
        );
      } else {
        setSaveNotice(message);
      }
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Tidak dapat menyimpan daftar periksa.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleItem = async (itemKey: string) => {
    if (!canEditChecklist || isSaving) return;
    const nextItems = draftChecklist.items.map((item) =>
      item.key === itemKey ? { ...item, checked: !item.checked } : item,
    );
    await persistPhaseChecklist(
      { ...draftChecklist, items: nextItems },
      `Daftar periksa ${activePhase === 'pickup' ? 'pengambilan' : 'pengembalian'} diperbarui`,
    );
  };

  const handleToggleAll = async (targetChecked: boolean) => {
    if (!canEditChecklist || isSaving) return;
    const nextItems = draftChecklist.items.map((item) => ({
      ...item,
      checked: targetChecked,
    }));
    await persistPhaseChecklist(
      { ...draftChecklist, items: nextItems },
      targetChecked
        ? `Semua item ${activePhase === 'pickup' ? 'pengambilan' : 'pengembalian'} dicentang`
        : `Daftar periksa ${activePhase === 'pickup' ? 'pengambilan' : 'pengembalian'} dikosongkan`,
    );
  };

  const handleItemNoteChange = (itemKey: string, note: string) => {
    if (!canEditChecklist) return;
    setNotesDirty(true);
    setSaveNotice(null);
    setDraftChecklist((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.map((item) =>
              item.key === itemKey ? { ...item, note } : item,
            ),
          }
        : prev,
    );
  };

  const handlePhaseNotesChange = (notes: string) => {
    if (!canEditChecklist) return;
    setNotesDirty(true);
    setSaveNotice(null);
    setDraftChecklist((prev) => (prev ? { ...prev, notes } : prev));
  };

  const handleSaveNotes = async () => {
    if (!notesDirty || !canEditChecklist || isSaving) return;
    await persistPhaseChecklist(
      draftChecklist,
      `Catatan ${activePhase === 'pickup' ? 'pengambilan' : 'pengembalian'} disimpan`,
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="booking-detail-title"
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#E2E2DF] rounded-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-[#EAEAE6]">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#686A70]">
            <span className={`font-semibold ${statusMeta.cls}`}>{statusMeta.label}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{booking.id}</span>
            <span aria-hidden="true">·</span>
            <span>{booking.source === 'cloud' ? 'Tersinkron Cloud' : 'Tahan Lokal'}</span>
            {isActiveHold && !isPaid && remainingMs !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-[#B45309] font-medium">
                  Berakhir dalam {formatCountdownMmSs(remainingMs)}
                </span>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail pesanan"
            className="w-9 h-9 flex items-center justify-center rounded-lg text-[#52545A] hover:bg-[#F7F7F5] hover:text-[#141517] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Booking Summary Header */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <h2
                id="booking-detail-title"
                className="font-display text-xl font-bold text-[#141517]"
              >
                {booking.productionTitle}
              </h2>
              <p className="text-sm text-[#52545A]">
                {booking.contactName} · {booking.contactEmail}
                {booking.contactPhone ? ` · ${booking.contactPhone}` : ''}
              </p>
            </div>
            <div className="sm:text-right shrink-0">
              <div className="text-xl font-mono font-semibold tabular-nums text-[#141517]">
                {formatRupiah(booking.totalAmount)}
              </div>
              {booking.couponCode &&
                typeof booking.discountAmount === 'number' &&
                booking.discountAmount > 0 && (
                  <div className="text-xs font-mono text-[#047857]">
                    Promo {booking.couponCode} (-{formatRupiah(booking.discountAmount)}) ·
                    Subtotal{' '}
                    {formatRupiah(
                      booking.subtotalAmount ??
                        booking.totalAmount + booking.discountAmount,
                    )}
                  </div>
                )}
              <div className="text-xs text-[#686A70]">
                {booking.billableDays} hari ·{' '}
                {formatPaymentMethodLabel(booking.paymentMethod)}
              </div>
            </div>
          </div>

          {/* Key Schedule & Handoff Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-4 border-y border-[#EAEAE6] text-xs">
            <div className="space-y-1">
              <div className="text-[#686A70]">Tanggal Syuting</div>
              <div className="font-mono tabular-nums font-medium text-[#141517]">
                {booking.selectedDates && booking.selectedDates.length > 0
                  ? formatSelectedDatesLabel(booking.selectedDates)
                  : `${booking.startDate} s/d ${booking.endDate}`}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-[#686A70]">Serah Terima Awal</div>
              <div className="font-medium text-[#141517]">
                {formatFulfillmentMethodLabel(booking.fulfillmentMethod)}
                {formatTimeWindowLabel(
                  booking.pickupWindow,
                  booking.fulfillmentMethod ?? 'pickup',
                )
                  ? ` · ${formatTimeWindowLabel(
                      booking.pickupWindow,
                      booking.fulfillmentMethod ?? 'pickup',
                    )}`
                  : ''}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-[#686A70]">Pengembalian Item</div>
              <div className="font-medium text-[#141517]">
                {formatReturnMethodLabel(booking.returnMethod ?? 'drop_off')}
                {booking.returnMethod === 'pickup' && booking.returnWindow
                  ? ` · Pukul ${formatShortTimeWindow(booking.returnWindow)}`
                  : ''}
              </div>
              {(booking.returnMethod ?? 'drop_off') === 'drop_off' && (
                <div className="text-[11px] text-[#52545A]">{STUDIO_ORIGIN.address}</div>
              )}
            </div>
            {booking.termsAccepted && (
              <div className="space-y-1">
                <div className="text-[#686A70]">Syarat &amp; Ketentuan Sewa</div>
                <div className="font-medium text-[#047857]">Disetujui oleh penyewa</div>
              </div>
            )}
            {booking.fulfillmentMethod === 'delivery' && (
              <div className="sm:col-span-2 bg-[#F7F7F5] border border-[#E2E2DF] rounded-lg px-3.5 py-2.5 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#141517]">
                    Titik Drop Point Pengantaran
                  </span>
                  {typeof booking.deliveryFee === 'number' && (
                    <span className="font-mono font-semibold text-[#B45309]">
                      Ongkir {formatRupiah(booking.deliveryFee)}
                      {typeof booking.deliveryDistanceKm === 'number'
                        ? ` (${booking.deliveryDistanceKm.toFixed(1)} km)`
                        : ''}
                    </span>
                  )}
                </div>
                {booking.deliveryAddress && (
                  <p className="text-[#141517]">{booking.deliveryAddress}</p>
                )}
                {typeof booking.deliveryLat === 'number' &&
                  typeof booking.deliveryLng === 'number' && (
                    <p className="text-[11px] font-mono text-[#686A70]">
                      Koordinat: {booking.deliveryLat.toFixed(5)},{' '}
                      {booking.deliveryLng.toFixed(5)}
                    </p>
                  )}
                {booking.deliveryNotes && (
                  <p className="text-[11px] text-[#52545A]">
                    Catatan kurir: {booking.deliveryNotes}
                  </p>
                )}
              </div>
            )}
            {booking.returnMethod === 'pickup' && (
              <div className="sm:col-span-2 bg-[#F7F7F5] border border-[#E2E2DF] rounded-lg px-3.5 py-2.5 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#141517]">
                    Lokasi Pick-up Pengembalian (Kurir)
                  </span>
                  {typeof booking.returnFee === 'number' && (
                    <span className="font-mono font-semibold text-[#B45309]">
                      Biaya Pick-up {formatRupiah(booking.returnFee)}
                      {typeof booking.returnDistanceKm === 'number'
                        ? ` (${booking.returnDistanceKm.toFixed(1)} km)`
                        : ''}
                    </span>
                  )}
                </div>
                {booking.returnAddress && (
                  <p className="text-[#141517]">{booking.returnAddress}</p>
                )}
                {typeof booking.returnLat === 'number' &&
                  typeof booking.returnLng === 'number' && (
                    <p className="text-[11px] font-mono text-[#686A70]">
                      Koordinat: {booking.returnLat.toFixed(5)},{' '}
                      {booking.returnLng.toFixed(5)}
                    </p>
                  )}
                {booking.returnNotes && (
                  <p className="text-[11px] text-[#52545A]">
                    Catatan penjemputan: {booking.returnNotes}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Reserved Equipment Breakdown */}
          <div className="space-y-2.5">
            <h3 className="text-sm font-semibold text-[#141517]">
              Peralatan Dipesan ({booking.lineItems.length} item)
            </h3>
            <div className="divide-y divide-[#EAEAE6] border border-[#E2E2DF] rounded-xl overflow-hidden">
              {booking.lineItems.map((item) => {
                const stockUnit = getStockUnitLabel(
                  normalizeEquipmentUnitType(item.unitType),
                );
                const subtotal = item.dailyRate * item.quantity * booking.billableDays;
                const matchedEquip = equipmentList.find((e) => e.id === item.equipmentId);
                const itemComponents = matchedEquip?.components;
                return (
                  <div
                    key={item.equipmentId}
                    className="px-4 py-2.5 bg-[#FAFAF8] flex items-center justify-between gap-4 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#141517] truncate">
                        {item.quantity} {stockUnit} × {item.title}
                      </div>
                      <div className="font-mono tabular-nums text-[#686A70]">
                        {formatRupiah(item.dailyRate)}/hari × {booking.billableDays}h
                      </div>
                      {itemComponents && itemComponents.length > 0 && (
                        <div className="mt-1 text-[11px] text-[#52545A]">
                          Komponen:{' '}
                          {itemComponents
                            .map((comp) => `${comp.quantity * item.quantity}× ${comp.label}`)
                            .join(', ')}
                        </div>
                      )}
                    </div>
                    <div className="font-mono font-semibold tabular-nums text-[#141517] shrink-0">
                      {formatRupiah(subtotal)}
                    </div>
                  </div>
                );
              })}
              {booking.fulfillmentMethod === 'delivery' &&
                typeof booking.deliveryFee === 'number' &&
                booking.deliveryFee > 0 && (
                  <div className="px-4 py-2.5 bg-white flex items-center justify-between gap-4 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#141517]">
                        Biaya Pengiriman ke Lokasi (Delivery)
                      </div>
                      <div className="font-mono tabular-nums text-[#686A70]">
                        {typeof booking.deliveryDistanceKm === 'number'
                          ? `Jarak ${booking.deliveryDistanceKm.toFixed(1)} km dari studio`
                          : 'Pengantaran kurir'}
                      </div>
                    </div>
                    <div className="font-mono font-semibold tabular-nums text-[#B45309] shrink-0">
                      {formatRupiah(booking.deliveryFee)}
                    </div>
                  </div>
                )}
              {booking.returnMethod === 'pickup' &&
                typeof booking.returnFee === 'number' &&
                booking.returnFee > 0 && (
                  <div className="px-4 py-2.5 bg-white flex items-center justify-between gap-4 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#141517]">
                        Biaya Pick-up Pengembalian (Kurir)
                      </div>
                      <div className="font-mono tabular-nums text-[#686A70]">
                        {typeof booking.returnDistanceKm === 'number'
                          ? `Jarak ${booking.returnDistanceKm.toFixed(1)} km dari AM Rental`
                          : 'Penjemputan kurir'}
                      </div>
                    </div>
                    <div className="font-mono font-semibold tabular-nums text-[#B45309] shrink-0">
                      {formatRupiah(booking.returnFee)}
                    </div>
                  </div>
                )}
            </div>
          </div>

          {/* Active Payment Instructions if applicable */}
          {hasPaymentBox && isActiveHold && !isPaid && (
            <PaymentInstructionBox
              booking={booking}
              nowMs={nowMs}
              compact
              onRefreshPaymentStatus={onRefreshPaymentStatus}
            />
          )}

          {/* Separate Pickup & Return Checklists */}
          <div className="pt-2 border-t border-[#EAEAE6] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#141517]">
                  Daftar Periksa Pengambilan &amp; Pengembalian
                </h3>
                <p className="text-xs text-[#686A70]">
                  Pantau inspeksi muat barang di prep bay dan pengembalian pasca-syuting secara terpisah.
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Tahap Daftar Periksa"
                className="flex items-center gap-1 p-1 bg-[#F7F7F5] border border-[#E2E2DF] rounded-lg shrink-0"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activePhase === 'pickup'}
                  onClick={() => setActivePhase('pickup')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    activePhase === 'pickup'
                      ? 'bg-white text-[#141517] shadow-sm border border-[#E2E2DF]'
                      : 'text-[#52545A] hover:text-[#141517]'
                  }`}
                >
                  Pengambilan ({pickupProgress.checkedCount}/{pickupProgress.totalCount})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activePhase === 'return'}
                  onClick={() => setActivePhase('return')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    activePhase === 'return'
                      ? 'bg-white text-[#141517] shadow-sm border border-[#E2E2DF]'
                      : 'text-[#52545A] hover:text-[#141517]'
                  }`}
                >
                  Pengembalian ({returnProgress.checkedCount}/{returnProgress.totalCount})
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-[#52545A]">
                <ClipboardCheck className="w-3.5 h-3.5 text-[#686A70]" />
                <span>
                  {activePhase === 'pickup'
                    ? 'Verifikasi muat barang di prep bay'
                    : 'Inspeksi kondisi pengembalian pasca-syuting'}
                </span>
                <span aria-hidden="true">·</span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    activeProgress.allChecked ? 'text-[#047857]' : 'text-[#B45309]'
                  }`}
                >
                  {activeProgress.checkedCount}/{activeProgress.totalCount} dicentang
                </span>
                {draftChecklist.completedAtIso && activeProgress.allChecked && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#047857] font-medium">
                      Selesai{' '}
                      {new Date(draftChecklist.completedAtIso).toLocaleDateString('id-ID', {
                        month: 'short',
                        day: 'numeric',
                      })}
                    </span>
                  </>
                )}
              </div>

              {canEditChecklist && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isSaving || activeProgress.allChecked}
                    onClick={() => void handleToggleAll(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-[#D8D8D4] bg-white text-[#141517] rounded-md hover:bg-[#F7F7F5] disabled:opacity-45 transition-colors whitespace-nowrap"
                  >
                    <Check className="w-3 h-3" />
                    Centang Semua
                  </button>
                  <button
                    type="button"
                    disabled={isSaving || activeProgress.checkedCount === 0}
                    onClick={() => void handleToggleAll(false)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-[#D8D8D4] bg-white text-[#52545A] rounded-md hover:bg-[#F7F7F5] disabled:opacity-45 transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset
                  </button>
                </div>
              )}
            </div>

            {!canEditChecklist && (
              <p className="text-xs text-[#52545A] bg-[#F7F7F5] border border-[#E2E2DF] rounded-lg px-3 py-2">
                Hanya lihat — daftar periksa dan catatan inspeksi hanya dapat diedit oleh admin rumah sewa.
              </p>
            )}

            <div className="divide-y divide-[#EAEAE6] border border-[#E2E2DF] rounded-xl overflow-hidden">
              {draftChecklist.items.map((item) => {
                const isComponentRow = item.key.startsWith('comp:');
                return (
                  <div
                    key={item.key}
                    className={`p-3.5 space-y-2 ${
                      isComponentRow ? 'pl-8 bg-[#FAFAF8]' : 'bg-white'
                    }`}
                  >
                    <label
                      className={`flex items-start gap-3 ${
                        canEditChecklist ? 'cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={item.checked}
                        disabled={!canEditChecklist || isSaving}
                        onChange={() => void handleToggleItem(item.key)}
                        className="mt-0.5 w-4 h-4 accent-[#047857] rounded cursor-pointer disabled:cursor-not-allowed"
                      />
                      <span
                        className={`${
                          isComponentRow ? 'text-xs' : 'text-sm'
                        } leading-snug ${
                          item.checked
                            ? 'font-medium text-[#065F46]'
                            : isComponentRow
                              ? 'font-medium text-[#374151]'
                              : 'font-medium text-[#141517]'
                        }`}
                      >
                        {isComponentRow ? `Komponen · ${item.label}` : item.label}
                      </span>
                    </label>

                    {canEditChecklist ? (
                      <div className="pl-7">
                        <input
                          type="text"
                          value={item.note ?? ''}
                          maxLength={160}
                          onChange={(e) => handleItemNoteChange(item.key, e.target.value)}
                          onBlur={() => void handleSaveNotes()}
                          placeholder={
                            activePhase === 'pickup'
                              ? 'No. seri, kondisi awal, atau catatan prep (opsional)'
                              : 'Kondisi kembali, part hilang/rusak, atau catatan QC (opsional)'
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-[#F7F7F5] border border-[#E2E2DF] rounded-md text-[#141517] placeholder:text-[#8A8C92] focus:outline-none focus:border-[#141517]"
                        />
                      </div>
                    ) : (
                      item.note && (
                        <p className="pl-7 text-xs text-[#52545A] font-mono">
                          Catatan: {item.note}
                        </p>
                      )
                    )}
                  </div>
                );
              })}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={canEditChecklist ? 'phase-checklist-notes' : undefined}
                  className="text-xs font-medium text-[#52545A]"
                >
                  {activePhase === 'pickup'
                    ? 'Catatan Serah Terima Pengambilan'
                    : 'Catatan Inspeksi Pengembalian'}
                </label>
                <span className="text-[11px] font-mono text-[#686A70]">
                  {!canEditChecklist
                    ? draftChecklist.updatedBy
                      ? `Diperbarui oleh ${draftChecklist.updatedBy}`
                      : 'Khusus admin'
                    : isSaving
                      ? 'Menyimpan...'
                      : notesDirty
                        ? 'Perubahan belum disimpan'
                        : saveNotice ?? (draftChecklist.updatedBy ? `Terakhir diperbarui oleh ${draftChecklist.updatedBy}` : '')}
                </span>
              </div>
              {canEditChecklist ? (
                <textarea
                  id="phase-checklist-notes"
                  rows={2}
                  maxLength={400}
                  value={draftChecklist.notes ?? ''}
                  onChange={(e) => handlePhaseNotesChange(e.target.value)}
                  onBlur={() => void handleSaveNotes()}
                  placeholder={
                    activePhase === 'pickup'
                      ? 'Catat nomor ruang prep, nama kurir/AC, atau keterangan muat...'
                      : 'Catat persetujuan kembali, status kebersihan lensa, atau QC lanjutan...'
                  }
                  className="w-full px-3 py-2 text-xs bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg text-[#141517] placeholder:text-[#8A8C92] focus:outline-none focus:border-[#141517]"
                />
              ) : (
                <div className="w-full px-3 py-2 text-xs bg-[#F7F7F5] border border-[#E2E2DF] rounded-lg text-[#52545A]">
                  {draftChecklist.notes?.trim()
                    ? draftChecklist.notes
                    : 'Belum ada catatan inspeksi yang dicatat.'}
                </div>
              )}
              {canEditChecklist && notesDirty && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => void handleSaveNotes()}
                    className="px-3.5 py-1.5 text-xs font-medium bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] disabled:opacity-50 transition-colors"
                  >
                    {isSaving ? 'Menyimpan...' : 'Simpan Catatan'}
                  </button>
                </div>
              )}
              {saveError && (
                <p role="alert" className="text-xs text-[#B91C1C]">
                  {saveError}
                </p>
              )}
            </div>
          </div>

          {/* Modal Footer Actions */}
          <div className="pt-4 border-t border-[#EAEAE6] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {isActiveHold && (
                <button
                  type="button"
                  onClick={() => void onCancelBooking(booking)}
                  className="px-3.5 py-2 text-xs font-medium border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] rounded-lg hover:bg-[#FEE2E2] transition-colors whitespace-nowrap"
                >
                  Batalkan Penahanan
                </button>
              )}
              {isAdmin && isActiveHold && (
                <button
                  type="button"
                  onClick={() => void onUpdateStatusAdmin(booking, 'checked_out')}
                  className="px-3.5 py-2 text-xs font-medium bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] transition-colors whitespace-nowrap"
                >
                  Konfirmasi Pengambilan
                </button>
              )}
              {isAdmin && booking.status === 'checked_out' && (
                <button
                  type="button"
                  onClick={() => void onUpdateStatusAdmin(booking, 'returned')}
                  className="px-3.5 py-2 text-xs font-medium bg-[#047857] text-white rounded-lg hover:bg-[#065F46] transition-colors whitespace-nowrap"
                >
                  Tandai Dikembalikan
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium border border-[#D8D8D4] bg-white text-[#141517] rounded-lg hover:bg-[#F7F7F5] transition-colors whitespace-nowrap"
            >
              Selesai
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
