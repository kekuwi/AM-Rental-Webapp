# Security Specification — Silverframe Film Equipment Rental

## 1. Data Invariants
1. **Identity Integrity**: Every booking (`bookings/{bookingId}`) and availability hold (`availability_blocks/{blockId}`) MUST have `userId` / `ownerId` equal to `request.auth.uid` on create and immutable thereafter.
2. **PII Isolation**: Customer production titles, contact names, and contact emails reside ONLY in `bookings/{bookingId}` and are strictly readable only by the owning `userId` or verified admin (`kekuwi0910@gmail.com`). `availability_blocks/{blockId}` contains zero PII.
3. **Referential & Atomic Integrity**: Every `availability_blocks/{blockId}` MUST reference an existing `/equipment/{equipmentId}` via `exists(...)` and be committed atomically with its parent `/bookings/{bookingId}` via `getAfter(...)`, verifying `userId == request.auth.uid`, `status == 'confirmed'`, and matching `startDate` / `endDate`.
4. **Temporal Integrity**: `createdAt` and `updatedAt` MUST match `request.time`; `createdAt` is immutable on update.
5. **Terminal State & Audit Locking**: Once a booking or availability block reaches `cancelled` or `returned`, non-admin users cannot transition or mutate it further, and non-admins can only delete `confirmed` or `cancelled` records (never `checked_out` or `returned`).
6. **Verified Auth Gate**: All writes require `request.auth != null && request.auth.token.email_verified == true`.
7. **Strict Schema & Bounds**: Every string has explicit `.size()` limits; `lineItems` is capped at `<= 10` with strict field/range checks; `quantity` is bounded `[1, 50]`; `paymentMethod` is restricted to `['bank_transfer', 'qris']`; `fulfillmentMethod` is restricted to `['pickup', 'delivery']` (hourly slot `05:00`–`21:00` required only on `'delivery'`, omitted on `'pickup'`), `returnMethod` is restricted to `['drop_off', 'pickup']` (`return*` map coords/address/fee and hourly slot `06:00`–`00:00`/`24:00` required on `'pickup'`, omitted on `'drop_off'`), with coordinate bounds (`[-90, 90]`, `[-180, 180]`), radius (`[0, 150]` km), address (`4–240` chars), notes (`<= 200` chars), fee bounds (`[0, 50000000]`), `contactPhone` (`8–25` chars), and `termsAccepted == true` on create; shadow fields are rejected via `keys().hasOnly(...)`.
8. **Coupon & Settings Access Control**: Only verified house admins can create, edit, deactivate, or delete `/coupons/{couponId}` or update `/settings/store_config`. Verified renters may only atomically increment `usedCount` by `1` on an active, under-limit coupon during checkout.

## 2. "Dirty Dozen" Adversarial Payloads (All Must Yield `PERMISSION_DENIED`)
1. **Identity Spoofing on Booking Create**: `{ userId: "other_uid", ... }` -> Rejected (`incoming().userId == request.auth.uid`).
2. **Shadow Field Injection on Booking Create**: `{ ..., isPaid: true, discountOverride: 100 }` -> Rejected (`keys().hasOnly(...)`).
3. **Orphan Availability Block (Missing Equipment)**: `{ equipmentId: "nonexistent_cam", ... }` -> Rejected (`exists(/databases/$(database)/documents/equipment/...)`).
4. **Detached or Hijacked Availability Block**: Creating `availability_blocks/blk1` without creating the caller's matching `bookings/bk1` (`userId`, `confirmed`, `startDate`, `endDate`) -> Rejected (`getAfter(/databases/$(database)/documents/bookings/...)`).
5. **Unverified Email Write**: Signed in with `email_verified: false` trying to create a booking -> Rejected (`isVerified()`).
6. **Spoofed Admin Email**: Email set to `kekuwi0910@gmail.com` with `email_verified: false` attempting equipment update -> Rejected (`email_verified == true` check in `isAdmin()`).
7. **Cross-User PII Read**: User B calling `getDoc` or `getDocs` on User A's `bookings/{bookingId}` -> Rejected (`existing().userId == request.auth.uid`).
8. **Blanket List Query on Bookings**: User A querying `collection(db, 'bookings')` without `where('userId', '==', uid)` -> Rejected (`allow list` requires `resource.data.userId == request.auth.uid`).
9. **Client Timestamp Forgery**: `{ createdAt: "2020-01-01T00:00:00Z", ... }` instead of `serverTimestamp()` -> Rejected (`incoming().createdAt == request.time`).
10. **Terminal State Resurrection**: Updating a `cancelled` booking back to `confirmed` -> Rejected (`existing().status == 'confirmed' && incoming().status == 'cancelled'`).
11. **Price / Date Tampering on Cancel**: Owner updating `totalAmount: 0` or `startDate` while cancelling -> Rejected (`affectedKeys().hasOnly(['status', 'updatedAt'])`).
12. **ID Poisoning / Denial of Wallet**: Creating doc with 1,500-char ID or 1MB `itemsSummary` string -> Rejected (`isValidId()` <= 128 chars, `itemsSummary.size() <= 400`).
