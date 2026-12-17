import assert from 'node:assert/strict';
import test from 'node:test';
import { SEED_EQUIPMENT } from '../data/seedCatalog.ts';
import type { BookingRecord, EquipmentItem } from '../types/rental.ts';
import {
  buildDefaultChecklistItems,
  canEditBookingChecklist,
  getChecklistProgress,
  parseStoredPhaseChecklist,
  resolvePhaseChecklist,
  resolveStatusFromChecklist,
  sanitizePhaseChecklist,
} from './bookingChecklist.ts';

const SAMPLE_BOOKING: BookingRecord = {
  id: 'bk-chk-1',
  userId: 'user-1',
  productionTitle: 'Midnight Shoot Unit A',
  contactName: 'Aria Mahendra',
  contactEmail: 'aria@studio.id',
  pickupWindow: 'morning_0800',
  paymentMethod: 'bank_transfer',
  startDate: '2026-12-20',
  endDate: '2026-12-21',
  billableDays: 2,
  totalAmount: 19_000_000,
  itemsSummary: '1 set × ARRI Alexa Mini LF Package',
  lineItems: [
    {
      equipmentId: 'arri-alexa-mini-lf',
      title: 'ARRI Alexa Mini LF Package',
      quantity: 1,
      dailyRate: 9_500_000,
      unitType: 'set',
    },
  ],
  status: 'confirmed',
};

test('pickup and return checklists generate separate phase-specific items and expand linked package sets', () => {
  const cameraBody = SEED_EQUIPMENT[0];
  const lensKit = SEED_EQUIPMENT[1];
  const linkedPackage: EquipmentItem = {
    id: 'bundle-director-kit',
    title: 'Director A-Cam Bundle',
    brand: 'Koru Rental',
    category: 'cameras',
    sku: 'BND-01',
    dailyRate: 12_000_000,
    totalUnits: 1,
    summary: 'Linked camera + prime bundle',
    specsSummary: 'Alexa + Primes',
    mountOrOutput: 'LPL',
    imageKey: 'arri-alexa-mini-lf',
    unitType: 'set',
    bundleItems: [
      { equipmentId: cameraBody.id, quantity: 1 },
      { equipmentId: lensKit.id, quantity: 2 },
    ],
    isActive: true,
  };

  const bundleBooking: BookingRecord = {
    ...SAMPLE_BOOKING,
    lineItems: [
      {
        equipmentId: linkedPackage.id,
        title: linkedPackage.title,
        quantity: 1,
        dailyRate: linkedPackage.dailyRate,
        unitType: 'set',
      },
    ],
  };

  const pickupItems = buildDefaultChecklistItems(bundleBooking, 'pickup', [
    cameraBody,
    lensKit,
    linkedPackage,
  ]);
  const returnItems = buildDefaultChecklistItems(bundleBooking, 'return', [
    cameraBody,
    lensKit,
    linkedPackage,
  ]);

  assert.ok(pickupItems.some((i) => i.key === `gear:${linkedPackage.id}:${cameraBody.id}`));
  assert.ok(
    pickupItems.some(
      (i) =>
        i.key === `gear:${linkedPackage.id}:${lensKit.id}` &&
        i.label.startsWith('2 '),
    ),
  );
  assert.ok(pickupItems.some((i) => i.key === 'check:pickup_power_qc'));
  assert.ok(pickupItems.some((i) => i.key === 'check:pickup_coi_id'));
  assert.equal(
    pickupItems.some((i) => i.key.startsWith('check:return_')),
    false,
  );

  assert.ok(returnItems.some((i) => i.key === 'check:return_optics_sensor'));
  assert.ok(returnItems.some((i) => i.key === 'check:return_cables_cases'));
  assert.equal(
    returnItems.some((i) => i.key.startsWith('check:pickup_')),
    false,
  );
});

test('pickup and return checklists persist and resolve independently without cross-contamination', () => {
  const pickupDefaults = buildDefaultChecklistItems(SAMPLE_BOOKING, 'pickup', SEED_EQUIPMENT);
  const bookingWithPickupOnly: BookingRecord = {
    ...SAMPLE_BOOKING,
    pickupChecklist: sanitizePhaseChecklist({
      items: pickupDefaults.map((item) => ({ ...item, checked: true, note: 'Verified' })),
      notes: 'All cases sealed at bay 2.',
      completedAtIso: '2026-12-20T01:05:00.000Z',
      updatedBy: 'Aria Mahendra',
    }),
  };

  const resolvedPickup = resolvePhaseChecklist(bookingWithPickupOnly, 'pickup', SEED_EQUIPMENT);
  const resolvedReturn = resolvePhaseChecklist(bookingWithPickupOnly, 'return', SEED_EQUIPMENT);

  assert.equal(getChecklistProgress(resolvedPickup).allChecked, true);
  assert.equal(resolvedPickup.notes, 'All cases sealed at bay 2.');
  assert.equal(getChecklistProgress(resolvedReturn).checkedCount, 0);
  assert.equal(resolvedReturn.notes, undefined);
});

