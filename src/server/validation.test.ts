import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ValidationError,
  detectImageMimeFromBuffer,
  validateCategoryPayload,
  validateCouponPayload,
  validateCreateBookingPayload,
  validateEquipmentPayload,
  validateSettingsPayload,
} from './validation.ts';
import { detectDatabaseProviderLabel } from './config.ts';
import { calculateDeliveryFeeFromDistanceKm, computeHaversineKm, STUDIO_ORIGIN } from '../utils/delivery.ts';
import type { CouponCode, EquipmentItem } from '../types/rental.ts';

test('detectImageMimeFromBuffer accepts valid PNG, JPEG, GIF, and WebP magic bytes', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.deepEqual(detectImageMimeFromBuffer(png), { mime: 'image/png', ext: 'png' });

  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
  assert.deepEqual(detectImageMimeFromBuffer(jpeg), { mime: 'image/jpeg', ext: 'jpg' });

  const gif87 = Buffer.from('GIF87a000000', 'ascii');
  assert.deepEqual(detectImageMimeFromBuffer(gif87), { mime: 'image/gif', ext: 'gif' });

  const gif89 = Buffer.from('GIF89a000000', 'ascii');
  assert.deepEqual(detectImageMimeFromBuffer(gif89), { mime: 'image/gif', ext: 'gif' });

  const webp = Buffer.from('RIFF1234WEBP', 'ascii');
  assert.deepEqual(detectImageMimeFromBuffer(webp), { mime: 'image/webp', ext: 'webp' });
});

test('detectImageMimeFromBuffer rejects spoofed SVG, HTML, WAV, and truncated payloads', () => {
  assert.equal(detectImageMimeFromBuffer(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(detectImageMimeFromBuffer(Buffer.from('<!DOCTYPE html><script>alert(1)</script>')), null);
  assert.equal(detectImageMimeFromBuffer(Buffer.from('plain text payload')), null);
  assert.equal(detectImageMimeFromBuffer(Buffer.from('RIFF1234WAVEfmt ', 'ascii')), null);
  assert.equal(detectImageMimeFromBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47])), null);
});

test('validateCategoryPayload normalizes and enforces bounds', () => {
  const cat = validateCategoryPayload({ label: 'Field Monitors', sortOrder: 5 });
  assert.equal(cat.id, 'field-monitors');
  assert.equal(cat.sortOrder, 5);
  assert.equal(cat.isActive, true);
  assert.equal(cat.isDefault, false);

  assert.throws(() => validateCategoryPayload({ label: 'A' }), ValidationError);
  assert.throws(() => validateCategoryPayload({ label: 'Valid' }, '../bad'), ValidationError);
});

test('validateEquipmentPayload accepts Vercel Blob HTTPS URL and rejects unsafe URLs', () => {
  const existing: EquipmentItem[] = [
    {
      id: 'mic-boom',
      title: 'Boom Mic',
      brand: 'Sennheiser',
      category: 'audio',
      sku: 'AUD-1',
      dailyRate: 150_000,
      totalUnits: 4,
      summary: 'Shotgun boom microphone.',
      specsSummary: '48V phantom',
      mountOrOutput: 'XLR',
      imageKey: 'schematic_audio',
      isActive: true,
    },
  ];

  const valid = validateEquipmentPayload(
    {
      title: 'Sony FX6 Cinema Body',
      brand: 'Sony',
      category: 'cameras',
      sku: 'CAM-FX6',
      dailyRate: 1_200_000,
      totalUnits: 2,
      summary: 'Full-frame 4K cinema camera body.',
      specsSummary: '4K 120p',
      mountOrOutput: 'E-mount',
      imageKey: 'https://abc123.public.blob.vercel-storage.com/equipment/fx6.webp',
    },
    existing,
    'sony-fx6',
  );
  assert.equal(valid.id, 'sony-fx6');
  assert.equal(valid.dailyRate, 1_200_000);

  assert.throws(
    () =>
      validateEquipmentPayload(
        { ...valid, imageKey: 'javascript:alert(1)' },
        existing,
        'sony-fx6',
      ),
    ValidationError,
  );
  assert.throws(
    () => validateEquipmentPayload({ ...valid, dailyRate: -100 }, existing, 'sony-fx6'),
    ValidationError,
  );
});

