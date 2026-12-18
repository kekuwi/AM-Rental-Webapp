import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCouponDiscount,
  evaluateCouponForSubtotal,
  normalizeCouponCode,
  normalizeLegacyStoreSettings,
  removeCouponFromList,
  resolveCouponStoreState,
  SEED_COUPONS,
  upsertCouponInList,
  validateCouponForm,
  validateStoreSettings,
} from './coupons.ts';

test('normalizeCouponCode normalizes uppercase promo codes cleanly', () => {
  assert.equal(normalizeCouponCode('  koru-10! '), 'KORU-10');
  assert.equal(normalizeCouponCode('indie_250k'), 'INDIE_250K');
});

test('computeCouponDiscount calculates percent caps, fixed amounts, and positive floor', () => {
  const pct = {
    discountType: 'percent' as const,
    discountValue: 10,
    maxDiscountAmount: 1_500_000,
    minOrderAmount: 2_000_000,
  };
  assert.equal(computeCouponDiscount(pct, 1_500_000), 0); // Below minOrderAmount
  assert.equal(computeCouponDiscount(pct, 5_000_000), 500_000);
  assert.equal(computeCouponDiscount(pct, 30_000_000), 1_500_000); // Capped

  const hugeFixed = {
    discountType: 'fixed' as const,
    discountValue: 5_000_000,
    minOrderAmount: 0,
  };
  // Always leaves at least Rp 1.000 payable
  assert.equal(computeCouponDiscount(hugeFixed, 1_000_000), 999_000);
});

test('evaluateCouponForSubtotal checks active state, date windows, usage limit, and min order', () => {
  const ok = evaluateCouponForSubtotal('koru10', SEED_COUPONS, 5_000_000, '2026-12-13');
  assert.equal(ok.valid, true);
  if (ok.valid) {
    assert.equal(ok.discountAmount, 500_000);
    assert.equal(ok.finalTotal, 4_500_000);
  }

  const expired = evaluateCouponForSubtotal(
    'OLD20',
    [
      {
        ...SEED_COUPONS[0],
        id: 'OLD20',
        code: 'OLD20',
        validUntil: '2026-12-01',
      },
    ],
    5_000_000,
    '2026-12-13',
  );
  assert.equal(expired.valid, false);

  const maxed = evaluateCouponForSubtotal(
    'MAX1',
    [
      {
        ...SEED_COUPONS[0],
        id: 'MAX1',
        code: 'MAX1',
        usageLimit: 5,
        usedCount: 5,
      },
    ],
    5_000_000,
    '2026-12-13',
  );
  assert.equal(maxed.valid, false);
});

test('validateCouponForm and validateStoreSettings enforce schema bounds', () => {
  const validCoupon = validateCouponForm(
    {
      code: 'shoot15',
      title: 'Promo Akhir Tahun',
      discountType: 'percent',
      discountValue: 15,
      maxDiscountAmount: 1_000_000,
      minOrderAmount: 1_000_000,
      usageLimit: 20,
      validFrom: '2026-12-01',
      validUntil: '2026-12-31',
      isActive: true,
      notes: 'Berlaku untuk semua kamera',
    },
    SEED_COUPONS,
    false,
  );
  assert.equal(validCoupon.valid, true);
  assert.equal(validCoupon.coupon?.code, 'SHOOT15');

  const duplicate = validateCouponForm(
    {
      code: 'KORU10',
      title: 'Duplikat',
      discountType: 'percent',
      discountValue: 10,
      maxDiscountAmount: 0,
      minOrderAmount: 0,
      usageLimit: 0,
      validFrom: '',
      validUntil: '',
      isActive: true,
      notes: '',
    },
    SEED_COUPONS,
    false,
  );
  assert.equal(duplicate.valid, false);

  const validSettings = validateStoreSettings({
    houseName: 'Koru Rental Jakarta',
    address: 'Jl. Kemang Selatan No. 12',
    operatingHours: 'Sen–Sab 08:00–18:00 WIB',
    supportEmail: 'admin@korurental.id',
    whatsappNumber: '+62 812-3456-7890',
    holdDurationMinutes: 15,
    maxRentalDays: 45,
    coiNotice: 'Wajib verifikasi KTP dan COI produksi.',
  });
  assert.equal(validSettings.valid, true);
  assert.equal(validSettings.settings?.holdDurationMinutes, 15);
  assert.equal(validSettings.settings?.whatsappNumber, '6281234567890');

  const upgradedLegacy = normalizeLegacyStoreSettings({
    houseName: 'Koru Rental',
    address: 'Jl. Kemang Selatan No. 88, Jakarta Selatan',
    operatingHours: 'Sen–Sab 05:00–22:00 WIB',
  });
  assert.equal(upgradedLegacy.houseName, 'AM Rental');
  assert.equal(
    upgradedLegacy.address,
    'Jl. Cemara Raya, Blok H, No.159, Cipondoh, Tangerang, Banten, 15148',
  );
  assert.equal(upgradedLegacy.operatingHours, 'Setiap Hari 05:00–21:00 WIB');

  const preservedCustom = normalizeLegacyStoreSettings({
    houseName: 'AM Rental Cabang BSD',
    address: 'Jl. Rawa Buntu No. 12, Tangerang Selatan',
  });
  assert.equal(preservedCustom.houseName, 'AM Rental Cabang BSD');
  assert.equal(preservedCustom.address, 'Jl. Rawa Buntu No. 12, Tangerang Selatan');
});

