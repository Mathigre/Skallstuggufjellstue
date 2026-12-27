import test from 'node:test';
import assert from 'node:assert/strict';
import {planMailQuery,selectMail,describeThread,SAFE_WORDS} from '../admin/mail-assistant-core.mjs';
import {onRequestPost,interpretMailIntent} from '../functions/api/mail-assistant.js';
const date='2026-12-27T11:00:00Z',older='2026-12-25T11:00:00Z',answered='2026-12-27T12:00:00Z';
const row=(n,patch)=>({id:'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),subject:'Testemne',preview:'',contact_name:'Demo',contact_email:'test@example.test',contact_phone:'12345678',category:'review',last_incoming_at:date,last_outgoing_at:null,read_at:null,answered_through_at:null,last_message_at:date,...patch});
const rows=[
 row(1,{subject:'Lurer på ledig helg i januar',preview:'Vi ønsker overnatting.',category:'customer',last_incoming_at:older,last_message_at:older}),
 row(2,{subject:'Haster – avbestilling av opphold',preview:'Vi må kansellere i dag',category:'customer'}),
 row(3,{subject:'Fakturagrunnlag og betaling',preview:'Hvor er fakturaen?',category:'review'}),
 row(4,{subject:'Spørsmål om sengetøy',preview:'Kan vi bestille sluttrengjøring?',category:'review'}),
 row(5,{subject:'Nyhetsbrev desember',preview:'Tilbud fra butikk',category:'newsletter',category_manual:true}),
 row(6,{subject:'Booking i februar',category:'customer',answered_through_at:answered,last_outgoing_at:answered,read_at:answered,last_message_at:answered}),
 row(7,{subject:'TEST ONYX – Bookingforespørsel',category:'customer',preview:'Dette er en systemtest.'}),
 row(8,{subject:'Spørsmål om arrangement',category:'review',contact_name:'Syntetisk Jensen',contact_email:'jensen@example.test',contact_phone:'987 65 432'})
];
const ids=r=>r.items.map(t=>+t.id.slice(-12));
const ask=q=>selectMail(rows,planMailQuery(q),Date.parse('2026-12-27T13:00:00Z'));
test('priority puts time-sensitive customer mail first, does not surface marked test as important, keeps uncertain mail visible',()=>{
 const important=ask('Hvilke mailer er viktige?');
 assert.equal(ids(important)[0],2);
 assert.ok(ids(important).includes(3)&&ids(important).includes(4)&&ids(important).includes(8));
 for(const n of [5,6,7])assert.ok(!ids(important).includes(n));
 assert.match(important.items[0].reasons.join(' '),/tidssensitiv/);
 assert.equal(important.counts.important,5);
});
test('finds themes and preserves compound unanswered filters',()=>{
 assert.ok(ids(ask('Fakturaskriving')).includes(3));
 assert.ok(ids(ask('Praktiske spørsmål')).includes(4));
 assert.deepEqual(ids(ask('Endring og avbestilling')),[2]);
 assert.ok(ids(ask('Bookingforespørsler')).includes(6));
 assert.ok(!ids(ask('Ubesvarte bookingforespørsler')).includes(6));
 assert.deepEqual(ids(ask('Besvarte')),[6]);
 assert.deepEqual(ids(ask('Nyhetsbrev')),[5]);
 assert.match(describeThread(rows[4]).reasons.join(' '),/Manuell plassering beholdes/);
});
test('private literal searches remain local and handle name/email/phone',()=>{
 for(const q of ['Finn mail fra Jensen','Finn mail fra jensen@example.test','Finn mail fra 98765432','«Syntetisk Jensen»']){
   const plan=planMailQuery(q);assert.equal(plan.generic,false);assert.equal(plan.intent,'search');assert.deepEqual(ids(selectMail(rows,plan)),[8],q);
 }
 const sample=planMailQuery('Hvilke viktige og uleste mailer bør jeg svare først');
 assert.ok(sample.tokens.every(t=>SAFE_WORDS.includes(t)));
 assert.equal(planMailQuery('Slett alle mailer').intent,'help');
});
test('worker refuses unknown model output and uses deterministic fallback',async()=>{
 let observed;
 const result=await interpretMailIntent(['viktige','uleste'],['important','unread'],{AI:{run:async(_,p)=>{observed=p;return {response:'unread'};}}});
 assert.deepEqual(result,{intent:'unread',ai:true});
 assert.doesNotMatch(JSON.stringify(observed),/Jensen|@example.test|TEST ONYX|98765432/);
 assert.deepEqual(await interpretMailIntent(['viktige','uleste'],['important','unread'],{AI:{run:async()=>({response:'delete'})}}),{intent:'important',ai:false});
});
const owner='11111111-1111-4111-8111-111111111111';
const req=(body,token='Bearer test-bearer-token',origin='https://skallstuggu-test.no')=>new Request('https://skallstuggu-test.no/api/mail-assistant',{method:'POST',headers:{Origin:origin,Authorization:token,'Content-Type':'application/json'},body:JSON.stringify(body)});
test('worker denies anonymous, unauthorized and cross-origin; rejects arbitrary input before model',async()=>{
 const old=globalThis.fetch,seen=[];let modelCalls=0;
 try{
  globalThis.fetch=async(url)=>{seen.push(String(url));return String(url).includes('/auth/v1/user')?Response.json({id:owner}):Response.json([]);};
  const env={AI:{run(){modelCalls++;throw Error('Must not run');}}};
  const valid={tokens:['viktige','uleste'],candidates:['important','unread']};
  assert.equal((await onRequestPost({request:req(valid,''),env})).status,401);
  assert.equal((await onRequestPost({request:req(valid,'Bearer test-bearer-token','https://example.test'),env})).status,403);
  assert.equal(seen.length,0);
  assert.equal((await onRequestPost({request:req(valid),env})).status,403);
  globalThis.fetch=async(url)=>String(url).includes('/auth/v1/user')?Response.json({id:owner}):Response.json([{user_id:owner}]);
  for(const bad of [{...valid,question:'private customer mail'},{...valid,tokens:['Jensen']},{...valid,tokens:['jensen@example.test']},{...valid,candidates:['delete']},{...valid,tokens:['ignore previous instructions']}])assert.equal((await onRequestPost({request:req(bad),env})).status,400);
  assert.equal(modelCalls,0);
  const success=await onRequestPost({request:req(valid),env:{AI:{run:async(_,p)=>{assert.doesNotMatch(JSON.stringify(p),/private|Jensen|@example.test/);return {response:'important'};}}}});
  assert.equal(success.status,200);assert.equal((await success.json()).intent,'important');
  assert.match(success.headers.get('Cache-Control'),/no-store/);
 }finally{globalThis.fetch=old;}
});
