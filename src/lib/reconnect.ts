/** Bounded equal-jitter backoff; failures only reset after a valid snapshot. */
export function reconnectDelay(attempt: number, random = Math.random()): number {
  const boundedAttempt = Math.max(0, Math.min(6, Math.trunc(attempt)));
  const boundedRandom = Math.max(0, Math.min(1, random));
  const ceiling = Math.min(30000, 1000 * 2 ** boundedAttempt);
  return Math.round(ceiling * (0.5 + 0.5 * boundedRandom));
}
