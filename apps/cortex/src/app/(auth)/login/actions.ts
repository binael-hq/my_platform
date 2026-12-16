"use server";

import { redirect } from "next/navigation";
import { signIn, signUpWithNewOrganization } from "@platform/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createCortexAdminClient } from "@/lib/supabase/admin";
import type { MessageKey } from "@/i18n";
import { isPasswordStrong } from "@/lib/password-rules";
import { isInternalStaffEmail, loginEmailFor } from "@/lib/staff-email";
import { landingAfterSignIn, readNext } from "@/lib/post-auth-next";
import { startEmailConfirmation } from "@/lib/email-confirm-server";

export interface LoginState {
  /** A `login.*` i18n key, or null. NEVER a raw server message — see below. */
  error: MessageKey | null;
  /**
   * After a successful sign-in: where to go, as a same-origin path built on the
   * server (`landingAfterSignIn` over the sanitised `next`). The form goes there
   * with a FULL page load — see loginAction.
   */
  to?: string;
}

/**
 * Map a sign-in failure onto a translated key.
 *
 * WE NEVER RENDER `err.message`. It is written for developers, is not
 * translated (so it would surface in English inside a Hebrew RTL page), and it
 * can disclose whether an address is registered.
 *
 * ON 401 vs 403 — the standing rule is that they are different answers needing
 * different actions: 401 is "not authenticated, the credentials are wrong, retry
 * and you can succeed"; 403 is "authenticated, but not permitted — retrying
 * cannot help, only an administrator can". Collapsing them tells a 403 user to
 * keep typing a password that is already correct.
 *
 * THE SEAM DOES NOT CARRY THE STATUS. `@platform/auth`'s `SignInResult` is
 * `{ user, error: string | null }` — the HTTP status is discarded before it
 * reaches us, so we cannot branch on it here without changing that package. We
 * deliberately do NOT re-issue signInWithPassword just to read the status: that
 * would be a second failed auth attempt per failure, against real auth, counting
 * toward rate limits. So we match Supabase's own stable error text, and default
 * to the generic key rather than guessing.
 *
 * In practice Cortex's real 403-shaped case is not reachable from this form at
 * all: "authenticated but not permitted to proceed" here means *has no
 * organization*, which happens AFTER a successful sign-in and is handled by
 * requireSession() redirecting to /no-organization.
 */
function toErrorKey(message: string): MessageKey {
  const m = message.toLowerCase();
  // 400/401 from GoTrue — the overwhelmingly common case.
  if (m.includes("invalid login credentials") || m.includes("invalid credentials")) {
    return "login.invalidCredentials";
  }
  if (m.includes("email not confirmed")) return "login.invalidCredentials";
  // 403 from GoTrue — the account exists and authenticates, but is refused.
  if (m.includes("banned") || m.includes("disabled") || m.includes("not allowed")) {
    return "login.notPermitted";
  }
  return "login.failed";
}

/**
 * Sign in, then land on Home. On failure returns a translated key for the form
 * to render; the raw error never reaches the client.
 */
export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  // "Phone or email": a phone becomes the employee's internal address (#48).
  const email = loginEmailFor(String(formData.get("email") ?? ""));
  const password = String(formData.get("password") ?? "");
  // The form's hidden `next` — never trusted, sanitised by lib/safe-next.ts (#53).
  const next = readNext(formData.get("next"));

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "login.notConfigured" };

  const { user, error } = await signIn(supabase, email, password);
  if (error) return { error: toErrorKey(error) };

  // Land on `next` (default Home). requireSession() there decides what the user
  // actually sees — including the no-organization state. A "no password yet"
  // account with a real `next` goes to the forced set-password screen carrying it.
  //
  // RETURNED, NOT redirect() (ARCHITECTURE.md #78): when the landing page itself
  // redirects on the server (requireSession() → /no-organization, /set-password,
  // /verify-email), Next 16's client router turns the action's redirect + that
  // second redirect into a hard navigation thrown from inside its own render,
  // which crashes with React error #310 ("This page couldn't load"). The form
  // does a full page load instead, so the server's redirects are plain HTTP ones.
  return { error: null, to: landingAfterSignIn(user, next) };
}

