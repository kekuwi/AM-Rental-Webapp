import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePgSslConfig, type QueryExecutor } from './db.ts';
import {
  cancelBookingAtomic,
  createBookingAtomic,
  deleteCoupon,
  getBootstrapData,
  seedCoupons,
  updateBookingChecklistAtomic,
  upsertCoupon,
} from './repository.ts';
import { ValidationError } from './validation.ts';
import type { VerifiedAuthUser } from './auth.ts';

interface RecordedQuery {
  text: string;
  params: unknown[] | undefined;
}

function createFakeExecutor(
  handler: (sql: string, params: unknown[] | undefined) => { rows: Record<string, unknown>[] },
): { exec: QueryExecutor; queries: RecordedQuery[] } {
  const queries: RecordedQuery[] = [];
  const exec: QueryExecutor = {
    async query(text, params) {
      const normalized = text.replace(/\s+/g, ' ').trim();
      queries.push({ text: normalized, params });
      return handler(normalized, params) as { rows: never[] };
    },
  };
  return { exec, queries };
}

test('resolvePgSslConfig disables SSL only for loopback or explicit sslmode=disable', () => {
  assert.equal(resolvePgSslConfig('postgres://u:p@localhost:5432/db'), false);
  assert.equal(resolvePgSslConfig('postgres://u:p@127.0.0.1:5432/db'), false);
  assert.equal(resolvePgSslConfig('postgres://u:p@db.neon.tech/db?sslmode=disable'), false);
  assert.deepEqual(resolvePgSslConfig('postgres://u:p@db.neon.tech/db', undefined), {
    rejectUnauthorized: true,
  });
  assert.deepEqual(resolvePgSslConfig('postgres://u:p@db.neon.tech/db', 'false'), {
    rejectUnauthorized: false,
  });
});

