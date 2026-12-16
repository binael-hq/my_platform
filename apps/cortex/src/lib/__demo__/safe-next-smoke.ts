/**
 * Smoke test for the post-auth `next` rule (ARCHITECTURE.md #53).
 * Run: pnpm --filter @platform/cortex smoke:safe-next
 *
 * No network, no database — pure functions only.
 */
import assert from "node:assert/strict";
import { safeRelativePath } from "../safe-next";
import { landingAfterSignIn, loginPathWithNext, readNext } from "../post-auth-next";

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

// Blocked → fallback "/".
const blocked: string[] = [
  "https://evil.com",
  "http://evil.com/i/abc",
  "//evil.com",
  "/\\evil.com",
  "javascript:alert(1)",
  "%2F%2Fevil.com", // encoded "//evil.com"
  "%2F%5Cevil.com", // encoded "/\evil.com"
  "https%3A%2F%2Fevil.com", // encoded "https://evil.com"
  "/\t/evil.com", // a tab the browser would drop → "//evil.com"
  "/..//evil.com", // dot segment collapses to "//evil.com"
  "/%2e%2e//evil.com", // encoded dot segment, same
  "/%2E%2E//evil.com",
  "/./..//evil.com",
  "",
];
for (const raw of blocked) {
  check(`blocked: ${JSON.stringify(raw)}`, () => {
    assert.equal(safeRelativePath(raw, "/"), "/");
    assert.equal(readNext(raw), "/");
  });
}
check("blocked: null / missing / non-string", () => {
  assert.equal(readNext(null), "/");
  assert.equal(readNext(undefined), "/");
  assert.equal(readNext(42), "/");
});
// A browser decodes "?next=%2F%2Fevil.com" to "//evil.com" before we read it.
check("blocked: decoded query value", () => {
  const value = new URL("http://localhost/login?next=%2F%2Fevil.com").searchParams.get("next");
  assert.equal(readNext(value), "/");
});

// Double `next`: "?next=/a&next=//evil.com" reaches a Next.js page as an ARRAY.
check("blocked: double next (array) → '/'", () => {
  assert.equal(readNext(["/shopping", "//evil.com"]), "/");
  assert.equal(readNext(["/shopping", "/i/abc"]), "/");
});
// Nested `next` stays same-origin; the inner one is re-sanitised at its own hop.
check("nested next: outer allowed, inner re-checked at its hop", () => {
  assert.equal(readNext("/login?next=//evil.com"), "/login?next=//evil.com");
  const inner = new URL("http://x/login?next=//evil.com").searchParams.get("next");
  assert.equal(readNext(inner), "/");
});

// Allowed → unchanged. Includes the paths #36 (Google) and the invite chains build.
for (const raw of [
  "/i/abc",
  "/shopping",
  "/tools/shopping",
  "/",
  "/set-password?next=/tools/questionnaire",
  "/set-password?required=1&google=failed&next=%2Fi%2Fabc",
  "/set-password?required=1&google=mismatch&next=%2F",
  "/google-linked?next=%2Fi%2Fabc",
]) {
  check(`allowed: ${raw}`, () => assert.equal(readNext(raw), raw));
}

// Landing after sign-in.
const pending = { app_metadata: { cortex_must_set_password: true } };
const normal = { app_metadata: {} };
check("landing: normal user goes to next", () => {
  assert.equal(landingAfterSignIn(normal, "/shopping"), "/shopping");
  assert.equal(landingAfterSignIn(normal, "/"), "/");
});
check("landing: no-password-yet user, no next → '/' (as before)", () => {
  assert.equal(landingAfterSignIn(pending, "/"), "/");
});
check("landing: no-password-yet user carries next to set-password", () => {
  assert.equal(
    landingAfterSignIn(pending, "/i/abc"),
    "/set-password?required=1&next=%2Fi%2Fabc",
  );
});
check("landing: never /login itself (no reload loop, #78)", () => {
  assert.equal(landingAfterSignIn(normal, "/login"), "/");
  assert.equal(landingAfterSignIn(normal, "/login?next=%2Fshopping"), "/");
  assert.equal(landingAfterSignIn(normal, "/login/"), "/");
  assert.equal(landingAfterSignIn(pending, "/login"), "/");
  assert.equal(landingAfterSignIn(normal, "/login-help"), "/login-help");
});
check("loginPathWithNext", () => {
  assert.equal(loginPathWithNext("/"), "/login");
  assert.equal(loginPathWithNext("/i/abc"), "/login?next=%2Fi%2Fabc");
});

console.log(`\n${passed} checks passed`);
