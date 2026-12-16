/**
 * Smoke test for spaces vs. lists (ARCHITECTURE.md #70): which org kinds are
 * spaces, and which membership requireSession() makes the ACTIVE org.
 * Run: pnpm --filter @platform/cortex smoke:spaces
 *
 * No network, no database — lib/spaces.ts is pure.
 */
import assert from "node:assert/strict";
import { isReservedSpaceName, isSpaceKind, normalizeSpaceName, pickActiveOrg, SPACE_NAME_MAX, type ActiveOrgCandidate } from "../spaces";

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

const m = (id: string, kind: string | null): ActiveOrgCandidate => ({
  organization_id: id,
  organizations: kind === null ? null : { kind },
});

// Earliest first, as requireSession reads them.
const PERSONAL = m("personal", "personal");
const BIZ = m("biz", "general");
const BIZ2 = m("biz2", "general");
const LIST = m("list", "shopping_list");
const PLAN = m("plan", "training_plan");

check("only personal and general are spaces", () => {
  assert.equal(isSpaceKind("personal"), true);
  assert.equal(isSpaceKind("general"), true);
  assert.equal(isSpaceKind("shopping_list"), false);
  assert.equal(isSpaceKind("training_plan"), false);
  assert.equal(isSpaceKind(null), false);
  assert.equal(isSpaceKind(undefined), false);
  assert.equal(isSpaceKind(""), false);
});

check("a cookie naming a space → that space", () => {
  assert.equal(pickActiveOrg([PERSONAL, BIZ, BIZ2], "biz2"), BIZ2);
  assert.equal(pickActiveOrg([BIZ, PERSONAL], "personal"), PERSONAL);
});

check("a cookie naming a list → the personal space, never the list", () => {
  assert.equal(pickActiveOrg([LIST, BIZ, PERSONAL], "list"), PERSONAL);
  assert.equal(pickActiveOrg([PERSONAL, PLAN], "plan"), PERSONAL);
});

check("a cookie naming an org the user is not in → the personal space", () => {
  assert.equal(pickActiveOrg([BIZ, PERSONAL], "gone"), PERSONAL);
});

check("no cookie → the earliest business, else the personal space (as today)", () => {
  assert.equal(pickActiveOrg([PERSONAL, BIZ, BIZ2], undefined), BIZ);
  assert.equal(pickActiveOrg([LIST, PERSONAL, BIZ], ""), BIZ);
  assert.equal(pickActiveOrg([LIST, PERSONAL], null), PERSONAL);
});

check("an unreadable kind is not a space", () => {
  const odd = m("odd", null);
  assert.equal(pickActiveOrg([odd, PERSONAL], "odd"), PERSONAL);
  assert.equal(pickActiveOrg([odd, PERSONAL], undefined), PERSONAL);
});

check("no personal space (safety net failed) → a business, else the earliest", () => {
  assert.equal(pickActiveOrg([LIST, BIZ], "list"), BIZ);
  assert.equal(pickActiveOrg([LIST], "list"), LIST);
  assert.equal(pickActiveOrg([], "x"), undefined);
});

check("a space name is trimmed, never empty, at most the database's length (#74)", () => {
  assert.deepEqual(normalizeSpaceName("  בית  "), { ok: true, name: "בית" });
  assert.deepEqual(normalizeSpaceName("   "), { ok: false, error: "empty" });
  assert.deepEqual(normalizeSpaceName(undefined), { ok: false, error: "empty" });
  assert.deepEqual(normalizeSpaceName(42), { ok: false, error: "empty" });
  assert.equal(normalizeSpaceName("א".repeat(SPACE_NAME_MAX)).ok, true);
  assert.deepEqual(normalizeSpaceName("א".repeat(SPACE_NAME_MAX + 1)), { ok: false, error: "tooLong" });
});

check("'כללי' / 'General' are reserved for the personal space", () => {
  assert.equal(isReservedSpaceName(" כללי "), true);
  assert.equal(isReservedSpaceName("GENERAL"), true);
  assert.equal(isReservedSpaceName("כללי 2"), false);
});

console.log(`\n${passed} checks passed`);
