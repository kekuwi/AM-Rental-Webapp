import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import type { CategoryDef, EquipmentCategory } from '../types/rental';
import {
  addDaysIso,
  formatShortDateLabel,
  isContiguousDates,
  isValidIsoDate,
  MAX_SELECTED_DATES,
  parseIsoDateUtc,
} from '../utils/availability';

interface AvailabilityBarProps {
  today: string;
  startDate: string;
  endDate: string;
  selectedDates: string[];
  onChangeDates: (start: string, end: string) => void;
  onToggleDate: (isoDate: string) => void;
  onSetSelectedDates: (dates: string[]) => void;
  categories: CategoryDef[];
  category: EquipmentCategory | 'all';
  onChangeCategory: (cat: EquipmentCategory | 'all') => void;
  searchQuery: string;
  onChangeSearch: (q: string) => void;
  availableOnly: boolean;
  onToggleAvailableOnly: () => void;
  isAdmin: boolean;
  usingCloudCatalog: boolean;
  isSyncingCatalog: boolean;
  onSeedCloud: () => void;
}

const MONTH_LONG = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const WEEKDAY_HEADERS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const WEEKDAY_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function getYearMonth(iso: string): { year: number; month: number } {
  if (isValidIsoDate(iso)) {
    const [y, m] = iso.split('-').map(Number);
    return { year: y, month: m - 1 };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() };
}

function shiftYearMonth(year: number, month: number, deltaMonths: number): { year: number; month: number } {
  const dt = new Date(Date.UTC(year, month + deltaMonths, 1));
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() };
}