test('getBootstrapData scopes public/owner/admin queries, masks foreign block IDs, and coerces BIGINT strings', async () => {
  const sampleBlocks = [
    {
      id: 'blk-1',
      booking_id: 'bk-secret-1',
      equipment_id: 'fx6',
      owner_id: 'user-a',
      start_date: '2027-02-01',
      end_date: '2027-02-02',
      selected_dates: ['2027-02-01', '2027-02-02'],
      quantity: 1,
      status: 'confirmed',
      created_at: new Date('2027-01-30T10:00:00.000Z'),
      pr_payment_status: 'paid',
    },
    {
      id: 'blk-2',
      booking_id: 'bk-secret-2',
      equipment_id: 'fx6',
      owner_id: 'user-b',
      start_date: '2027-02-05',
      end_date: '2027-02-05',
      selected_dates: ['2027-02-05'],
      quantity: 1,
      status: 'confirmed',
      created_at: new Date('2027-01-30T10:00:00.000Z'),
      pr_payment_status: null,
    },
  ];

  const makeMock = () =>
    createFakeExecutor((sql) => {
      if (sql.includes('FROM categories')) {
        return {
          rows: [{ id: 'cameras', label: 'Cameras', sort_order: 1, is_active: true, is_default: true }],
        };
      }
      if (sql.includes('FROM equipment')) {
        return {
          rows: [
            {
              id: 'fx6',
              title: 'Sony FX6',
              brand: 'Sony',
              category: 'cameras',
              sku: 'CAM-FX6',
              daily_rate: '1250000', // pg returns BIGINT as string
              total_units: 2,
              summary: 'Cinema camera',
              specs_summary: '4K',
              mount_or_output: 'E',
              image_key: 'cam_fx6',
              unit_type: 'day',
              is_active: true,
            },
          ],
        };
      }
      if (sql.includes('FROM availability_blocks')) {
        return { rows: sampleBlocks };
      }
      if (sql.includes('FROM coupons')) {
        return {
          rows: [
            {
              id: 'DISC10',
              code: 'DISC10',
              title: 'Diskon 10%',
              discount_type: 'percent',
              discount_value: '10',
              max_discount_amount: '500000',
              min_order_amount: '1000000',
              usage_limit: 50,
              used_count: 2,
              is_active: true,
            },
          ],
        };
      }
      if (sql.includes('FROM store_settings')) {
        return { rows: [] };
      }
      if (sql.includes('FROM bookings')) {
        return {
          rows: [
            {
              id: 'bk-secret-1',
              user_id: 'user-a',
              production_title: 'Film A',
              contact_name: 'Andi',
              contact_email: 'andi@example.com',
              contact_phone: '08123456789',
              fulfillment_method: 'pickup',
              delivery_fee: '0',
              return_method: 'drop_off',
              return_fee: '0',
              terms_accepted: true,
              payment_method: 'bank_transfer',
              start_date: '2027-02-01',
              end_date: '2027-02-02',
              selected_dates: ['2027-02-01', '2027-02-02'],
              billable_days: 2,
              subtotal_amount: '2500000',
              discount_amount: '250000',
              coupon_code: 'DISC10',
              total_amount: '2250000',
              items_summary: '1 unit × Sony FX6',
              line_items: [{ equipmentId: 'fx6', title: 'Sony FX6', quantity: 1, dailyRate: 1250000 }],
              status: 'confirmed',
              created_at: new Date('2027-01-30T10:00:00.000Z'),
              pr_payment_status: 'paid',
              pr_va_bank: 'BCA',
              pr_va_number: '1234567890',
            },
          ],
        };
      }
      return { rows: [] };
    });

  // Public
  const pubMock = makeMock();
  const pub = await getBootstrapData(pubMock.exec, { user: null, isAdmin: false });
  assert.equal(pub.bookings.length, 0);
  assert.equal(pubMock.queries.some((q) => q.text.includes('FROM bookings')), false);
  assert.equal(pub.equipment[0].dailyRate, 1_250_000);
  assert.equal(typeof pub.equipment[0].dailyRate, 'number');
  assert.equal(pub.blocks[0].bookingId, '');
  assert.equal(pub.blocks[0].ownerId, '');
  assert.equal(pub.blocks[0].paymentStatus, 'paid');

  // Signed-in owner
  const ownerMock = makeMock();
  const ownerUser: VerifiedAuthUser = {
    uid: 'user-a',
    email: 'andi@example.com',
    emailVerified: true,
    isAdmin: false,
  };
  const owner = await getBootstrapData(ownerMock.exec, { user: ownerUser, isAdmin: false });
  const ownerBkQuery = ownerMock.queries.find((q) => q.text.includes('FROM bookings'));
  assert.ok(ownerBkQuery?.text.includes('WHERE b.user_id = $1'));
  assert.deepEqual(ownerBkQuery?.params, ['user-a']);
  assert.equal(owner.bookings[0].totalAmount, 2_250_000);
  assert.equal(owner.bookings[0].vaNumber, '1234567890');
  assert.equal(owner.blocks[0].bookingId, 'bk-secret-1');
  assert.equal(owner.blocks[1].bookingId, '');

  // Admin
  const adminMock = makeMock();
  const adminUser: VerifiedAuthUser = {
    uid: 'admin-1',
    email: 'kekuwi0910@gmail.com',
    emailVerified: true,
    isAdmin: true,
  };
  const admin = await getBootstrapData(adminMock.exec, { user: adminUser, isAdmin: true });
  const adminBkQuery = adminMock.queries.find((q) => q.text.includes('FROM bookings'));
  assert.equal(adminBkQuery?.text.includes('WHERE b.user_id'), false);
  assert.equal(admin.blocks[1].bookingId, 'bk-secret-2');
});

