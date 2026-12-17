import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCouponDiscount,
  evaluateCouponForSubtotal,
  normalizeCouponCode,
  normalizeLegacyStoreSettings,
  SEED_COUPONS,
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
    holdDurationMinutes: 15,
    maxRentalDays: 45,
    coiNotice: 'Wajib verifikasi KTP dan COI produksi.',
  });
  assert.equal(validSettings.valid, true);
  assert.equal(validSettings.settings?.holdDurationMinutes, 15);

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