test('parseStoredPhaseChecklist bounds oversized fields and ignores malformed inputs', () => {
  assert.equal(parseStoredPhaseChecklist(null), undefined);
  assert.equal(parseStoredPhaseChecklist({ items: [] }), undefined);

  const parsed = parseStoredPhaseChecklist({
    items: [
      {
        key: 'gear:arri-alexa-mini-lf',
        label: '1 set × ARRI Alexa Mini LF Package',
        checked: true,
        note: 'x'.repeat(300),
      },
    ],
    notes: 'n'.repeat(600),
  });

  assert.ok(parsed);
  assert.equal(parsed.items[0].note?.length, 160);
  assert.equal(parsed.notes?.length, 400);
});

test('canEditBookingChecklist permits only verified house admins', () => {
  assert.equal(canEditBookingChecklist(false), false);
  assert.equal(canEditBookingChecklist(true), true);
});

test('optional item components generate multiplied checklist items for pickup and return', () => {
  const camWithParts: EquipmentItem = {
    ...SEED_EQUIPMENT[0],
    id: 'sony-fx3-custom',
    title: 'Sony FX3 Kit',
    components: [
      { label: 'Baterai NP-FZ100', quantity: 3 },
      { label: 'Dual Charger', quantity: 1 },
    ],
  };

  const bookingWithQty2: BookingRecord = {
    ...SAMPLE_BOOKING,
    lineItems: [
      {
        equipmentId: camWithParts.id,
        title: camWithParts.title,
        quantity: 2,
        dailyRate: 1_200_000,
        unitType: 'set',
      },
    ],
  };

  const pickup = buildDefaultChecklistItems(bookingWithQty2, 'pickup', [camWithParts]);
  const ret = buildDefaultChecklistItems(bookingWithQty2, 'return', [camWithParts]);

  const batPickup = pickup.find((i) => i.key.startsWith(`comp:${camWithParts.id}:0:`));
  const chargerPickup = pickup.find((i) => i.key.startsWith(`comp:${camWithParts.id}:1:`));
  const batReturn = ret.find((i) => i.key.startsWith(`comp:${camWithParts.id}:0:`));

  assert.ok(batPickup);
  assert.equal(batPickup.label, '6× Baterai NP-FZ100 (Sony FX3 Kit)');
  assert.ok(chargerPickup);
  assert.equal(chargerPickup.label, '2× Dual Charger (Sony FX3 Kit)');
  assert.ok(batReturn);
  assert.equal(batReturn.label, '6× Baterai NP-FZ100 (Sony FX3 Kit)');
});

test('resolveStatusFromChecklist transitions confirmed->checked_out on full pickup checklist and checked_out/confirmed->returned on full return checklist', () => {
  const pickupItems = buildDefaultChecklistItems(SAMPLE_BOOKING, 'pickup', SEED_EQUIPMENT);
  const partialPickup = sanitizePhaseChecklist({
    items: pickupItems.map((item, idx) => ({ ...item, checked: idx === 0 })),
  });
  const completePickup = sanitizePhaseChecklist({
    items: pickupItems.map((item) => ({ ...item, checked: true })),
  });

  assert.equal(resolveStatusFromChecklist('confirmed', 'pickup', partialPickup), 'confirmed');
  assert.equal(resolveStatusFromChecklist('confirmed', 'pickup', completePickup), 'checked_out');
  assert.equal(resolveStatusFromChecklist('returned', 'pickup', completePickup), 'returned');
  assert.equal(resolveStatusFromChecklist('cancelled', 'pickup', completePickup), 'cancelled');

  const returnItems = buildDefaultChecklistItems(SAMPLE_BOOKING, 'return', SEED_EQUIPMENT);
  const partialReturn = sanitizePhaseChecklist({
    items: returnItems.map((item, idx) => ({ ...item, checked: idx === 0 })),
  });
  const completeReturn = sanitizePhaseChecklist({
    items: returnItems.map((item) => ({ ...item, checked: true })),
  });

  assert.equal(resolveStatusFromChecklist('checked_out', 'return', partialReturn), 'checked_out');
  assert.equal(resolveStatusFromChecklist('checked_out', 'return', completeReturn), 'returned');
  assert.equal(resolveStatusFromChecklist('confirmed', 'return', completeReturn), 'returned');
  assert.equal(resolveStatusFromChecklist('cancelled', 'return', completeReturn), 'cancelled');
});


