const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ucrOfficialFeeCents } = require("../lib/ucrPricing.js");

test("2027 official fee changes only at the approved UCR bracket boundaries", () => {
  assert.deepEqual([0, 2, 3, 5, 6, 20, 21, 100, 101, 1000, 1001]
    .map(count => ucrOfficialFeeCents(2027, count)),
  [4600, 4600, 13800, 13800, 27600, 27600, 96300, 96300, 459200, 459200, 4483600]);
});

test("other years and invalid vehicle counts cannot be quoted with 2027 fees", () => {
  for (const [year, count] of [[2026, 2], [2028, 2], [2027, -1], [2027, 1.5]])
    assert.throws(() => ucrOfficialFeeCents(year, count));
});
