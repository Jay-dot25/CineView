// Loaded only by the opt-in browser replay subprocess. Never records query text,
// bind values (apart from the owner-free outbox UUID), request bodies or headers.
const http = require('node:http');
const pg = require('pg');
const role = process.env.CINEVIEW_TRACE_ROLE;
const traceId = process.env.CINEVIEW_TRACE_ID;
if (!role || !traceId) throw new Error('trace role and identifier required');
const emit = (stage, fields={}) => console.log(JSON.stringify({event:'test.direct_poll',traceId,role,stage,at:Date.now(),...fields}));
const originalEmit=http.Server.prototype.emit;
http.Server.prototype.emit=function(type,...args){
  if(type==='request' && args[0]?.method==='POST' && args[0]?.url?.split('?')[0]==='/api/seats') emit('mutation_request');
  return originalEmit.call(this,type,...args);
};
const write=http.ServerResponse.prototype.write;
http.ServerResponse.prototype.write=function(chunk,...args){
  const revisions=[];
  if(String(this.getHeader('content-type')||'').startsWith('text/event-stream')) {
    const text=(this.__testTraceBuffer||'')+(typeof chunk==='string'?chunk:Buffer.from(chunk).toString('utf8'));
    const frames=text.split('\n\n');this.__testTraceBuffer=frames.pop().slice(-4096);
    for(const frame of frames) if(/^event: inventory$/m.test(frame)) {
      const data=frame.match(/^data: (.+)$/m)?.[1];try{const {revision,showtimeId}=JSON.parse(data);if(typeof revision==='string'&&showtimeId==='curved-dolby')revisions.push(revision);}catch{}
    }
  }
  if(revisions.length){const last=args.at(-1);const callback=typeof last==='function'?args.pop():undefined;args.push(function(error){for(const revision of revisions)emit('response_write_callback',{revision});if(callback)callback.call(this,error);});}
  const result=write.call(this,chunk,...args);
  for(const revision of revisions)emit('response_write',{revision});
  return result;
};
const enqueue=ReadableStreamDefaultController.prototype.enqueue;
ReadableStreamDefaultController.prototype.enqueue=function(chunk){
  const revisions=[];
  if(chunk instanceof Uint8Array){const text=Buffer.from(chunk).toString('utf8');if(text.includes('event: inventory\n'))for(const frame of text.split('\n\n'))if(/^event: inventory$/m.test(frame)){
    const data=frame.match(/^data: (.+)$/m)?.[1];try{const {revision,showtimeId}=JSON.parse(data);if(typeof revision==='string'&&showtimeId==='curved-dolby')revisions.push(revision);}catch{}
  }}
  for(const revision of revisions)emit('stream_enqueue_begin',{revision});
  const result=enqueue.call(this,chunk);
  for(const revision of revisions)emit('stream_enqueue_complete',{revision});
  return result;
};
let sequence=0;
const query=pg.Client.prototype.query;
pg.Client.prototype.query=function(config,...rest){
  const text=typeof config==='string'?config:config?.text;
  const sql=typeof text==='string'?text.toLowerCase().replace(/\s+/g,' '):'';
  const conn=this.__testTraceId ??= ++sequence;
  const isHead=sql.includes('as has_anchor')&&sql.includes('inventory_outbox');
  const isPoll=sql.includes('select revision::text as revision from inventory_outbox');
  const isRevision=sql.startsWith('insert into "inventory_revisions"');
  const isOutbox=sql.startsWith('insert into "inventory_outbox"');
  const isCommit=sql.trim()==='commit';
  if(isHead){this.__testPollStarted=Date.now();emit('poll_query_start',{conn});}
  const out=query.call(this,config,...rest);
  if(!out || typeof out.then!=='function')return out;
  return out.then(result=>{
    if(isRevision){const row=result.rows?.[0];const v=Array.isArray(row)?row[0]:row?.revision;if(v!==undefined)this.__testRevision=String(v);}
    if(isOutbox){const values=Array.isArray(rest[0])?rest[0]:(config?.values||[]);const id=values.find(v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(v));if(id&&this.__testRevision){this.__testPending={revision:this.__testRevision,outboxId:id};emit('outbox_insert_complete',this.__testPending);}}
    if(isCommit&&this.__testPending){emit('commit_ack',this.__testPending);this.__testPending=undefined;this.__testRevision=undefined;}
    if(isPoll){const revisions=(result.rows||[]).map(row=>String(Array.isArray(row)?row[0]:row.revision));for(const revision of revisions)emit('poll_query_complete',{conn,revision,pollQueryStart:this.__testPollStarted??null});}
    return result;
  });
};
