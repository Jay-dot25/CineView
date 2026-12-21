/** Replace this process-local adapter with a shared broker before scaling out. */
export interface SeatEventHub {
  publish(showtimeId: string): void;
  subscribe(showtimeId: string, listener: () => void): () => void;
}
class LocalHub implements SeatEventHub {
  private listeners = new Map<string, Set<() => void>>();
  publish(showtimeId: string) { this.listeners.get(showtimeId)?.forEach(listener => listener()); }
  subscribe(showtimeId: string, listener: () => void) {
    const set = this.listeners.get(showtimeId) ?? new Set();
    set.add(listener); this.listeners.set(showtimeId, set);
    return () => { set.delete(listener); if (!set.size) this.listeners.delete(showtimeId); };
  }
}
const globalHub = globalThis as typeof globalThis & { cineviewHub?: SeatEventHub };
export const seatHub = globalHub.cineviewHub ??= new LocalHub();
