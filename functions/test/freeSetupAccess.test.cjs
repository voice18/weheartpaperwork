const test = require("node:test");
const assert = require("node:assert/strict");
const { freeSetupOpen } = require("../lib/freeSetupAccess");

const setup = { source: "free_setup_v2", status: "paid", workStatus: "awaiting_setup" };
const carrier = { billing: { status: "free" }, deletingAccount: false };

test("paid one-time setup opens only while work remains on the free account", () => {
  assert.equal(freeSetupOpen(setup, carrier, undefined), true);
  assert.equal(freeSetupOpen({ ...setup, workStatus: "complete" }, carrier, undefined), false);
  assert.equal(freeSetupOpen({ ...setup, status: "open" }, carrier, undefined), false);
  assert.equal(freeSetupOpen(setup, { ...carrier, billing: { status: "active" } }, undefined), false);
  assert.equal(freeSetupOpen(setup, carrier, { status: "active" }), false);
  assert.equal(freeSetupOpen(setup, { ...carrier, deletingAccount: true }, undefined), false);
});
