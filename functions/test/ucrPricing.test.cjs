const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ucrOfficialFeeCents } = require("../lib/ucrPricing.js");

test("2027 official fee changes only at the approved UCR bracket boundaries", () => {
  assert.deepEqual([0, 2, 3, 5, 6, 20, 21, 100, 101, 1000, 1001]
    .map(count => ucrOfficialFeeCents(2027, count, "carrier")),
  [5500, 5500, 16700, 16700, 33300, 33300, 116300, 116300, 554800, 554800, 5416500]);
});

test("other years and invalid vehicle counts cannot be quoted with 2027 fees", () => {
  for (const [year, count] of [[2026, 2], [2028, 2], [2027, -1], [2027, 1.5]])
    assert.throws(() => ucrOfficialFeeCents(year, count, "carrier"));
  assert.equal(ucrOfficialFeeCents(2027, 20, "broker_leasing"), 5500);
  assert.throws(() => ucrOfficialFeeCents(2027, 2, "unknown"));
});
