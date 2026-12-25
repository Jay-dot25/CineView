// Optional browser-test diagnostics. Never include identities, seat IDs, or payloads.
declare const process: {env: {NEXT_PUBLIC_CINEVIEW_TEST_TRACE?: string}};
type Fields = Record<string, string | number | boolean | null | undefined>;
export function reconciliationTrace(stage: string, fields: Fields = {}): void {
  if (typeof process === 'undefined' || process.env.NEXT_PUBLIC_CINEVIEW_TEST_TRACE !== '1' || typeof window === 'undefined') return;
  try { (window as typeof window & {__cineviewReconciliationTrace?: (stage:string, fields:Fields)=>void}).__cineviewReconciliationTrace?.(stage, fields); } catch { /* diagnostics cannot affect reconciliation */ }
}