test('validateCouponPayload preserves existing usedCount and rejects invalid discount', () => {
  const existing: CouponCode[] = [
    {
      id: 'PROMO10',
      code: 'PROMO10',
      title: 'Promo 10%',
      discountType: 'percent',
      discountValue: 10,
      minOrderAmount: 500_000,
      usageLimit: 20,
      usedCount: 7,
      isActive: true,
    },
  ];

  const updated = validateCouponPayload(
    {
      code: 'promo10',
      title: 'Promo 15%',
      discountType: 'percent',
      discountValue: 15,
      minOrderAmount: 500_000,
      usageLimit: 20,
      usedCount: 0, // attempt to reset
      isActive: true,
    },
    existing,
    'PROMO10',
  );
  assert.equal(updated.code, 'PROMO10');
  assert.equal(updated.usedCount, 7);

  assert.throws(
    () =>
      validateCouponPayload(
        {
          code: 'TOOBIG',
          title: 'Too Big',
          discountType: 'percent',
          discountValue: 95,
          minOrderAmount: 0,
          usageLimit: 0,
          isActive: true,
        },
        existing,
      ),
    ValidationError,
  );
});

test('validateSettingsPayload validates email, whatsappNumber, and hold duration', () => {
  const ok = validateSettingsPayload({
    houseName: 'AM Rental',
    address: 'Jl. Cemara Raya No.159, Tangerang',
    operatingHours: '05:00-21:00 WIB',
    supportEmail: 'ops@example.com',
    whatsappNumber: '0812-3456-7890',
    holdDurationMinutes: 10,
    maxRentalDays: 60,
    coiNotice: 'Wajib titip KTP asli.',
  });
  assert.equal(ok.id, 'store_config');
  assert.equal(ok.whatsappNumber, '6281234567890');

  const emptyWa = validateSettingsPayload({ ...ok, whatsappNumber: '' });
  assert.equal(emptyWa.whatsappNumber, '');

  assert.throws(
    () => validateSettingsPayload({ ...ok, whatsappNumber: '12345' }),
    ValidationError,
  );
  assert.throws(
    () => validateSettingsPayload({ ...ok, supportEmail: 'not-an-email' }),
    ValidationError,
  );
  assert.throws(
    () => validateSettingsPayload({ ...ok, holdDurationMinutes: 2 }),
    ValidationError,
  );
});

test('validateCreateBookingPayload enforces terms, delivery quote, and bounds', () => {
  const dropLat = STUDIO_ORIGIN.lat + 0.05;
  const dropLng = STUDIO_ORIGIN.lng + 0.02;
  const km = computeHaversineKm(STUDIO_ORIGIN, { lat: dropLat, lng: dropLng });
  const fee = calculateDeliveryFeeFromDistanceKm(km);

  const base = {
    productionTitle: 'Iklan Kopi Nusantara',
    contactName: 'Budi Santoso',
    contactEmail: 'budi@example.com',
    contactPhone: '0812-3456-7890',
    termsAccepted: true,
    paymentMethod: 'bank_transfer',
    fulfillmentMethod: 'delivery',
    pickupWindow: '08:00',
    deliveryAddress: 'Studio Kemang Raya No. 12',
    deliveryLat: dropLat,
    deliveryLng: dropLng,
    deliveryDistanceKm: km,
    deliveryFee: fee,
    returnMethod: 'drop_off',
    selectedDates: ['2027-01-10', '2027-01-11'],
    items: [{ equipmentId: 'sony-fx6', quantity: 1 }],
  };

  const parsed = validateCreateBookingPayload(base);
  assert.equal(parsed.deliveryFee, fee);
  assert.equal(parsed.returnFee, 0);
  assert.deepEqual(parsed.selectedDates, ['2027-01-10', '2027-01-11']);

  assert.throws(
    () => validateCreateBookingPayload({ ...base, termsAccepted: false }),
    ValidationError,
  );
  assert.throws(
    () => validateCreateBookingPayload({ ...base, deliveryFee: 1_000 }),
    ValidationError,
  );
  assert.throws(
    () => validateCreateBookingPayload({ ...base, items: [] }),
    ValidationError,
  );
});

test('detectDatabaseProviderLabel returns friendly names without exposing host/credentials', () => {
  assert.equal(
    detectDatabaseProviderLabel('postgres://user:secret@ep-cool.us-east-2.aws.neon.tech/neondb'),
    'Neon Postgres',
  );
  assert.equal(
    detectDatabaseProviderLabel('postgresql://postgres:pw@db.xyz.supabase.co:5432/postgres'),
    'Supabase Postgres',
  );
  assert.equal(
    detectDatabaseProviderLabel('postgres://u:p@db.prisma.io:5432/postgres'),
    'Prisma Postgres',
  );
  assert.equal(detectDatabaseProviderLabel(''), 'Belum Terhubung');
});
