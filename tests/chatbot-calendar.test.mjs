import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveCalendarConversation,formatAvailability} from '../functions/api/chat-calendar.mjs';
import {onRequestPost} from '../functions/api/chat.js';
import {mockSettings} from './chatbot-scenarios.mjs';
const today='2026-12-27';
const msgs=(...users)=>users.flatMap((content,i)=>i===users.length-1?[{role:'user',content}]:[{role:'user',content},{role:'assistant',content:'Her er kalenderdata for den forespurte perioden.'}]).slice(-8);
const plan=(...users)=>resolveCalendarConversation(msgs(...users),today);
test('actual reported conversation: annual weekends, week range, narrowed week and history truncation',()=>{
 const conversation=['kan du gi meg ledige helger neste år?','for hele neste år','hvorfor kan du ikke det?','uke 40-45','uke 41','hva finner du ut?','hvorfor?'];
 const plans=conversation.map((_,i)=>plan(...conversation.slice(0,i+1)));
 for(const p of plans)assert.equal(p.avail,true);
 assert.equal(plans[0].period.year,2027);assert.equal(plans[0].weekends,true);
 assert.equal(plans[1].period.kind,'year');
 assert.deepEqual([plans[3].period.firstWeek,plans[3].period.lastWeek],[40,45]);assert.equal(plans[3].weekends,true);
 for(const p of plans.slice(4)){assert.equal(p.period.firstWeek,41);assert.equal(p.period.year,2027);}
 assert.match(formatAvailability(plans[4],[]),/Ledige netter/);
});
test('full-year weekends use fresh intervals and include year boundary, not same-day conflicts',()=>{
 const p=plan('Ledige helger neste år');
 const bookings=[{start_date:'2027-01-08',end_date:'2027-01-10'},{start_date:'2027-01-15',end_date:'2027-01-15'},{start_date:'2027-12-31',end_date:'2028-01-02'}];
 const answer=formatAvailability(p,bookings);
 assert.match(answer,/50\njan:/);assert.doesNotMatch(answer,/08\.01–10\.01|15\.01–17\.01|31\.12–02\.01/);
 assert.match(answer,/01\.01–03\.01/);assert.match(answer,/22\.01–24\.01/);assert.match(answer,/ikke en bekreftet reservasjon/);
 assert.ok(formatAvailability(p,[]).length<1000);
});
test('week ranges and natural date ranges use half-open checkout semantics',()=>{
 const a=plan('uke 40–45');assert.equal(a.period.kind,'weeks');assert.deepEqual([a.period.firstWeek,a.period.lastWeek],[40,45]);
 const summary=formatAvailability(a,[{start_date:'2027-10-08',end_date:'2027-10-10'}]);assert.match(summary,/Uke 40: 5 av 7 netter ledig/);assert.match(summary,/Uke 41: 7 av 7/);
 const p=plan('Er det ledig 8. til 10. januar 2027?');assert.equal(p.period.start,'2027-01-08');assert.equal(p.period.end,'2027-01-10');
 const result=formatAvailability(p,[{start_date:'2027-01-10',end_date:'2027-01-12'}]);assert.match(result,/Hele perioden er ledig/);
 const partial=formatAvailability(p,[{start_date:'2027-01-09',end_date:'2027-01-11'}]);assert.match(partial,/Hele perioden er ikke ledig/);
 assert.match(formatAvailability(plan('ledig 30. februar 2027'),[]),/ikke gyldige/);
 assert.ok(plan('uke 54').period.error);
});
test('new unrelated questions do not inherit previous price or availability context',()=>{
 assert.equal(plan('Hva koster en natt?','Fortell om naturen'),null);
 assert.equal(plan('Er det ledig neste år?','Hva er sengetøyreglene?'),null);
 assert.equal(plan('Hva koster hytta?','uke 41').price,true);
 assert.equal(plan('uke 41').avail,true);
});
let id=0;
const call=async(messages,env={})=>onRequestPost({request:new Request('https://skallstuggu-test.no/api/chat',{method:'POST',headers:{Origin:'https://skallstuggu-test.no','Content-Type':'application/json','CF-Connecting-IP':'calendar-new-'+(++id)},body:JSON.stringify({messages})}),env});
test('actual chat endpoint never asks AI for annual weekends or week follow-ups, and fetches one calendar per answer',async()=>{
 const orig=globalThis.fetch;let fetches=0,models=0;
 try{
  globalThis.fetch=async(url,options)=>{assert.match(String(url),/booking-public$/);assert.equal(JSON.parse(options.body).action,'calendar');fetches++;return Response.json({dates:[]});};
  const env={AI:{run(){models++;throw Error('Must not use model');}}};
  const year=new Date().getUTCFullYear()+1;
  const questions=['Kan du gi meg ledige helger i '+year+'?','for hele '+year,'hvorfor kan du ikke det?','uke 40–45','uke 41','hva finner du ut?'];
  for(let i=0;i<questions.length;i++){const res=await call(msgs(...questions.slice(0,i+1)),env);assert.equal(res.status,200,questions[i]);const {answer}=await res.json();assert.match(answer,/ikke en bekreftet reservasjon/,questions[i]);assert.ok(answer.length<1000);}
  assert.equal(fetches,questions.length);assert.equal(models,0);
 }finally{globalThis.fetch=orig;}
});
test('calendar failure is honest and no model called; combined natural price and dates uses both actual data sources',async()=>{
 const orig=globalThis.fetch;
 try{
  globalThis.fetch=async()=>{throw Error('offline');};
  let m=0;const env={AI:{run(){m++;throw Error('Must not call');}}};
  const a=await call(msgs('Er hytta ledig uke 41?'),env);assert.match((await a.json()).answer,/Jeg får ikke kontrollert kalenderen akkurat nå/);assert.equal(m,0);
  globalThis.fetch=async(url)=>String(url).includes('booking-public')?Response.json({dates:[]}):Response.json([{revision:1,settings:mockSettings}]);
  const year=new Date().getUTCFullYear()+1;const res=await call(msgs('Er det ledig og hva koster 8. til 10. januar '+year+'?'),env);const {answer}=await res.json();assert.match(answer,/Hele perioden er ledig/);assert.match(answer,/Grunnleie for 2 netter/);assert.equal(m,0);
 }finally{globalThis.fetch=orig;}
});
