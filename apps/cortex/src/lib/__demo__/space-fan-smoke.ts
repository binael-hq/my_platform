/**
 * Smoke test for the spaces fan layout (ARCHITECTURE.md #74): where each word
 * sits on the arc around Home, that no two words touch, and when a second arc
 * opens. Run: pnpm --filter @platform/cortex smoke:space-fan
 *
 * No network, no DOM — lib/space-fan.ts is pure.
 */
import assert from "node:assert/strict";
import { FAN_DEFAULTS, fanLayout, type FanSlot } from "../space-fan";

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

const H = FAN_DEFAULTS.itemHeight;
const G = FAN_DEFAULTS.gap;

function noTouching(slots: FanSlot[], widths: number[]): void {
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i]!;
      const b = slots[j]!;
      const apartX = Math.abs(a.dx - b.dx) >= (widths[i]! + widths[j]!) / 2 + G - 1;
      const apartY = Math.abs(a.dy - b.dy) >= H + G - 1;
      assert.ok(apartX || apartY, `items ${i} and ${j} touch: ${JSON.stringify([a, b])}`);
    }
  }
}

check("nothing to place -> no slots", () => {
  assert.deepEqual(fanLayout([]), []);
});

check("the first item is straight above Home", () => {
  const [first] = fanLayout([70]);
  assert.deepEqual(first, { arc: 0, dx: 0, dy: -FAN_DEFAULTS.radius });
});

check("items go down the arc toward the middle of the screen", () => {
  const slots = fanLayout([60, 70, 80, 36]);
  for (let i = 1; i < slots.length; i++) {
    assert.ok(slots[i]!.dx > slots[i - 1]!.dx, "each one further from Home");
    assert.ok(slots[i]!.dy > slots[i - 1]!.dy, "each one lower");
  }
});

check("the last item stays above Home's icon (never on the tab bar)", () => {
  const slots = fanLayout([60, 60, 60, 60, 36]);
  for (const s of slots) assert.ok(s.dy <= -40, `dy ${s.dy}`);
});

check("five typical words (כללי + 3 spaces + '+') fit one arc, none touching", () => {
  const widths = [56, 90, 110, 80, 36];
  const slots = fanLayout(widths);
  assert.ok(slots.every((s) => s.arc === 0), JSON.stringify(slots));
  noTouching(slots, widths);
});

check("a sixth item opens a second arc above", () => {
  const widths = [56, 70, 70, 70, 70, 36];
  const slots = fanLayout(widths);
  assert.equal(slots.filter((s) => s.arc === 0).length, 5);
  assert.equal(slots[5]!.arc, 1);
  assert.ok(slots[5]!.dy < slots[0]!.dy, "the second arc is above the first");
  noTouching(slots, widths);
});

check("very wide words that don't fit move to the next arc, still not touching", () => {
  const widths = [150, 150, 150, 150, 150, 150, 150];
  const slots = fanLayout(widths);
  assert.ok(slots.some((s) => s.arc > 0));
  noTouching(slots, widths);
});

check("twelve items: three arcs, none touching", () => {
  const widths = Array.from({ length: 12 }, (_, i) => 50 + (i % 4) * 20);
  const slots = fanLayout(widths);
  assert.equal(slots.length, 12);
  noTouching(slots, widths);
});

check("two items: '+' goes to the low end of the arc, not next to the first", () => {
  const slots = fanLayout([56, 34]);
  const r = FAN_DEFAULTS.radius;
  const rad = (FAN_DEFAULTS.maxAngle * Math.PI) / 180;
  assert.deepEqual(slots[1], { arc: 0, dx: Math.round(r * Math.sin(rad)), dy: -Math.round(r * Math.cos(rad)) });
});

console.log(`\n${passed} checks passed`);
