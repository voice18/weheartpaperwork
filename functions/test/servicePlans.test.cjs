const { test } = require('node:test');
const assert = require('node:assert/strict');
const { servicePrice, driverBand, quotedDriverCount } = require('../lib/servicePlans.js');

test('quote count includes existing and newly listed drivers and rejects a stale roster', () => {
  assert.equal(quotedDriverCount(2, 1, 3), 3);
  assert.equal(quotedDriverCount(0, 1, 1), 1);
  assert.throws(() => quotedDriverCount(2, 1, 2), /driver list changed/i);
  assert.throws(() => quotedDriverCount(2, 1, 4), /driver list changed/i);
});

test('the same driver bands price Assisted and Managed as all-in monthly plans', () => {
  for (const [drivers, band, assisted, managed] of [
    [0, '0-1', 1900, 4800], [1, '0-1', 1900, 4800],
    [2, '2-3', 2900, 6900], [3, '2-3', 2900, 6900],
    [4, '4-6', 4900, 9900], [6, '4-6', 4900, 9900],
    [7, '7-10', 6900, 13000], [10, '7-10', 6900, 13000],
  ]) {
    assert.equal(driverBand(drivers), band);
    assert.equal(servicePrice({ plan: 'assisted', activeDrivers: drivers, setupAlreadyPaid: true }).monthlyCents, assisted);
    assert.equal(servicePrice({ plan: 'managed', activeDrivers: drivers, setupAlreadyPaid: true }).monthlyCents, managed);
  }
});

test('free tracking remains free; optional setup is charged once across upgrades', () => {
  const free = servicePrice({ plan: 'free', activeDrivers: 1, setupAlreadyPaid: false });
  assert.equal(free.firstPaymentCents, 0);
  const setup = servicePrice({ plan: 'free', activeDrivers: 1,
    setupAlreadyPaid: false, optionalFreeSetup: true });
  assert.equal(setup.firstPaymentCents, 9900);
  const assisted = servicePrice({ plan: 'assisted', activeDrivers: 1, setupAlreadyPaid: true });
  const managed = servicePrice({ plan: 'managed', activeDrivers: 1, setupAlreadyPaid: true });
  assert.equal(assisted.firstPaymentCents, 1900);
  assert.equal(managed.firstPaymentCents, 4800);
  assert.equal(servicePrice({ plan: 'assisted', activeDrivers: 1,
    setupAlreadyPaid: false }).firstPaymentCents, 11800);
});

test('large accounts need written pricing and DQ work stays separate', () => {
  assert.throws(() => servicePrice({ plan: 'managed', activeDrivers: 11, setupAlreadyPaid: false }));
  const quote = servicePrice({ plan: 'managed', activeDrivers: 11,
    setupAlreadyPaid: false, customMonthlyCents: 17500, dqFiles: 2 });
  assert.equal(quote.firstPaymentCents, 47200);
  assert.equal(quote.dqFileCents, 19800);
  assert.equal(quote.customRate, true);
  assert.throws(() => servicePrice({ plan: 'free', activeDrivers: 1,
    setupAlreadyPaid: false, customMonthlyCents: 100 }));
});
