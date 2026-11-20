const test = require("node:test");
const assert = require("node:assert/strict");
const { annual2290Period, annual2290ReminderDate } = require("../lib/sharedAnnual2290.js");

test("annual review is opt-in and never turns an old August date into a new-account overdue alert", () => {
  assert.equal(annual2290ReminderDate(null, "2026-08-10"), null);
  assert.equal(annual2290ReminderDate({ enabled: false }, "2026-08-10"), null);
  assert.equal(annual2290ReminderDate({ enabled: true }, "2026-08-10"), "2026-08-15");
  assert.equal(annual2290ReminderDate({ enabled: true }, "2026-11-19"), null);
});

test("review completion belongs to one July-June period and resets the next July", () => {
  const record = { enabled: true, reviewedPeriods: { "2026": { reviewedOn: "2026-08-10" } } };
  assert.equal(annual2290Period("2027-06-30"), "2026");
  assert.equal(annual2290ReminderDate(record, "2026-08-12"), null);
  assert.equal(annual2290Period("2027-07-01"), "2027");
  assert.equal(annual2290ReminderDate(record, "2027-07-01"), "2027-08-15");
});
