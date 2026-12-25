// Node 24 transport tests on transformed Deno source. OCR is performed locally
// by the browser; this API stores and reviews private files, never calls Gemini.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,unlink} from 'node:fs/promises';
import {stripTypeScriptTypes,createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
const require=createRequire(import.meta.url);
const pdfPath=require.resolve('pdf-lib',{paths:[process.env.RECEIPT_TEST_MODULES||process.cwd()]});
const {PDFDocument}=await import(pathToFileURL(pdfPath).href);
const source=new URL('../supabase/functions/receipt-analyze/index.ts',import.meta.url);
const generated=new URL('../supabase/functions/receipt-analyze/.test-index-'+process.pid+'.mjs',import.meta.url);
let code=(await readFile(source,'utf8')).replace("'npm:pdf-lib@1.17.1'",JSON.stringify(pathToFileURL(pdfPath).href)).replace('serveWithCloudflareOrigin(handle);','');
await writeFile(generated,stripTypeScriptTypes(code,{mode:'transform'}));
const values={SUPABASE_URL:'https://example.test',SUPABASE_SERVICE_ROLE_KEY:'test-service'};
const oldDeno=globalThis.Deno,oldFetch=globalThis.fetch;
globalThis.Deno={env:{get:key=>values[key]}};
let handle;
try {({handle}=await import(generated.href));} finally {await unlink(generated);}
const id='11111111-1111-4111-8111-111111111111',adminId='22222222-2222-4222-8222-222222222222';
const data={vendor:'Synthetic',purchase_date:'2026-10-13',currency:'NOK',net:100,vat:25,gross:125,vat_rates:[{rate:25,net:100,vat:25,gross:125}]};
const receipt={id,original_path:id+'/original',mime_type:'image/jpeg',revision:1,review_status:'draft',synthetic:true};
let calls=[],mode='ok';
const json=(d,status=200)=>new Response(JSON.stringify(d),{status,headers:{'Content-Type':'application/json'}});
globalThis.fetch=async(url,init={})=>{
 const u=String(url);calls.push({url:u,init});
 if(u.endsWith('/auth/v1/user')){assert.equal(init.headers.Authorization,'Bearer test-admin');return mode==='unauthorized'?json({},401):json({id:adminId,is_anonymous:false});}
 if(u.includes('/admin_users?')){assert.equal(init.headers.Authorization,'Bearer test-service');assert.ok(u.includes(adminId));return json(mode==='nonadmin'?[]:[{user_id:adminId}]);}
 if(u.includes('/receipt_settings?'))return json([{real_documents_enabled:mode==='real-enabled'}]);
 if(u.includes('/receipts?file_hash='))return json(mode==='duplicate'?[{id}]:[]);
 if(u.endsWith('/rest/v1/receipts')&&init.method==='POST')return json([{...JSON.parse(init.body),revision:1,review_status:'new'}]);
 if(u.includes('/receipts?'))return json(mode==='missing'?[]:[receipt]);
 if(u.includes('/storage/v1/object/sign/'))return json({signedURL:'/object/sign/kvitteringer/test-signed'});
 if(u.includes('/storage/v1/object/kvitteringer/'))return mode==='storage-down'?json({},500):json({});
 if(u.endsWith('/rpc/receipt_edit')){
  assert.equal(JSON.parse(init.body).p_admin,adminId);
  if(mode==='conflict')return json({message:'CONFLICT'},400);
  if(mode==='busy')return json({message:'BUSY'},400);
  if(mode==='invalid-action')return json({message:'INVALID_ACTION'},400);
  return json({...receipt,revision:2,review_status:JSON.parse(init.body).p_action==='approve'?'approved':'draft'});
 }
 throw Error('Unexpected transport '+u);
};
test.after(()=>{globalThis.fetch=oldFetch;if(oldDeno===undefined)delete globalThis.Deno;else globalThis.Deno=oldDeno;});
const request=(body,authorization=true)=>new Request('https://example.test/functions/v1/receipt-analyze',{method:'POST',headers:{'Content-Type':'application/json',...(authorization?{Authorization:'Bearer test-admin'}:{})},body:JSON.stringify(body)});
async function call(body={action:'list'},m='ok',auth=true){mode=m;calls=[];const r=await handle(request(body,auth));return {status:r.status,result:await r.json()};}
const jpeg=new Uint8Array([255,216,255,224,0]);
async function upload({bytes=jpeg,filename='fiktiv-test.jpg',synthetic=true,m='ok',auth=true}={}){
 mode=m;calls=[];const form=new FormData();form.append('file',new File([bytes],filename,{type:'image/jpeg'}));form.append('synthetic',String(synthetic));
 const r=await handle(new Request('https://example.test/functions/v1/receipt-analyze',{method:'POST',headers:auth?{Authorization:'Bearer test-admin'}:{},body:form}));return {status:r.status,result:await r.json()};
}
const writeCalls=()=>calls.filter(c=>['POST','PATCH','DELETE'].includes(c.init.method));
const storageWrites=()=>calls.filter(c=>c.url.includes('/storage/')&&c.init.method==='POST');
const receiptInsert=()=>calls.find(c=>c.url.endsWith('/rest/v1/receipts')&&c.init.method==='POST');
test('no token and non-admin rejected before receipt access or file storage',async()=>{
 assert.equal((await call({},'ok',false)).status,403);assert.equal(calls.length,0);
 assert.equal((await call({},'nonadmin')).status,403);assert.ok(calls.every(c=>!c.url.includes('/receipts')));
 assert.equal((await upload({m:'unauthorized'})).status,403);assert.equal(writeCalls().length,0);
});
test('synthetic upload uses exact bytes and authenticated admin, ignores file extension',async()=>{
 const r=await upload({filename:'test-receipt.pdf'});assert.equal(r.status,200);
 const file=storageWrites()[0];assert.deepEqual([...file.init.body],[...jpeg]);assert.equal(file.init.headers['Content-Type'],'image/jpeg');
 const row=JSON.parse(receiptInsert().init.body);assert.equal(row.created_by,adminId);assert.equal(row.synthetic,true);assert.equal(row.mime_type,'image/jpeg');assert.match(row.file_hash,/^[a-f0-9]{64}$/);assert.ok(file.url.endsWith(row.original_path));assert.equal(r.result.receipt.id,row.id);
 assert.ok(calls.every(c=>!c.url.includes('generativelanguage')));
});
test('test mode blocks unsynthetic uploads before storage; enabled archive accepts them',async()=>{
 assert.equal((await upload({synthetic:false})).status,409);assert.equal(writeCalls().length,0);
 assert.equal((await upload({synthetic:false,m:'real-enabled'})).status,200);assert.equal(JSON.parse(receiptInsert().init.body).synthetic,false);
});
test('duplicate files are rejected before storage or insert',async()=>{
 assert.equal((await upload({m:'duplicate'})).status,409);assert.equal(writeCalls().length,0);
});
test('file signatures, size and PDF page count are validated',async()=>{
 for(const bytes of [new Uint8Array([1,2,3]),new Uint8Array(10485761)]){assert.equal((await upload({bytes})).status,400);assert.equal(writeCalls().length,0);}
 const badPdf=await PDFDocument.create();for(let i=0;i<4;i++)badPdf.addPage();
 assert.equal((await upload({bytes:await badPdf.save(),filename:'bad.pdf'})).status,400);assert.equal(writeCalls().length,0);
 const goodPdf=await PDFDocument.create();goodPdf.addPage();
 assert.equal((await upload({bytes:await goodPdf.save(),filename:'good.pdf'})).status,200);assert.equal(JSON.parse(receiptInsert().init.body).mime_type,'application/pdf');
});
test('storage failure leaves no fabricated receipt; no automatic retry',async()=>{
 const r=await upload({m:'storage-down'});assert.equal(r.status,502);assert.equal(storageWrites().length,1);assert.equal(receiptInsert(),undefined);
});
test('list and access require auth and return only short-lived signed original URL',async()=>{
 const listed=await call({action:'list',page:2});assert.equal(listed.status,200);assert.ok(calls.some(c=>c.url.includes('offset=200')));
 const r=await call({action:'get',id});assert.equal(r.status,200);assert.equal(r.result.url,'https://example.test/storage/v1/object/sign/kvitteringer/test-signed');
 const signed=storageWrites()[0];assert.equal(JSON.parse(signed.init.body).expiresIn,300);
 for(const [bad,m,status] of [[{action:'get',id:'1&select=*'},'ok',400],[{action:'get',id},'missing',404]]){assert.equal((await call(bad,m)).status,status);assert.equal(storageWrites().length,0);}
});
test('old remote AI analysis is disabled and cannot access file bytes or call provider',async()=>{
 const r=await call({action:'analyze',id,revision:1});assert.equal(r.status,400);assert.equal(writeCalls().length,0);assert.ok(!calls.some(c=>c.url.includes('/storage/')||c.url.includes('generativelanguage')));
});
test('approval requires explicit review and matching money; correct save/approve uses authenticated admin',async()=>{
 assert.equal((await call({action:'approve',id,revision:1,data,confirmed:false})).status,400);
 assert.equal((await call({action:'approve',id,revision:1,data:{...data,gross:999},confirmed:true})).status,400);assert.equal(writeCalls().length,0);
 for(const action of ['save','approve']){
 const r=await call({action,id,revision:1,data,confirmed:true,adminId:'spoofed'});assert.equal(r.status,200);
 const edit=JSON.parse(calls.find(c=>c.url.endsWith('receipt_edit')).init.body);assert.equal(edit.p_admin,adminId);assert.equal(edit.p_revision,1);assert.equal(edit.p_action,action);assert.equal(edit.p_data.gross,125);
 assert.ok(!calls.some(c=>c.url.includes('generativelanguage')));
 }
});
test('stale edits, concurrent processing and incompatible state return controlled conflict without retry',async()=>{
 for(const [m,code] of [['conflict','CONFLICT'],['busy','BUSY'],['invalid-action','INVALID_ACTION']]){
 const r=await call({action:'save',id,revision:1,data},m);assert.equal(r.status,409);assert.equal(r.result.code,code);
 assert.equal(calls.filter(c=>c.url.endsWith('receipt_edit')).length,1);
 }
});
test('delete/restore are reversible metadata operations, not destructive storage deletion',async()=>{
 for(const action of ['delete','restore']){assert.equal((await call({action,id,revision:1})).status,200);const edit=JSON.parse(calls.find(c=>c.url.endsWith('receipt_edit')).init.body);assert.equal(edit.p_action,action);assert.equal(edit.p_data,null);assert.equal(storageWrites().length,0);}
});
