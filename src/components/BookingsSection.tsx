import { useState } from 'react';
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
  isLinkedPackageSet,
} from '../utils/availability';
import { getChecklistProgress, resolvePhaseChecklist } from '../utils/bookingChecklist';
import { getStockUnitLabel, normalizeEquipmentUnitType } from '../utils/catalogEditor';
import {
  formatFulfillmentShortLabel,
  formatReturnShortLabel,
  formatShortTimeWindow,
} from '../utils/delivery';
import { BookingDetailModal } from './BookingDetailModal';
import { PaymentInstructionBox } from './PaymentInstructionBox';

interface BookingsSectionProps {
  bookings: BookingRecord[];
  equipmentList: EquipmentItem[];
  nowMs: number;
  isAdmin: boolean;
  usingCloudCatalog: boolean;
  onCancelBooking: (booking: BookingRecord) => Promise<void>;
  onRefreshPaymentStatus: (bookingId: string) => Promise<unknown>;
  onUpdateStatusAdmin: (booking: BookingRecord, status: BookingStatus) => Promise<void>;
  onSaveChecklist: (
    booking: BookingRecord,
    phase: BookingChecklistPhase,
    checklist: BookingPhaseChecklist,
  ) => Promise<void>;
  onUpdateEquipmentUnits: (item: EquipmentItem, nextUnits: number) => Promise<void>;
}

const STATUS_STYLE: Record<BookingStatus, { label: string; cls: string }> = {
  confirmed: { label: 'Penahanan Aktif', cls: 'text-[#047857]' },
  checked_out: { label: 'Diambil', cls: 'text-[#B45309]' },
  returned: { label: 'Dikembalikan', cls: 'text-[#52545A]' },
  cancelled: { label: 'Dibatalkan', cls: 'text-[#B91C1C]' },
};

