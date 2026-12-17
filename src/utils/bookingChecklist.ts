import type {
  BookingChecklistItemState,
  BookingChecklistPhase,
  BookingPhaseChecklist,
  BookingRecord,
  BookingStatus,
  EquipmentItem,
} from '../types/rental.ts';
import { isLinkedPackageSet } from './availability.ts';
import { getStockUnitLabel, normalizeEquipmentUnitType } from './catalogEditor.ts';

export const MAX_CHECKLIST_ITEMS = 50;
const MAX_KEY_LEN = 120;
const MAX_LABEL_LEN = 160;
const MAX_ITEM_NOTE_LEN = 160;
const MAX_PHASE_NOTES_LEN = 400;
const MAX_UPDATED_BY_LEN = 120;
const MAX_ISO_LEN = 40;

function slugifyComponentKey(label: string): string {
  const slug = label
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return slug || 'part';
}

const PICKUP_PROTOCOL_CHECKS: Array<{ key: string; label: string }> = [
  {
    key: 'check:pickup_power_qc',
    label: 'Uji fungsi QC bersama beres (baterai, sensor, mount & kelengkapan dicek)',
  },
  {
    key: 'check:pickup_coi_id',
    label: 'KTP asli PIC/kurir yang masih berlaku sudah dititipkan sebagai jaminan',
  },
];

const RETURN_PROTOCOL_CHECKS: Array<{ key: string; label: string }> = [
  {
    key: 'check:return_optics_sensor',
    label: 'QC pengembalian aman (fungsi normal, optik/bodi bersih, tanpa kerusakan)',
  },
  {
    key: 'check:return_cables_cases',
    label: 'Semua komponen, kabel, baterai, hardcase lengkap & KTP jaminan dikembalikan',
  },
];

export function buildDefaultChecklistItems(
  booking: Pick<BookingRecord, 'lineItems'>,
  phase: BookingChecklistPhase,
  equipmentList: EquipmentItem[] = [],
): BookingChecklistItemState[] {
  const eqById = new Map(equipmentList.map((eq) => [eq.id, eq]));
  const items: BookingChecklistItemState[] = [];
  const seenKeys = new Set<string>();

  const pushItem = (rawKey: string, rawLabel: string) => {
    if (items.length >= MAX_CHECKLIST_ITEMS) return;
    const key = rawKey.trim().slice(0, MAX_KEY_LEN);
    const label = rawLabel.trim().slice(0, MAX_LABEL_LEN);
    if (!key || !label || seenKeys.has(key)) return;
    seenKeys.add(key);
    items.push({ key, label, checked: false });
  };

  for (const li of booking.lineItems) {
    const eq = eqById.get(li.equipmentId);
    if (eq && isLinkedPackageSet(eq) && eq.bundleItems) {
      for (const comp of eq.bundleItems) {
        const compEq = eqById.get(comp.equipmentId);
        const totalQty = Math.max(1, li.quantity * comp.quantity);
        if (compEq) {
          const compUnit = getStockUnitLabel(normalizeEquipmentUnitType(compEq.unitType));
          pushItem(
            `gear:${li.equipmentId}:${comp.equipmentId}`,
            `${totalQty} ${compUnit} × ${compEq.title} (${li.title})`,
          );
          if (Array.isArray(compEq.components) && compEq.components.length > 0) {
            compEq.components.forEach((subComp, idx) => {
              const subTotal = Math.max(1, totalQty * subComp.quantity);
              pushItem(
                `comp:${li.equipmentId}:${compEq.id}:${idx}:${slugifyComponentKey(subComp.label)}`,
                `${subTotal}× ${subComp.label} (${compEq.title})`,
              );
            });
          }
        } else {
          pushItem(
            `gear:${li.equipmentId}:${comp.equipmentId}`,
            `${totalQty} × ${comp.equipmentId} (${li.title})`,
          );
        }
      }
      if (Array.isArray(eq.components) && eq.components.length > 0) {
        eq.components.forEach((itemComp, idx) => {
          const compQty = Math.max(1, li.quantity * itemComp.quantity);
          pushItem(
            `comp:${li.equipmentId}:self:${idx}:${slugifyComponentKey(itemComp.label)}`,
            `${compQty}× ${itemComp.label} (${li.title})`,
          );
        });
      }
      continue;
    }

    const stockUnit = getStockUnitLabel(normalizeEquipmentUnitType(li.unitType ?? eq?.unitType));
    pushItem(
      `gear:${li.equipmentId}`,
      `${Math.max(1, li.quantity)} ${stockUnit} × ${li.title}`,
    );

    if (eq && Array.isArray(eq.components) && eq.components.length > 0) {
      eq.components.forEach((itemComp, idx) => {
        const compQty = Math.max(1, li.quantity * itemComp.quantity);
        pushItem(
          `comp:${li.equipmentId}:${idx}:${slugifyComponentKey(itemComp.label)}`,
          `${compQty}× ${itemComp.label} (${li.title})`,
        );
      });
    }
  }

  const protocolChecks =
    phase === 'pickup' ? PICKUP_PROTOCOL_CHECKS : RETURN_PROTOCOL_CHECKS;
  for (const check of protocolChecks) {
    pushItem(check.key, check.label);
  }

  if (items.length === 0) {
    pushItem(
      phase === 'pickup' ? 'check:pickup_general' : 'check:return_general',
      phase === 'pickup'
        ? 'Kit peralatan diverifikasi saat keluar dari prep bay'
        : 'Kit peralatan diverifikasi saat pengembalian',
    );
  }

  return items;
}

