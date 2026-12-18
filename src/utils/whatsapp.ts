export const WHATSAPP_MIN_DIGITS = 10;
export const WHATSAPP_MAX_DIGITS = 15;

export function normalizeWhatsAppNumber(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let digits = trimmed.replace(/\D+/g, '');
  if (!digits) return '';

  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  } else if (digits.startsWith('8') && digits.length >= 9 && digits.length <= 13) {
    digits = `62${digits}`;
  }

  if (digits.length < WHATSAPP_MIN_DIGITS || digits.length > WHATSAPP_MAX_DIGITS) {
    return '';
  }
  return digits;
}

export function isValidWhatsAppInput(raw: unknown): boolean {
  if (raw === undefined || raw === null) return true;
  if (typeof raw !== 'string') return false;
  if (!raw.trim()) return true;
  return normalizeWhatsAppNumber(raw).length > 0;
}

export function formatWhatsAppDisplay(raw: string | undefined | null): string {
  const digits = normalizeWhatsAppNumber(raw);
  if (!digits) return '';
  if (digits.startsWith('62')) {
    const rest = digits.slice(2);
    const groups: string[] = [];
    if (rest.length <= 4) {
      groups.push(rest);
    } else if (rest.length <= 8) {
      groups.push(rest.slice(0, 3), rest.slice(3));
    } else {
      groups.push(rest.slice(0, 3), rest.slice(3, 7), rest.slice(7));
    }
    return `+62 ${groups.join('-')}`;
  }
  return `+${digits}`;
}

export function buildDefaultWhatsAppMessage(houseName = 'AM Rental'): string {
  const name = houseName.trim() || 'AM Rental';
  return `Halo ${name}, saya ingin menanyakan ketersediaan dan informasi sewa peralatan.`;
}

export function buildWhatsAppUrl(
  rawNumber: string | undefined | null,
  message?: string,
): string | null {
  const digits = normalizeWhatsAppNumber(rawNumber);
  if (!digits) return null;
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text) return `https://wa.me/${digits}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
