/**
 * THE password rule of the platform — ONE definition (ARCHITECTURE.md #43, #44).
 *
 * Used by the auth seams in this package (self-service signup refuses a password
 * that breaks it) AND by the Cortex app, which re-exports it from
 * apps/cortex/src/lib/password-rules.ts for its forms (live checklist + submit
 * gate) and its server actions. One source, so the seam, the forms and the
 * server actions can never drift apart.
 *
 * Mirrors the Supabase project's password policy: at least 8 characters, with a
 * lowercase English letter, an uppercase English letter and a digit, and at most
 * 72 bytes (the bcrypt limit). Symbols are allowed but not required. Hebrew
 * letters count toward the length only.
 *
 * Pure, no imports, framework-free — safe in client and server bundles alike.
 */
export const PASSWORD_MIN_LENGTH = 8;

/**
 * The upper limit, in UTF-8 BYTES — GoTrue (bcrypt) refuses anything longer.
 * English letters, digits and symbols are 1 byte each, so this is "72 characters"
 * for them; a Hebrew letter is 2 bytes. Without this rule an over-long password
 * would pass every other check and still be refused by GoTrue.
 */
export const PASSWORD_MAX_BYTES = 72;

/**
 * UTF-8 byte length, computed by hand: this package has no DOM/Node typings, so
 * no TextEncoder. Iterating with for…of walks code points (a surrogate pair is
 * one 4-byte character); a lone surrogate counts 3, exactly what TextEncoder
 * emits for it (U+FFFD).
 */
function utf8Length(pw: string): number {
  let bytes = 0;
  for (const ch of pw) {
    const cp = ch.codePointAt(0) ?? 0;
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/**
 * The requirements, in display order. Each `key` maps to a `password.*` i18n key
 * in the app. `onlyWhenUnmet` is a display hint for the app's checklist: such a
 * rule is shown only while it fails (the max length is met by almost every
 * password — a permanent ✓ would only add noise).
 */
export const PASSWORD_RULES = [
  {
    key: "minLength",
    test: (pw: string): boolean => pw.length >= PASSWORD_MIN_LENGTH,
    onlyWhenUnmet: false,
  },
  { key: "upper", test: (pw: string): boolean => /[A-Z]/.test(pw), onlyWhenUnmet: false },
  { key: "lower", test: (pw: string): boolean => /[a-z]/.test(pw), onlyWhenUnmet: false },
  { key: "digit", test: (pw: string): boolean => /[0-9]/.test(pw), onlyWhenUnmet: false },
  {
    key: "maxLength",
    test: (pw: string): boolean => utf8Length(pw) <= PASSWORD_MAX_BYTES,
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
 * acceptable to the password policy. A random base64url string almost always has
 * every character class — but "almost" means an occasional failed user creation
 * (e.g. no digit in ~0.4% of 32-char strings). Appending one of each class makes
 * it always pass, without weakening the random part. The caller keeps the random
 * part short enough for the 72-byte limit (32 chars + 3 today).
 */
export function satisfyPasswordPolicy(randomSecret: string): string {
  return `${randomSecret}Aa1`;
}