export function BookingsSection({
  bookings,
  equipmentList,
  nowMs,
  isAdmin,
  usingCloudCatalog,
  onCancelBooking,
  onRefreshPaymentStatus,
  onUpdateStatusAdmin,
  onSaveChecklist,
  onUpdateEquipmentUnits,
}: BookingsSectionProps) {
  const [expandedPaymentId, setExpandedPaymentId] = useState<string | null>(null);
  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(null);

  const selectedBooking = selectedBookingId
    ? (bookings.find((b) => b.id === selectedBookingId) ?? null)
    : null;

  return (
    <section
      id="bookings"
      aria-labelledby="bookings-heading"
      className="scroll-mt-20 max-w-[1320px] mx-auto px-4 sm:px-6 pb-10 space-y-6"
    >
      <div className="bg-white border border-[#E2E2DF] rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#EAEAE6] pb-4">
          <div className="space-y-1">
            <h2
              id="bookings-heading"
              className="font-display text-2xl font-bold tracking-tight text-[#141517]"
            >
              Pesanan Produksi &amp; Penahanan
            </h2>
            <p className="text-sm text-[#52545A]">
              Penahanan peralatan terkunci selama 10 menit sebelum dilepaskan otomatis kecuali dibayar melalui BCA Virtual Account atau QRIS.
            </p>
          </div>
        </div>

        {bookings.length === 0 ? (
          <div className="py-10 text-center space-y-2 border border-dashed border-[#D8D8D4] rounded-xl px-6">
            <p className="text-sm font-medium text-[#141517]">
              Belum ada reservasi peralatan
            </p>
            <p className="text-xs text-[#686A70]">
              Tambahkan peralatan ke Tas Kit dan kirim reservasi untuk melihat penahanan produksi aktif Anda di sini.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#EAEAE6]">
            {bookings.map((booking) => {
              const expired = isHoldExpired(booking, nowMs);
              const remainingMs = getRemainingHoldMs(booking, nowMs);
              const isPaid = booking.paymentStatus === 'paid';
              const statusMeta = expired
                ? { label: 'Penahanan Kedaluwarsa', cls: 'text-[#686A70]' }
                : isPaid && booking.status === 'confirmed'
                  ? { label: 'Lunas · Terkunci', cls: 'text-[#047857]' }
                  : STATUS_STYLE[booking.status];
              const isActiveHold = booking.status === 'confirmed' && !expired;
              const isGatewayMethod =
                booking.paymentMethod === 'bank_transfer' ||
                booking.paymentMethod === 'qris';
              const hasPaymentDetails =
                isGatewayMethod &&
                Boolean(
                  booking.vaNumber ||
                    booking.qrString ||
                    booking.qrImageUrl ||
                    booking.paymentMessage,
                );
              const isPaymentExpanded = expandedPaymentId === booking.id;
              const pickupProgress = getChecklistProgress(
                resolvePhaseChecklist(booking, 'pickup', equipmentList),
              );
              const returnProgress = getChecklistProgress(
                resolvePhaseChecklist(booking, 'return', equipmentList),
              );

              const shortTimeWindow = formatShortTimeWindow(booking.pickupWindow);
              const returnShortTimeWindow = formatShortTimeWindow(booking.returnWindow);
              const totalLogisticsFee =
                (booking.fulfillmentMethod === 'delivery' ? (booking.deliveryFee ?? 0) : 0) +
                (booking.returnMethod === 'pickup' ? (booking.returnFee ?? 0) : 0);

              return (
                <div
                  key={booking.id}
                  data-testid={`booking-row-${booking.id}`}
                  onClick={() => setSelectedBookingId(booking.id)}
                  className="py-4 px-3 -mx-3 rounded-lg space-y-3 cursor-pointer hover:bg-[#FAFAF8] transition-colors"
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#686A70]">
                        <span className={`font-semibold ${statusMeta.cls}`}>
                          {statusMeta.label}
                        </span>
                        {isActiveHold && !isPaid && remainingMs !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`font-mono tabular-nums font-medium ${
                                remainingMs < 120_000 ? 'text-[#B45309]' : 'text-[#047857]'
                              }`}
                            >
                              Berakhir dalam {formatCountdownMmSs(remainingMs)}
                            </span>
                          </>
                        )}
                        {expired && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[#686A70]">
                              Waktu tahan 10:00 habis · unit dilepaskan
                            </span>
                          </>
                        )}
                        {isGatewayMethod && !isPaid && !expired && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-[#92400E]">
                              Menunggu Pembayaran
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{booking.id}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {booking.source === 'cloud' ? 'Tersinkron Cloud' : 'Tahan Lokal'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          Ambil {pickupProgress.checkedCount}/{pickupProgress.totalCount} · Kembali{' '}
                          {returnProgress.checkedCount}/{returnProgress.totalCount}
                        </span>
                      </div>
                      <h3 className="font-display text-base font-semibold text-[#141517]">
                        {booking.productionTitle}
                      </h3>
                      <p className="text-sm text-[#52545A]">{booking.itemsSummary}</p>
                      <p className="text-xs font-mono tabular-nums text-[#686A70]">
                        {booking.selectedDates && booking.selectedDates.length > 0
                          ? formatSelectedDatesLabel(booking.selectedDates)
                          : `${booking.startDate} s/d ${booking.endDate}`}{' '}
                        ({booking.billableDays} hari) ·{' '}
                        {formatFulfillmentShortLabel(booking.fulfillmentMethod)}
                        {shortTimeWindow ? ` ${shortTimeWindow}` : ''} ·{' '}
                        {formatReturnShortLabel(booking.returnMethod)}
                        {returnShortTimeWindow ? ` ${returnShortTimeWindow}` : ''} ·{' '}
                        {formatPaymentMethodLabel(booking.paymentMethod)} ·{' '}
                        {booking.contactName}
                        {booking.contactPhone ? ` (${booking.contactPhone})` : ''}
                      </p>
                      {booking.fulfillmentMethod === 'delivery' &&
                        booking.deliveryAddress && (
                          <p className="text-xs text-[#52545A] truncate max-w-2xl">
                            Drop point: {booking.deliveryAddress}
                            {typeof booking.deliveryDistanceKm === 'number'
                              ? ` · ${booking.deliveryDistanceKm.toFixed(1)} km`
                              : ''}
                          </p>
                        )}
                      {booking.returnMethod === 'pickup' &&
                        booking.returnAddress && (
                          <p className="text-xs text-[#52545A] truncate max-w-2xl">
                            Jemput kembali: {booking.returnAddress}
                            {typeof booking.returnDistanceKm === 'number'
                              ? ` · ${booking.returnDistanceKm.toFixed(1)} km`
                              : ''}
                          </p>
                        )}
                    </div>

                    <div
                      className="flex flex-wrap items-center gap-3 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="text-right mr-2">
                        <div className="text-base font-mono font-semibold tabular-nums text-[#141517]">
                          {formatRupiah(booking.totalAmount)}
                        </div>
                        {booking.couponCode &&
                        typeof booking.discountAmount === 'number' &&
                        booking.discountAmount > 0 ? (
                          <div className="text-[11px] font-mono text-[#047857]">
                            Promo {booking.couponCode} (-{formatRupiah(booking.discountAmount)})
                          </div>
                        ) : totalLogisticsFee > 0 ? (
                          <div className="text-[11px] font-mono text-[#B45309]">
                            Termasuk antar/jemput {formatRupiah(totalLogisticsFee)}
                          </div>
                        ) : (
                          <div className="text-[11px] text-[#686A70]">Total Paket</div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setSelectedBookingId(booking.id)}
                        className="px-3.5 py-2 text-xs font-medium border border-[#D8D8D4] bg-white text-[#141517] rounded-lg hover:bg-[#F7F7F5] transition-colors whitespace-nowrap shrink-0"
                      >
                        Detail &amp; Daftar Periksa
                      </button>

                      {hasPaymentDetails && isActiveHold && !isPaid && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPaymentId(isPaymentExpanded ? null : booking.id)
                          }
                          className="px-3.5 py-2 text-xs font-medium border border-[#D8D8D4] bg-white text-[#141517] rounded-lg hover:bg-[#F7F7F5] transition-colors whitespace-nowrap shrink-0"
                        >
                          {isPaymentExpanded ? 'Tutup Pembayaran' : 'Bayar / Cek Status'}
                        </button>
                      )}

                      {isActiveHold && (
                        <button
                          type="button"
                          onClick={() => void onCancelBooking(booking)}
                          className="px-3.5 py-2 text-xs font-medium border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] rounded-lg hover:bg-[#FEE2E2] transition-colors whitespace-nowrap shrink-0"
                        >
                          Batalkan
                        </button>
                      )}

                      {isAdmin && isActiveHold && (
                        <button
                          type="button"
                          onClick={() => void onUpdateStatusAdmin(booking, 'checked_out')}
                          className="px-3 py-2 text-xs font-medium bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] transition-colors whitespace-nowrap shrink-0"
                        >
                          Serahkan Gear
                        </button>
                      )}

                      {isAdmin && booking.status === 'checked_out' && (
                        <button
                          type="button"
                          onClick={() => void onUpdateStatusAdmin(booking, 'returned')}
                          className="px-3 py-2 text-xs font-medium bg-[#047857] text-white rounded-lg hover:bg-[#065F46] transition-colors whitespace-nowrap shrink-0"
                        >
                          Tandai Kembali
                        </button>
                      )}
                    </div>
                  </div>

                  {isPaymentExpanded && (
                    <div onClick={(e) => e.stopPropagation()}>
                      <PaymentInstructionBox
                        booking={booking}
                        nowMs={nowMs}
                        compact
                        onRefreshPaymentStatus={onRefreshPaymentStatus}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Admin Fleet Stock Controls */}
      {isAdmin && usingCloudCatalog && (
        <div className="bg-white border border-[#E2E2DF] rounded-xl p-5 sm:p-6 space-y-4">
          <div className="space-y-1">
            <h3 className="font-display text-lg font-bold text-[#141517]">
              Kontrol Inventaris Peralatan Rumah Sewa
            </h3>
            <p className="text-xs text-[#52545A]">
              Sesuaikan jumlah unit fisik di database cloud. Pembaruan akan tersinkron ke semua jadwal klien aktif.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {equipmentList.map((item) => {
              const linkedSet = isLinkedPackageSet(item);
              return (
                <div
                  key={item.id}
                  className="border border-[#EAEAE6] rounded-lg p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#141517] truncate">
                      {item.title}
                    </div>
                    <div className="text-[11px] font-mono text-[#686A70]">
                      {item.sku} · {item.totalUnits}{' '}
                      {getStockUnitLabel(normalizeEquipmentUnitType(item.unitType))}
                      {linkedSet ? ' (paket set)' : ''}
                    </div>
                  </div>
                  {linkedSet ? (
                    <span className="text-[11px] font-mono text-[#686A70] shrink-0">
                      Sinkron otomatis
                    </span>
                  ) : (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label={`Kurangi unit peralatan untuk ${item.title}`}
                        onClick={() => void onUpdateEquipmentUnits(item, item.totalUnits - 1)}
                        className="w-7 h-7 border border-[#D8D8D4] rounded text-xs font-mono hover:bg-[#F7F7F5]"
                      >
                        -
                      </button>
                      <button
                        type="button"
                        aria-label={`Tambah unit peralatan untuk ${item.title}`}
                        onClick={() => void onUpdateEquipmentUnits(item, item.totalUnits + 1)}
                        className="w-7 h-7 border border-[#D8D8D4] rounded text-xs font-mono hover:bg-[#F7F7F5]"
                      >
                        +
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <BookingDetailModal
        booking={selectedBooking}
        equipmentList={equipmentList}
        nowMs={nowMs}
        isAdmin={isAdmin}
        onClose={() => setSelectedBookingId(null)}
        onSaveChecklist={onSaveChecklist}
        onCancelBooking={onCancelBooking}
        onRefreshPaymentStatus={onRefreshPaymentStatus}
        onUpdateStatusAdmin={onUpdateStatusAdmin}
      />
    </section>
  );
}
