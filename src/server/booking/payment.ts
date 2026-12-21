export interface PaymentProvider { charge(input: { amount: number; idempotencyKey: string }): Promise<{ reference: string }> }
/** Simulated only. Never sends or accepts real payment information. */
export class SandboxPaymentError extends Error {}
export class SandboxPaymentProvider implements PaymentProvider {
  constructor(private readonly fail = false) {}
  async charge(input: { amount: number; idempotencyKey: string }) {
    if (this.fail) throw new SandboxPaymentError('Sandbox payment declined; no charge was made');
    return { reference: `sandbox:${input.idempotencyKey}` };
  }
}
