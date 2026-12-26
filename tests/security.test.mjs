import test from 'node:test';
import assert from 'node:assert/strict';
import {requireAdmin} from '../supabase/functions/shared/auth.ts';
const env=k=>({SUPABASE_URL:'https://db.test',SUPABASE_SERVICE_ROLE_KEY:'service-secret'})[k];
test('missing or forged access token never gains admin access',async()=>{await assert.rejects(()=>requireAdmin(new Request('https://test'),env,()=>{throw Error('No network expected')}));await assert.rejects(()=>requireAdmin(new Request('https://test',{headers:{Authorization:'Bearer anon'}}),env,async()=>new Response('',{status:401})));});
test('signed-in users require server-owned admin membership, not user metadata',async()=>{const req=new Request('https://test',{headers:{Authorization:'Bearer user-token'}});await assert.rejects(()=>requireAdmin(req,env,async url=>Response.json(url.includes('/auth/')?{id:'user',user_metadata:{admin:true}}:[])));const user=await requireAdmin(req,env,async url=>Response.json(url.includes('/auth/')?{id:'admin'}:[{user_id:'admin'}]));assert.equal(user.id,'admin');});
globalThis.Deno={env:{get:env},serve:()=>{}};
const {handler}=await import('../supabase/functions/booking-public/index.ts');
const req=body=>new Request('https://test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
test('public calendar strips all customer fields',async()=>{const original=globalThis.fetch;globalThis.fetch=async url=>Response.json(url.includes('consume_booking_limit')?true:[{start_date:'2027-01-01',end_date:'2027-01-03',email:'private@example.com',name:'Private'}]);try{const r=await handler(req({action:'calendar'}));assert.deepEqual(await r.json(),{dates:[{start_date:'2027-01-01',end_date:'2027-01-03'}]});}finally{globalThis.fetch=original;}});
test('booking ID or email cannot replace a private token',async()=>{const original=globalThis.fetch;const urls=[];globalThis.fetch=async url=>{urls.push(url);return Response.json(true)};try{assert.equal((await handler(req({action:'get',bookingId:'known-id',email:'someone@example.com'}))).status,403);assert.ok(urls.every(url=>url.includes('consume_booking_limit')));}finally{globalThis.fetch=original;}});
test('token tied to previous email cannot read a changed booking',async()=>{const original=globalThis.fetch;globalThis.fetch=async url=>Response.json(url.includes('consume_booking_limit')?true:url.includes('booking_access_tokens')?[{booking_id:'id',email:'old@example.com'}]:[{id:'id',email:'new@example.com'}]);try{assert.equal((await handler(req({action:'get',token:'a'.repeat(64)}))).status,403);}finally{globalThis.fetch=original;}});
test('customer message ignores supplied booking ID and sender',async()=>{const original=globalThis.fetch;let inserted;globalThis.fetch=async(url,init)=>{if(url.includes('consume_booking_limit'))return Response.json(true);if(url.includes('booking_access_tokens'))return Response.json([{booking_id:'owned',email:'a@example.com'}]);if(url.includes('booking_messages')){inserted=JSON.parse(init.body);return Response.json([]);}return Response.json([{id:'owned',email:'a@example.com'}]);};try{const r=await handler(req({action:'message',token:'b'.repeat(64),bookingId:'victim',sender:'admin',message:'Hello'}));assert.equal(r.status,200);assert.deepEqual(inserted,{booking_id:'owned',sender:'customer',message:'Hello'});}finally{globalThis.fetch=original;}});
test('expired/unknown token fails closed',async()=>{const original=globalThis.fetch;globalThis.fetch=async url=>Response.json(url.includes('consume_booking_limit')?true:[]);try{assert.equal((await handler(req({action:'get',token:'c'.repeat(64)}))).status,403);}finally{globalThis.fetch=original;}});
test('public create accepts only whitelisted fields and uses server total',async()=>{const original=globalThis.fetch;let saved;globalThis.fetch=async(url,init)=>{if(url.includes('consume_booking_limit'))return Response.json(true);if(url.includes('booking_price_settings'))return Response.json([{revision:2}]);if(url.includes('create_secure_booking')){saved=JSON.parse(init.body);return Response.json({id:'new',total:2300000});}if(url.includes('/functions/'))return Response.json({success:true});return Response.json([]);};try{const result=await handler(req({action:'create',booking:{name:'Test',email:'test@example.com',phone:'123',start_date:'2097-01-01',end_date:'2097-01-03',message:'<script>test</script>',linen_count:0,towel_count:0,full_cleaning:false,pricing_revision:2,status:'approved',booking_total_ore:1,invoice_url:'javascript:test'}}));const body=await result.json();assert.equal(result.status,200);assert.equal(body.totalOre,2300000);assert.equal(saved.payload.status,undefined);assert.equal(saved.payload.booking_total_ore,undefined);assert.equal(saved.payload.invoice_url,undefined);assert.match(saved.access_hash,/^[a-f0-9]{64}$/);assert.match(body.replyUrl,/#token=[a-f0-9]{64}$/);}finally{globalThis.fetch=original;}});

test('invalid calendar dates are rejected before querying or writing bookings',async()=>{
 const original=globalThis.fetch;const urls=[];
 globalThis.fetch=async url=>{urls.push(url);return Response.json(true)};
 try{
  const common={name:'Synthetic',email:'test@example.com',phone:'123',linen_count:0,towel_count:0,full_cleaning:false,pricing_revision:2};
  for(const [start_date,end_date] of [['2097-02-30','2097-03-04'],['2097-04-31','2097-05-04'],['2097-02-28','2097-02-30']]){
   const r=await handler(req({action:'create',booking:{...common,start_date,end_date}}));
   assert.equal(r.status,400);
  }
  assert.ok(urls.every(url=>url.includes('consume_booking_limit')));
 }finally{globalThis.fetch=original;}
});

test('admin push scheduling failure cannot falsely report a saved customer message as failed',async()=>{
 const original=globalThis.fetch;let inserted=0;
 globalThis.EdgeRuntime={waitUntil(){throw Error('scheduler unavailable')}};
 globalThis.fetch=async(url,init)=>{
  if(url.includes('consume_booking_limit'))return Response.json(true);
  if(url.includes('booking_access_tokens'))return Response.json([{booking_id:'owned',email:'a@example.com'}]);
  if(url.includes('booking_messages')){inserted++;return Response.json([]);}
  if(url.includes('/functions/v1/admin-push'))return new Response('',{status:503});
  return Response.json([{id:'owned',email:'a@example.com'}]);
 };
 try{
  const r=await handler(req({action:'message',token:'b'.repeat(64),message:'Synthetic message'}));
  assert.equal(r.status,200);assert.equal(inserted,1);
 }finally{delete globalThis.EdgeRuntime;globalThis.fetch=original;}
});
