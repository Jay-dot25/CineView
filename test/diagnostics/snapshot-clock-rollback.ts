// Reproduces a client reconciliation bug using controlled response metadata.
// This does not alter the PostgreSQL host clock or assert DB time behavior.
import assert from 'node:assert/strict';
import { AUDITORIUM_PRESETS } from '../../src/engine/auditorium/presets';
import { screeningFromSpec } from '../../src/engine/auditorium/screening';
import { useBookingStore } from '../../src/store/useBookingStore';

const showtimeId = 'curved-dolby';
useBookingStore.setState({ snapshotVersions: {}, showtimeId: null, screening: null });
useBookingStore.getState().loadScreeningObject(screeningFromSpec(AUDITORIUM_PRESETS[showtimeId]));
const store = useBookingStore.getState();
// Both are authoritative reads at the same inventory revision, in response
// order. The later read sees a lower database clock after simulated rollback.
store.applySnapshot({ showtimeId, revision: '8', serverTime: 6000, snapshotTime: '6000000', seats: { 'A-1': 'available' }, ownLocks: [] });
store.applySnapshot({ showtimeId, revision: '8', serverTime: 4000, snapshotTime: '4000000', seats: { 'A-1': 'locked' }, ownLocks: [{ seatId: 'A-1', expiresAt: 5000 }] });
const current = useBookingStore.getState();
assert.deepEqual(
  { status: current.screening?.seats.find(seat => seat.id === 'A-1')?.status, ownLocks: current.ownLockedSeatIds },
  { status: 'locked', ownLocks: ['A-1'] },
  'latest authoritative same-revision availability and ownership after simulated rollback',
);
console.log('Client reconciliation after simulated database clock rollback passed.');
