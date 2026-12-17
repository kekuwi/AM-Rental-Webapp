import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateDeliveryFeeFromDistanceKm,
  computeHaversineKm,
  DELIVERY_BASE_FEE_IDR,
  DELIVERY_HOURLY_WINDOWS,
  DELIVERY_MIN_FEE_IDR,
  DELIVERY_PER_KM_FEE_IDR,
  formatDeliveryHourOptionLabel,
  formatDurationMinutesLabel,
  formatFulfillmentMethodLabel,
  formatReturnHourOptionLabel,
  formatReturnMethodLabel,
  formatShortTimeWindow,
  formatTimeWindowLabel,
  isValidDeliveryTimeWindow,
  isValidReturnTimeWindow,
  RETURN_HOURLY_WINDOWS,
  STUDIO_ORIGIN,
  verifyDeliveryQuoteServer,
  verifyReturnQuoteServer,
} from './delivery';

test('computeHaversineKm returns 0 at AM Rental origin and positive distance to central Jakarta', () => {
  assert.equal(computeHaversineKm(STUDIO_ORIGIN, STUDIO_ORIGIN), 0);
  const senopatiKm = computeHaversineKm(STUDIO_ORIGIN, { lat: -6.2305, lng: 106.8091 });
  assert.ok(senopatiKm >= 12 && senopatiKm <= 17, `expected ~14.4km from Tangerang, got ${senopatiKm}`);
});

test('calculateDeliveryFeeFromDistanceKm computes IDR fee with base rate, minimum, and 1.000 IDR rounding', () => {
  assert.equal(calculateDeliveryFeeFromDistanceKm(0), DELIVERY_MIN_FEE_IDR);
  assert.equal(calculateDeliveryFeeFromDistanceKm(5), DELIVERY_MIN_FEE_IDR); // 50k + 15k = 65k -> clamped to min 75k
  assert.equal(
    calculateDeliveryFeeFromDistanceKm(10),
    DELIVERY_BASE_FEE_IDR + 10 * DELIVERY_PER_KM_FEE_IDR,
  ); // 80.000
  assert.equal(
    calculateDeliveryFeeFromDistanceKm(12.4),
    Math.ceil((DELIVERY_BASE_FEE_IDR + 12.4 * DELIVERY_PER_KM_FEE_IDR) / 1000) * 1000,
  ); // 88.000
});

test('DELIVERY_HOURLY_WINDOWS (05:00-21:00) and RETURN_HOURLY_WINDOWS (06:00-00:00) format clean option labels without method suffixes', () => {
  assert.equal(DELIVERY_HOURLY_WINDOWS.length, 17);
  assert.equal(DELIVERY_HOURLY_WINDOWS[0], '05:00');
  assert.equal(DELIVERY_HOURLY_WINDOWS[DELIVERY_HOURLY_WINDOWS.length - 1], '21:00');
  assert.equal(isValidDeliveryTimeWindow('05:00'), true);
  assert.equal(isValidDeliveryTimeWindow('21:00'), true);
  assert.equal(isValidDeliveryTimeWindow('04:00'), false);
  assert.equal(isValidDeliveryTimeWindow('22:00'), false);
  assert.equal(isValidDeliveryTimeWindow('morning_0800'), false);

  assert.equal(RETURN_HOURLY_WINDOWS.length, 19);
  assert.equal(RETURN_HOURLY_WINDOWS[0], '06:00');
  assert.equal(RETURN_HOURLY_WINDOWS[RETURN_HOURLY_WINDOWS.length - 1], '00:00');
  assert.equal(isValidReturnTimeWindow('06:00'), true);
  assert.equal(isValidReturnTimeWindow('22:00'), true);
  assert.equal(isValidReturnTimeWindow('23:00'), true);
  assert.equal(isValidReturnTimeWindow('00:00'), true);
  assert.equal(isValidReturnTimeWindow('24:00'), true);
  assert.equal(isValidReturnTimeWindow('05:00'), false);

  assert.equal(formatDeliveryHourOptionLabel('08:00'), '08:00 WIB (8:00 AM)');
  assert.equal(formatDeliveryHourOptionLabel('21:00'), '21:00 WIB (9:00 PM)');
  assert.doesNotMatch(formatDeliveryHourOptionLabel('08:00'), /Pengantaran ke Lokasi/);

  assert.equal(formatReturnHourOptionLabel('06:00'), '06:00 WIB (6:00 AM)');
  assert.equal(formatReturnHourOptionLabel('23:00'), '23:00 WIB (11:00 PM)');
  assert.equal(formatReturnHourOptionLabel('00:00'), '00:00 WIB (12:00 AM)');
  assert.doesNotMatch(formatReturnHourOptionLabel('17:00'), /Penjemputan Pengembalian/);

  assert.equal(formatFulfillmentMethodLabel('pickup'), 'Ambil di Rental (Pick-up)');
  assert.equal(formatFulfillmentMethodLabel('delivery'), 'Antar ke Lokasi');
  assert.match(formatReturnMethodLabel('drop_off'), /Drop by Rental/);
  assert.match(formatReturnMethodLabel('pickup'), /Pick up ke lokasi/);
  assert.equal(formatTimeWindowLabel(undefined, 'pickup'), '');
  assert.match(formatTimeWindowLabel('05:00', 'delivery'), /05:00 WIB/);
  assert.match(formatTimeWindowLabel('09:00', 'pickup'), /09:00 WIB \(Ambil di Rental\)/);
  assert.equal(formatShortTimeWindow('17:00'), '17:00 WIB');
  assert.equal(formatShortTimeWindow('00:00'), '00:00 WIB');
  assert.equal(formatShortTimeWindow(undefined), '');
  assert.equal(formatDurationMinutesLabel(42), '±42 mnt');
  assert.equal(formatDurationMinutesLabel(75), '±1 j 15 mnt');
});

