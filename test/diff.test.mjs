// Tests for the shield's core decision logic (pure, no vscode needed).
// Run: node test/diff.test.mjs  (after `npm run compile`)
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { computeChangeMetrics, shouldBlock } = await import(path.join(here, "..", "out", "diff.js"));

const DEFAULTS = { maxChangedLines: 50, maxChangedRatio: 0.8 };

let passed = 0;
function t(name, fn) {
  fn();
  passed++;
  console.log("ok -", name);
}

// Identical text -> zero changes.
t("identical text has no changes", () => {
  const m = computeChangeMetrics("a\nb\nc\n", "a\nb\nc\n");
  assert.equal(m.changedLines, 0);
  assert.equal(m.ratio, 0);
  assert.ok(!shouldBlock(m, DEFAULTS));
});

// One indented line in a tiny file: 1 line changed, ratio 0.33 < 0.8.
t("small edit in a small file is allowed", () => {
  const m = computeChangeMetrics("a\nb\nc\n", "a\n  b\nc\n");
  assert.equal(m.totalLines, 3);
  assert.equal(m.changedLines, 1);
  assert.ok(Math.abs(m.ratio - 1 / 3) < 1e-9, `ratio=${m.ratio}`);
  assert.ok(!shouldBlock(m, DEFAULTS), "defaults must allow a 1/3-line change");
});

// A real-ish reformat that rewrites a whole block -> blocked.
t("reflow of a whole file is blocked", () => {
  const original = [];
  for (let i = 0; i < 100; i++) original.push(`const x${i} = foo(bar(baz));`);
  const orig = original.join("\n") + "\n";
  // formatted version touches every line
  const fmt = original.map((l) => l + " ").join("\n") + "\n";
  const m = computeChangeMetrics(orig, fmt);
  assert.ok(m.changedLines >= 100, `changedLines=${m.changedLines}`);
  assert.ok(m.ratio > 0.9, `ratio=${m.ratio}`);
  assert.ok(shouldBlock(m, DEFAULTS), "mass reformat must be blocked");
});

// Line-count fence: exactly 50 changed lines of 100 -> not above 50, not above 0.8.
t("exactly at the line limit is allowed", () => {
  const orig = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n") + "\n";
  const fmt =
    Array.from({ length: 100 }, (_, i) => (i % 2 ? `line ${i} ` : `line ${i}`)).join("\n") + "\n";
  const m = computeChangeMetrics(orig, fmt);
  assert.equal(m.changedLines, 50);
  assert.ok(!shouldBlock(m, { maxChangedLines: 50, maxChangedRatio: 0.8 }), "not above either limit");
});

// Ratio-only: exceed 0.8 even though the line count is small.
t("line-count disabled, ratio still blocks", () => {
  const m = computeChangeMetrics("a\nb\nc\n", "a\nb\nc\n  d\n");
  // one added line over 3 original -> ratio .25... reconstruct ratio from changed lines
  assert.ok(m.changedLines >= 1);
  const cfg = { maxChangedLines: 0, maxChangedRatio: 0.8 };
  const big = computeChangeMetrics("a\nb\nc\n", "x\ny\nz\n");
  assert.ok(shouldBlock(big, cfg), "all 3 lines replaced -> ratio 1.0 > 0.8");
});

// Both checks disabled -> never block.
t("all checks disabled never block", () => {
  const m = computeChangeMetrics("a\nb\nc\n", "x\ny\nz\n");
  assert.ok(!shouldBlock(m, { maxChangedLines: 0, maxChangedRatio: 0 }));
});

console.log(`\n${passed} tests passed.`);