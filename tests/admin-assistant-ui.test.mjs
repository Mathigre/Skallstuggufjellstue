import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const script=readFileSync(new URL('../admin/admin-assistant.js',import.meta.url),'utf8');
const html=readFileSync(new URL('../admin/admin.html',import.meta.url),'utf8');
function harness(response){
 const handlers={},calls=[];
 const element=()=>({children:[],handlers:{},value:'',hidden:true,disabled:false,textContent:'',dataset:{},append(...els){this.children.push(...els);},replaceChildren(...els){this.children=els;},addEventListener(k,f){this.handlers[k]=f;},get childElementCount(){return this.children.length;}});
 const card=element(),form=element(),input=element(),button=element(),result=element(),chip=element();chip.dataset.question='Hvem har ikke betalt?';
 card.querySelector=s=>({form,input,'.assistant-results':result}[s]);form.querySelector=()=>button;card.querySelectorAll=()=>[chip];
 const window={adminReady:Promise.resolve({id:'test'}),adminHeaders:async()=>({Authorization:'Bearer test'}),adminClient:{auth:{onAuthStateChange(f){handlers.auth=f;}}},addEventListener(k,f){handlers[k]=f;}};
 const document={getElementById:()=>card,createElement:()=>element()};
 vm.runInNewContext(script,{document,window,AbortController,setTimeout,clearTimeout,fetch:async(url,options)=>{calls.push({url,options});return response();},Intl,Date,Error});
 const submit=async q=>{input.value=q;await form.handlers.submit({preventDefault(){}});await new Promise(r=>setImmediate(r));};
 return {card,form,input,button,result,chip,calls,submit,handlers};
}
test('admin panel is hidden initially, authenticates, renders safe text and opens actual booking link',async()=>{
 assert.match(html,/id="adminAssistant"[^>]* hidden/);
 const b={id:'00000000-0000-4000-8000-000000000001',name:'<img src=x onerror=alert(1)>',start:'2027-02-08',end:'2027-02-10',status:'Godkjent',payment:'Ubetalt',totalOre:1400000};
 const h=harness(()=>Response.json({answer:'Fant 1 booking.',bookings:[b],total:1,checkedAt:'2026-12-27T12:00:00Z'}));
 await new Promise(r=>setImmediate(r));assert.equal(h.card.hidden,false);
 await h.submit('Hvem har ikke betalt?');
 assert.equal(h.calls[0].url,'/api/admin-assistant');
 assert.equal(h.calls[0].options.headers.Authorization,'Bearer test');
 const link=h.result.children[1].children[0];
 assert.equal(link.href,'admin.html?booking='+b.id);
 assert.equal(link.children[0].textContent,b.name);assert.ok(!('innerHTML' in link.children[0]));
 assert.ok(h.result.children.some(n=>n.textContent.includes('Ingen endringer gjort')));
 h.handlers.auth('SIGNED_OUT');assert.equal(h.card.hidden,true);assert.equal(h.result.children.length,0);
 await h.submit('Vis bookinger');assert.equal(h.calls.length,1);
});
test('failed API responses cannot be presented as no bookings',async()=>{
 const h=harness(()=>Response.json({error:'private error'},{status:503}));await h.submit('Ledige helger');
 assert.match(h.result.children[0].textContent,/Kunne ikke hente/);assert.doesNotMatch(h.result.children[0].textContent,/private error|Fant 0/);assert.equal(h.button.disabled,false);
});