test('resolveCouponStoreState keeps cloud authoritative even when empty and falls back locally only when unconfigured', () => {
  const localOnly = resolveCouponStoreState({
    databaseConfigured: false,
    cloudCoupons: [],
    localCoupons: SEED_COUPONS,
  });
  assert.equal(localOnly.useCloudCoupons, false);
  assert.deepEqual(
    localOnly.coupons.map((c) => c.code),
    ['INDIE250K', 'KORU10'],
  );

  // Empty cloud table must NOT resurrect local seed coupons
  const emptyCloud = resolveCouponStoreState({
    databaseConfigured: true,
    cloudCoupons: [],
    localCoupons: SEED_COUPONS,
  });
  assert.equal(emptyCloud.useCloudCoupons, true);
  assert.deepEqual(emptyCloud.coupons, []);

  const customCloud = { ...SEED_COUPONS[0], id: 'AM20', code: 'AM20', title: 'AM 20%' };
  const populatedCloud = resolveCouponStoreState({
    databaseConfigured: true,
    cloudCoupons: [SEED_COUPONS[1], customCloud],
    localCoupons: SEED_COUPONS,
  });
  assert.equal(populatedCloud.useCloudCoupons, true);
  assert.deepEqual(
    populatedCloud.coupons.map((c) => c.code),
    ['AM20', 'INDIE250K'],
  );
});

test('upsertCouponInList and removeCouponFromList handle new entries, edits, and legacy casing/ids', () => {
  const added = upsertCouponInList([], {
    ...SEED_COUPONS[0],
    id: 'am-20',
    code: 'am-20',
  });
  assert.equal(added.length, 1);
  assert.equal(added[0].id, 'AM-20');
  assert.equal(added[0].code, 'AM-20');

  const updated = upsertCouponInList(
    [{ ...SEED_COUPONS[0], id: 'legacy-koru', code: 'koru10' }],
    { ...SEED_COUPONS[0], id: 'KORU10', code: 'KORU10', discountValue: 15 },
  );
  assert.equal(updated.length, 1);
  assert.equal(updated[0].id, 'KORU10');
  assert.equal(updated[0].discountValue, 15);

  const afterRemoveByCode = removeCouponFromList(SEED_COUPONS, 'koru10');
  assert.deepEqual(
    afterRemoveByCode.map((c) => c.code),
    ['INDIE250K'],
  );

  const afterRemoveByLegacyId = removeCouponFromList(
    [{ ...SEED_COUPONS[0], id: 'uuid-123', code: 'CUSTOM5' }],
    'uuid-123',
  );
  assert.deepEqual(afterRemoveByLegacyId, []);
});


