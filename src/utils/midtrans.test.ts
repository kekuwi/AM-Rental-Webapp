import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  buildMidtransChargePayload,
  detectMidtransKeyMistake,
  extractMidtransErrorMessage,
  extractPaymentInstructions,
  getMidtransBaseUrl,
  isValidEmailAddress,
  isValidOrderId,
  mapMidtransTransactionStatus,
  normalizeMidtransServerKey,
  resolveMidtransGatewayMode,
  sanitizeHeaderValue,
  verifyMidtransWebhookSignature,
} from './midtrans.ts';

test('Midtrans base URL switches cleanly between Sandbox and Production', () => {
  assert.equal(getMidtransBaseUrl(false), 'https://api.sandbox.midtrans.com');
  assert.equal(getMidtransBaseUrl(true), 'https://api.midtrans.com');

  assert.equal(normalizeMidtransServerKey(' "SB-Mid-server-abc" '), 'SB-Mid-server-abc');
  assert.deepEqual(resolveMidtransGatewayMode('SB-Mid-server-abc', 'true'), {
    isProduction: false,
    mode: 'sandbox',
  });
  assert.deepEqual(resolveMidtransGatewayMode('Mid-server-abc', 'false'), {
    isProduction: true,
    mode: 'production',
  });
  assert.ok(detectMidtransKeyMistake('SB-Mid-client-xyz'));
  assert.equal(detectMidtransKeyMistake('SB-Mid-server-xyz'), null);

  assert.equal(
    extractMidtransErrorMessage(
      {
        status_message: 'One or more parameters in the payload are invalid.',
        validation_messages: ['qris amount exceeds limit'],
      },
      400,
    ),
    'qris amount exceeds limit',
  );
  assert.equal(
    extractMidtransErrorMessage(
      {
        error_messages: ['Access denied due to unauthorized transaction'],
      },
      401,
    ),
    'Access denied due to unauthorized transaction',
  );
});

test('buildMidtransChargePayload creates BCA VA and QRIS Core API payloads with 10-minute expiry', () => {
  const fixedNow = new Date('2026-12-08T12:00:00.000Z');

  const bcaPayload = buildMidtransChargePayload(
    {
      orderId: 'bk-test-bca-1',
      grossAmount: 41_000_000,
      paymentMethod: 'bank_transfer',
      customerName: 'Ari Wibowo',
      customerEmail: 'ari@silverframe.test',
      productionTitle: 'Solstice Unit A',
      billableDays: 2,
      items: [{ id: 'sony-venice-2', title: 'Sony VENICE 2', dailyRate: 20_500_000, quantity: 1 }],
    },
    fixedNow,
  );

  assert.equal(bcaPayload.payment_type, 'bank_transfer');
  assert.deepEqual(bcaPayload.bank_transfer, { bank: 'bca' });
  assert.deepEqual(bcaPayload.custom_expiry, {
    order_time: '2026-12-08 19:00:00 +0700',
    expiry_duration: 10,
    unit: 'minute',
  });

  const qrisPayload = buildMidtransChargePayload(
    {
      orderId: 'bk-test-qris-1',
      grossAmount: 6_400_000,
      paymentMethod: 'qris',
      customerName: 'Dewi Lestari',
      customerEmail: 'dewi@silverframe.test',
      productionTitle: 'Audio Package',
      billableDays: 2,
      items: [{ id: 'sd-833', title: 'Sound Devices 833', dailyRate: 3_200_000, quantity: 1 }],
    },
    fixedNow,
  );

  assert.equal(qrisPayload.payment_type, 'qris');
  assert.deepEqual(qrisPayload.qris, { acquirer: 'gopay' });
  assert.equal(isValidOrderId('bk-test-qris-1'), true);
  assert.equal(isValidOrderId('../evil'), false);
});

test('verifyMidtransWebhookSignature validates SHA-512 webhook signatures', () => {
  const serverKey = 'SB-Mid-server-TESTKEY123';
  const orderId = 'bk-abc-123';
  const statusCode = '200';
  const grossAmount = '41000000.00';

  const validSig = createHash('sha512')
    .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
    .digest('hex');

  assert.equal(
    verifyMidtransWebhookSignature({
      orderId,
      statusCode,
      grossAmount,
      serverKey,
      signatureKey: validSig,
    }),
    true,
  );

  assert.equal(
    verifyMidtransWebhookSignature({
      orderId,
      statusCode,
      grossAmount,
      serverKey,
      signatureKey: validSig.replace(/^./, validSig[0] === 'a' ? 'b' : 'a'),
    }),
    false,
  );
});

test('extractPaymentInstructions and status mapping parse BCA VA and QRIS responses', () => {
  assert.equal(mapMidtransTransactionStatus('settlement'), 'paid');
  assert.equal(mapMidtransTransactionStatus('capture', 'accept'), 'paid');
  assert.equal(mapMidtransTransactionStatus('pending'), 'pending');
  assert.equal(mapMidtransTransactionStatus('expire'), 'expired');
  assert.equal(mapMidtransTransactionStatus('cancel'), 'failed');

  const bcaRes = extractPaymentInstructions(
    {
      order_id: 'bk-va-1',
      transaction_id: 'tx-va-1',
      payment_type: 'bank_transfer',
      transaction_status: 'pending',
      gross_amount: '41000000.00',
      expiry_time: '2026-12-08 20:10:00',
      va_numbers: [{ bank: 'bca', va_number: '12345678901' }],
    },
    'bank_transfer',
  );
  assert.equal(bcaRes.vaBank, 'BCA');
  assert.equal(bcaRes.vaNumber, '12345678901');
  assert.equal(bcaRes.paymentStatus, 'pending');
  assert.ok(bcaRes.expiresAtIso);

  const qrisRes = extractPaymentInstructions(
    {
      order_id: 'bk-qris-1',
      transaction_id: 'tx-qris-1',
      payment_type: 'qris',
      transaction_status: 'settlement',
      gross_amount: '6400000.00',
      qr_string: '00020101021226680016ID.CO.GOPAY.WWW',
      actions: [
        {
          name: 'generate-qr-code',
          url: 'https://api.sandbox.midtrans.com/v2/qris/tx-qris-1/qr-code',
        },
      ],
    },
    'qris',
  );
  assert.equal(qrisRes.paymentStatus, 'paid');
  assert.equal(qrisRes.qrString, '00020101021226680016ID.CO.GOPAY.WWW');
  assert.match(qrisRes.qrImageUrl || '', /qr-code$/);

  const unsafeQrRes = extractPaymentInstructions(
    {
      order_id: 'bk-qris-unsafe',
      transaction_id: 'tx-qris-unsafe',
      payment_type: 'qris',
      transaction_status: 'pending',
      gross_amount: '500000.00',
      actions: [
        {
          name: 'generate-qr-code',
          url: 'http://user:pass@evil.example/qr.png',
        },
      ],
    },
    'qris',
  );
  assert.equal(unsafeQrRes.qrImageUrl, undefined);
});

test('sanitizeHeaderValue strips CRLF/null bytes and isValidEmailAddress validates emails', () => {
  assert.equal(
    sanitizeHeaderValue('  Solstice\r\nBcc: evil@attacker.com\0\nUnit A  '),
    'Solstice Bcc: evil@attacker.com Unit A',
  );
  assert.equal(isValidEmailAddress('producer@studio.id'), true);
  assert.equal(isValidEmailAddress('bad\r\n@studio.id'), false);
  assert.equal(isValidEmailAddress('not-an-email'), false);
  assert.equal(isValidEmailAddress(''), false);
  assert.equal(isValidEmailAddress(null), false);
});
