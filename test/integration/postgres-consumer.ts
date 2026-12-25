import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { createDatabase } from '../../src/server/db';
import { DurableInventoryConsumer, type InventoryInvalidation } from '../../src/server/realtime/durableConsumer';

const url=process.env.CINEVIEW_TEST_DATABASE_URL;
if (!url || !/^postgres(?:ql)?:$/.test(new URL(url).protocol) || new URL(url).pathname !== '/cineview_booking_test') throw new Error('Use an isolated cineview_booking_test PostgreSQL database');
async function main() {
 const tag=randomUUID(), shows=[`consumer-a-${tag}`,`consumer-b-${tag}`], ids=[`consumer-a-${tag}`,`consumer-b-${tag}`];
 const runtime=await createDatabase(url), admin=new Client({connectionString:url}); await admin.connect();
 let a=new DurableInventoryConsumer(url!,ids[0]); const b=new DurableInventoryConsumer(url!,ids[1]);
 const eventsA:InventoryInvalidation[]=[],eventsB:InventoryInvalidation[]=[];
 try {
  for(const show of shows) await admin.query('insert into showtimes(id,screen_id) values($1,$2)',[show,'test']);
  for(const [show,revision] of [[shows[0],1],[shows[0],2],[shows[1],1]] as const) {
   await admin.query("insert into inventory_outbox(id,showtime_id,revision,event_type,payload) values($1,$2,$3,'hold-created',$4)",[randomUUID(),show,revision,JSON.stringify({secret:'must-not-be-delivered'})]);
  }
  await a.start(); await b.start();
  const collision=new DurableInventoryConsumer(url!,ids[0]);await assert.rejects(collision.start(),/already in use/);
  let inject=true;
  for(let n=0;n<20;n++) {
   await a.poll(event=>{if(shows.includes(event.showtimeId)){eventsA.push(event);if(event.showtimeId===shows[0]&&inject){inject=false;throw new Error('injected failure after delivery');}}},200);
   await b.poll(event=>{if(shows.includes(event.showtimeId))eventsB.push(event);},200);
   if(eventsA.filter(e=>e.showtimeId===shows[0]&&e.revision==='2').length&&eventsB.length===3)break;
  }
  assert.deepEqual(eventsB.filter(e=>e.showtimeId===shows[0]).map(e=>e.revision),['1','2']);
  const copies=eventsA.filter(e=>e.showtimeId===shows[0]);assert.deepEqual(copies.map(e=>e.revision),['1','1','2']);assert.equal(copies[0].id,copies[1].id);
  assert.ok(eventsA.some(e=>e.showtimeId===shows[1]));assert.ok(eventsA.every(e=>!('payload' in e)));
  const checkpoints=await admin.query('select consumer_id,showtime_id,revision::text from inventory_consumer_progress where consumer_id=any($1::text[]) and showtime_id=any($2::text[])',[ids,shows]);assert.equal(checkpoints.rows.length,4);
  await a.close();
  const id=randomUUID();await admin.query("insert into inventory_outbox(id,showtime_id,revision,event_type,payload) values($1,$2,3,'hold-expired','{}')",[id,shows[0]]);
  a=new DurableInventoryConsumer(url!,ids[0]);await a.start();
  for(let n=0;n<20&&!eventsA.some(e=>e.id===id);n++)await a.poll(e=>{if(shows.includes(e.showtimeId))eventsA.push(e);},200);
  assert.ok(eventsA.some(e=>e.id===id));assert.equal(eventsB.some(e=>e.id===id),false);
  for(let n=0;n<20&&!eventsB.some(e=>e.id===id);n++)await b.poll(e=>{if(shows.includes(e.showtimeId))eventsB.push(e);},200);
  assert.ok(eventsB.some(e=>e.id===id));
  console.log('PostgreSQL consumer primitive: independent progress, identity exclusion, ordered retry, duplicate invalidation, callback isolation and restart recovery passed.');
 } finally {
  await a.close();await b.close();await admin.query('delete from inventory_consumer_progress where consumer_id=any($1::text[])',[ids]);await admin.query('delete from showtimes where id=any($1::text[])',[shows]);await admin.end();await runtime.close();
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
