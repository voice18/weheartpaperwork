const { test } = require('node:test');
const assert = require('node:assert/strict');
const { managedIntake } = require('../lib/managedIntake.js');

test('accepts empty selected areas and normalizes complete intake', () => {
  assert.deepEqual(managedIntake({}, { drivers: true, fleet: true }), { drivers: [], vehicles: [] });
  const intake = managedIntake({
    drivers: [{ name: ' Aaron Driver ', cdlNumber: 'abc123', cdlClass: 'a', cdlState: 'wa',
      cdlExpiration: '2028-08-27', medicalExpiration: '' }],
    vehicles: [{ type: 'truck', unitNumber: 'T-1', vin: 'abc123456',
      registrationExpiration: '', inspectionExpiration: '2027-10-01' }],
  }, { drivers: true, fleet: true });
  assert.equal(intake.drivers[0].cdlState, 'WA');
  assert.equal(intake.vehicles[0].vin, 'ABC123456');
});

test('rejects duplicate units, incomplete identities, and unselected areas', () => {
  const driver = { name: 'A', cdlNumber: '12345', cdlClass: 'A', cdlState: 'WA' };
  assert.throws(() => managedIntake({ drivers: [driver, driver] }, { drivers: true, fleet: false }));
  assert.throws(() => managedIntake({ drivers: [driver] }, { drivers: false, fleet: false }));
  assert.throws(() => managedIntake({ vehicles: [{ type: 'truck', unitNumber: '1', vin: '12345',
    inspectionExpiration: '2026-02-31' }] }, { drivers: false, fleet: true }));
});

test('identifies the field that contains invalid pasted text', () => {
  const driver = { name: 'Daniel Womack', cdlNumber: '12345', cdlClass: 'A', cdlState: 'WA' };
  assert.throws(() => managedIntake({ drivers: [{ ...driver, cdlNumber: '123\n45' }] },
    { drivers: true, fleet: true }), /Driver 1 CDL number: remove line breaks/);
  assert.throws(() => managedIntake({ drivers: [{ ...driver, cdlClass: 'Class A' }] },
    { drivers: true, fleet: true }), /Driver 1 CDL class: use no more than 1 character/);
  assert.throws(() => managedIntake({ vehicles: [{ type: 'trailer', unitNumber: 'Transfer 45',
    vin: '12345\t67890' }] }, { drivers: true, fleet: true }),
    /Trailer 1 VIN or serial number: remove line breaks/);
});

test('accepts a full issuing state name and stores its abbreviation', () => {
  const driver = { name: 'Daniel Womack', cdlNumber: '12345', cdlClass: 'A',
    cdlState: ' oregon ' };
  const result = managedIntake({ drivers: [driver] }, { drivers: true, fleet: true });
  assert.equal(result.drivers[0].cdlState, 'OR');
  assert.throws(() => managedIntake({ drivers: [{ ...driver, cdlState: 'Not a state' }] },
    { drivers: true, fleet: true }), /US issuing state name or two-letter code/);
});

test('preserves a verified permanent trailer plate without a registration deadline', () => {
  const result = managedIntake({ vehicles: [{ type: 'trailer', unitNumber: 'T-2',
    vin: '12345abcde', registrationPermanent: true, registrationExpiration: '',
    registrationVerification: 'Verified permanent registration document',
    inspectionExpiration: '2027-08-04' }] }, { drivers: false, fleet: true });
  assert.equal(result.vehicles[0].registrationPermanent, true);
  assert.equal(result.vehicles[0].registrationExpiration, '');
  assert.equal(result.vehicles[0].inspectionExpiration, '2027-08-04');
  assert.throws(() => managedIntake({ vehicles: [{ type: 'truck', unitNumber: '1',
    vin: '12345', registrationPermanent: true }] }, { drivers: false, fleet: true }),
  /only a trailer/);
  assert.throws(() => managedIntake({ vehicles: [{ type: 'trailer', unitNumber: '1',
    vin: '12345', registrationPermanent: true, registrationExpiration: '2027-08-04',
    registrationVerification: 'Verified permanent registration document' }] },
  { drivers: false, fleet: true }), /leave the registration expiration blank/);
  assert.throws(() => managedIntake({ vehicles: [{ type: 'trailer', unitNumber: '1',
    vin: '12345', registrationPermanent: true }] }, { drivers: false, fleet: true }),
  /note the document or source/);
});

test('invalid calendar dates identify the intake field', () => {
  assert.throws(() => managedIntake({ vehicles: [{ type: 'trailer', unitNumber: '1',
    vin: '12345', inspectionExpiration: '2027-02-30' }] }, { drivers: false, fleet: true }),
  /Trailer 1 inspection expiration: enter a real date/);
  assert.throws(() => managedIntake({ vehicles: [{ type: 'trailer', unitNumber: '1',
    vin: '12345', inspectionExpiration: 'not-a-date' }] }, { drivers: false, fleet: true }),
  /Trailer 1 inspection expiration: enter a real date/);
});
