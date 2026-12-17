import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysIso,
  blockCoversDate,
  BOOKING_HOLD_DURATION_MS,
  calculateBillableDays,
  calculateKitPricing,
  calculateKitPricingForDates,
  clampScheduleStartDate,
  computeCatalogAvailabilityMap,
  computeDailyTimeline,
  computeEquipmentAvailability,
  computeEquipmentAvailabilityForDates,
  datesOverlap,
  expandKitItemsToComponentDemands,
  formatCountdownMmSs,
  formatPaymentMethodLabel,
  formatRupiah,
  formatSelectedDatesLabel,
  getCartComponentDemandMap,
  getDaysBetweenInclusive,
  getEffectiveTotalUnits,
  getPeakBookedUnits,
  getPeakBookedUnitsForDates,
  getRemainingHoldMs,
  isBlockActiveAt,
  isContiguousDates,
  isHoldExpired,
  isLinkedPackageSet,
  isValidPaymentMethod,
  normalizeSelectedDates,
  PAYMENT_METHODS,
  shiftScheduleStartDate,
  validateReservationForm,
} from './availability';
import type { AvailabilityBlock, EquipmentItem } from '../types/rental';

const sampleCamera: EquipmentItem = {
  id: 'arri-alexa-35',
  title: 'ARRI ALEXA 35 Production Set',
  brand: 'ARRI',
  category: 'cameras',
  sku: 'CAM-AX35',
  dailyRate: 1450,
  totalUnits: 3,
  summary: 'Super 35 4.6K digital cinema camera with 17 stops of dynamic range.',
  specsSummary: '4.6K Open Gate · 120 fps · PL Mount',
  mountOrOutput: 'LPL / PL Mount',
  imageKey: 'camera',
  isActive: true,
};

test('inclusive day counting and date addition', () => {
  assert.equal(addDaysIso('2026-12-08', 3), '2026-12-11');
  assert.equal(getDaysBetweenInclusive('2026-12-08', '2026-12-08'), 1);
  assert.equal(getDaysBetweenInclusive('2026-12-08', '2026-12-11'), 4);
  assert.equal(getDaysBetweenInclusive('2026-12-11', '2026-12-08'), 0);
});

test('standard daily cinema rental billing counts every shoot day 1:1', () => {
  assert.equal(calculateBillableDays(1), 1);
  assert.equal(calculateBillableDays(2), 2);
  assert.equal(calculateBillableDays(3), 3);
  assert.equal(calculateBillableDays(4), 4);
  assert.equal(calculateBillableDays(5), 5);
  assert.equal(calculateBillableDays(6), 6);
  assert.equal(calculateBillableDays(7), 7);
  assert.equal(calculateBillableDays(9), 9);

  const pricing = calculateKitPricing([{ dailyRate: 10_000_000, quantity: 2 }], '2026-12-08', '2026-12-10');
  assert.equal(pricing.calendarDays, 3);
  assert.equal(pricing.billableDays, 3);
  assert.equal(pricing.standardTotal, 60_000_000);
  assert.equal(pricing.finalTotal, 60_000_000);
  assert.equal(pricing.weeklySavings, 0);
});

test('date overlap detection handles boundary equality', () => {
  assert.equal(datesOverlap('2026-12-08', '2026-12-10', '2026-12-10', '2026-12-12'), true);
  assert.equal(datesOverlap('2026-12-08', '2026-12-10', '2026-12-11', '2026-12-13'), false);
});

test('peak concurrent availability accounts for overlapping and cancelled blocks', () => {
  const blocks: AvailabilityBlock[] = [
    {
      id: 'b1',
      bookingId: 'bk1',
      equipmentId: 'arri-alexa-35',
      ownerId: 'u1',
      startDate: '2026-12-08',
      endDate: '2026-12-10',
      quantity: 1,
      status: 'confirmed',
    },
    {
      id: 'b2',
      bookingId: 'bk2',
      equipmentId: 'arri-alexa-35',
      ownerId: 'u2',
      startDate: '2026-12-10',
      endDate: '2026-12-12',
      quantity: 2,
      status: 'checked_out',
    },
    {
      id: 'b3',
      bookingId: 'bk3',
      equipmentId: 'arri-alexa-35',
      ownerId: 'u3',
      startDate: '2026-12-08',
      endDate: '2026-12-12',
      quantity: 2,
      status: 'cancelled',
    },
  ];

  // On 2026-12-10 both b1 (1) and b2 (2) overlap -> peak 3 booked
  assert.equal(getPeakBookedUnits('arri-alexa-35', blocks, '2026-12-08', '2026-12-12'), 3);

  const availFullOverlap = computeEquipmentAvailability(
    sampleCamera,
    blocks,
    '2026-12-08',
    '2026-12-12',
    0,
  );
  assert.equal(availFullOverlap.availableUnits, 0);
  assert.equal(availFullOverlap.status, 'booked_out');

  // Outside overlap (Dec 13-14) all 3 units are available
  const availOpen = computeEquipmentAvailability(
    sampleCamera,
    blocks,
    '2026-12-13',
    '2026-12-14',
    1,
  );
  assert.equal(availOpen.bookedUnits, 0);
  assert.equal(availOpen.cartUnits, 1);
  assert.equal(availOpen.availableUnits, 2);
  assert.equal(availOpen.maxAddable, 3);
  assert.equal(availOpen.status, 'available');
});

