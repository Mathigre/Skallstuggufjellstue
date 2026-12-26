import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../customer-booking.js',import.meta.url),'utf8');
class Element {
 constructor(){this.hidden=false;this.disabled=false;this.value='';this.textContent='';this.events={};this.children=[];}
 addEventListener(name,handler){this.events[name]=handler;}
 emit(name){return this.events[name]({preventDefault(){}});}
 replaceChildren(){this.children=[];this.textContent='';}
 append(...nodes){this.children.push(...nodes);}
 reset(){}
 focus(){}
}
function setup(responses){
 const elements=new Map();
 const el=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
 const calls=[];
 const context=vm.createContext({document:{getElementById:el,createElement:()=>new Element()},location:{origin:'https://skallstuggu-test.no',pathname:'/reply.html',hash:''},history:{replaceState(){}},URL,URLSearchParams,AbortSignal,
 fetch:async(url,opts)=>{calls.push(JSON.parse(opts.body));const next=responses.shift();if(!next)throw Error('unexpected API call');return next();}});
 vm.runInContext(source,context);
 vm.runInContext("token='a'.repeat(64)",context);
 el('replyMessage').value='Synthetic message';
 return {el,calls,context};
}
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};
test('logging out while a message is in flight prevents any private content or follow-up fetch',async()=>{
 const pending=deferred();const f=setup([()=>pending.promise]);
 const task=f.el('messageForm').emit('submit');
 f.el('logout').emit('click');pending.resolve(Response.json({success:true}));await task;
 assert.equal(f.calls.length,1);
 assert.equal(f.el('bookingPanel').hidden,true);
 assert.equal(f.el('status').textContent,'');
});
test('logging out during the refresh prevents a stale portal response reopening the booking',async()=>{
 const pending=deferred();const f=setup([()=>Response.json({success:true}),()=>pending.promise]);
 const task=f.el('messageForm').emit('submit');
 await new Promise(r=>setImmediate(r));assert.equal(f.calls.length,2);
 f.el('logout').emit('click');pending.resolve(Response.json({booking:{name:'Synthetic private information'},messages:[]}));await task;
 assert.equal(f.el('bookingPanel').hidden,true);
 assert.equal(f.el('guestName').textContent,'');
});
test('a sent message followed by refresh failure is not reported as unsent',async()=>{
 const f=setup([()=>Response.json({success:true}),()=>new Response('<html>bad gateway</html>',{status:502})]);
 await f.el('messageForm').emit('submit');
 assert.match(f.el('status').textContent,/Meldingen er sendt, men samtalen kunne ikke oppdateres/);
 assert.equal(f.el('replyMessage').value,'');
 assert.equal(f.el('sendBtn').disabled,false);
});
