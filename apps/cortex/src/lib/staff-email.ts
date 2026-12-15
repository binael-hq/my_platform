/**
 * Internal email for an employee who has no email of their own (ARCHITECTURE.md #48).
 *
 * The staff tool may add an employee by phone only. Supabase accounts need an
 * email, so the account gets `<9725XXXXXXXX>@staff.binael.co`, built from the
 * normalized phone. Nobody receives mail there: the employee enters with the
 * manager's one-time link, then signs in with phone + password (the login form
 * turns a phone back into this address). No screen shows it; every screen that
 * would show an email shows the phone instead (`contactLabel`).
 *
 * One phone → one address, and Supabase keeps emails unique, so two employees
 * can never share one. The add path also refuses a phone whose address already
 * exists (`phoneInUse`), so it never links someone else's account. Self-signup
 * refuses the domain.
 *
 * Pure functions, no imports from the server: used by client views too.
 */
import { formatIsraeliMobile, normalizeIsraeliMobile } from "./israeli-phone";

export const STAFF_EMAIL_DOMAIN = "staff.binael.co";

/** The internal address for a CANONICAL phone (`9725XXXXXXXX`). */
export function internalStaffEmail(canonicalPhone: string): string {
  return `${canonicalPhone}@${STAFF_EMAIL_DOMAIN}`;
}

/** Is this address in the internal staff domain (any case, any spacing)? */
export function isInternalStaffEmail(email: string | null | undefined): boolean {
  return (email ?? "").trim().toLowerCase().endsWith(`@${STAFF_EMAIL_DOMAIN}`);
}

/** The canonical phone behind an internal address; null for any other address. */
export function internalStaffPhone(email: string | null | undefined): string | null {
  if (!isInternalStaffEmail(email)) return null;
  const local = (email ?? "").trim().split("@")[0] ?? "";
  return /^9725\d{8}$/.test(local) ? local : null;
}

/** What to SHOW for an account's email: the phone (050-123-4567) for an internal
 * address, the address itself otherwise. */
export function contactLabel(email: string | null | undefined): string {
  const phone = internalStaffPhone(email);
  return phone ? formatIsraeliMobile(phone) : (email ?? "");
}

/** A name to show when the account has no display name: the phone for an
 * internal address, the email's local part otherwise. */
export function fallbackName(email: string | null | undefined): string {
  const phone = internalStaffPhone(email);
  if (phone) return formatIsraeliMobile(phone);
  return (email ?? "").split("@")[0] ?? "";
}

/**
 * The login form's single "phone or email" field → the email to sign in with.
 * Anything with "@" is an email (trimmed). Otherwise an Israeli mobile becomes its
 * internal address. Anything else is returned trimmed (GoTrue then refuses it like
 * any wrong credential — same answer, nothing disclosed).
 */
export function loginEmailFor(identifier: string): string {
  const v = identifier.trim();
  if (v.includes("@")) return v;
  const phone = normalizeIsraeliMobile(v);
  return phone ? internalStaffEmail(phone) : v;
}

/** Does the "phone or email" value look like a phone (no "@", a valid mobile)? */
export function isPhoneIdentifier(identifier: string): boolean {
  const v = identifier.trim();
  return !v.includes("@") && normalizeIsraeliMobile(v) !== null;
}
