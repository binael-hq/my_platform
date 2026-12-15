/**
 * "You are in no organization" — the explicit state for an authenticated user
 * with zero active memberships. `requireSession()` redirects here rather than
 * letting a dashboard render empty.
 *
 * PUBLIC-BY-NECESSITY, like /login, and for the same structural reason: it is
 * where requireSession() SENDS you, so calling requireSession() here would be an
 * infinite redirect. It discloses nothing — it reads no identity, takes no
 * props, and says the same sentence to everyone, including a logged-out visitor
 * who types the URL. There is nothing here to protect.
 *
 * RARE (ARCHITECTURE.md #66): every account has a personal space, and
 * requireSession() creates a missing one before it would send anyone here. Only
 * when that fails (the database refuses, or before migration 20261215000009 for
 * an employee removed from their only business) does a user land here.
 *
 * SAFETY NET (ARCHITECTURE.md #71): the screen offers "Create personal space"
 * (./actions.ts — identity alone, the same ensurePersonalOrganization) and
 * "Sign out". The page itself still reads no identity; the action does, and
 * sends a logged-out visitor to /login.
 */
import { NoOrganizationView } from "./NoOrganizationView";

export default function NoOrganizationPage() {
  return <NoOrganizationView />;
}
