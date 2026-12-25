import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateQuote,validateSettings} from '../pricing.mjs';
import {makeHandler} from '../supabase/functions/pricing-admin/index.ts';
const settings={weekday:900000,weekend:1400000,seasons:[{name:'Sommer',start:'2027-06-20',end:'2027-08-15',weekday:1100000,weekend:1600000}]};
test('Thursday through Monday splits Friday/Saturday weekend and Sunday weekday',()=>{const q=calculateQuote({start:'2027-01-07',end:'2027-01-11',settings});assert.equal(q.total,4600000);assert.deepEqual(q.lines.map(l=>l.quantity),[2,2]);});
test('season boundary, inclusive last night, checkout excluded and extras',()=>{const q=calculateQuote({start:'2027-08-14',end:'2027-08-17',settings,linen:2,towels:2,cleaning:true});assert.equal(q.total,3990000);assert.equal(q.vat,463715);});
test('overlapping seasons and fractional prices rejected',()=>{assert.throws(()=>validateSettings({...settings,seasons:[...settings.seasons,{...settings.seasons[0]}]}),/overlapp/);assert.throws(()=>validateSettings({...settings,weekday:900001}));});
test('saved snapshot and legacy rates do not change with new configuration',()=>{const snap=structuredClone(settings);const revised={...settings,weekday:1500000};assert.equal(calculateQuote({start:'2027-01-04',end:'2027-01-05',settings:snap}).total,900000);assert.equal(calculateQuote({start:'2027-01-04',end:'2027-01-05',settings:revised}).total,1500000);assert.equal(calculateQuote({start:'2027-01-04',end:'2027-01-05'}).total,1400000);});
// Prices require an authenticated allowlisted admin; the former test access code is not sufficient.
const env=key=>({SUPABASE_URL:'https://db.example',SUPABASE_SERVICE_ROLE_KEY:'service'}[key]);
const authRequest=(body,token='admin-token')=>new Request('https://test',{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify(body)});
const authFixture=(onWrite,{nonadmin=false}={})=>async(url,init)=>{
 if(url.endsWith('/auth/v1/user')) {assert.equal(init.headers.Authorization,'Bearer admin-token');return Response.json({id:'admin-1',is_anonymous:false});}
 if(url.includes('/admin_users?')) {assert.equal(init.headers.Authorization,'Bearer service');return Response.json(nonadmin?[]:[{user_id:'admin-1'}]);}
 return onWrite(url,init);
};
const completeSettings={...settings,extraRooms:{basement:400000,garage:300000}};
test('price writes require authenticated admin and validate overlaps before any write',async()=>{
 let calls=0;const h=makeHandler({env,request:authFixture(()=>{calls++;throw Error('Unexpected write');})});
 assert.equal((await h(new Request('https://test',{method:'POST'}))).status,403);
 assert.equal((await h(new Request('https://test',{method:'POST',headers:{'x-test-access':'private-test-access-at-least-32-characters'},body:JSON.stringify({revision:1,settings:completeSettings})}))).status,403);
 const forbidden=makeHandler({env,request:authFixture(()=>{calls++;throw Error('Unexpected write');},{nonadmin:true})});
 assert.equal((await forbidden(authRequest({revision:1,settings:completeSettings}))).status,403);
 const r=await h(authRequest({revision:1,settings:{...completeSettings,seasons:[...settings.seasons,...settings.seasons]}}));
 assert.equal(r.status,400);assert.equal(calls,0);
});
test('stale editor cannot overwrite settings',async()=>{
 let writes=0;const h=makeHandler({env,request:authFixture(async(url,init)=>{writes++;assert.match(url,/revision=eq.1$/);assert.equal(init.method,'PATCH');assert.equal(init.headers.Authorization,'Bearer service');assert.equal(JSON.parse(init.body).revision,2);return Response.json([]);})});
 const r=await h(authRequest({revision:1,settings:completeSettings}));assert.equal(r.status,409);assert.equal(writes,1);
});