export function resolvePhaseChecklist(
  booking: Pick<BookingRecord, 'lineItems' | 'pickupChecklist' | 'returnChecklist'>,
  phase: BookingChecklistPhase,
  equipmentList: EquipmentItem[] = [],
): BookingPhaseChecklist {
  const saved = phase === 'pickup' ? booking.pickupChecklist : booking.returnChecklist;
  const defaults = buildDefaultChecklistItems(booking, phase, equipmentList);

  if (!saved || !Array.isArray(saved.items) || saved.items.length === 0) {
    return { items: defaults };
  }

  const savedByKey = new Map<string, BookingChecklistItemState>();
  for (const entry of saved.items) {
    if (entry && typeof entry.key === 'string') {
      savedByKey.set(entry.key, entry);
    }
  }

  const mergedItems: BookingChecklistItemState[] = defaults.map((def) => {
    const match = savedByKey.get(def.key);
    if (!match) return def;
    return {
      key: def.key,
      label: def.label,
      checked: Boolean(match.checked),
      ...(typeof match.note === 'string' && match.note.trim()
        ? { note: match.note.trim().slice(0, MAX_ITEM_NOTE_LEN) }
        : {}),
    };
  });

  // Preserve any extra saved items not in defaults up to MAX_CHECKLIST_ITEMS
  for (const entry of saved.items) {
    if (mergedItems.length >= MAX_CHECKLIST_ITEMS) break;
    if (
      entry &&
      typeof entry.key === 'string' &&
      typeof entry.label === 'string' &&
      !mergedItems.some((m) => m.key === entry.key)
    ) {
      mergedItems.push({
        key: entry.key.trim().slice(0, MAX_KEY_LEN),
        label: entry.label.trim().slice(0, MAX_LABEL_LEN),
        checked: Boolean(entry.checked),
        ...(typeof entry.note === 'string' && entry.note.trim()
          ? { note: entry.note.trim().slice(0, MAX_ITEM_NOTE_LEN) }
          : {}),
      });
    }
  }

  return sanitizePhaseChecklist({
    items: mergedItems,
    notes: saved.notes,
    completedAtIso: saved.completedAtIso,
    updatedBy: saved.updatedBy,
  });
}