test('daily timeline produces accurate per-day slot counts', () => {
  const blocks: AvailabilityBlock[] = [
    {
      id: 'b1',
      bookingId: 'bk1',
      equipmentId: 'arri-alexa-35',
      ownerId: 'u1',
      startDate: '2026-12-09',
      endDate: '2026-12-10',
      quantity: 2,
      status: 'confirmed',
    },
  ];

  const timeline = computeDailyTimeline(sampleCamera, blocks, '2026-12-08', 4);
  assert.equal(timeline.length, 4);
  assert.equal(timeline[0].availableUnits, 3);
  assert.equal(timeline[1].availableUnits, 1);
  assert.equal(timeline[1].status, 'low_stock');
  assert.equal(timeline[2].availableUnits, 1);
  assert.equal(timeline[3].availableUnits, 3);
});

test('reservation form validation rejects invalid payloads and enforces phone, delivery hour, and return pickup', () => {
  const invalid = validateReservationForm({
    productionTitle: '',
    contactName: 'A',
    contactEmail: 'not-an-email',
    contactPhone: '123',
    startDate: '2026-12-12',
    endDate: '2026-12-10',
    itemsCount: 0,
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.productionTitle);
  assert.ok(invalid.errors.contactName);
  assert.ok(invalid.errors.contactEmail);
  assert.ok(invalid.errors.contactPhone);
  assert.ok(invalid.errors.dates);
  assert.ok(invalid.errors.items);

  const valid = validateReservationForm({
    productionTitle: 'Autumn Feature Unit B',
    contactName: 'Elena Vance',
    contactEmail: 'elena@production.film',
    contactPhone: '0812-3456-7890',
    startDate: '2026-12-10',
    endDate: '2026-12-12',
    itemsCount: 2,
    fulfillmentMethod: 'pickup',
    returnMethod: 'drop_off',
  });
  assert.equal(valid.valid, true);

  const badReturnHour = validateReservationForm({
    productionTitle: 'Autumn Feature Unit B',
    contactName: 'Elena Vance',
    contactEmail: 'elena@production.film',
    contactPhone: '0812-3456-7890',
    startDate: '2026-12-10',
    endDate: '2026-12-12',
    itemsCount: 2,
    fulfillmentMethod: 'pickup',
    returnMethod: 'pickup',
    returnWindow: '03:00',
    returnAddress: 'SCBD Lot 14',
    returnLat: -6.2255,
    returnLng: 106.8095,
  });
  assert.equal(badReturnHour.valid, false);
  assert.ok(badReturnHour.errors.returnWindow);

  const missingDropPointAndHour = validateReservationForm({
    productionTitle: 'Location Shoot C',
    contactName: 'Raka Pratama',
    contactEmail: 'raka@film.id',
    contactPhone: '+62 812 9988 7766',
    startDate: '2026-12-10',
    endDate: '2026-12-11',
    itemsCount: 1,
    fulfillmentMethod: 'delivery',
    deliveryWindow: '23:00',
  });
  assert.equal(missingDropPointAndHour.valid, false);
  assert.ok(missingDropPointAndHour.errors.deliveryWindow);
  assert.ok(missingDropPointAndHour.errors.delivery);

  const farDropPoint = validateReservationForm({
    productionTitle: 'Location Shoot C',
    contactName: 'Raka Pratama',
    contactEmail: 'raka@film.id',
    contactPhone: '081299887766',
    startDate: '2026-12-10',
    endDate: '2026-12-11',
    itemsCount: 1,
    fulfillmentMethod: 'delivery',
    deliveryWindow: '05:00',
    deliveryAddress: 'Bandung Studio',
    deliveryLat: -6.9175,
    deliveryLng: 107.6191,
    deliveryDistanceKm: 155,
  });
  assert.equal(farDropPoint.valid, false);
  assert.ok(farDropPoint.errors.delivery);

  const missingReturnLocation = validateReservationForm({
    productionTitle: 'Location Shoot C',
    contactName: 'Raka Pratama',
    contactEmail: 'raka@film.id',
    contactPhone: '081299887766',
    startDate: '2026-12-10',
    endDate: '2026-12-11',
    itemsCount: 1,
    fulfillmentMethod: 'pickup',
    returnMethod: 'pickup',
  });
  assert.equal(missingReturnLocation.valid, false);
  assert.ok(missingReturnLocation.errors.returnLocation);

  const earlyReturnHour = validateReservationForm({
    productionTitle: 'Autumn Feature Unit B',
    contactName: 'Elena Vance',
    contactEmail: 'elena@production.film',
    contactPhone: '0812-3456-7890',
    startDate: '2026-12-10',
    endDate: '2026-12-12',
    itemsCount: 2,
    fulfillmentMethod: 'pickup',
    returnMethod: 'pickup',
    returnWindow: '05:00',
    returnAddress: 'SCBD Lot 14',
    returnLat: -6.2255,
    returnLng: 106.8095,
  });
  assert.equal(earlyReturnHour.valid, false);
  assert.ok(earlyReturnHour.errors.returnWindow);

  const validDeliveryAndReturnPickup = validateReservationForm({
    productionTitle: 'Location Shoot C',
    contactName: 'Raka Pratama',
    contactEmail: 'raka@film.id',
    contactPhone: '0812-9988-7766',
    startDate: '2026-12-10',
    endDate: '2026-12-11',
    itemsCount: 1,
    fulfillmentMethod: 'delivery',
    deliveryWindow: '21:00',
    deliveryAddress: 'SCBD Lot 14, Jakarta Selatan',
    deliveryLat: -6.2255,
    deliveryLng: 106.8095,
    deliveryDistanceKm: 19.2,
    deliveryNotes: 'Loading dock timur',
    returnMethod: 'pickup',
    returnWindow: '00:00',
    returnAddress: 'SCBD Lot 14, Jakarta Selatan',
    returnLat: -6.2255,
    returnLng: 106.8095,
    returnDistanceKm: 19.2,
    returnNotes: 'Jemput di lobby crew',
  });
  assert.equal(validDeliveryAndReturnPickup.valid, true);
});

test('formatRupiah formats IDR currency with thousand dots and no decimals', () => {
  assert.equal(formatRupiah(0), 'Rp 0');
  assert.equal(formatRupiah(-0), 'Rp 0');
  assert.equal(formatRupiah(1950000), 'Rp 1.950.000');
  assert.equal(formatRupiah(22500000), 'Rp 22.500.000');
});

test('10-minute booking holds expire automatically and release availability', () => {
  const createdAtIso = '2026-12-08T10:00:00.000Z';
  const createdMs = Date.parse(createdAtIso);

  const userHoldBlock: AvailabilityBlock = {
    id: 'blk-hold-1',
    bookingId: 'bk-hold-1',
    equipmentId: 'arri-alexa-35',
    ownerId: 'u1',
    startDate: '2026-12-10',
    endDate: '2026-12-12',
    quantity: 2,
    status: 'confirmed',
    createdAtIso,
    source: 'local',
  };

  const checkedOutBlock: AvailabilityBlock = {
    ...userHoldBlock,
    id: 'blk-out-1',
    status: 'checked_out',
    quantity: 1,
  };

  const seedBlock: AvailabilityBlock = {
    ...userHoldBlock,
    id: 'blk-seed-1',
    source: 'seed',
    createdAtIso: undefined,
    quantity: 1,
  };

  // At 9m 59s -> still held
  const atNineMin = createdMs + 9 * 60 * 1000 + 59 * 1000;
  assert.equal(isHoldExpired(userHoldBlock, atNineMin), false);
  assert.equal(getRemainingHoldMs(userHoldBlock, atNineMin), 1000);
  assert.equal(formatCountdownMmSs(1000), '00:01');
  assert.equal(formatCountdownMmSs(BOOKING_HOLD_DURATION_MS), '10:00');
  assert.equal(isBlockActiveAt(userHoldBlock, atNineMin), true);
  assert.equal(
    getPeakBookedUnits('arri-alexa-35', [userHoldBlock], '2026-12-10', '2026-12-12', atNineMin),
    2,
  );

  // Exactly at 10m 00s -> expired & released
  const atTenMin = createdMs + BOOKING_HOLD_DURATION_MS;
  assert.equal(isHoldExpired(userHoldBlock, atTenMin), true);
  assert.equal(getRemainingHoldMs(userHoldBlock, atTenMin), 0);
  assert.equal(formatCountdownMmSs(0), '00:00');
  assert.equal(isBlockActiveAt(userHoldBlock, atTenMin), false);
  assert.equal(
    getPeakBookedUnits('arri-alexa-35', [userHoldBlock], '2026-12-10', '2026-12-12', atTenMin),
    0,
  );

  // Checked-out, paid, and seed blocks do not expire after 10 minutes
  assert.equal(isBlockActiveAt(checkedOutBlock, atTenMin + 3600_000), true);
  assert.equal(isBlockActiveAt(seedBlock, atTenMin + 3600_000), true);
  assert.equal(
    isHoldExpired({ ...userHoldBlock, paymentStatus: 'paid' }, atTenMin + 3600_000),
    false,
  );
});

test('checkout payment methods validate and format consistently', () => {
  assert.equal(PAYMENT_METHODS.length, 2);
  assert.equal(isValidPaymentMethod('bank_transfer'), true);
  assert.equal(isValidPaymentMethod('qris'), true);
  assert.equal(isValidPaymentMethod('credit_card'), false);
  assert.equal(isValidPaymentMethod('pay_at_prep'), false);
  assert.equal(isValidPaymentMethod('crypto_token'), false);

  assert.equal(formatPaymentMethodLabel('bank_transfer'), 'Transfer Bank (BCA VA)');
  assert.equal(formatPaymentMethodLabel('qris'), 'QRIS Instan');
  assert.equal(formatPaymentMethodLabel(undefined), 'Transfer Bank (BCA VA)');

  for (const rejectedMethod of ['credit_card', 'pay_at_prep', 'cash_envelope']) {
    const badPay = validateReservationForm({
      productionTitle: 'Commercial Unit A',
      contactName: 'Budi Santoso',
      contactEmail: 'budi@studio.id',
      contactPhone: '08123456789',
      startDate: '2026-12-10',
      endDate: '2026-12-12',
      itemsCount: 1,
      paymentMethod: rejectedMethod,
    });
    assert.equal(badPay.valid, false);
    assert.ok(badPay.errors.paymentMethod);
  }

  const okPay = validateReservationForm({
    productionTitle: 'Commercial Unit A',
    contactName: 'Budi Santoso',
    contactEmail: 'budi@studio.id',
    contactPhone: '08123456789',
    startDate: '2026-12-10',
    endDate: '2026-12-12',
    itemsCount: 1,
    paymentMethod: 'qris',
  });
  assert.equal(okPay.valid, true);
});

test('non-linear dates normalize, bill at standard daily rate, and keep skipped gap days open', () => {
  const normalized = normalizeSelectedDates([
    '2026-12-15',
    '2026-12-10',
    'invalid-date',
    '2026-12-12',
    '2026-12-10',
  ]);
  assert.deepEqual(normalized, ['2026-12-10', '2026-12-12', '2026-12-15']);
  assert.equal(isContiguousDates(normalized), false);
  assert.equal(isContiguousDates(['2026-12-10', '2026-12-11', '2026-12-12']), true);
  assert.equal(
    formatSelectedDatesLabel(normalized),
    '3 tanggal (10 Des, 12 Des, 15 Des)',
  );

  const pricing = calculateKitPricingForDates(
    [{ dailyRate: 10_000_000, quantity: 1 }],
    normalized,
  );
  assert.equal(pricing.calendarDays, 3);
  assert.equal(pricing.billableDays, 3);
  assert.equal(pricing.finalTotal, 30_000_000);
  assert.equal(pricing.weeklySavings, 0);

  // Non-linear hold occupies Dec 10, Dec 12, Dec 15 (2 units), leaving gap days Dec 11/13/14 completely open
  const nonLinearHold: AvailabilityBlock = {
    id: 'blk-nl-1',
    bookingId: 'bk-nl-1',
    equipmentId: 'arri-alexa-35',
    ownerId: 'u1',
    startDate: '2026-12-10',
    endDate: '2026-12-15',
    selectedDates: ['2026-12-10', '2026-12-12', '2026-12-15'],
    quantity: 2,
    status: 'confirmed',
    source: 'seed',
  };

  assert.equal(blockCoversDate(nonLinearHold, '2026-12-10'), true);
  assert.equal(blockCoversDate(nonLinearHold, '2026-12-11'), false);
  assert.equal(blockCoversDate(nonLinearHold, '2026-12-12'), true);
  assert.equal(blockCoversDate(nonLinearHold, '2026-12-13'), false);

  // Booking on gap dates (Dec 11 & Dec 14) sees 0 booked units
  const gapAvail = computeEquipmentAvailabilityForDates(
    sampleCamera,
    [nonLinearHold],
    ['2026-12-11', '2026-12-14'],
    0,
  );
  assert.equal(gapAvail.bookedUnits, 0);
  assert.equal(gapAvail.availableUnits, 3);

  // Booking touching Dec 12 sees 2 booked units
  const overlapAvail = computeEquipmentAvailabilityForDates(
    sampleCamera,
    [nonLinearHold],
    ['2026-12-11', '2026-12-12', '2026-12-14'],
    0,
  );
  assert.equal(overlapAvail.bookedUnits, 2);
  assert.equal(overlapAvail.availableUnits, 1);
  assert.equal(overlapAvail.status, 'low_stock');

  // Seed contiguous block on Dec 11 does not block user picking non-linear [Dec 10, Dec 12, Dec 15]
  const seedContiguousBlock: AvailabilityBlock = {
    id: 'blk-seed-gap',
    bookingId: 'bk-seed-gap',
    equipmentId: 'arri-alexa-35',
    ownerId: 'house-demo',
    startDate: '2026-12-11',
    endDate: '2026-12-11',
    quantity: 3,
    status: 'confirmed',
    source: 'seed',
  };
  assert.equal(
    getPeakBookedUnitsForDates(
      'arri-alexa-35',
      [seedContiguousBlock],
      ['2026-12-10', '2026-12-12', '2026-12-15'],
    ),
    0,
  );

  // Timeline reflects exact non-linear dates without deducting gap days
  const timeline = computeDailyTimeline(sampleCamera, [nonLinearHold], '2026-12-10', 6);
  assert.equal(timeline[0].availableUnits, 1); // Dec 10 booked 2
  assert.equal(timeline[1].availableUnits, 3); // Dec 11 open
  assert.equal(timeline[2].availableUnits, 1); // Dec 12 booked 2
  assert.equal(timeline[3].availableUnits, 3); // Dec 13 open
  assert.equal(timeline[4].availableUnits, 3); // Dec 14 open
  assert.equal(timeline[5].availableUnits, 1); // Dec 15 booked 2

  const badDatesForm = validateReservationForm({
    productionTitle: 'Split Shoot',
    contactName: 'Raka Pratama',
    contactEmail: 'raka@film.id',
    startDate: '2026-12-10',
    endDate: '2026-12-15',
    selectedDates: [],
    itemsCount: 1,
    paymentMethod: 'qris',
  });
  assert.equal(badDatesForm.valid, false);
  assert.ok(badDatesForm.errors.dates);
});

test('schedule window clamps to today onwards and never shifts into past dates', () => {
  const today = '2026-12-09';
  assert.equal(clampScheduleStartDate('2026-12-05', today), today);
  assert.equal(clampScheduleStartDate('2026-12-09', today), today);
  assert.equal(clampScheduleStartDate('2026-12-16', today), '2026-12-16');
  assert.equal(clampScheduleStartDate('bad-date', today), today);

  assert.equal(shiftScheduleStartDate(today, -7, today), today);
  assert.equal(shiftScheduleStartDate('2026-12-12', -7, today), today);
  assert.equal(shiftScheduleStartDate(today, 7, today), '2026-12-16');
  assert.equal(shiftScheduleStartDate('2026-12-16', -7, today), today);
});

test('linked package sets derive stock capacity, cross-deduct kit items, expand reservation blocks, and sync daily timelines', () => {
  const lightItem: EquipmentItem = {
    id: 'orbital-1200x',
    title: 'Orbital 1200X LED',
    brand: 'Orbital',
    category: 'lighting',
    sku: 'LGT-1200',
    dailyRate: 3_800_000,
    totalUnits: 5,
    summary: '1200W LED Fresnel',
    specsSummary: '1200W',
    mountOrOutput: 'Junior Pin',
    imageKey: 'light_fresnel',
    isActive: true,
  };

  // Package set requires 1x sampleCamera (3 stocked) + 2x lightItem (5 stocked)
  // Max buildable complete sets = min(floor(3/1), floor(5/2)) = 2
  const duoPackageSet: EquipmentItem = {
    id: 'cam-light-duo-set',
    title: 'Camera + 2-Light Production Set',
    brand: 'Koru',
    category: 'cameras',
    sku: 'PKG-DUO',
    dailyRate: 10_000_000,
    totalUnits: 99, // intentionally stale to verify live derivation
    unitType: 'set',
    summary: 'Alexa 35 paired with two 1200X fresnels.',
    specsSummary: 'Linked inventory set',
    mountOrOutput: 'PL Mount',
    imageKey: 'cam_alexa',
    bundleItems: [
      { equipmentId: 'arri-alexa-35', quantity: 1 },
      { equipmentId: 'orbital-1200x', quantity: 2 },
    ],
    isActive: true,
  };

  const catalog = [sampleCamera, lightItem, duoPackageSet];
  assert.equal(isLinkedPackageSet(sampleCamera), false);
  assert.equal(isLinkedPackageSet(duoPackageSet), true);
  assert.equal(getEffectiveTotalUnits(duoPackageSet, catalog), 2);

  // Booking 2 lights on Dec 10 leaves 3 lights -> 1 set buildable (floor(3/2) = 1)
  const blocks: AvailabilityBlock[] = [
    {
      id: 'blk-l1',
      bookingId: 'bk-l1',
      equipmentId: 'orbital-1200x',
      ownerId: 'u1',
      startDate: '2026-12-10',
      endDate: '2026-12-10',
      quantity: 2,
      status: 'confirmed',
      source: 'seed',
    },
  ];

  // With empty cart on Dec 10-11: set has 1 open (maxAddable: 1), camera has 3 open, light has 3 open
  const mapEmpty = computeCatalogAvailabilityMap(
    catalog,
    blocks,
    ['2026-12-10', '2026-12-11'],
    {},
  );
  assert.equal(mapEmpty.get('cam-light-duo-set')?.totalUnits, 2);
  assert.equal(mapEmpty.get('cam-light-duo-set')?.availableUnits, 1);
  assert.equal(mapEmpty.get('cam-light-duo-set')?.maxAddable, 1);
  assert.equal(mapEmpty.get('cam-light-duo-set')?.status, 'low_stock');

  // Add 1 package set to cart -> cross-deducts 1 camera + 2 lights!
  const demand = getCartComponentDemandMap(catalog, { 'cam-light-duo-set': 1 });
  assert.deepEqual(demand, { 'arri-alexa-35': 1, 'orbital-1200x': 2 });

  const mapWithSet = computeCatalogAvailabilityMap(
    catalog,
    blocks,
    ['2026-12-10', '2026-12-11'],
    { 'cam-light-duo-set': 1 },
  );
  assert.equal(mapWithSet.get('cam-light-duo-set')?.availableUnits, 0);
  assert.equal(mapWithSet.get('cam-light-duo-set')?.maxAddable, 1);
  // Standalone camera drops from 3 open -> 2 open (maxAddable: 2)
  assert.equal(mapWithSet.get('arri-alexa-35')?.availableUnits, 2);
  assert.equal(mapWithSet.get('arri-alexa-35')?.maxAddable, 2);
  // Standalone light drops from 3 open -> 1 open (maxAddable: 1)
  assert.equal(mapWithSet.get('orbital-1200x')?.availableUnits, 1);
  assert.equal(mapWithSet.get('orbital-1200x')?.maxAddable, 1);

  // Add 1 standalone camera + 1 package set -> combined physical demand expands cleanly
  const expanded = expandKitItemsToComponentDemands([
    { equipment: duoPackageSet, quantity: 1 },
    { equipment: sampleCamera, quantity: 1 },
  ]);
  assert.deepEqual(expanded, [
    { equipmentId: 'arri-alexa-35', quantity: 2 },
    { equipmentId: 'orbital-1200x', quantity: 2 },
  ]);

  // Daily timeline for package set reflects Dec 10 (1/2) vs Dec 11 (2/2)
  const timeline = computeDailyTimeline(duoPackageSet, blocks, '2026-12-10', 2, undefined, catalog);
  assert.equal(timeline[0].availableUnits, 1);
  assert.equal(timeline[0].totalUnits, 2);
  assert.equal(timeline[1].availableUnits, 2);
});
