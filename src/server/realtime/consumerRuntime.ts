import { DurableInventoryConsumer } from './durableConsumer';
import { seatHub } from './hub';

interface Runtime { ready: Promise<void>; stop: () => Promise<void> }
const globalRuntime = globalThis as typeof globalThis & { cineviewConsumerRuntime?: Runtime };
function log(event: string, fields: Record<string, number | string> = {}) {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), component: 'inventory-consumer', event, ...fields }));
}
/**
 * Opt-in experimental process-local fan-out from the durable outbox.
 * Each active HTTP process must have a distinct, stable INSTANCE_ID.
 * Client delivery, replay and retention are not acknowledged here.
 */
export function ensureInventoryConsumer(): Promise<void> {
  const url=process.env.DATABASE_URL, id=process.env.CINEVIEW_INSTANCE_ID;
  if (!url || !id) return Promise.resolve();
  if (globalRuntime.cineviewConsumerRuntime) return globalRuntime.cineviewConsumerRuntime.ready;
  let stopping = false, timer: ReturnType<typeof setTimeout> | undefined, active: Promise<void> | undefined;
  let consumer: DurableInventoryConsumer | undefined;
  const runtime: Runtime = { ready: Promise.resolve(), stop: async () => {
    stopping = true; if (timer) clearTimeout(timer);
    await runtime.ready; await active; if (consumer) await consumer.close();
  } };
  globalRuntime.cineviewConsumerRuntime = runtime;
  runtime.ready = (async () => {
    consumer=new DurableInventoryConsumer(url,id);
    let failures=0, deliveredSinceHeartbeat=0, lastHeartbeat=0;
    try { await consumer.start(); }
    catch (error) { if (globalRuntime.cineviewConsumerRuntime === runtime) delete globalRuntime.cineviewConsumerRuntime; throw error; }
    log('started');
    const run=async ():Promise<void> => {
      if (stopping) return;
      let wait=1000;
      try {
        const start=Date.now();
        const result=await consumer!.poll(event=>{seatHub.publish(event.showtimeId);},100);
        failures=0;
        deliveredSinceHeartbeat += result.delivered;
        if(result.failed) log('delivery_failed', { failed: result.failed });
        if(Date.now()-lastHeartbeat>=30000) { log('heartbeat', { delivered: deliveredSinceHeartbeat, durationMs: Date.now()-start }); deliveredSinceHeartbeat=0; lastHeartbeat=Date.now(); }
        if(result.delivered > 0) wait=0;
      } catch {
        if (stopping) return;
        failures=Math.min(failures+1,8);
        log('poll_failed', { consecutiveFailures: failures });
        try { await consumer!.close(); } catch { /* already disconnected */ }
        consumer=new DurableInventoryConsumer(url,id);
        try { await consumer.start(); } catch { /* retry on next iteration */ }
        wait=Math.round(Math.min(30000,1000*2**failures)*(0.5+Math.random()*0.5));
      }
      if (!stopping) { timer=setTimeout(()=>{active=run();},wait); timer.unref(); }
    };
    if (!stopping) active=run();
  })();
  return runtime.ready;
}