export interface SignupState {
  /** A `signup.*` i18n key, or null. NEVER a raw server message — same rule as login. */
  error: MessageKey | null;
}

/**
 * Map a `signUpWithNewOrganization` error key onto a translated `signup.*` key.
 *
 * The seam validates (email regex, the SAME platform password rule the forms
 * show, non-empty org/display name) and returns a short stable key; we never
 * render the raw key. `invalidPassword` covers both our rule and GoTrue refusing
 * the password (e.g. its leaked-password check) — one "too weak" message either
 * way. signupAction also checks the rule BEFORE the seam (no service client is
 * even built for a weak password). Anything unrecognized collapses to `failed`.
 */
function toSignupErrorKey(key: string): MessageKey {
  switch (key) {
    case "invalidEmail":
      return "signup.invalidEmail";
    case "invalidName":
      return "signup.invalidName";
    case "invalidOrgName":
      return "signup.invalidOrgName";
    case "invalidPassword":
      return "password.weak";
    case "emailExists":
      return "signup.emailExists";
    default:
      return "signup.failed";
  }
}

/**
 * Self-service signup: provision a new organization + its owner, then sign that
 * owner in and land on Home. Provisioning needs the service-role client (the
 * seam bypasses RLS to create the tenant); the sign-in that follows uses the
 * normal RLS server client to set the session cookies, exactly as loginAction.
 */
export async function signupAction(_prev: SignupState, formData: FormData): Promise<SignupState> {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const displayName = String(formData.get("displayName") ?? "");
  // organizationName may be absent from the form entirely (Model A: the org is
  // created invisibly, named after the user). That is expected now.
  const organizationName = String(formData.get("organizationName") ?? "");
  const next = readNext(formData.get("next"));

  // Model A fallbacks: name and org are optional in the UI, but the seam requires
  // both non-empty. Derive them here so empty values never reach it — display name
  // falls back to the email's local part, and the org is named after the user.
  // Email/password are left untouched so the seam's own rules still apply.
  const emailTrim = email.trim();
  const finalDisplayName = displayName.trim() || emailTrim.split("@")[0] || emailTrim;
  const finalOrgName = organizationName.trim() || finalDisplayName;

  // The app's password rule (lib/password-rules.ts) — the same one the form shows.
  // Checked before anything is provisioned; never trust the client's gate.
  if (!isPasswordStrong(password)) return { error: "password.weak" };

  // The internal staff domain is built by the staff tool from a phone, never
  // chosen (#48): nobody signs up with it.
  if (isInternalStaffEmail(emailTrim)) return { error: "signup.invalidEmail" };

  // The admin client FAILS LOUD (throws) when the secret key is absent. Here we
  // want the login surface to degrade, not stack-trace, so we catch and report
  // notConfigured — mirroring loginAction's null-client handling.
  let serviceClient;
  try {
    serviceClient = createCortexAdminClient();
  } catch {
    return { error: "signup.notConfigured" };
  }

  const { error } = await signUpWithNewOrganization(serviceClient, {
    email,
    password,
    displayName: finalDisplayName,
    organizationName: finalOrgName,
    // The signup org IS the user's personal space (ARCHITECTURE.md #66).
    personal: true,
  });
  if (error) return { error: toSignupErrorKey(error) };

  // The user exists but admin.createUser establishes no session. Sign them in via
  // the RLS server client to set the cookies — the same client+call loginAction
  // uses. It should not fail (account just created with email_confirm:true).
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "signup.notConfigured" };
  const signInRes = await signIn(supabase, email, password);
  if (signInRes.error) return { error: "signup.failed" };

  // #59 — only with NEXT_PUBLIC_EMAIL_CONFIRM_ENABLED=true: stamp the account
  // "confirm within 7 days" and email the link. Never fails the signup.
  if (signInRes.user) await startEmailConfirmation(signInRes.user.id, signInRes.user.email ?? emailTrim);

  // requireSession() on the landing finds the freshly-created membership. Same
  // landing rule as every other sign-in path (a new owner has no pending flag
  // today, but the rule stays in one place).
  redirect(landingAfterSignIn(signInRes.user, next));
}
