const test = require("node:test");
const assert = require("node:assert/strict");
const { form2290Countdown, form2290State, form2290PeriodsToShow } = require("../lib/sharedForm2290.js");
const { getAlertDecision } = require("../lib/notificationPolicy.js");

const truck = filing => ({ type: "truck", vin: "TESTVIN123", form2290Periods: {
  "2026": { weight: "at_least_55000", use: "used", firstUseMonth: "2026-11",
    vehicleSituation: "added_this_year", filing },
} });

test("a confirmed unfiled truck receives the standard 15-day, 5-day and due-day alerts", () => {
  const state = form2290State(truck("not_filed"), "2026", "2026-12-16");
  assert.equal(state.kind, "filing_needed");
  assert.equal(state.due, "2026-12-31");
  assert.deepEqual(form2290Countdown(state), { due: "2026-12-31", action: "file" });
  const first = getAlertDecision(15, state.due, null);
  assert.equal(first?.alertType, "15_days");
  const second = getAlertDecision(5, state.due, first.state);
  assert.equal(second?.alertType, "5_days");
  const third = getAlertDecision(0, state.due, second.state);
  assert.equal(third?.alertType, "due_today");
  assert.equal(getAlertDecision(0, state.due, third.state), null);
});

test("an unanswered filing with a known first-use month prompts confirmation by its deadline", () => {
  const state = form2290State(truck("unknown"), "2026", "2026-12-16");
  assert.equal(state.kind, "needs_review");
  assert.deepEqual(form2290Countdown(state), { due: "2026-12-31", action: "confirm" });
  assert.equal(getAlertDecision(15, state.due, null)?.alertType, "15_days");
  const past = form2290State(truck("unknown"), "2026", "2027-01-01");
  assert.equal(past.label, "Confirm filing · due date passed");
  assert.deepEqual(form2290Countdown(past), { due: "2026-12-31", action: "confirm" });
});

test("a filed truck has no deadline alert, and May and July use stay in separate tax years", () => {
  const filed = truck("filed_paid");
  filed.form2290Periods["2026"].filedOn = "2026-12-01";
  filed.form2290Periods["2026"].proofReference = "Stamped Schedule 1";
  filed.form2290Periods["2026"].reviewedVin = "TESTVIN123";
  assert.equal(form2290State(filed, "2026", "2026-12-16").kind, "filed");
  assert.equal(form2290Countdown(form2290State(filed, "2026", "2026-12-16")), null);
  const mayTruck = truck("not_filed");
  mayTruck.form2290Periods = {
    "2026": { weight: "at_least_55000", use: "used", firstUseMonth: "2027-05",
      vehicleSituation: "added_this_year", filing: "not_filed" },
    "2027": { weight: "at_least_55000", use: "used", firstUseMonth: "2027-07",
      vehicleSituation: "already_july", filing: "not_filed" },
  };
  assert.equal(form2290Countdown(form2290State(mayTruck, "2026", "2027-07-10"))?.due, "2027-06-30");
  assert.equal(form2290Countdown(form2290State(mayTruck, "2027", "2027-07-10"))?.due, "2027-08-31");
  assert.deepEqual(form2290PeriodsToShow(mayTruck, "2027-07-10"), ["2026", "2027"]);
});

test("filing one truck clears only that truck's countdown", () => {
  const first = truck("not_filed");
  const second = truck("not_filed");
  first.form2290Periods["2026"].filing = "filed_paid";
  first.form2290Periods["2026"].filedOn = "2026-12-20";
  first.form2290Periods["2026"].proofReference = "Stamped Schedule 1, first VIN";
  first.form2290Periods["2026"].reviewedVin = "TESTVIN123";
  assert.equal(form2290Countdown(form2290State(first, "2026", "2026-12-21")), null);
  assert.deepEqual(form2290Countdown(form2290State(second, "2026", "2026-12-21")),
    { due: "2026-12-31", action: "file" });
});
