"use client";

/**
 * Passkeys (fingerprint / Face ID / phone PIN) — Supabase Auth's BETA passkey API
 * (`@supabase/auth-js` ≥ 2.105, WebAuthn). See ARCHITECTURE.md #50.
 *
 * EVERYTHING IS BEHIND `NEXT_PUBLIC_PASSKEYS_ENABLED=true`. With it unset, every
 * export here is inert: {@link PASSKEYS_ENABLED} is false (inlined at build time),
 * no component renders anything and no request is made. Turning it on also needs
 * Supabase → Authentication → Passkeys enabled for the project.
 *
 * WHY A FLAG WRITE ON THE CLIENT: supabase-js only allows passkey calls when the
 * client was built with `auth.experimental.passkey: true`. The app's browser
 * client comes from `@platform/db` (`createBrowserDbClient`), which takes no auth
 * options, and that package is out of scope for this change. So the ONE place
 * below sets the same flag on the (singleton) browser client after creation. It
 * only unlocks the passkey methods; nothing else reads it. The clean follow-up is
 * an optional `auth` option on `createBrowserDbClient` (needs a packages change).
 */
import type { SupabaseClient } from "@platform/db";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export const PASSKEYS_ENABLED = process.env.NEXT_PUBLIC_PASSKEYS_ENABLED === "true";

/** One passkey of the signed-in user, as listed by Supabase. */
export interface PasskeyItem {
  id: string;
  friendly_name?: string;
  created_at: string;
  last_used_at?: string;
}

/** The browser client with passkey calls unlocked. Call only when enabled. */
export function passkeyClient(): SupabaseClient {
  const client = createSupabaseBrowserClient();
  const auth = client.auth as unknown as { experimental?: Record<string, unknown> };
  if (auth.experimental?.passkey !== true) auth.experimental = { ...auth.experimental, passkey: true };
  return client;
}

/** Whether this device can do a passkey at all (WebAuthn + a built-in authenticator). */
export async function deviceSupportsPasskeys(): Promise<boolean> {
  if (!PASSKEYS_ENABLED || typeof window === "undefined" || !window.PublicKeyCredential) return false;
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** A short device label for a new passkey ("iPhone", "Android"...) — shown in the list. */
export function deviceLabel(): string {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Windows/.test(ua)) return "Windows";
  if (/Macintosh/.test(ua)) return "Mac";
  return "";
}

/**
 * True only for an ABORTED ceremony (e.g. a second one replaced it) — silent.
 * `NotAllowedError` is NOT treated as a cancel: browsers also use it for "no
 * passkey for this site", a timeout and a lost user gesture, so the user gets the
 * calm "use your password" line instead of nothing.
 */
export function isPasskeyCancel(error: unknown): boolean {
  return (error as { name?: string } | null)?.name === "AbortError";
}

/** Register a passkey for the signed-in user and name it after the device. */
export async function addPasskey(): Promise<{ ok: true } | { ok: false; cancelled: boolean }> {
  const auth = passkeyClient().auth;
  try {
    const { data, error } = await auth.registerPasskey();
    if (error || !data) return { ok: false, cancelled: isPasskeyCancel(error) };
    const label = deviceLabel();
    const id = data.id;
    // Naming is cosmetic — a failure here does not undo the passkey.
    if (label && id) await auth.passkey.update({ passkeyId: id, friendlyName: label }).catch(() => undefined);
    return { ok: true };
  } catch (error) {
    return { ok: false, cancelled: isPasskeyCancel(error) };
  }
}

/** The signed-in user's passkeys, or null when the list could not be read. */
export async function listPasskeys(): Promise<PasskeyItem[] | null> {
  try {
    const { data, error } = await passkeyClient().auth.passkey.list();
    return error || !data ? null : data;
  } catch {
    return null;
  }
}

/** Delete one of the signed-in user's passkeys. */
export async function deletePasskey(passkeyId: string): Promise<boolean> {
  try {
    const { error } = await passkeyClient().auth.passkey.delete({ passkeyId });
    return !error;
  } catch {
    return false;
  }
}

/** Sign in with a passkey; on success the session cookies are written. */
export async function signInWithPasskey(): Promise<{ ok: true } | { ok: false; cancelled: boolean }> {
  try {
    const { data, error } = await passkeyClient().auth.signInWithPasskey();
    if (error || !data?.session) return { ok: false, cancelled: isPasskeyCancel(error) };
    return { ok: true };
  } catch (error) {
    return { ok: false, cancelled: isPasskeyCancel(error) };
  }
}
