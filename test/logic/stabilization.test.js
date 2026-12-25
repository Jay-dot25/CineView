const assert = require('node:assert/strict');
const { compileTs } = require('./ts-harness');
const h = compileTs(['src/store/useBookingStore.ts', 'src/app/api/seats/route.ts']);
const { useBookingStore: store, buildScreening } = h.load('store/useBookingStore.js');
const { SHOWTIMES } = h.load('data/vijayawadaData.js');
const { useAuthStore } = h.load('store/useAuthStore.js');
useAuthStore.setState({user:{id:'user-a',email:'a@example.com'},checked:true});
const { scoreAllSeats, findBestAvailable } = h.load('utils/seatScoring.js');

const watchdog = setTimeout(() => { console.error('stabilization test timed out'); process.exitCode = 1; }, 15000);
(async () => {
  const show = SHOWTIMES[0].id;
  const screening = buildScreening(show);
  const free = screening.seats.filter(s => s.status === 'available');
  assert.ok(free.length >= 3);
  const [a,b,c] = free.map(s => s.id);
  store.setState({showtimeId:show,screening,selectedSeatIds:[a],ownLockedSeatIds:[],booking:{phase:'idle',ticket:null}});
  useAuthStore.setState({user:null,checked:true});
  await store.getState().openBooking();
  assert.equal(store.getState().booking.phase,'auth');
  assert.deepEqual(store.getState().selectedSeatIds,[a], 'auth step preserves seat selection');
  useAuthStore.setState({user:{id:'user-a',email:'a@example.com'},checked:true});
  // Replay own poll while the lock response is still unresolved.
  store.setState({ ownLockedSeatIds:[], showtimeId: show, screening, selectedSeatIds: [a], focusedSeatId: a, booking: {phase:'idle', ticket:null} });
  let resolveFetch;
  const oldFetch = global.fetch;
  global.fetch = (_url, opts) => opts?.method === 'POST'
    ? new Promise(resolve => { resolveFetch = resolve; })
    : Promise.resolve(new Response(JSON.stringify({showtimeId:show,seats:{[a]:'locked'},serverTime:Date.now(),ownLocks:[{seatId:a,holdId:'11111111-1111-4111-8111-111111111111',expiresAt:Date.now()+180000}]}), {status:200}));
  try {
    const operation = store.getState().openBooking();
    store.getState().setSeatsStatus({[a]: 'locked'});
    assert.deepEqual(store.getState().selectedSeatIds, [a], 'own lock during pending is retained');
    const now = Date.now();
    resolveFetch(new Response(JSON.stringify({showtimeId: show, seats: {[a]:'locked'}, serverTime: now, ownLocks: [{seatId:a,holdId:'11111111-1111-4111-8111-111111111111',expiresAt:now + 180000}]}), {status:200}));
    await operation;
    assert.equal(store.getState().booking.phase, 'modal');
    assert.deepEqual(store.getState().booking.ids, [a]);
    store.getState().setSeatsStatus({[a]:'available'});
    store.getState().setSeatsStatus({[a]:'locked'});
    assert.deepEqual(store.getState().selectedSeatIds, [a], 'own lock while modal is retained');
    store.setState({ownLockedSeatIds:[],booking:{phase:'idle',ticket:null}});
    store.getState().setSeatsStatus({[a]:'available'});
    store.getState().setSeatsStatus({[a]:'locked'});
    assert.deepEqual(store.getState().selectedSeatIds, [], 'other lock removes selection');

    store.setState({screening, ownLockedSeatIds:[], selectedSeatIds: [a], booking: {phase:'idle',ticket:null}});
    global.fetch = async () => new Response(JSON.stringify({error:'conflict'}), {status:409});
    await store.getState().openBooking();
    assert.equal(store.getState().booking.phase, 'error');
    assert.equal(store.getState().booking.ticket, null);
  } finally { global.fetch = oldFetch; }

  const { postSeats } = h.load('lib/seatApi.js');
  try {
    global.fetch = async () => { throw new Error('offline'); };
    await assert.rejects(postSeats('lock', show, [a]), e => e.uncertain === true);
    global.fetch = async () => new Response('not json', {status:200});
    await assert.rejects(postSeats('lock', show, [a]), e => e.uncertain === true);
    global.fetch = async () => new Response(JSON.stringify({showtimeId:show, seats:{[a]:'locked'}, serverTime:Date.now(), ownLocks:[{seatId:a,holdId:'11111111-1111-4111-8111-111111111111',expiresAt:Date.now()+180000}]}), {status:200});
    await assert.rejects(postSeats('lock', show, [a,b]), e => e.uncertain === true);
    global.fetch = async () => new Response(JSON.stringify({error:'conflict'}), {status:409});
    await assert.rejects(postSeats('lock', show, [a]), e => e.uncertain === false);
  } finally { global.fetch = oldFetch; }

  store.setState({screening, selectedSeatIds: [], booking: {phase:'idle',ticket:null}});
  store.getState().setSeatsStatus({[a]:'booked', [b]:'available'});
  const updated = store.getState().screening;
  const expected = scoreAllSeats(updated.seats, updated.preset);
  assert.deepEqual(updated.seats.map(s => [s.id,s.score,s.metrics]), expected.map(s => [s.id,s.score,s.metrics]));
  assert.equal(updated.bestSeatId, findBestAvailable(expected)?.id ?? null);
  assert.equal(updated.layout.seats, updated.seats);
  // Force a low screen bottom so a head in the immediately preceding row
  // blocks the sightline, then verify both the scorer and store refresh.
  const rows = [...screening.preset.rows].sort((x,y) => x.z-y.z);
  const front = screening.seats.find(s => s.row === rows[0].label && screening.seats.some(t => t.row === rows[1].label && t.gridCol === s.gridCol));
  const behind = screening.seats.find(s => s.row === rows[1].label && s.gridCol === front.gridCol);
  const base = screening.seats.map(s => ({...s, status:'available'}));
  const lowScreen = {...screening.preset, screen: {...screening.preset.screen, bottomElevation: -10}};
  const unobstructed = scoreAllSeats(base, lowScreen).find(s => s.id === behind.id);
  const occupied = base.map(s => s.id === front.id ? {...s, status:'booked'} : s);
  const obstructed = scoreAllSeats(occupied, lowScreen).find(s => s.id === behind.id);
  assert.ok(obstructed.score < unobstructed.score, 'booked front-row head lowers score');
  store.setState({screening:{...screening, preset:lowScreen, seats:base, layout:{...screening.layout, seats:base}}});
  store.getState().setSeatsStatus({[front.id]:'booked'});
  assert.equal(store.getState().screening.seats.find(s => s.id === behind.id).score, obstructed.score);
  store.getState().setSeatsStatus({[front.id]:'available'});
  assert.equal(store.getState().screening.seats.find(s => s.id === behind.id).score, unobstructed.score);
  store.getState().recommend();
  assert.ok(store.getState().selectedSeatIds.every(id => store.getState().screening.seats.find(s => s.id === id).status === 'available'));
  store.setState({screening,showtimeId:show,selectedSeatIds:[],ownLockedSeatIds:[],booking:{phase:'idle',ticket:null}});
  const now = Date.now();
  store.getState().applySnapshot({showtimeId:show,seats:{[a]:'locked'},serverTime:now,ownLocks:[{seatId:a,holdId:'11111111-1111-4111-8111-111111111111',expiresAt:now+180000}]});
  assert.deepEqual(store.getState().selectedSeatIds,[a]);
  assert.deepEqual(store.getState().ownLockedSeatIds,[a]);
  store.getState().resumeCheckout();
  assert.equal(store.getState().booking.phase,'modal');
  store.setState({booking:{phase:'idle',ticket:null}});
  store.getState().applySnapshot({showtimeId:show,seats:{[a]:'locked'},serverTime:now,ownLocks:[]});
  assert.deepEqual(store.getState().selectedSeatIds,[], 'unchanged locked status must not preserve former ownership');
  console.log('stabilization: lock race, rehydration, errors, rescoring and recommendation passed');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { clearTimeout(watchdog); h.cleanup(); });
