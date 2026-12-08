const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setupPaymentFullyRefunded } = require('../lib/setupRefundDecision');

const paid = {
  checkoutSessionId: 'cs_live_first', recordedCheckoutSessionId: 'cs_live_first',
  chargeId: 'ch_first', expectedChargeId: 'ch_first',
  chargeAmount: 11800, refundedAmount: 11800, refunded: true,
};

test('a full refund of the original checkout removes setup credit', () => {
  assert.equal(setupPaymentFullyRefunded(paid), true);
});

test('partial refunds do not guess which line was refunded', () => {
  assert.equal(setupPaymentFullyRefunded({ ...paid, refundedAmount: 9900 }), false);
});

test('another checkout or renewal cannot remove setup credit', () => {
  assert.equal(setupPaymentFullyRefunded({ ...paid, recordedCheckoutSessionId: 'cs_live_other' }), false);
  assert.equal(setupPaymentFullyRefunded({ ...paid, expectedChargeId: 'ch_renewal' }), false);
});

test('a failed refund leaves setup credit paid', () => {
  assert.equal(setupPaymentFullyRefunded({ ...paid, refundedAmount: 0, refunded: false }), false);
});
