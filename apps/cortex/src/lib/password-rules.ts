/**
 * THE password rule of the app — one definition, used by every form (live
 * checklist + submit gate) AND re-checked by every server action that sets a
 * password (signup, /set-password, My account). Never trust the client's gate.
 *
 * Mirrors the Supabase project's password policy: at least 8 characters, with a
 * lowercase English letter, an uppercase English letter and a digit, and at most
 * 72 bytes (the bcrypt limit). Symbols are allowed but not required. Hebrew
 * letters count toward the length only.
 *
 * Pure and framework-free, so it is safe in client and server bundles alike.
 */
export const PASSWORD_MIN_LENGTH = 8;

/**
 * The upper limit, in UTF-8 BYTES — GoTrue (bcrypt) refuses anything longer.
 * English letters, digits and symbols are 1 byte each, so this is "72 characters"
 * for them; a Hebrew letter is 2 bytes. Without this rule an over-long password
 * would show every ✓ and still be refused by the server.
 */
export const PASSWORD_MAX_BYTES = 72;

const utf8Length = (pw: string) => new TextEncoder().encode(pw).length;

/**
 * The requirements, in display order. Each maps to a `password.*` i18n key.
 * `onlyWhenUnmet` rules are hidden from the checklist while they pass (the max
 * length is met by almost every password — a permanent ✓ would only add noise).
 */
export const PASSWORD_RULES = [
  {
    key: "minLength",
    test: (pw: string) => pw.length >= PASSWORD_MIN_LENGTH,
    onlyWhenUnmet: false,
  },
  { key: "upper", test: (pw: string) => /[A-Z]/.test(pw), onlyWhenUnmet: false },
  { key: "lower", test: (pw: string) => /[a-z]/.test(pw), onlyWhenUnmet: false },
  { key: "digit", test: (pw: string) => /[0-9]/.test(pw), onlyWhenUnmet: false },
  {
    key: "maxLength",
    test: (pw: string) => utf8Length(pw) <= PASSWORD_MAX_BYTES,
    onlyWhenUnmet: true,
  },
] as const;

export type PasswordRuleKey = (typeof PASSWORD_RULES)[number]["key"];

/** Which requirements this password meets. */
export function checkPasswordRules(pw: string): Record<PasswordRuleKey, boolean> {
  return Object.fromEntries(PASSWORD_RULES.map((r) => [r.key, r.test(pw)])) as Record<
    PasswordRuleKey,
    boolean
  >;
}

/** True when every requirement is met. */
export function isPasswordStrong(pw: string): boolean {
  return PASSWORD_RULES.every((r) => r.test(pw));
}

/**
 * Make a RANDOM, never-disclosed temp password (staff add, candidate invite)
 * acceptable to the project's password policy. A random base64url string almost
 * always has every character class — but "almost" means an occasional failed
 * user creation (e.g. no digit in ~0.4% of 32-char strings). Appending one of
 * each class makes it always pass, without weakening the random part.
 */
export function satisfyPasswordPolicy(randomSecret: string): string {
  return `${randomSecret}Aa1`;
}
