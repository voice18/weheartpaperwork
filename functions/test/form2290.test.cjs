const test = require("node:test");
const assert = require("node:assert/strict");
const { form2290Period, form2290Due, form2290PublishedDue, form2290PeriodsToShow, form2290State,
  form2290InOwnerScope } = require("../lib/sharedForm2290.js");

const truck = (review = {}, vin = "TESTVIN123") => ({ id: "test", type: "truck", vin,
  form2290Periods: { "2026": review } });

test("new accounts and new periods never inherit an August 31 overdue label", () => {
  assert.equal(form2290State(truck(), "2026", "2026-11-18").kind, "needs_review");
  assert.equal(form2290State(truck({ weight: "at_least_55000", use: "used",
    firstUseMonth: "2026-07", filing: "filed_paid", filedOn: "2026-08-15",
    proofReference: "Stamped Schedule 1", reviewedVin: "TESTVIN123" }), "2027", "2027-07-01").kind, "needs_review");
});

test("published IRS 2026-27 due dates include business-day adjustments and June crossing", () => {
  assert.equal(form2290Period("2027-06-15"), "2026");
  assert.equal(form2290Period("2027-07-01"), "2027");
  assert.equal(form2290Due("2026", "2026-09"), "2026-11-02");
  assert.equal(form2290Due("2026", "2026-12"), "2027-02-01");
  assert.equal(form2290Due("2026", "2027-06"), "2027-08-02");
  assert.equal(form2290Due("2025", "2026-01"), "2026-03-02");
  assert.equal(form2290PublishedDue("2027", "2027-07"), null);
  assert.equal(form2290Due("2027", "2027-07"), "2027-08-31");
  assert.equal(form2290Due("2027", "2027-09"), "2027-11-01");
  assert.equal(form2290State(truck(), "2027", "2027-07-01").kind, "needs_review");
});

test("future periods use a calculated default that a verified IRS date can replace", () => {
  const base = { weight: "at_least_55000", use: "used", filing: "not_filed",
    vehicleSituation: "added_this_year", firstUseMonth: "2027-09" };
  const laterTruck = review => ({ ...truck(), form2290Periods: { "2027": review } });
  assert.equal(form2290State(laterTruck(base), "2027", "2027-09-15").due, "2027-11-01");
  assert.match(form2290State(laterTruck(base), "2027", "2027-09-15").label, /calculated date/);
  assert.equal(form2290State(laterTruck({ ...base, verifiedDueDate: "2027-11-02" }),
    "2027", "2027-09-15").due, "2027-11-02");
  assert.equal(form2290Due("2027", "2028-01"), "2028-02-29");
  assert.equal(form2290Due("2027", "2028-07"), null);
});

test("only confirmed unfiled qualifying trucks can be labeled overdue", () => {
  const base = { weight: "at_least_55000", use: "used", firstUseMonth: "2026-07" };
  assert.equal(form2290State(truck({ ...base, filing: "unknown" }), "2026", "2026-11-18").kind, "needs_review");
  assert.equal(form2290State(truck({ ...base, filing: "not_filed" }), "2026", "2026-11-18").kind, "overdue");
  assert.equal(form2290State(truck({ weight: "below_55000" }), "2026", "2026-11-18").kind, "not_applicable");
  assert.equal(form2290State(truck({ weight: "at_least_55000", use: "not_used" }), "2026", "2026-11-18").kind, "not_used");
});

test("existing July use and trucks first used later follow their own filing dates", () => {
  const base = { weight: "at_least_55000", use: "used", filing: "not_filed" };
  assert.equal(form2290State(truck({ ...base, vehicleSituation: "already_july",
    firstUseMonth: "2026-07" }), "2026", "2026-11-18").due, "2026-08-31");
  assert.equal(form2290State(truck({ ...base, vehicleSituation: "added_this_year",
    firstUseMonth: "2026-11" }), "2026", "2026-11-18").due, "2026-12-31");
  assert.equal(form2290State(truck({ ...base, vehicleSituation: "owned_used_later",
    firstUseMonth: "2027-01" }), "2026", "2027-01-15").due, "2027-03-01");
  assert.equal(form2290State(truck({ ...base, vehicleSituation: "owned_used_later",
    firstUseMonth: "2026-07" }), "2026", "2026-11-18").kind, "needs_review");
  assert.equal(form2290State(truck({ ...base, vehicleSituation: "unknown" }),
    "2026", "2026-11-18").kind, "needs_review");
  assert.equal(form2290State(truck({ ...base, vehicleSituation: "added_this_year",
    firstUseMonth: "2027-01" }), "2026", "2026-11-18").kind, "needs_review");
});

test("filing needs a matching VIN and proof reference to close review", () => {
  const filed = { weight: "at_least_55000", use: "used", firstUseMonth: "2026-07",
    filing: "filed_suspended", suspensionMileage: "within_limit",
    filedOn: "2026-08-15", reviewedVin: "TESTVIN123" };
  assert.equal(form2290State(truck(filed), "2026", "2026-11-18").kind, "proof_needed");
  assert.equal(form2290State(truck({ ...filed, proofReference: "IRS-stamped Schedule 1" }),
    "2026", "2026-11-18").kind, "filed");
  assert.equal(form2290State(truck({ ...filed, proofReference: "IRS-stamped Schedule 1" }, "NEWVIN"),
    "2026", "2026-11-18").kind, "needs_review");
  assert.equal(form2290State(truck({ ...filed, suspensionMileage: "exceeded",
    proofReference: "IRS-stamped Schedule 1" }), "2026", "2026-11-18").kind, "needs_review");
  assert.equal(form2290State(truck({ ...filed, proofReference: "IRS-stamped Schedule 1" }, ""),
    "2026", "2026-11-18").kind, "needs_review");
  assert.equal(form2290State(truck({ ...filed, filedOn: "2026-12-01", proofReference: "IRS-stamped Schedule 1" }),
    "2026", "2026-11-18").kind, "needs_review");
});

test("a June first-use filing remains visible after July 1 until it is resolved", () => {
  const pending = truck({ weight: "at_least_55000", use: "used",
    firstUseMonth: "2027-06", filing: "not_filed" });
  assert.deepEqual(form2290PeriodsToShow(pending, "2027-07-15"), ["2026", "2027"]);
  assert.equal(form2290State(pending, "2026", "2027-07-15").due, "2027-08-02");
  assert.equal(form2290State(pending, "2026", "2027-08-03").kind, "overdue");
  const finished = truck({ weight: "at_least_55000", use: "used",
    firstUseMonth: "2027-06", filing: "filed_paid", filedOn: "2027-07-20",
    reviewedVin: "TESTVIN123", proofReference: "Stamped Schedule 1" });
  assert.deepEqual(form2290PeriodsToShow(finished, "2027-07-21"), ["2027"]);
});

test("one-time setup can review active trucks; recurring work waits for unit enrollment", () => {
  assert.equal(form2290InOwnerScope("new-truck", ["approved-truck"], true), true);
  assert.equal(form2290InOwnerScope("new-truck", ["approved-truck"]), false);
  assert.equal(form2290InOwnerScope("approved-truck", ["approved-truck"]), true);
  assert.equal(form2290InOwnerScope("older-plan-truck", null), true);
});
