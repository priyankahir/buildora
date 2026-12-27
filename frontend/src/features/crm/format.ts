import { LABELS, normalizePhone, type LeadDto } from '@buildora/shared';
import { formatMoney } from '@/lib/format';

/** "₹40L – ₹55L" (compact) or "₹40,00,000.00 – ₹55,00,000.00"; "Up to …" / "From …". */
export function formatBudget(
  lead: Pick<LeadDto, 'budgetMin' | 'budgetMax'>,
  { compact = false }: { compact?: boolean } = {},
): string {
  const money = (v: string) => formatMoney(v, 'INR', { compact });
  const { budgetMin: min, budgetMax: max } = lead;
  if (min && max) return min === max ? money(min) : `${money(min)} – ${money(max)}`;
  if (max) return `Up to ${money(max)}`;
  if (min) return `From ${money(min)}`;
  return '—';
}

/** "2BHK · Apartment" from the lead's preferences (or "—"). */
export function formatPreference(
  lead: Pick<LeadDto, 'preferredUnitType' | 'preferredConfiguration'>,
): string {
  const parts = [
    lead.preferredConfiguration,
    lead.preferredUnitType ? LABELS.unitType[lead.preferredUnitType] : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : '—';
}

/** tel: link target ("+919812345678"), or null when the number cannot be dialled. */
export function telHref(phone: string): string | null {
  const normalized = normalizePhone(phone);
  return normalized ? `tel:${normalized}` : null;
}

/** WhatsApp click-to-chat link (wa.me takes the number without "+"). */
export function whatsappHref(phone: string): string | null {
  const normalized = normalizePhone(phone);
  return normalized ? `https://wa.me/${normalized.slice(1)}` : null;
}

/**
 * mailto: link target. `?`, `&`, `#` and `%` are escaped: they would otherwise add
 * mailto parameters ("x?bcc=spy@…") to addresses stored before stricter validation.
 */
export function mailtoHref(email: string): string {
  return `mailto:${email.replace(/[?&#%]/g, (ch) => encodeURIComponent(ch))}`;
}
