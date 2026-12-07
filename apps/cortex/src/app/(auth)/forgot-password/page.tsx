/**
 * Forgot password — public, like /login, and in the same bare `(auth)` layout
 * (wordmark + centred column, no app shell). Reached from the "forgot password?"
 * link under the login form's password field.
 *
 * The emailed link lands on /confirm (token_hash → session) and goes on to
 * /set-password, the same door the candidate invite uses (ARCHITECTURE.md #31).
 *
 * No identity guard: a signed-in user asking for a reset link is harmless, and
 * the screen reveals nothing about any account.
 */
import { ForgotPasswordForm } from "./ForgotPasswordForm";

export default function ForgotPasswordPage() {
  return <ForgotPasswordForm />;
}