export function AvailabilityBar({
  today,
  startDate,
  endDate,
  selectedDates,
  onChangeDates,
  onToggleDate,
  onSetSelectedDates,
  categories,
  category,
  onChangeCategory,
  searchQuery,
  onChangeSearch,
  availableOnly,
  onToggleAvailableOnly,
  isAdmin,
  usingCloudCatalog,
  isSyncingCatalog,
  onSeedCloud,
}: AvailabilityBarProps) {
  const nonLinearActive = !isContiguousDates(selectedDates);
  const [pickerMode, setPickerMode] = useState<'range' | 'custom'>(() =>
    nonLinearActive ? 'custom' : 'range',
  );
  const [viewMonth, setViewMonth] = useState<{ year: number; month: number }>(() =>
    getYearMonth(selectedDates[0] ?? today),
  );
  const [quickAddDate, setQuickAddDate] = useState<string>('');

  useEffect(() => {
    if (!isContiguousDates(selectedDates)) {
      setPickerMode('custom');
    }
  }, [selectedDates]);

  const calendarDays = Math.max(1, selectedDates.length);
  const selectedSet = useMemo(() => new Set(selectedDates), [selectedDates]);

  const todayYm = useMemo(() => getYearMonth(today), [today]);
  const canGoPrevMonth =
    viewMonth.year > todayYm.year ||
    (viewMonth.year === todayYm.year && viewMonth.month > todayYm.month);

  const monthCells = useMemo(() => {
    const firstWeekday = new Date(Date.UTC(viewMonth.year, viewMonth.month, 1)).getUTCDay();
    const totalDays = new Date(Date.UTC(viewMonth.year, viewMonth.month + 1, 0)).getUTCDate();
    const cells: Array<{ iso: string; day: number } | null> = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push(null);
    }
    const ymPrefix = `${viewMonth.year}-${String(viewMonth.month + 1).padStart(2, '0')}`;
    for (let d = 1; d <= totalDays; d++) {
      cells.push({
        iso: `${ymPrefix}-${String(d).padStart(2, '0')}`,
        day: d,
      });
    }
    return cells;
  }, [viewMonth.year, viewMonth.month]);

  const categoryTabs: Array<{ id: EquipmentCategory | 'all'; label: string }> = [
    { id: 'all', label: 'Semua Gear' },
    ...categories.map((cat) => ({ id: cat.id, label: cat.label })),
  ];

  const handleSwitchMode = (nextMode: 'range' | 'custom') => {
    setPickerMode(nextMode);
    if (nextMode === 'range' && !isContiguousDates(selectedDates)) {
      onChangeDates(startDate, endDate);
    } else if (nextMode === 'custom') {
      setViewMonth(getYearMonth(selectedDates[0] ?? today));
    }
  };

  return (
    <section
      aria-label="Tanggal Syuting dan Filter Katalog"
      className="max-w-[1320px] mx-auto px-4 sm:px-6 pb-6"
    >
      <div className="bg-white border border-[#E2E2DF] rounded-xl p-4 sm:p-5 space-y-4">
        {/* Top row: Mode switch + Date controls + Admin actions */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-[#EAEAE6]">
          <div className="flex flex-wrap items-end gap-3">
            {/* Mode toggle: Range vs Custom Non-Linear Dates */}
            <div>
              <span className="block text-xs font-medium text-[#52545A] mb-1">
                Mode Jadwal
              </span>
              <div
                role="group"
                aria-label="Mode pemilihan tanggal"
                className="inline-flex h-10 p-1 bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg"
              >
                <button
                  type="button"
                  aria-pressed={pickerMode === 'range'}
                  onClick={() => handleSwitchMode('range')}
                  className={`px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    pickerMode === 'range'
                      ? 'bg-white text-[#141517] shadow-xs'
                      : 'text-[#52545A] hover:text-[#141517]'
                  }`}
                >
                  Rentang Tanggal
                </button>
                <button
                  type="button"
                  aria-pressed={pickerMode === 'custom'}
                  onClick={() => handleSwitchMode('custom')}
                  className={`inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    pickerMode === 'custom'
                      ? 'bg-[#141517] text-white shadow-xs'
                      : 'text-[#52545A] hover:text-[#141517]'
                  }`}
                >
                  <CalendarDays className="w-3.5 h-3.5" aria-hidden="true" />
                  Tanggal Kustom
                </button>
              </div>
            </div>

            {pickerMode === 'range' ? (
              <>
                <div>
                  <label
                    htmlFor="pickup-date"
                    className="block text-xs font-medium text-[#52545A] mb-1"
                  >
                    Tanggal Ambil
                  </label>
                  <input
                    id="pickup-date"
                    type="date"
                    min={today}
                    value={startDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val) onChangeDates(val, endDate < val ? val : endDate);
                    }}
                    className="h-10 px-3 text-sm font-mono tabular-nums bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg text-[#141517] focus-visible:outline-2 focus-visible:outline-[#B45309]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="return-date"
                    className="block text-xs font-medium text-[#52545A] mb-1"
                  >
                    Tanggal Kembali
                  </label>
                  <input
                    id="return-date"
                    type="date"
                    min={startDate}
                    value={endDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val) onChangeDates(startDate, val);
                    }}
                    className="h-10 px-3 text-sm font-mono tabular-nums bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg text-[#141517] focus-visible:outline-2 focus-visible:outline-[#B45309]"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5 min-h-10">
                  <button
                    type="button"
                    onClick={() => onChangeDates(startDate, startDate)}
                    className="px-3 py-2 text-xs font-medium rounded-lg border border-[#E2E2DF] bg-[#F7F7F5] text-[#141517] hover:bg-[#EFEFED] transition-colors whitespace-nowrap shrink-0"
                  >
                    1 Hari
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeDates(startDate, addDaysIso(startDate, 2))}
                    className="px-3 py-2 text-xs font-medium rounded-lg border border-[#E2E2DF] bg-[#F7F7F5] text-[#141517] hover:bg-[#EFEFED] transition-colors whitespace-nowrap shrink-0"
                  >
                    3 Hari
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeDates(startDate, addDaysIso(startDate, 6))}
                    className="px-3 py-2 text-xs font-medium rounded-lg border border-[#E2E2DF] bg-[#F7F7F5] text-[#141517] hover:bg-[#EFEFED] transition-colors whitespace-nowrap shrink-0"
                  >
                    7 Hari
                  </button>
                </div>
              </>
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label
                    htmlFor="add-custom-date"
                    className="block text-xs font-medium text-[#52545A] mb-1"
                  >
                    Tambah Tanggal Syuting
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="add-custom-date"
                      type="date"
                      min={today}
                      value={quickAddDate}
                      onChange={(e) => {
                        const val = e.target.value;
                        setQuickAddDate(val);
                        if (val && isValidIsoDate(val) && val >= today) {
                          if (!selectedSet.has(val) && selectedDates.length < MAX_SELECTED_DATES) {
                            onSetSelectedDates([...selectedDates, val]);
                          }
                          setViewMonth(getYearMonth(val));
                        }
                      }}
                      className="h-10 px-3 text-sm font-mono tabular-nums bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg text-[#141517] focus-visible:outline-2 focus-visible:outline-[#B45309]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const anchor = selectedDates[0] ?? addDaysIso(today, 1);
                        onSetSelectedDates([anchor]);
                      }}
                      className="h-10 px-3 text-xs font-medium rounded-lg border border-[#E2E2DF] bg-[#F7F7F5] text-[#141517] hover:bg-[#EFEFED] transition-colors whitespace-nowrap shrink-0"
                    >
                      Reset ke 1 Hari
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="h-10 flex items-center px-3 text-xs font-mono tabular-nums text-[#52545A]">
              <span className="text-[#141517] font-medium">
                {calendarDays}{' '}
                {nonLinearActive ? 'tanggal kustom' : 'hari'}
              </span>
              <span className="ml-1">dipilih · tarif harian standar</span>
            </div>
          </div>

          {isAdmin && !usingCloudCatalog && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={isSyncingCatalog}
                onClick={onSeedCloud}
                className="px-3.5 py-2 text-xs font-medium bg-[#B45309] text-white rounded-lg hover:bg-[#92400E] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {isSyncingCatalog ? 'Menyinkronkan Peralatan...' : 'Sinkronkan Katalog ke Cloud'}
              </button>
            </div>
          )}
        </div>

        {/* Non-Linear Custom Date Calendar Panel */}
        {pickerMode === 'custom' && (
          <div
            aria-label="Pemilih tanggal kustom non-berurutan"
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 pb-4 border-b border-[#EAEAE6]"
          >
            <div className="lg:col-span-7 bg-[#F7F7F5] border border-[#E2E2DF] rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-[#141517]">
                    {MONTH_LONG[viewMonth.month]} {viewMonth.year}
                  </h3>
                  <p className="text-xs text-[#52545A]">
                    Klik tanggal syuting tertentu untuk menambah atau menghapus. Hari jeda yang tidak dipilih tetap terbuka.
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Bulan sebelumnya"
                    disabled={!canGoPrevMonth}
                    onClick={() =>
                      setViewMonth((m) => shiftYearMonth(m.year, m.month, -1))
                    }
                    className="h-8 w-8 flex items-center justify-center rounded-lg border border-[#D8D8D4] bg-white text-[#141517] hover:bg-[#EFEFED] disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Bulan berikutnya"
                    onClick={() =>
                      setViewMonth((m) => shiftYearMonth(m.year, m.month, 1))
                    }
                    className="h-8 w-8 flex items-center justify-center rounded-lg border border-[#D8D8D4] bg-white text-[#141517] hover:bg-[#EFEFED]"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1.5 text-center">
                {WEEKDAY_HEADERS.map((wd) => (
                  <div
                    key={wd}
                    className="py-1 text-[11px] font-medium text-[#686A70]"
                  >
                    {wd}
                  </div>
                ))}

                {monthCells.map((cell, idx) => {
                  if (!cell) {
                    return <div key={`empty-${idx}`} className="h-9" />;
                  }
                  const isPast = cell.iso < today;
                  const isSelected = selectedSet.has(cell.iso);
                  const isToday = cell.iso === today;
                  const atMaxLimit =
                    !isSelected && selectedDates.length >= MAX_SELECTED_DATES;

                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      data-date={cell.iso}
                      aria-pressed={isSelected}
                      aria-label={`${cell.iso}${isSelected ? ', dipilih' : ''}`}
                      disabled={isPast || atMaxLimit}
                      onClick={() => onToggleDate(cell.iso)}
                      className={`h-9 rounded-lg border text-xs font-mono tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-[#B45309] ${
                        isPast
                          ? 'bg-[#F0F0EC] border-transparent text-[#9CA3AF] cursor-not-allowed'
                          : isSelected
                            ? 'bg-[#141517] border-[#141517] text-white font-semibold shadow-xs'
                            : isToday
                              ? 'bg-[#FFFBEB] border-[#B45309] text-[#92400E] font-medium hover:bg-[#FEF3C7]'
                              : 'bg-white border-[#E2E2DF] text-[#141517] hover:border-[#B45309] hover:bg-[#FFFBEB]/60'
                      }`}
                    >
                      {cell.day}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-5 bg-[#F7F7F5] border border-[#E2E2DF] rounded-xl p-4 flex flex-col justify-between gap-3">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-[#52545A]">
                    Tanggal Syuting Dipilih ({selectedDates.length}/{MAX_SELECTED_DATES})
                  </span>
                  <span className="text-xs font-mono tabular-nums text-[#141517] font-medium">
                    Tarif harian standar
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto pr-1">
                  {selectedDates.map((iso) => {
                    const weekday = WEEKDAY_SHORT[parseIsoDateUtc(iso).getUTCDay()];
                    const isOnlyDate = selectedDates.length <= 1;
                    return (
                      <button
                        key={iso}
                        type="button"
                        disabled={isOnlyDate}
                        onClick={() => onToggleDate(iso)}
                        title={
                          isOnlyDate
                            ? 'Minimal 1 tanggal syuting wajib dipilih'
                            : `Hapus ${iso}`
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#D8D8D4] bg-white text-xs font-mono tabular-nums text-[#141517] hover:border-[#B91C1C] hover:text-[#991B1B] disabled:opacity-75 disabled:hover:border-[#D8D8D4] disabled:hover:text-[#141517] transition-colors whitespace-nowrap shrink-0"
                      >
                        <span>
                          {weekday} · {formatShortDateLabel(iso)}
                        </span>
                        {!isOnlyDate && (
                          <X className="w-3 h-3 text-[#686A70]" aria-hidden="true" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-[#E2E2DF] text-[11px] text-[#52545A]">
                Tarif harian standar berlaku untuk seluruh{' '}
                <span className="font-mono font-medium text-[#141517]">
                  {selectedDates.length}
                </span>{' '}
                tanggal terpilih. Hari jeda yang tidak dipilih tetap terbuka dan tidak ditagih.
              </div>
            </div>
          </div>
        )}

        {/* Bottom row: Category tabs + Search + Available-only toggle */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Kategori peralatan"
            className="flex items-center gap-1 p-1 bg-[#F7F7F5] rounded-lg overflow-x-auto"
          >
            {categoryTabs.map((cat) => {
              const active = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onChangeCategory(cat.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#B45309] ${
                    active
                      ? 'bg-white text-[#141517] shadow-xs'
                      : 'text-[#52545A] hover:text-[#141517]'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 sm:w-64">
              <Search
                aria-hidden="true"
                className="w-4 h-4 text-[#686A70] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                type="search"
                aria-label="Cari peralatan sinema"
                placeholder="Cari model, SKU, mount..."
                value={searchQuery}
                onChange={(e) => onChangeSearch(e.target.value)}
                className="w-full h-10 pl-9 pr-3 text-sm bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg text-[#141517] placeholder:text-[#686A70] focus-visible:outline-2 focus-visible:outline-[#B45309]"
              />
            </div>

            <button
              type="button"
              aria-pressed={availableOnly}
              onClick={onToggleAvailableOnly}
              className={`h-10 px-3.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                availableOnly
                  ? 'bg-[#141517] text-white border-[#141517]'
                  : 'bg-white text-[#141517] border-[#D8D8D4] hover:bg-[#F7F7F5]'
              }`}
            >
              {availableOnly ? 'Hanya yang Tersedia' : 'Tersedia Saja'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
