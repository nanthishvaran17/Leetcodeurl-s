/**
 * Shared phone number normalization and direct WhatsApp URL utilities.
 * Handles Indian 10-digit numbers, leading-zero numbers (09876543210),
 * +91-prefixed numbers, and international E.164 numbers.
 */

export function normalizeWhatsAppDigits(rawPhone?: string | null): string {
  if (!rawPhone) return '';
  let digits = String(rawPhone).replace(/\D/g, '');
  if (!digits) return '';

  // 11-digit Indian number starting with 0 (e.g. 09876543210 -> 919876543210)
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = `91${digits.slice(1)}`;
  } else if (digits.length === 10) {
    // Standard 10-digit Indian mobile number
    digits = `91${digits}`;
  }

  return digits;
}

export function isValidWhatsAppPhone(rawPhone?: string | null): boolean {
  const digits = normalizeWhatsAppDigits(rawPhone);
  return digits.length >= 10 && digits.length <= 15;
}

export function formatDisplayPhone(rawPhone?: string | null): string {
  const digits = normalizeWhatsAppDigits(rawPhone);
  if (!digits) return '';
  if (digits.length === 12 && digits.startsWith('91')) {
    const local = digits.slice(2);
    return `+91 ${local.slice(0, 5)} ${local.slice(5)}`;
  }
  return `+${digits}`;
}

export function formatE164Phone(rawPhone?: string | null): string {
  const digits = normalizeWhatsAppDigits(rawPhone);
  return digits ? `+${digits}` : '';
}

export function buildWhatsAppDirectUrl(rawPhone?: string | null, message?: string): string {
  const digits = normalizeWhatsAppDigits(rawPhone);
  const encoded = message ? encodeURIComponent(message) : '';
  if (digits.length >= 10 && digits.length <= 15) {
    return encoded ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/${digits}`;
  }
  return encoded ? `https://wa.me/?text=${encoded}` : 'https://wa.me/';
}

export function openWhatsAppDirect(rawPhone?: string | null, message?: string): boolean {
  const digits = normalizeWhatsAppDigits(rawPhone);
  if (digits.length < 10 || digits.length > 15) {
    return false;
  }
  const url = buildWhatsAppDirectUrl(digits, message);
  window.open(url, '_blank', 'noopener,noreferrer');
  return true;
}
