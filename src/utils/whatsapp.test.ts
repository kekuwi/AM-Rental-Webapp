import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDefaultWhatsAppMessage,
  buildWhatsAppUrl,
  formatWhatsAppDisplay,
  isValidWhatsAppInput,
  normalizeWhatsAppNumber,
} from './whatsapp.ts';

test('normalizeWhatsAppNumber handles Indonesian and international formats safely', () => {
  assert.equal(normalizeWhatsAppNumber('0812-3456-7890'), '6281234567890');
  assert.equal(normalizeWhatsAppNumber('+62 812 3456 7890'), '6281234567890');
  assert.equal(normalizeWhatsAppNumber('6281234567890'), '6281234567890');
  assert.equal(normalizeWhatsAppNumber('81234567890'), '6281234567890');
  assert.equal(normalizeWhatsAppNumber('006281234567890'), '6281234567890');
  assert.equal(normalizeWhatsAppNumber('   '), '');
  assert.equal(normalizeWhatsAppNumber('12345'), '');
  assert.equal(normalizeWhatsAppNumber('not-a-phone'), '');
  assert.equal(normalizeWhatsAppNumber('6281234567890123456'), '');
});

test('isValidWhatsAppInput allows empty optional field and rejects malformed numbers', () => {
  assert.equal(isValidWhatsAppInput(''), true);
  assert.equal(isValidWhatsAppInput('   '), true);
  assert.equal(isValidWhatsAppInput(undefined), true);
  assert.equal(isValidWhatsAppInput('081234567890'), true);
  assert.equal(isValidWhatsAppInput('+62 811-2233-4455'), true);
  assert.equal(isValidWhatsAppInput('0812'), false);
  assert.equal(isValidWhatsAppInput('abc'), false);
});

test('formatWhatsAppDisplay formats Indonesian numbers cleanly', () => {
  assert.equal(formatWhatsAppDisplay('081234567890'), '+62 812-3456-7890');
  assert.equal(formatWhatsAppDisplay('628123456789'), '+62 812-3456-789');
  assert.equal(formatWhatsAppDisplay(''), '');
  assert.equal(formatWhatsAppDisplay('invalid'), '');
});

test('buildWhatsAppUrl constructs safe wa.me links with encoded message', () => {
  assert.equal(buildWhatsAppUrl(''), null);
  assert.equal(buildWhatsAppUrl('123'), null);
  assert.equal(buildWhatsAppUrl('0812-3456-7890'), 'https://wa.me/6281234567890');
  const msg = buildDefaultWhatsAppMessage('AM Rental');
  assert.equal(
    buildWhatsAppUrl('0812-3456-7890', msg),
    `https://wa.me/6281234567890?text=${encodeURIComponent(msg)}`,
  );
});
