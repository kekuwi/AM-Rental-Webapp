import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { AvailabilityBlock, EquipmentItem } from '../types/rental';
import {
  addDaysIso,
  clampScheduleStartDate,
  computeDailyTimeline,
  formatShortDateLabel,
  getEffectiveTotalUnits,
  isLinkedPackageSet,
  parseIsoDateUtc,
  shiftScheduleStartDate,
} from '../utils/availability';
import { getStockUnitLabel, normalizeEquipmentUnitType } from '../utils/catalogEditor';

const HEADER_WEEKDAYS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

interface AvailabilityTimelineProps {
  today: string;
  equipmentList: EquipmentItem[];
  allEquipment?: EquipmentItem[];
  activeCategoryLabel?: string;
  blocks: AvailabilityBlock[];
  windowStartDate: string;
  selectedDates: string[];
  nowMs?: number;
  onShiftWindow: (nextStart: string) => void;
  onResetWindow: () => void;
  onToggleDate: (date: string) => void;
  onInspectEquipment: (item: EquipmentItem) => void;
}

export function AvailabilityTimeline({
  today,
  equipmentList,
  allEquipment,
  activeCategoryLabel,
  blocks,
  windowStartDate,
  selectedDates,
  nowMs,
  onShiftWindow,
  onResetWindow,
  onToggleDate,
  onInspectEquipment,
}: AvailabilityTimelineProps) {
  const catalogContext = allEquipment ?? equipmentList;
  const days = 14;
  const effectiveStartDate = clampScheduleStartDate(windowStartDate, today);
  const canGoPrev = effectiveStartDate > today;
  const selectedSet = new Set(selectedDates);

  const headerSlots = Array.from({ length: days }, (_, idx) => {
    const date = addDaysIso(effectiveStartDate, idx);
    const dt = parseIsoDateUtc(date);
    return {
      date,
      weekdayLabel: HEADER_WEEKDAYS[dt.getUTCDay()],
      dayLabel: formatShortDateLabel(date),
    };
  });

  return (
    <section
      id="timeline"
      aria-labelledby="timeline-heading"
      className="scroll-mt-20 max-w-[1320px] mx-auto px-4 sm:px-6 py-10"
    >
      <div className="bg-white border border-[#E2E2DF] rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1">
            <h2
              id="timeline-heading"
              className="font-display text-2xl font-bold tracking-tight text-[#141517]"
            >
              Jadwal Peralatan Waktu Nyata 14 Hari
            </h2>
            <p className="text-sm text-[#52545A]">
              {activeCategoryLabel
                ? `Menampilkan kapasitas ${activeCategoryLabel} per hari syuting. Klik kolom tanggal mana pun untuk memilih tanggal secara fleksibel, atau klik baris peralatan untuk melihat spesifikasi.`
                : 'Kapasitas unit langsung per hari syuting. Klik kolom tanggal mana pun untuk memilih tanggal secara fleksibel, atau klik baris peralatan untuk melihat spesifikasi.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-3 text-xs text-[#52545A] mr-2">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#ECFDF5] border border-[#047857]" />
                Tersedia
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#FFFBEB] border border-[#B45309]" />
                Stok Menipis
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#FEF2F2] border border-[#B91C1C]" />
                Penuh Dipesan
              </span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="7 hari sebelumnya"
                disabled={!canGoPrev}
                onClick={() =>
                  onShiftWindow(shiftScheduleStartDate(effectiveStartDate, -7, today))
                }
                className="h-9 w-9 flex items-center justify-center border border-[#D8D8D4] rounded-lg hover:bg-[#F7F7F5] text-[#141517] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onResetWindow}
                className="h-9 px-3 text-xs font-medium border border-[#D8D8D4] rounded-lg hover:bg-[#F7F7F5] text-[#141517] whitespace-nowrap shrink-0"
              >
                Hari Ini
              </button>
              <button
                type="button"
                aria-label="7 hari berikutnya"
                onClick={() =>
                  onShiftWindow(shiftScheduleStartDate(effectiveStartDate, 7, today))
                }
                className="h-9 w-9 flex items-center justify-center border border-[#D8D8D4] rounded-lg hover:bg-[#F7F7F5] text-[#141517]"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto -mx-2 px-2">
          <table className="w-full min-w-[920px] border-collapse text-left">
            <thead>
              <tr className="border-b border-[#EAEAE6]">
                <th className="py-2.5 pr-4 text-xs font-semibold text-[#52545A] w-64">
                  Paket Peralatan
                </th>
                {headerSlots.map((slot) => {
                  const inSelection = selectedSet.has(slot.date);
                  const isPast = slot.date < today;
                  return (
                    <th key={slot.date} className="py-1.5 px-1 text-center">
                      <button
                        type="button"
                        disabled={isPast}
                        aria-pressed={inSelection}
                        title={
                          isPast
                            ? slot.date
                            : `Klik untuk memilih atau membatalkan ${slot.date}`
                        }
                        onClick={() => onToggleDate(slot.date)}
                        className={`w-full py-1 px-1 rounded-md font-mono text-[11px] font-medium transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                          inSelection
                            ? 'bg-[#141517] text-white font-semibold'
                            : 'text-[#686A70] hover:bg-[#F7F7F5] hover:text-[#141517]'
                        }`}
                      >
                        <div>{slot.weekdayLabel}</div>
                        <div className="tabular-nums">{slot.dayLabel}</div>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F0EC]">
              {equipmentList.length === 0 ? (
                <tr>
                  <td
                    colSpan={days + 1}
                    className="py-8 text-center text-sm text-[#52545A]"
                  >
                    {activeCategoryLabel
                      ? `Belum ada paket peralatan di kategori ${activeCategoryLabel}.`
                      : 'Belum ada paket peralatan yang terdaftar.'}
                  </td>
                </tr>
              ) : (
                equipmentList.map((item) => {
                  const slots = computeDailyTimeline(
                    item,
                    blocks,
                    effectiveStartDate,
                    days,
                    nowMs,
                    catalogContext,
                  );
                  const effectiveTotal = getEffectiveTotalUnits(item, catalogContext);
                  const stockUnit = getStockUnitLabel(normalizeEquipmentUnitType(item.unitType));
                  const linkedSet = isLinkedPackageSet(item);
                  return (
                    <tr key={item.id} className="hover:bg-[#FAFAF8]">
                      <td className="py-2.5 pr-4">
                        <button
                          type="button"
                          onClick={() => onInspectEquipment(item)}
                          className="text-left group"
                        >
                          <div className="text-xs font-semibold text-[#141517] group-hover:text-[#B45309] transition-colors">
                            {item.title}
                          </div>
                          <div className="text-[11px] font-mono text-[#686A70]">
                            {item.sku} · {effectiveTotal} {stockUnit}
                            {linkedSet ? ` · Paket Set (${item.bundleItems!.length})` : ''}
                          </div>
                        </button>
                      </td>
                      {slots.map((slot) => {
                        const inSelection = selectedSet.has(slot.date);
                        const cellClass =
                          slot.status === 'available'
                            ? 'bg-[#ECFDF5] text-[#065F46]'
                            : slot.status === 'low_stock'
                              ? 'bg-[#FFFBEB] text-[#92400E]'
                              : 'bg-[#FEF2F2] text-[#991B1B]';

                        return (
                          <td key={slot.date} className="p-1 text-center">
                            <button
                              type="button"
                              onClick={() => onInspectEquipment(item)}
                              aria-label={`${item.title} pada ${slot.date}: ${slot.availableUnits} dari ${effectiveTotal} ${stockUnit} tersedia`}
                              className={`w-full py-1.5 rounded-md text-[11px] font-mono font-medium tabular-nums transition-opacity hover:opacity-85 ${cellClass} ${
                                inSelection ? 'ring-1 ring-[#141517]' : ''
                              }`}
                            >
                              {slot.availableUnits}/{effectiveTotal}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
