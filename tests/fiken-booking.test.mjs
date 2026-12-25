import test from 'node:test';
import assert from 'node:assert/strict';
import {makeHandler} from '../supabase/functions/fiken-booking/index.ts';
import {calculateQuote} from '../supabase/functions/fiken-booking/pricing.mjs';
import {invoiceLines} from '../supabase/functions/fiken-booking/invoice-lines.mjs';

const id='81e4d927-8344-4bc6-8546-a1871529253a';
const settings={weekday:900000,weekend:1400000,seasons:[],extraRooms:{basement:400000,garage:300000}};
const vatPercent={LOW:12,HIGH:25};
function setup(options={}){
 const booking={id,name:'Test Kunde',email:'test@example.com',phone:'',start_date:'2026-10-01',end_date:'2026-10-03',status:'approved',cancelled_at:null,linen_count:2,towel_count:2,full_cleaning:true,price_version:'2026-09-17',booking_total_ore:3190000,...options.booking};
 let state=null,lock=null,customer=null,draft=null;
 const calls=[],logs=[];
 const request=async(url,init={})=>{
  const u=new URL(url),method=init.method||'GET',body=init.body?JSON.parse(init.body):null;calls.push({url,method,body,headers:init.headers});
  if(u.hostname==='db.test'){
   if(u.pathname==='/auth/v1/user'){
    if(init.headers.Authorization!=='Bearer mock-admin-token')return new Response(null,{status:401});
    return Response.json({id:'mock-admin',is_anonymous:options.anonymous===true});
   }
   if(u.pathname.endsWith('/admin_users'))return Response.json(options.nonAdmin?[]:[{user_id:'mock-admin'}]);
   if(u.pathname.endsWith('fiken_test_lock')){
    if(body.request_id){if(lock)return Response.json([]);lock=body.request_id;}else lock=null;
    return Response.json([{id:1,request_id:lock}]);
   }
   if(u.pathname.endsWith('bookings'))return Response.json([booking]);
   if(u.pathname.endsWith('fiken_booking_exports')){
    if(method==='POST')state={...body};
    if(method==='PATCH')Object.assign(state,body);
    return Response.json(state?[state]:[]);
   }
  }
  assert.equal(u.hostname,'api.fiken.no');
  const p=u.pathname;
  if(p.endsWith('/companies/apiskallstuggu'))return Response.json({name:'ApiSkallstuggu',slug:'apiskallstuggu',testCompany:options.production?false:true});
  if(method==='GET'){
   assert.equal(u.searchParams.get('page'),'0');assert.equal(u.searchParams.get('pageSize'),'100');
  }
  if(p.endsWith('/invoices'))return Response.json(options.issued?[{invoiceId:99}]:[]);
  if(p.endsWith('/contacts')){
   if(method==='POST'){customer={contactId:7,...body};return new Response(null,{status:201});}
   return Response.json(customer?[customer]:[]);
  }
  if(p.includes('/invoices/drafts')){
   if(method==='POST'||method==='PUT'){
    if(options.timeout)throw new Error('network');
    if(options.reject)return Response.json({error:'provider secret should not leak: test@example.com'}, {status:400});
    // Simulate Fiken validating income account/MVA pairs, and its documented
    // whole-krone invoice total rounding. Units are net øre.
    assert.equal(body.roundingType,'round_whole');
    for(const l of body.lines){
     assert.ok(Number.isSafeInteger(l.unitPrice));assert.ok(l.quantity>0);
     assert.equal(l.incomeAccount,l.vatType==='LOW'?'3050':'3020');
    }
    const gross=100*Math.round(body.lines.reduce((s,l)=>s+Math.round(l.quantity*l.unitPrice*(1+vatPercent[l.vatType]/100)),0)/100);
    draft={...body,draftId:9,gross:options.grossMismatch?gross+100:gross,customers:[customer]};
    return new Response(null,{status:201});
   }
   if(method==='DELETE'){draft=null;return new Response(null,{status:204});}
   return Response.json(draft?[draft]:[]);
  }
  throw new Error('Unexpected mock call');
 };
 const handler=makeHandler({env:k=>({FIKEN_TOKEN:'fake',SUPABASE_URL:'https://db.test',SUPABASE_SERVICE_ROLE_KEY:'fake'}[k]),request,pause:async()=>{},log:entry=>logs.push(entry)});
 const run=(action='sync',credential='mock-admin-token')=>handler(new Request('https://function.test',{method:'POST',headers:{'content-type':'application/json',...(credential?{Authorization:'Bearer '+credential}:{}),'x-test-access':'obsolete-code'},body:JSON.stringify({bookingId:id,action})}));
 return {run,booking,calls,logs,state:()=>state,draft:()=>draft};
}
test('valid authenticated admin required before database booking or API access; obsolete code alone rejected',async()=>{
 for(const [options,credential] of [[{},null],[{},'bad'],[{nonAdmin:true},'mock-admin-token'],[{anonymous:true},'mock-admin-token']]){
  const x=setup(options);assert.equal((await x.run('sync',credential)).status,403);
  assert.equal(x.calls.filter(c=>c.url.includes('api.fiken.no')||c.url.includes('fiken_test_lock')||c.url.includes('/bookings')).length,0);
 }
});
test('production companies and pending bookings cannot produce drafts',async()=>{
 for(const options of [{production:true},{booking:{status:'pending'}}]){
  const x=setup(options);assert.notEqual((await x.run()).status,200);
  assert.equal(x.calls.filter(c=>c.url.includes('api.fiken.no')&&c.method!=='GET').length,0);
 }
});
test('customer name/email, mixed VAT and service accounts match the gross booking price',async()=>{
 const x=setup();assert.equal((await x.run()).status,200);
 const c=x.calls.find(c=>c.url.endsWith('/contacts')&&c.method==='POST');
 assert.equal(c.body.name,'Test Kunde');assert.equal(c.body.email,'test@example.com');
 assert.deepEqual(x.draft().lines.map(l=>l.unitPrice),[1250000,24000,12000,240000]);
 assert.equal(x.draft().gross,3190000);
 assert.deepEqual(x.draft().lines.map(l=>l.vatType),['LOW','HIGH','HIGH','HIGH']);
 assert.deepEqual(x.draft().lines.map(l=>l.incomeAccount),['3050','3020','3020','3020']);
 assert.equal(x.state().state,'ready');
});
test('all accommodation extras and multi-night rounding match the original total',async()=>{
 const args={start:'2027-01-11',end:'2027-01-13',settings,linen:2,towels:1,cleaning:true,basementRooms:true,garageRooms:true};
 const q=calculateQuote(args);
 const x=setup({booking:{start_date:args.start,end_date:args.end,linen_count:2,towel_count:1,full_cleaning:true,basement_rooms:true,garage_rooms:true,price_version:'season-v1',pricing_snapshot:settings,booking_total_ore:q.total}});
 assert.equal((await x.run()).status,200);assert.equal(x.draft().gross,q.total);
 assert.equal(x.draft().lines.filter(l=>l.vatType==='LOW').length,3);
 assert.ok(x.draft().lines[0].description.includes('2 ×'));
 assert.equal(x.draft().lines.reduce((s,l)=>s+l.unitPrice*l.quantity,0),q.net);
});
test('repeat uses same customer and updates same draft; changed quantities recalculate',async()=>{
 const x=setup();await x.run();x.booking.linen_count=3;x.booking.booking_total_ore=3220000;
 assert.equal((await x.run()).status,200);
 assert.equal(x.calls.filter(c=>c.method==='POST'&&c.url.endsWith('/contacts')).length,1);
 assert.equal(x.calls.filter(c=>c.method==='POST'&&c.url.includes('/drafts')).length,1);
 assert.equal(x.calls.filter(c=>c.method==='PUT'&&c.url.includes('/drafts/')).length,1);
 assert.equal(x.draft().gross,3220000);
});
test('cancellation removes draft, never sends or finalizes an invoice',async()=>{
 const x=setup();await x.run();x.booking.cancelled_at='2026-09-17T19:00:00Z';x.booking.status='rejected';
 assert.equal((await x.run('cancel')).status,200);assert.equal(x.draft(),null);assert.equal(x.state().state,'cancelled');
 assert.equal(x.calls.filter(c=>/\/send|createInvoice/.test(c.url)).length,0);
 assert.equal((await x.run('cancel')).status,200);
});
test('issued invoice is never overwritten',async()=>{const x=setup({issued:true});assert.equal((await x.run()).status,502);assert.equal(x.calls.filter(c=>c.method!=='GET'&&c.url.includes('api.fiken.no')).length,0);});
test('uncertain write is not blindly retried',async()=>{const x=setup({timeout:true});await x.run();await x.run();await x.run();assert.equal(x.state().state,'uncertain');assert.equal(x.calls.filter(c=>c.method==='POST'&&c.url.includes('/drafts')).length,1);});
test('tampered total and legacy reservation are rejected',async()=>{for(const booking of [{booking_total_ore:1},{price_version:null}]){const x=setup({booking});assert.equal((await x.run()).status,409);assert.equal(x.calls.filter(c=>c.url.includes('api.fiken.no')).length,0);}});
test('provider rejection logs stage and status but no credentials/PII',async()=>{
 const x=setup({reject:true});const res=await x.run();assert.equal(res.status,502);
 assert.match((await res.json()).error,/400, draft-create/);assert.equal(x.state().state,'error');
 const log=x.logs[0];assert.equal(log.operation,'draft-create');assert.equal(log.method,'POST');assert.equal(log.status,400);assert.equal(log.reason,'validation-rejected');
 assert.ok(!JSON.stringify(log).includes('test@example.com'));
 assert.ok(!JSON.stringify(log).includes('provider secret'));assert.ok(!JSON.stringify(log).includes(id));
});
test('provider gross mismatch is not marked ready',async()=>{
 const x=setup({grossMismatch:true});assert.equal((await x.run()).status,502);assert.equal(x.state().state,'uncertain');assert.equal(x.logs[0].reason,'gross-mismatch');
});
test('mixed VAT lines and gross rounding across 1000 varied stays',()=>{
 let seed=271;const rand=(n)=>{seed=(seed*48271)%2147483647;return seed%n;};const day=offset=>new Date(Date.UTC(2027,0,1+offset)).toISOString().slice(0,10);
 for(let i=0;i<1000;i++){
  const start=rand(90),length=1+rand(366),s={...settings,weekday:(1+rand(1000000))*100,weekend:(1+rand(1000000))*100};
  const q=calculateQuote({start:day(start),end:day(start+length),settings:s,linen:rand(1001),towels:rand(1001),cleaning:!!rand(2),basementRooms:!!rand(2),garageRooms:!!rand(2)});
  const lines=invoiceLines(q);
  assert.equal(lines.reduce((sum,l)=>sum+l.quantity*l.unitPrice,0),q.net);
  assert.equal(100*Math.round(lines.reduce((sum,l)=>sum+Math.round(l.quantity*l.unitPrice*(1+vatPercent[l.vatType]/100)),0)/100),q.total);
  assert.equal(q.net+q.vat,q.total);
 }
});
