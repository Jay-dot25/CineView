/**
 * Capabilities are explicit: a repeatable response does not establish provider
 * idempotency. Integrations must document the scope and retention of any
 * guarantees before a recovery worker may rely on them.
 */
export interface PaymentCapabilities {
  readonly chargeIdempotency: 'unsupported' | 'provider-contract';
  readonly lookup: 'unsupported' | 'provider-contract';
  readonly refund: 'unsupported' | 'provider-contract';
}
export type PaymentLookupResult =
  | { status: 'succeeded'; reference: string }
  | { status: 'failed' }
  | { status: 'unknown' };
export interface PaymentProvider {
  readonly capabilities: PaymentCapabilities;
  charge(input: { amount: number; idempotencyKey: string }): Promise<{ reference: string }>;
  lookup?(input: { idempotencyKey: string }): Promise<PaymentLookupResult>;
  refund?(input: { reference: string; idempotencyKey: string }): Promise<{ reference: string }>;
}

/**
 * Unknown adapter errors are never evidence that no financial effect occurred.
 * This classification is a building block, not yet used by confirmation.
 */
export type PaymentErrorClassification = 'definitive_no_effect' | 'outcome_unknown';
export function classifyPaymentError(error: unknown): PaymentErrorClassification {
  return error instanceof SandboxPaymentError ? 'definitive_no_effect' : 'outcome_unknown';
}

/** Simulated only. Never sends or accepts real payment information. */
export class SandboxPaymentError extends Error {}
export class SandboxPaymentProvider implements PaymentProvider {
  readonly capabilities: PaymentCapabilities = Object.freeze({
    chargeIdempotency: 'unsupported', lookup: 'unsupported', refund: 'unsupported',
  });
  constructor(private readonly fail = false) {}
  async charge(input: { amount: number; idempotencyKey: string }) {
    if (this.fail) throw new SandboxPaymentError('Sandbox payment declined; no charge was made');
    return { reference: `sandbox:${input.idempotencyKey}` };
  }
}