test('createBookingAtomic locks rows, recomputes totals from DB, applies coupon, and rejects overbooking', async () => {
  const now = new Date('2027-02-01T12:00:00.000Z');
  const user: VerifiedAuthUser = {
    uid: 'renter-1',
    email: 'renter@example.com',
    emailVerified: true,
    isAdmin: false,
  };
  const input = {
    productionTitle: 'Dokumenter',
    contactName: 'Siti',
    contactEmail: 'siti@example.com',
    contactPhone: '08123456789',
    fulfillmentMethod: 'pickup' as const,
    deliveryDistanceKm: 0,
    deliveryFee: 0,
    returnMethod: 'drop_off' as const,
    returnDistanceKm: 0,
    returnFee: 0,
    paymentMethod: 'bank_transfer' as const,
    selectedDates: ['2027-02-10', '2027-02-11'],
    startDate: '2027-02-10',
    endDate: '2027-02-11',
    couponCode: 'SAVE10',
    items: [{ equipmentId: 'fx6', quantity: 1 }],
  };

  // Case 1: One active unpaid hold (5 min ago) out of 2 units -> succeeds
  const okMock = createFakeExecutor((sql) => {
    if (sql.includes('FROM equipment')) {
      return {
        rows: [
          {
            id: 'fx6',
            title: 'Sony FX6',
            brand: 'Sony',
            category: 'cameras',
            sku: 'FX6',
            daily_rate: '1000000',
            total_units: 2,
            summary: 'Camera',
            image_key: 'cam',
            unit_type: 'day',
            is_active: true,
          },
        ],
      };
    }
    if (sql.includes('FROM availability_blocks')) {
      return {
        rows: [
          {
            id: 'blk-active',
            booking_id: 'bk-old',
            equipment_id: 'fx6',
            owner_id: 'other',
            start_date: '2027-02-10',
            end_date: '2027-02-10',
            selected_dates: ['2027-02-10'],
            quantity: 1,
            status: 'confirmed',
            created_at: new Date(now.getTime() - 5 * 60_000),
            pr_payment_status: 'pending',
          },
        ],
      };
    }
    if (sql.includes('FROM coupons')) {
      return {
        rows: [
          {
            id: 'SAVE10',
            code: 'SAVE10',
            title: 'Save 10%',
            discount_type: 'percent',
            discount_value: '10',
            min_order_amount: '1000000',
            usage_limit: 5,
            used_count: 1,
            is_active: true,
          },
        ],
      };
    }
    return { rows: [] };
  });

  const booking = await createBookingAtomic(okMock.exec, user, input, now);
  assert.equal(booking.userId, 'renter-1');
  assert.equal(booking.subtotalAmount, 2_000_000);
  assert.equal(booking.discountAmount, 200_000);
  assert.equal(booking.totalAmount, 1_800_000);
  assert.ok(okMock.queries.some((q) => q.text.includes('ORDER BY id FOR UPDATE')));
  assert.ok(okMock.queries.some((q) => q.text.includes('INSERT INTO bookings')));
  assert.ok(okMock.queries.some((q) => q.text.includes('INSERT INTO availability_blocks')));
  assert.ok(okMock.queries.some((q) => q.text.includes('UPDATE coupons SET used_count = used_count + 1')));

  // Case 2: Requesting 2 units when 1 is held -> 409 conflict
  await assert.rejects(
    () =>
      createBookingAtomic(
        okMock.exec,
        user,
        { ...input, items: [{ equipmentId: 'fx6', quantity: 2 }] },
        now,
      ),
    (err: unknown) => err instanceof ValidationError && err.statusCode === 409,
  );

  // Case 3: Coupon quota exhausted -> 400
  const exhaustedMock = createFakeExecutor((sql) => {
    if (sql.includes('FROM equipment')) {
      return {
        rows: [
          {
            id: 'fx6',
            title: 'Sony FX6',
            brand: 'Sony',
            category: 'cameras',
            sku: 'FX6',
            daily_rate: '1000000',
            total_units: 2,
            summary: 'Camera',
            image_key: 'cam',
            unit_type: 'day',
            is_active: true,
          },
        ],
      };
    }
    if (sql.includes('FROM availability_blocks')) return { rows: [] };
    if (sql.includes('FROM coupons')) {
      return {
        rows: [
          {
            id: 'SAVE10',
            code: 'SAVE10',
            title: 'Save 10%',
            discount_type: 'percent',
            discount_value: '10',
            min_order_amount: '0',
            usage_limit: 5,
            used_count: 5,
            is_active: true,
          },
        ],
      };
    }
    return { rows: [] };
  });

  await assert.rejects(
    () => createBookingAtomic(exhaustedMock.exec, user, input, now),
    (err: unknown) => err instanceof ValidationError && err.statusCode === 400,
  );
});

