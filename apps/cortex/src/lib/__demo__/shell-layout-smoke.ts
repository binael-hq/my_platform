/**
 * Smoke test for the per-user, per-space arrangement (ARCHITECTURE.md #76):
 * parsing what was saved, ordering, moving, hiding.
 * Run: pnpm --filter @platform/cortex smoke:shell-layout
 *
 * No network, no DOM — lib/shell-layout-core.ts is pure.
 */
import assert from "node:assert/strict";
import { applyOrder, EMPTY_LAYOUT, layoutKey, moveItem, parseLayout, toggleHidden } from "../shell-layout-core";

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

check("nothing saved, broken or old data -> the empty arrangement", () => {
  assert.deepEqual(parseLayout(null), EMPTY_LAYOUT);
  assert.deepEqual(parseLayout("not json"), EMPTY_LAYOUT);
  assert.deepEqual(parseLayout("[1,2]"), { tabs: [], cards: [], hidden: [] });
  assert.deepEqual(parseLayout('{"tabs":"x","cards":[1,"a","a",""],"hidden":null}'), {
    tabs: [],
    cards: ["a"],
    hidden: [],
  });
});

check("a saved order orders what is installed; new tools go last; removed ones drop", () => {
  assert.deepEqual(applyOrder(["a", "b", "c"], []), ["a", "b", "c"]);
  assert.deepEqual(applyOrder(["a", "b", "c"], ["c", "a"]), ["c", "a", "b"]);
  assert.deepEqual(applyOrder(["a", "b"], ["gone", "b"]), ["b", "a"]);
});

check("move an item; out-of-range is clamped, a bad source changes nothing", () => {
  assert.deepEqual(moveItem(["a", "b", "c"], 0, 2), ["b", "c", "a"]);
  assert.deepEqual(moveItem(["a", "b", "c"], 2, 0), ["c", "a", "b"]);
  assert.deepEqual(moveItem(["a", "b", "c"], 1, 99), ["a", "c", "b"]);
  assert.deepEqual(moveItem(["a", "b", "c"], 5, 0), ["a", "b", "c"]);
});

check("hiding toggles; it never touches the two orders", () => {
  const l = { tabs: ["a"], cards: ["a", "b"], hidden: [] };
  const h = toggleHidden(l, "b");
  assert.deepEqual(h, { tabs: ["a"], cards: ["a", "b"], hidden: ["b"] });
  assert.deepEqual(toggleHidden(h, "b").hidden, []);
});

check("one arrangement per user per space", () => {
  assert.notEqual(layoutKey("u1", "o1"), layoutKey("u1", "o2"));
  assert.notEqual(layoutKey("u1", "o1"), layoutKey("u2", "o1"));
});

console.log(`\n${passed} checks passed`);
