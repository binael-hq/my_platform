/**
 * "Continue with Google" (ARCHITECTURE.md #49).
 *
 * OFF unless `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED` is exactly "true" at BUILD time
 * (a NEXT_PUBLIC_ value is inlined into the client bundle). Off → no Google
 * button anywhere and the app behaves exactly as before. Turn it on only after
 * the Google provider and manual identity linking are configured in Supabase.
 *
 * Pure: safe in client and server code.
 */
export const GOOGLE_AUTH_ENABLED = process.env.NEXT_PUBLIC_GOOGLE_AUTH_ENABLED === "true";

/** The route Google sends the user back to (after linking or signing in). */
export const GOOGLE_RETURN_PATH = "/google-linked";