test('cancelBookingAtomic rejects non-owner and updateBookingChecklistAtomic advances status', async () => {
  const cancelMock = createFakeExecutor((sql) => {
    if (sql.includes('SELECT id, user_id, status FROM bookings')) {
      return { rows: [{ id: 'bk-1', user_id: 'owner-1', status: 'confirmed' }] };
    }
    return { rows: [] };
  });

  await assert.rejects(
    () =>
      cancelBookingAtomic(cancelMock.exec, 'bk-1', {
        uid: 'stranger',
        email: 'x@example.com',
        emailVerified: true,
        isAdmin: false,
      }),
    (err: unknown) => err instanceof ValidationError && err.statusCode === 403,
  );

  await cancelBookingAtomic(cancelMock.exec, 'bk-1', {
    uid: 'owner-1',
    email: 'owner@example.com',
    emailVerified: true,
    isAdmin: false,
  });
  assert.ok(cancelMock.queries.some((q) => q.text.includes("UPDATE availability_blocks SET status = 'cancelled'")));

  const checkMock = createFakeExecutor((sql) => {
    if (sql.includes('SELECT id, status FROM bookings')) {
      return { rows: [{ id: 'bk-1', status: 'confirmed' }] };
    }
    return { rows: [] };
  });
  const res = await updateBookingChecklistAtomic(
    checkMock.exec,
    'bk-1',
    'pickup',
    { items: [{ key: 'k1', label: 'QC OK', checked: true }] },
    'admin@example.com',
  );
  assert.equal(res.status, 'checked_out');
  assert.ok(checkMock.queries.some((q) => q.text.includes('UPDATE availability_blocks SET status = $2')));
});

test('upsertCoupon cleans up legacy mismatched id/code rows while preserving usedCount, and deleteCoupon matches case-insensitively', async () => {
  const upsertMock = createFakeExecutor((sql) => {
    if (sql.includes('SELECT * FROM coupons')) {
      return {
        rows: [
          {
            id: 'legacy-uuid',
            code: 'promo10',
            title: 'Old Promo',
            discount_type: 'percent',
            discount_value: '10',
            min_order_amount: '0',
            usage_limit: 50,
            used_count: 4,
            is_active: true,
          },
        ],
      };
    }
    return { rows: [] };
  });

  const saved = await upsertCoupon(upsertMock.exec, 'PROMO10', {
    code: 'PROMO10',
    title: 'Updated Promo',
    discountType: 'percent',
    discountValue: 15,
    minOrderAmount: 500_000,
    usageLimit: 50,
    usedCount: 0,
    isActive: true,
  });
  assert.equal(saved.id, 'PROMO10');
  assert.equal(saved.usedCount, 4);
  assert.ok(
    upsertMock.queries.some(
      (q) => q.text === 'DELETE FROM coupons WHERE id = $1' && q.params?.[0] === 'legacy-uuid',
    ),
  );
  assert.ok(upsertMock.queries.some((q) => q.text.includes('INSERT INTO coupons')));

  const seedMock = createFakeExecutor(() => ({ rows: [] }));
  const seeded = await seedCoupons(seedMock.exec, [
    {
      code: 'AM20',
      title: 'AM 20%',
      discountType: 'percent',
      discountValue: 20,
      minOrderAmount: 1_000_000,
      usageLimit: 10,
      isActive: true,
    },
  ]);
  assert.equal(seeded.length, 1);
  assert.equal(seeded[0].code, 'AM20');

  const delMock = createFakeExecutor(() => ({ rows: [] }));
  await deleteCoupon(delMock.exec, 'koru10');
  assert.deepEqual(delMock.queries[0]?.params, ['koru10', 'KORU10']);
  assert.ok(delMock.queries[0]?.text.includes('UPPER(id) = $2 OR UPPER(code) = $2'));

  await assert.rejects(
    () => deleteCoupon(delMock.exec, '   '),
    (err: unknown) => err instanceof ValidationError && err.statusCode === 400,
  );
});

