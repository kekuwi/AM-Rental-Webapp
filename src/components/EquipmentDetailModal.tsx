import { Eye, EyeOff, X } from 'lucide-react';
import type { AvailabilityBlock, ComputedAvailability, EquipmentItem } from '../types/rental';
import {
  clampScheduleStartDate,
  computeDailyTimeline,
  formatRupiah,
  formatSelectedDatesLabel,
  getEffectiveTotalUnits,
  getPeakBookedUnitsForDates,
  isLinkedPackageSet,
} from '../utils/availability';
import { getStockUnitLabel, normalizeEquipmentUnitType } from '../utils/catalogEditor';
import { EquipmentArtwork } from './EquipmentArtwork';

interface EquipmentDetailModalProps {
  equipment: EquipmentItem | null;
  allEquipment?: EquipmentItem[];
  availability: ComputedAvailability | null;
  blocks: AvailabilityBlock[];
  today?: string;
  windowStartDate: string;
  selectedDates: string[];
  nowMs?: number;
  isAdmin?: boolean;
  isRentable?: boolean;
  onToggleActive?: (equipment: EquipmentItem) => void;
  onClose: () => void;
  onAdd: (equipmentId: string) => void;
}

export function EquipmentDetailModal({
  equipment,
  allEquipment = [],
  availability,
  blocks,
  today,
  windowStartDate,
  selectedDates,
  nowMs,
  isAdmin = false,
  isRentable,
  onToggleActive,
  onClose,
  onAdd,
}: EquipmentDetailModalProps) {
  if (!equipment || !availability) return null;

  const effectiveStartDate = today
    ? clampScheduleStartDate(windowStartDate, today)
    : windowStartDate;
  const timeline = computeDailyTimeline(
    equipment,
    blocks,
    effectiveStartDate,
    14,
    nowMs,
    allEquipment,
  );
  const selectedSet = new Set(selectedDates);
  const datesLabel = formatSelectedDatesLabel(selectedDates);
  const unitType = normalizeEquipmentUnitType(equipment.unitType);
  const stockUnit = getStockUnitLabel(unitType);
  const linkedSet = isLinkedPackageSet(equipment);
  const eqMap = new Map(allEquipment.map((item) => [item.id, item]));
  const effectiveTotalUnits = getEffectiveTotalUnits(equipment, allEquipment);
  const isDeactivated = equipment.isActive === false;
  const canRent = isRentable ?? !isDeactivated;
  const isPausedByComponent = !isDeactivated && !canRent;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-gear-title"
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#E2E2DF] rounded-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-[#EAEAE6]">
          <div className="text-xs font-mono text-[#686A70] truncate">
            {equipment.brand} · {equipment.sku}
            {equipment.mountOrOutput ? ` · ${equipment.mountOrOutput}` : ''}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isAdmin && onToggleActive && (
              <button
                type="button"
                onClick={() => onToggleActive(equipment)}
                className={`px-3 h-8 text-xs font-medium border rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  isDeactivated
                    ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46] hover:bg-[#D1FAE5]'
                    : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] hover:bg-[#FEE2E2]'
                }`}
              >
                {isDeactivated ? (
                  <>
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    Aktifkan Produk
                  </>
                ) : (
                  <>
                    <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                    Nonaktifkan Produk
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup detail peralatan"
              className="w-9 h-9 flex items-center justify-center rounded-lg text-[#52545A] hover:bg-[#F7F7F5] hover:text-[#141517] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {(isDeactivated || isPausedByComponent) && (
            <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-lg px-4 py-2.5 text-xs font-medium">
              {isDeactivated
                ? 'Produk ini sedang dinonaktifkan dan disembunyikan dari penyewa.'
                : 'Paket set tertaut ini dijeda untuk penyewa karena satu atau lebih item inventaris di dalamnya sedang dinonaktifkan.'}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            <div className="md:col-span-5 aspect-[4/3] rounded-lg overflow-hidden bg-[#EFEFED] border border-[#E2E2DF]">
              <EquipmentArtwork
                imageKey={equipment.imageKey}
                title={equipment.title}
                sku={equipment.sku}
              />
            </div>

            <div className="md:col-span-7 space-y-4">
              <div>
                <h2
                  id="modal-gear-title"
                  className="font-display text-xl font-bold text-[#141517]"
                >
                  {equipment.title}
                </h2>
                {equipment.specsSummary && (
                  <p className="mt-1 text-xs font-mono text-[#52545A]">
                    {equipment.specsSummary}
                  </p>
                )}
              </div>

              <p className="text-sm leading-relaxed text-[#52545A]">
                {equipment.summary}
              </p>

              <div className="pt-3 border-t border-[#EAEAE6] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-xl font-mono font-semibold tabular-nums text-[#141517]">
                    {formatRupiah(equipment.dailyRate)}
                    <span className="text-xs font-sans font-normal text-[#686A70]">
                      {' '}
                      / {unitType === 'day' ? 'hari' : unitType}
                    </span>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-[#52545A] mt-0.5">
                    {availability.availableUnits} dari {availability.totalUnits} {stockUnit} tersedia untuk{' '}
                    {datesLabel}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!canRent || availability.availableUnits <= 0}
                  onClick={() => {
                    onAdd(equipment.id);
                  }}
                  className="px-4 py-2.5 text-sm font-medium bg-[#B45309] text-white rounded-lg hover:bg-[#92400E] disabled:bg-[#D8D8D4] disabled:text-[#686A70] disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                >
                  {isDeactivated
                    ? 'Nonaktif'
                    : isPausedByComponent
                      ? 'Dijeda'
                      : availability.availableUnits <= 0
                        ? 'Penuh Dipesan'
                        : unitType === 'set'
                          ? 'Tambah Set ke Kit'
                          : 'Tambah ke Kit'}
                </button>
              </div>
            </div>
          </div>

          {linkedSet && (
            <div className="pt-5 border-t border-[#EAEAE6] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#141517]">
                  Item Inventaris Termasuk (Stok Tertaut)
                </h3>
                <span className="text-xs font-mono text-[#686A70]">
                  Memesan 1 set akan menahan semua item di bawah untuk tanggal Anda
                </span>
              </div>
              <div className="divide-y divide-[#EAEAE6] border border-[#E2E2DF] rounded-xl overflow-hidden">
                {equipment.bundleItems!.map((comp) => {
                  const compItem = eqMap.get(comp.equipmentId);
                  if (!compItem) {
                    return (
                      <div key={comp.equipmentId} className="px-4 py-2.5 text-xs text-[#991B1B] bg-[#FEF2F2]">
                        {comp.quantity}× {comp.equipmentId} (tidak ditemukan di katalog aktif)
                      </div>
                    );
                  }
                  const compBooked = getPeakBookedUnitsForDates(
                    compItem.id,
                    blocks,
                    selectedDates,
                    nowMs,
                  );
                  const compOpen = Math.max(0, compItem.totalUnits - compBooked);
                  const compUnit = getStockUnitLabel(normalizeEquipmentUnitType(compItem.unitType));

                  return (
                    <div
                      key={comp.equipmentId}
                      className="px-4 py-2.5 bg-[#FAFAF8] flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#141517] truncate">
                          {comp.quantity}× {compItem.title}
                          {compItem.isActive === false ? (
                            <span className="ml-2 text-[10px] font-mono text-[#991B1B]">
                              (nonaktif)
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[11px] font-mono text-[#686A70]">
                          {compItem.brand} · {compItem.sku}
                        </div>
                      </div>
                      <div className="text-xs font-mono tabular-nums text-[#52545A] shrink-0">
                        {compOpen} dari {compItem.totalUnits} {compUnit} tersedia untuk tanggal ini
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {equipment.components && equipment.components.length > 0 && (
            <div className="pt-5 border-t border-[#EAEAE6] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#141517]">
                  Kelengkapan / Komponen Termasuk
                </h3>
                <span className="text-xs font-mono text-[#686A70]">
                  Dicek ulang via checklist saat serah terima &amp; pengembalian
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {equipment.components.map((comp, idx) => (
                  <div
                    key={`${idx}-${comp.label}`}
                    className="px-3.5 py-2 rounded-lg border border-[#E2E2DF] bg-[#FAFAF8] flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-medium text-[#141517] truncate">
                      {comp.label}
                    </span>
                    <span className="font-mono font-semibold text-[#52545A] shrink-0">
                      {comp.quantity}×
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 14-day unit availability matrix */}
          <div className="pt-5 border-t border-[#EAEAE6] space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#141517]">
                Ketersediaan Waktu Nyata 14 Hari
              </h3>
              <span className="text-xs text-[#686A70]">
                Sel yang disorot sesuai dengan tanggal syuting aktif Anda
              </span>
            </div>

            <div className="grid grid-cols-7 gap-2">
              {timeline.map((slot) => {
                const inSelected = selectedSet.has(slot.date);
                const slotTone =
                  slot.status === 'available'
                    ? 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]'
                    : slot.status === 'low_stock'
                      ? 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
                      : 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]';

                return (
                  <div
                    key={slot.date}
                    className={`rounded-lg border p-2 text-center ${slotTone} ${
                      inSelected ? 'ring-2 ring-[#141517] ring-offset-1' : ''
                    }`}
                  >
                    <div className="text-[10px] font-medium opacity-80">
                      {slot.weekdayLabel}
                    </div>
                    <div className="text-[11px] font-mono font-semibold">
                      {slot.dayLabel}
                    </div>
                    <div className="mt-1 text-[11px] font-mono tabular-nums">
                      {slot.availableUnits}/{slot.totalUnits ?? effectiveTotalUnits}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
