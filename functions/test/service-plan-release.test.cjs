const test = require("node:test");
const assert = require("node:assert/strict");
const { servicePlansEnabled, stripeModeForProject } = require("../lib/servicePlanRelease.js");

test("new plans require an explicit production release switch", () => {
  assert.equal(servicePlansEnabled("weheartpaperwork-staging", undefined), true);
  assert.equal(servicePlansEnabled("dot-compliance-dashboard", undefined), false);
  assert.equal(servicePlansEnabled("dot-compliance-dashboard", "false"), false);
  assert.equal(servicePlansEnabled("dot-compliance-dashboard", "true"), true);
  assert.equal(servicePlansEnabled("unknown-project", "true"), false);
});

test("staging and production reject each other's Stripe payment mode", () => {
  assert.deepEqual(stripeModeForProject("weheartpaperwork-staging"),
    { secretPrefix: "sk_test_", sessionPrefix: "cs_test_" });
  assert.deepEqual(stripeModeForProject("dot-compliance-dashboard"),
    { secretPrefix: "sk_live_", sessionPrefix: "cs_live_" });
  assert.throws(() => stripeModeForProject("unknown-project"), /Unknown payment project/);
});
