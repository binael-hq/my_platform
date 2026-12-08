/**
 * THE password rule, as the app imports it. The ONE definition lives in
 * `@platform/auth` (packages/auth/src/password-policy.ts), so the signup seam,
 * every form (live checklist + submit gate) and every server action that sets a
 * password (signup, /set-password, My account) check exactly the same rule.
 * Never trust the client's gate — the server actions re-check it.
 *
 * Imported from the `@platform/auth/password-policy` SUBPATH, never the package
 * root: client components use this file, and the root barrel would pull every
 * server-side provisioning seam into the browser bundle.
 *
 * Kept as a module (not inlined at each import site) so the app has one stable
 * import path, and the framework-free cores (candidates/invite-core.ts) can reach
 * it by RELATIVE path from the packages/db verification harness.
 */
export {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_BYTES,
  PASSWORD_RULES,
  checkPasswordRules,
  isPasswordStrong,
  satisfyPasswordPolicy,
} from "@platform/auth/password-policy";
export type { PasswordRuleKey } from "@platform/auth/password-policy";