test('verifyDeliveryQuoteServer validates pickup, valid delivery, and rejects tampered fee/distance', () => {
  const pickupOk = verifyDeliveryQuoteServer({ fulfillmentMethod: 'pickup', deliveryFee: 0 });
  assert.deepEqual(pickupOk, {
    ok: true,
    fulfillmentMethod: 'pickup',
    verifiedDeliveryFee: 0,
    verifiedDistanceKm: 0,
  });

  const pickupTampered = verifyDeliveryQuoteServer({ fulfillmentMethod: 'pickup', deliveryFee: 75_000 });
  assert.equal(pickupTampered.ok, false);

  const dest = { lat: -6.2297, lng: 106.8295 }; // Kuningan ~16.5km straight-line from Tangerang
  const routeKm = 21.4;
  const fee = calculateDeliveryFeeFromDistanceKm(routeKm);

  const deliveryOk = verifyDeliveryQuoteServer({
    fulfillmentMethod: 'delivery',
    deliveryLat: dest.lat,
    deliveryLng: dest.lng,
    deliveryDistanceKm: routeKm,
    deliveryFee: fee,
  });
  assert.deepEqual(deliveryOk, {
    ok: true,
    fulfillmentMethod: 'delivery',
    verifiedDeliveryFee: fee,
    verifiedDistanceKm: routeKm,
  });

  const feeTampered = verifyDeliveryQuoteServer({
    fulfillmentMethod: 'delivery',
    deliveryLat: dest.lat,
    deliveryLng: dest.lng,
    deliveryDistanceKm: routeKm,
    deliveryFee: 1000,
  });
  assert.equal(feeTampered.ok, false);

  const outOfRadius = verifyDeliveryQuoteServer({
    fulfillmentMethod: 'delivery',
    deliveryLat: -7.2575, // Surabaya > 600km
    deliveryLng: 112.7521,
    deliveryDistanceKm: 700,
    deliveryFee: calculateDeliveryFeeFromDistanceKm(700),
  });
  assert.equal(outOfRadius.ok, false);
});

test('verifyReturnQuoteServer validates drop_off vs pickup return quotes and rejects tampering', () => {
  const dropOffOk = verifyReturnQuoteServer({ returnMethod: 'drop_off', returnFee: 0 });
  assert.deepEqual(dropOffOk, {
    ok: true,
    returnMethod: 'drop_off',
    verifiedReturnFee: 0,
    verifiedDistanceKm: 0,
  });

  const dropOffTampered = verifyReturnQuoteServer({ returnMethod: 'drop_off', returnFee: 75_000 });
  assert.equal(dropOffTampered.ok, false);

  const returnPoint = { lat: -6.1783, lng: 106.6319 }; // Tangerang Kota ~6.1km
  const routeKm = 7.5;
  const fee = calculateDeliveryFeeFromDistanceKm(routeKm);

  const pickupReturnOk = verifyReturnQuoteServer({
    returnMethod: 'pickup',
    returnLat: returnPoint.lat,
    returnLng: returnPoint.lng,
    returnDistanceKm: routeKm,
    returnFee: fee,
  });
  assert.deepEqual(pickupReturnOk, {
    ok: true,
    returnMethod: 'pickup',
    verifiedReturnFee: fee,
    verifiedDistanceKm: routeKm,
  });

  const missingCoords = verifyReturnQuoteServer({
    returnMethod: 'pickup',
    returnFee: fee,
  });
  assert.equal(missingCoords.ok, false);
});