export function sanitizePhaseChecklist(
  checklist: BookingPhaseChecklist,
): BookingPhaseChecklist {
  const cleanItems: BookingChecklistItemState[] = checklist.items
    .slice(0, MAX_CHECKLIST_ITEMS)
    .filter((entry) => entry && typeof entry.key === 'string' && typeof entry.label === 'string')
    .map((entry) => {
      const note = typeof entry.note === 'string' ? entry.note.trim().slice(0, MAX_ITEM_NOTE_LEN) : '';
      return {
        key: entry.key.trim().slice(0, MAX_KEY_LEN) || 'item',
        label: entry.label.trim().slice(0, MAX_LABEL_LEN) || 'Item daftar periksa',
        checked: Boolean(entry.checked),
        ...(note ? { note } : {}),
      };
    });

  const safeItems =
    cleanItems.length > 0
      ? cleanItems
      : [{ key: 'check:general', label: 'Peralatan terverifikasi', checked: false }];

  const notes =
    typeof checklist.notes === 'string'
      ? checklist.notes.trim().slice(0, MAX_PHASE_NOTES_LEN)
      : '';
  const completedAtIso =
    typeof checklist.completedAtIso === 'string'
      ? checklist.completedAtIso.trim().slice(0, MAX_ISO_LEN)
      : '';
  const updatedBy =
    typeof checklist.updatedBy === 'string'
      ? checklist.updatedBy.trim().slice(0, MAX_UPDATED_BY_LEN)
      : '';

  return {
    items: safeItems,
    ...(notes ? { notes } : {}),
    ...(completedAtIso ? { completedAtIso } : {}),
    ...(updatedBy ? { updatedBy } : {}),
  };
}

export function parseStoredPhaseChecklist(raw: unknown): BookingPhaseChecklist | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  if (!Array.isArray(rec.items) || rec.items.length === 0) return undefined;

  const items: BookingChecklistItemState[] = [];
  for (const entry of rec.items.slice(0, MAX_CHECKLIST_ITEMS)) {
    if (!entry || typeof entry !== 'object') continue;
    const itemRec = entry as Record<string, unknown>;
    if (typeof itemRec.key !== 'string' || typeof itemRec.label !== 'string') continue;
    const note =
      typeof itemRec.note === 'string'
        ? itemRec.note.trim().slice(0, MAX_ITEM_NOTE_LEN)
        : '';
    items.push({
      key: itemRec.key.trim().slice(0, MAX_KEY_LEN),
      label: itemRec.label.trim().slice(0, MAX_LABEL_LEN),
      checked: Boolean(itemRec.checked),
      ...(note ? { note } : {}),
    });
  }

  if (items.length === 0) return undefined;

  return sanitizePhaseChecklist({
    items,
    notes: typeof rec.notes === 'string' ? rec.notes : undefined,
    completedAtIso: typeof rec.completedAtIso === 'string' ? rec.completedAtIso : undefined,
    updatedBy: typeof rec.updatedBy === 'string' ? rec.updatedBy : undefined,
  });
}

export function getChecklistProgress(checklist: BookingPhaseChecklist): {
  checkedCount: number;
  totalCount: number;
  allChecked: boolean;
} {
  const totalCount = checklist.items.length;
  const checkedCount = checklist.items.filter((i) => i.checked).length;
  return {
    checkedCount,
    totalCount,
    allChecked: totalCount > 0 && checkedCount === totalCount,
  };
}

export function canEditBookingChecklist(isAdmin: boolean): boolean {
  return Boolean(isAdmin);
}

export function resolveStatusFromChecklist(
  currentStatus: BookingStatus,
  phase: BookingChecklistPhase,
  checklist: BookingPhaseChecklist,
): BookingStatus {
  if (currentStatus === 'cancelled') {
    return 'cancelled';
  }
  const { allChecked } = getChecklistProgress(checklist);
  if (!allChecked) {
    return currentStatus;
  }
  if (phase === 'pickup' && currentStatus === 'confirmed') {
    return 'checked_out';
  }
  if (
    phase === 'return' &&
    (currentStatus === 'confirmed' || currentStatus === 'checked_out')
  ) {
    return 'returned';
  }
  return currentStatus;
}

