"use client";

/**
 * Staff full screen (Standard §2 `views/FullScreen.tsx`, §8), on the app-teal
 * identity accent. The same structure as the other tools (shifts, orders): one
 * section at a time, chosen from the URL (`nav.ts`), with the floating section
 * bar at the bottom:
 *
 *   Members (default)  — the list, the Member↔Admin toggle, "no password yet"
 *                        chip + "send login link again"   (MembersScreen)
 *   Add   (?view=add)  — add an employee → first-login link (AddScreen)
 *   Roles (?view=roles)— the org's roles, read-only          (RolesScreen)
 *   Join  (?view=join) — the join link + waiting requests    (JoinScreen, #68)
 *
 * Logic, intents and permissions are unchanged from the single-screen version.
 * This route is ADMIN-ONLY (manifest `requiresAdmin`); the page above re-checks
 * isAdmin server-side and redirects a non-admin before this ever renders.
 *
 * Built from design-system utilities + i18n only.
 */
import type { ToolViewProps } from "@/tools";
import { useStaffNav, type StaffSection } from "../nav";
import { MembersScreen } from "./MembersScreen";
import { AddScreen } from "./AddScreen";
import { RolesScreen } from "./RolesScreen";
import { JoinScreen } from "./JoinScreen";
import { StaffBar } from "./StaffBar";

// userId/orgId arrive as props (the page called requireSession()) but are NOT sent
// to the action — the server derives identity from the session cookie. `_props`
// marks them deliberately unused.
export function FullScreen(_props: ToolViewProps) {
  const { section, go } = useStaffNav();

  // All three stay MOUNTED; only the active one is shown. Like the old single
  // screen, nothing in flight is lost on a tab switch: an add that is still
  // running still opens its WhatsApp panel, and a role write's double-tap guard
  // survives a visit to another tab.
  const show = (s: StaffSection) => (section === s ? "contents" : "hidden");

  return (
    <>
      <div className={show("members")}>
        <MembersScreen onAdd={() => go("add")} onJoin={() => go("join")} />
      </div>
      <div className={show("add")}>
        <AddScreen />
      </div>
      <div className={show("roles")}>
        <RolesScreen />
      </div>
      {/* Mounted only while open: the link (a secret) is read, and logged as a
          redacted ai_log row, only when the manager actually looks at it. */}
      {section === "join" ? <JoinScreen /> : null}
      <StaffBar section={section} onChange={go} />
    </>
  );
}
