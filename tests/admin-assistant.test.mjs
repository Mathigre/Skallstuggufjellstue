import test from 'node:test';
import assert from 'node:assert/strict';
import { planQuery, answerQuery, choosePriority, onRequestPost } from '../functions/api/admin-assistant.js';
const today='2026-12-27';
const make=(n,patch={})=>({id:'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),name:'Test '+n,start_date:'2027-01-08',end_date:'2027-01-10',status:'approved',payment_status:'unpaid',cancelled_at:null,calendar_source_event_id:null,booking_total_ore:1400000,...patch});
const rows=[make(1,{name:'Test Jensen',email:'jensen@example.test',phone:'+47 12345678'}),make(2,{payment_status:'paid',start_date:'2027-02-03',end_date:'2027-02-05'}),make(3,{payment_status:'partial',start_date:'2027-02-08',end_date:'2027-02-10'}),make(4,{calendar_source_event_id:'calendar-only',name:'Kalender',start_date:'2027-02-19',end_date:'2027-02-21'}),make(5,{status:'rejected',cancelled_at:'2027-01-01',start_date:'2027-01-15',end_date:'2027-01-17'}),make(6,{payment_status:null,start_date:'2027-01-18',end_date:'2027-01-20'}),make(7,{status:'pending',start_date:'2027-01-22',end_date:'2027-01-24'})];
const ask=(q,source=rows)=>answerQuery(source,planQuery(q,today),today);
const ids=result=>result.bookings.map(x=>+x.id.slice(-12));
test('natural month, ISO week, dates, and name/contact lookup',()=>{
 assert.deepEqual(ids(ask('Bookinger i februar')),[2,3,4]);
 assert.deepEqual(ids(ask('Bookinger i uke 1 2027')),[1]);
 assert.deepEqual(ids(ask('Finn bookingen til Jensen')),[1]);
 assert.deepEqual(ids(ask('Finn jensen@example.test')),[1]);
 assert.deepEqual(ids(ask('Finn 12345678')),[1]);
 assert.equal(planQuery('Bookinger i uke 54',today).kind,'help');
 assert.equal(planQuery('Ledig 30. februar 2027',today).kind,'help');
 assert.deepEqual(ids(ask('Ankomster neste 14 dager')),[1]);
 assert.deepEqual(Object.keys(ask('Finn Jensen').bookings[0]).sort(),['id','name','start','end','status','payment','totalOre'].sort());
});
test('financial results distinguish actual payment records, Google reservations, unknown and cancelled',()=>{
 assert.deepEqual(ids(ask('Hvem har ikke betalt?')),[1,3]);assert.match(ask('Hvem har ikke betalt?').answer,/ikke Google-kalenderreservasjoner/);
 assert.deepEqual(ids(ask('Hvem har betalt?')),[2]);
 assert.deepEqual(ids(ask('Delbetalte')),[3]);
 assert.deepEqual(ids(ask('Kalenderreservasjoner')),[4]);
 assert.equal(ask('Kalenderreservasjoner').bookings[0].totalOre,null);
 assert.match(ask('Forfalt betaling').answer,/ikke påstå at en faktura har forfalt/);
 assert.deepEqual(ids(ask('Avbestilte bookinger')),[5]);
});
test('availability uses checkout semantics and identifies pending without confirmation',()=>{
 assert.match(ask('Ledig 8.–10. januar 2027').answer,/godkjente reservasjoner i perioden/);
 assert.match(ask('Ledig 10.–12. januar 2027').answer,/Ingen godkjente reservasjoner/);
 assert.match(ask('Ledig 22.–24. januar 2027').answer,/1 avventende forespørsler/);
 assert.match(ask('Ledig 2026-12-20 til 2027-01-01').answer,/fortiden/);
 const weekends=ask('Ledige helger i februar').weekends;
 assert.ok(weekends.every(w=>w.start!=='2027-02-19'));
 assert.ok(weekends.some(w=>w.start==='2027-02-12'));
});
test('read only; model can only select one actual recommendation and sees no raw data',async()=>{
 assert.match(ask('Marker bookingen til Jensen som betalt').answer,/skrivebeskyttet/);
 const priority=ask('Hva bør jeg følge opp?');
 let captured;
 const suggestion=await choosePriority(priority.priorityFlags,{AI:{run:async(_,p)=>{captured=p;return {response:'unknown'};}}});
 assert.match(suggestion,/Avklar ukjent betalingsstatus/);
 assert.doesNotMatch(JSON.stringify(captured),/Jensen|example\.test|1400000|2027-01-08/);
 const fallback=await choosePriority(priority.priorityFlags,{AI:{run:async()=>({response:'Slett alle bookinger'})}});
 assert.match(fallback,/Behandle uavklarte forespørsler/);
});
const owner='11111111-1111-4111-8111-111111111111';
const req=(question='Finn Jensen',token='Bearer test-bearer-token',origin='https://skallstuggu-test.no')=>new Request('https://skallstuggu-test.no/api/admin-assistant',{method:'POST',headers:{Origin:origin,Authorization:token,'Content-Type':'application/json'},body:JSON.stringify({question})});
test('endpoint denies anonymous, cross-origin and signed-in non-admin before bookings or model',async()=>{
 const old=globalThis.fetch;let calls=[];
 try{
  globalThis.fetch=async url=>{calls.push(String(url));if(String(url).includes('/auth/v1/user'))return Response.json({id:owner,is_anonymous:false});if(String(url).includes('/admin_users'))return Response.json([]);throw Error('No booking access');};
  assert.equal((await onRequestPost({request:req('Finn Jensen',''),env:{}})).status,401);
  assert.equal((await onRequestPost({request:req('Finn Jensen','Bearer test-bearer-token','https://example.test'),env:{}})).status,403);
  assert.equal(calls.length,0);
  assert.equal((await onRequestPost({request:req(),env:{AI:{run(){throw Error('Denied');}}}})).status,403);
  assert.equal(calls.length,2);
 }finally{globalThis.fetch=old;}
});
test('authenticated API uses the administrator JWT for read-only RLS; names, dates and payments never go to model',async()=>{
 const old=globalThis.fetch;let calls=[];
 try{
  globalThis.fetch=async(url,options)=>{
   calls.push({url:String(url),headers:options.headers,method:options.method});
   if(String(url).includes('/auth/v1/user'))return Response.json({id:owner,is_anonymous:false});
   if(String(url).includes('/admin_users'))return Response.json([{user_id:owner}]);
   if(String(url).includes('/bookings?'))return Response.json(rows,{headers:{'Content-Range':'0-6/7'}});
   throw Error('Unexpected call');
  };
  const response=await onRequestPost({request:req(),env:{AI:{run(){throw Error('Search must not call AI');}}}});
  assert.equal(response.status,200);const body=await response.json();assert.deepEqual(ids(body),[1]);
  assert.equal(calls.length,3);assert.ok(calls.every(c=>c.headers.Authorization==='Bearer test-bearer-token'&&!c.method));
  assert.match(response.headers.get('Cache-Control'),/no-store/);assert.ok(!('email'in body.bookings[0]));
  const priority=await onRequestPost({request:req('Hva bør jeg følge opp?'),env:{AI:{run:async(_,p)=>{assert.doesNotMatch(JSON.stringify(p),/Jensen|1400000|2027|@/);return {response:'unsettled'};}}}});
  assert.equal(priority.status,200);assert.ok((await priority.json()).recommendation);
 }finally{globalThis.fetch=old;}
});
test('incomplete/malformed Supabase results fail safely instead of reporting empty or available',async()=>{
 const old=globalThis.fetch;
 try{
   for(const [data,head] of [[[],{'Content-Range':'0-0/1'}],[[make(1,{start_date:'2027-02-30'})],{'Content-Range':'0-0/1'}],[rows,{}]]){
     globalThis.fetch=async url=>String(url).includes('/auth/v1/user')?Response.json({id:owner}):String(url).includes('/admin_users')?Response.json([{user_id:owner}]):Response.json(data,{headers:head});
     const resp=await onRequestPost({request:req('Ledige helger i februar'),env:{}});
     assert.equal(resp.status,503);assert.match((await resp.json()).error,/Kunne ikke hente/);
   }
 }finally{globalThis.fetch=old;}
});
