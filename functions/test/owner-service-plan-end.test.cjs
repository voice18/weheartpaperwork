const assert = require('node:assert/strict');
const test = require('node:test');
const { endOwnerServicePlanSubscriptionV2 } = require('../lib/servicePlansV2.js');

const current = { id: 'sub_test_owner', status: 'active', cancel_at: null,
  cancel_at_period_end: false };

test('owner period-end action stops renewal and leaves the paid period intact', async () => {
  const calls = [];
  const stripe = { subscriptions: {
    update: async (id, params, options) => {
      calls.push(['update', id, params, options]);
    },
    retrieve: async id => {
      calls.push(['retrieve', id]);
      return { ...current, cancel_at_period_end: true };
    },
    cancel: async () => { throw Error('Must not end service immediately'); },
  } };
  const result = await endOwnerServicePlanSubscriptionV2(stripe, current, 'period_end');
  assert.equal(result.cancel_at_period_end, true);
  assert.deepEqual(calls, [
    ['update', current.id, { cancel_at_period_end: true },
      { idempotencyKey: `owner_service_plan_v2_period_end_${current.id}` }],
    ['retrieve', current.id],
  ]);
});

test('owner immediate action ends paid help without a new invoice or prorated credit', async () => {
  const stripe = { subscriptions: {
    update: async () => { throw Error('Must not schedule instead'); },
    cancel: async (id, params, options) => {
      assert.equal(id, current.id);
      assert.deepEqual(params, { prorate: false, invoice_now: false });
      assert.deepEqual(options, { idempotencyKey: `owner_service_plan_v2_now_${current.id}` });
      return { ...current, status: 'canceled' };
    },
  } };
  const result = await endOwnerServicePlanSubscriptionV2(stripe,
    { ...current, cancel_at_period_end: true }, 'now');
  assert.equal(result.status, 'canceled');
});

test('an already scheduled end does not send another Stripe update', async () => {
  const stripe = { subscriptions: {
    update: async () => { throw Error('Unexpected billing change'); },
    cancel: async () => { throw Error('Unexpected immediate end'); },
  } };
  const scheduled = { ...current, cancel_at_period_end: true };
  assert.equal(await endOwnerServicePlanSubscriptionV2(stripe, scheduled, 'period_end'), scheduled);
});
