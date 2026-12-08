/** A partial refund cannot identify which invoice line was refunded. */
export function setupPaymentFullyRefunded(input: {
  checkoutSessionId: string;
  recordedCheckoutSessionId: string | null;
  chargeId: string;
  expectedChargeId?: string | null;
  chargeAmount: number;
  refundedAmount: number;
  refunded: boolean;
}): boolean {
  return input.checkoutSessionId === input.recordedCheckoutSessionId
    && (!input.expectedChargeId || input.chargeId === input.expectedChargeId)
    && input.chargeAmount > 0
    && input.refundedAmount === input.chargeAmount
    && input.refunded;
}
