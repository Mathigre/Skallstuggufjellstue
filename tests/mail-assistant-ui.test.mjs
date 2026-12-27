import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {planMailQuery,selectMail,INTENT_LABELS} from '../admin/mail-assistant-core.mjs';
const html=readFileSync(new URL('../admin/mail.html',import.meta.url),'utf8');
const script=readFileSync(new URL('../admin/mail-assistant.js',import.meta.url),'utf8').replace(/^import .*?;\n/,'');
const row={id:'00000000-0000-4000-8000-000000000001',subject:'<img src=x onerror=alert(1)>',preview:'Det haster, faktura trengs',contact_name:'Privat Test Jensen',contact_email:'jensen@example.test',contact_phone:'12345678',category:'review',last_incoming_at:'2026-12-27T12:00:00Z',last_message_at:'2026-12-27T12:00:00Z'};
function harness(data={data:[row],count:1,error:null}){
 const calls=[],worker=[],callbacks={};
 const E=()=>({children:[],handlers:{},value:'',hidden:true,disabled:false,textContent:'',dataset:{},append(...els){this.children.push(...els);},replaceChildren(...els){this.children=els;},addEventListener(k,f){this.handlers[k]=f;},get childElementCount(){return this.children.length;}});
 const card=E(),form=E(),input=E(),button=E(),result=E(),counts=E(),refresh=E();
 card.querySelector=s=>({form,input,'.mail-assistant-results':result,'.mail-assistant-counts':counts}[s]);form.querySelector=()=>button;card.querySelectorAll=()=>[];
 const chain={select(fields,opts){calls.push({type:'select',fields,opts});return this;},order(){return this;},range(){return this;},abortSignal(){return Promise.resolve(data);}};
 const window={adminReady:Promise.resolve({id:'test'}),adminHeaders:async()=>({Authorization:'Bearer test'}),adminClient:{auth:{onAuthStateChange(f){callbacks.auth=f;}},from(table){calls.push({type:'from',table});return chain;}},addEventListener(k,f){callbacks[k]=f;}};
 const document={getElementById:id=>id==='mailAssistant'?card:id==='refreshMail'?refresh:null,createElement:()=>E(),hidden:false};
 vm.runInNewContext(script,{document,window,planMailQuery,selectMail,INTENT_LABELS,AbortController,DOMException,setTimeout,clearTimeout,setInterval:()=>0,fetch:async(url,opts)=>{worker.push(JSON.parse(opts.body));return Response.json({intent:'important',ai:true});},Intl,Date,Error,Promise});
 const wait=()=>new Promise(r=>setImmediate(r));const submit=async q=>{input.value=q;form.handlers.submit({preventDefault(){}});await wait();await wait();};
 return {card,form,input,button,result,counts,callbacks,calls,worker,submit,wait};
}
test('private assistant only reads permitted thread fields, renders text safely and clears on logout',async()=>{
 const h=harness();await h.wait();await h.wait();
 assert.match(html,/id="mailAssistant"[^>]* hidden/);
 assert.equal(h.card.hidden,false);assert.equal(h.calls[0].table,'mail_threads');assert.doesNotMatch(h.calls[1].fields,/\bbody\b|attachments/);
 assert.equal(h.worker.length,0);
 await h.submit('Finn mail fra Jensen');
 assert.equal(h.worker.length,0);
 const link=h.result.children.find(n=>n.className==='mail-assistant-grid').children[0];
 assert.equal(link.href,'mail.html?thread='+row.id);
 assert.equal(link.children[0].textContent,row.subject);
 assert.ok(!('innerHTML' in link.children[0]));
 await h.submit('Viktige uleste mailer');
 assert.equal(h.worker.length,1);
 assert.deepEqual(Object.keys(h.worker[0]).sort(),['candidates','tokens']);
 assert.doesNotMatch(JSON.stringify(h.worker),/Jensen|example\.test|12345678|faktura trengs|onerror/);
 h.callbacks.auth('SIGNED_OUT');assert.equal(h.card.hidden,true);assert.equal(h.result.children.length,0);
});
test('inbox read error never shown as no matches',async()=>{
 const h=harness({data:null,count:null,error:{message:'Private database diagnostics'}});await h.wait();await h.wait();
 assert.match(h.result.children[0].textContent,/Kunne ikke hente/);
 assert.doesNotMatch(h.result.children[0].textContent,/Private database|0 treff/);
});
