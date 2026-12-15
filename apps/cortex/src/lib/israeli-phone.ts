/**
 * Israeli MOBILE numbers — the one place that reads, checks and formats them.
 * Pure (no DOM, no server), shared by the staff add form (client) and the
 * add_member intent (server), so the two can never disagree.
 *
 * Accepted input: 05X-XXXXXXX in any spacing/dashes/dots/parentheses, or the
 * international form +972 5X…, 972 5X…, 00972 5X… (with an optional 0 after the
 * country code, e.g. +972-050-…, which people do type).
 * Canonical form (stored, and what wa.me needs): "9725XXXXXXXX" — 12 digits.
 * Mobile only (prefix 5): WhatsApp is the point.
 */

/** "9725XXXXXXXX", or null when the input is not an Israeli mobile number. */
export function normalizeIsraeliMobile(input: string): string | null {
  // Copied from WhatsApp / contacts, numbers carry invisible direction marks
  // (LRM/RLM, embeddings, isolates) and en/em dashes — drop them all.
  const digits = input
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[\s\-\u2010-\u2015().]/g, "");
  if (!/^\+?\d+$/.test(digits)) return null;
  let local: string;
  const bare = digits.replace(/^\+/, "");
  if (bare.startsWith("00972")) local = bare.slice(5);
  else if (bare.startsWith("972")) local = bare.slice(3);
  else if (digits.startsWith("+")) return null; // another country
  else local = bare;
  if (local.startsWith("0")) local = local.slice(1);
  return /^5\d{8}$/.test(local) ? `972${local}` : null;
}

/** "050-123-4567" for a canonical "972501234567" (anything else is returned as is). */
export function formatIsraeliMobile(canonical: string): string {
  const m = /^972(5\d)(\d{3})(\d{4})$/.exec(canonical);
  return m ? `0${m[1]}-${m[2]}-${m[3]}` : canonical;
}

/** The WhatsApp chat link: to the number when known, else the contact picker. */
export function whatsappLink(text: string, canonicalPhone?: string | null): string {
  const to = canonicalPhone && /^9725\d{8}$/.test(canonicalPhone) ? canonicalPhone : "";
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`;
}
