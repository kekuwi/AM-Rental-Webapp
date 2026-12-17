import { Eye, EyeOff } from 'lucide-react';
import type { ComputedAvailability, EquipmentItem } from '../types/rental';
import { formatRupiah, isLinkedPackageSet } from '../utils/availability';
import { getStockUnitLabel, normalizeEquipmentUnitType } from '../utils/catalogEditor';
import { EquipmentArtwork } from './EquipmentArtwork';

interface EquipmentCardProps {
  equipment: EquipmentItem;
  allEquipment?: EquipmentItem[];
  categoryLabel?: string;
  availability: ComputedAvailability;
  isAdmin?: boolean;
  isRentable?: boolean;
  onToggleActive?: (equipment: EquipmentItem) => void;
  onInspect: (equipment: EquipmentItem) => void;
  onAdd: (equipmentId: string) => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  cameras: 'Kamera',
  lenses: 'Lensa',
  lighting: 'Pencahayaan',
  grip: 'Grip & Fokus',
  audio: 'Audio',
};

export function EquipmentCard({
  equipment,
  allEquipment = [],
  categoryLabel,
  availability,
  isAdmin = false,
  isRentable,
  onToggleActive,
  onInspect,
  onAdd,
}: EquipmentCardProps) {
  const { availableUnits, totalUnits, cartUnits, status } = availability;
  const unitType = normalizeEquipmentUnitType(equipment.unitType);
  const stockUnit = getStockUnitLabel(unitType);
  const linkedSet = isLinkedPackageSet(equipment);
  const eqMap = new Map(allEquipment.map((item) => [item.id, item]));
  const includedSummary = linkedSet
    ? equipment.bundleItems!
        .map((c) => `${c.quantity}× ${eqMap.get(c.equipmentId)?.title ?? c.equipmentId}`)
        .join(' · ')
    : '';

  const isDeactivated = equipment.isActive === false;
  const canRent = isRentable ?? !isDeactivated;
  const isPausedByComponent = !isDeactivated && !canRent;
  const heldAllInKit = canRent && availableUnits === 0 && cartUnits > 0;
  const resolvedCategoryLabel =
    categoryLabel ?? CATEGORY_LABELS[equipment.category] ?? equipment.category;

  const statusText = isDeactivated
    ? 'Nonaktif · Disembunyikan dari Penyewa'
    : isPausedByComponent
      ? 'Dijeda · Komponen Tertaut Nonaktif'
      : heldAllInKit
        ? `Ditahan di Kit Anda · ${cartUnits} ${stockUnit} dipilih`
        : status === 'available'
          ? `Tersedia · ${availableUnits} dari ${totalUnits} ${stockUnit} siap`
          : status === 'low_stock'
            ? `Stok Menipis · ${availableUnits} dari ${totalUnits} ${stockUnit} tersisa`
            : 'Penuh Dipesan untuk Tanggal Ini';

  const statusColorClass = !canRent
    ? 'text-[#991B1B]'
    : heldAllInKit
      ? 'text-[#B45309]'
      : status === 'available'
        ? 'text-[#047857]'
        : status === 'low_stock'
          ? 'text-[#B45309]'
          : 'text-[#B91C1C]';

  return (
    <article
      data-testid={`equipment-card-${equipment.id}`}
      className={`group bg-white border rounded-xl overflow-hidden flex flex-col transition-transform duration-200 hover:-translate-y-0.5 ${
        isDeactivated
          ? 'border-[#FECACA] bg-[#FAFAF8] opacity-85'
          : 'border-[#E2E2DF] hover:border-[#C8C8C4]'
      }`}
    >
      {/* 4:3 Media Area */}
      <button
        type="button"
        onClick={() => onInspect(equipment)}
        aria-label={`Lihat jadwal dan spesifikasi ${equipment.title}`}
        className="w-full aspect-[4/3] bg-[#EFEFED] overflow-hidden text-left focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#B45309]"
      >
        <EquipmentArtwork
          imageKey={equipment.imageKey}
          title={equipment.title}
          sku={equipment.sku}
        />
      </button>

      {/* Card Body */}
      <div className="p-5 flex-1 flex flex-col justify-between gap-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs text-[#686A70]">
            <span className="truncate">
              {equipment.brand} · {resolvedCategoryLabel} ·{' '}
              <span className="font-mono">{equipment.sku}</span>
              {linkedSet ? (
                <span className="font-mono text-[#B45309]"> · Paket Set</span>
              ) : null}
            </span>
            {isAdmin && onToggleActive && (
              <button
                type="button"
                onClick={() => onToggleActive(equipment)}
                aria-label={
                  isDeactivated
                    ? `Aktifkan ${equipment.title}`
                    : `Nonaktifkan ${equipment.title}`
                }
                className={`px-2 py-0.5 text-[11px] font-medium border rounded inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                  isDeactivated
                    ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46] hover:bg-[#D1FAE5]'
                    : 'border-[#D8D8D4] bg-[#F7F7F5] text-[#52545A] hover:bg-[#FEF2F2] hover:text-[#991B1B] hover:border-[#FECACA]'
                }`}
              >
                {isDeactivated ? (
                  <>
                    <Eye className="w-3 h-3" aria-hidden="true" />
                    Aktifkan
                  </>
                ) : (
                  <>
                    <EyeOff className="w-3 h-3" aria-hidden="true" />
                    Nonaktifkan
                  </>
                )}
              </button>
            )}
          </div>

          <h3 className="font-display text-base font-semibold leading-snug text-[#141517]">
            <button
              type="button"
              onClick={() => onInspect(equipment)}
              className="text-left hover:text-[#B45309] transition-colors focus-visible:outline-2 focus-visible:outline-[#B45309]"
            >
              {equipment.title}
            </button>
          </h3>



          <p className={`text-xs font-medium tabular-nums ${statusColorClass}`}>
            {statusText}
            {!heldAllInKit && canRent && cartUnits > 0 ? ` (${cartUnits} ${stockUnit} di kit)` : ''}
          </p>
        </div>

        <div className="pt-3 border-t border-[#EAEAE6] flex flex-wrap items-center justify-between gap-2">
          <div className="whitespace-nowrap">
            <span className="text-sm sm:text-[15px] font-mono font-semibold tabular-nums text-[#141517]">
              {formatRupiah(equipment.dailyRate)}
            </span>
            <span className="text-xs text-[#686A70]"> / {unitType === 'day' ? 'hari' : unitType}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onInspect(equipment)}
              aria-label={`Jadwal untuk ${equipment.title}`}
              className="px-3 py-2 text-xs font-medium text-[#141517] bg-[#F7F7F5] border border-[#D8D8D4] rounded-lg hover:bg-[#EFEFED] transition-colors whitespace-nowrap shrink-0"
            >
              Jadwal
            </button>
            <button
              type="button"
              disabled={!canRent || availableUnits <= 0}
              onClick={() => onAdd(equipment.id)}
              aria-label={`Tambah ${equipment.title} ke kit`}
              className="px-3.5 py-2 text-xs font-medium text-white bg-[#141517] rounded-lg hover:bg-[#B45309] disabled:bg-[#D8D8D4] disabled:text-[#686A70] disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
            >
              {isDeactivated
                ? 'Nonaktif'
                : isPausedByComponent
                  ? 'Dijeda'
                  : availableUnits <= 0
                    ? 'Habis'
                    : 'Tambah ke Kit'}
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
