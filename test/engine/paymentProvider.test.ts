import { describe, expect, it } from 'vitest';
import { classifyPaymentError, SandboxPaymentError, SandboxPaymentProvider, type PaymentProvider } from '@/server/booking/payment';

describe('sandbox payment provider capability boundary', () => {
  it('is deterministic without claiming ledger-backed idempotency, lookup, or refund', async () => {
    const provider: PaymentProvider = new SandboxPaymentProvider();
    expect(provider.capabilities).toEqual({ chargeIdempotency: 'unsupported', lookup: 'unsupported', refund: 'unsupported' });
    expect(provider.lookup).toBeUndefined();
    expect(provider.refund).toBeUndefined();
    const input = { amount: 0, idempotencyKey: 'example-operation-key' };
    expect(await provider.charge(input)).toEqual(await provider.charge(input));
  });
  it('distinguishes a simulated no-effect decline from an unknown failure', async () => {
    const provider = new SandboxPaymentProvider(true);
    try { await provider.charge({ amount: 0, idempotencyKey: 'example-operation-key' }); throw new Error('expected decline'); }
    catch (error) { expect(error).toBeInstanceOf(SandboxPaymentError); expect(classifyPaymentError(error)).toBe('definitive_no_effect'); }
    expect(classifyPaymentError(new Error('network timeout'))).toBe('outcome_unknown');
    expect(classifyPaymentError(null)).toBe('outcome_unknown');
  });
});
