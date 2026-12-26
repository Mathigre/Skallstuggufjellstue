import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {calculateQuote,formatMoney,validateSettings} from '../pricing.mjs';
import {mockSettings} from './chatbot-scenarios.mjs';
const source=readFileSync(new URL('../booking-extras.js',import.meta.url),'utf8').replace(/^import[^\n]+\n/,'');
class Element{
 constructor(){this.disabled=false;this.hidden=false;this.value='';this.checked=false;this.events={};this.children=[];}
 querySelector(){return this.submit;}
 before(){}
 setCustomValidity(){}
 replaceChildren(){this.children=[];}
 appendChild(e){this.children.push(e);}
 addEventListener(name,handler){this.events[name]=handler;}
}
test('price outage blocks submission and retry recovers without clearing selected dates',async()=>{
 const els=new Map();const el=id=>{if(!els.has(id))els.set(id,new Element());return els.get(id);};
 const submit=new Element();el('bookingForm').submit=submit;
 el('start').value='2097-01-05';el('end').value='2097-01-06';el('linenCount').value='0';el('towelCount').value='0';
 let calls=0;
 const query={select(){return this;},eq(){return this;},abortSignal(){return this;},single:async()=>++calls===1?{error:{message:'offline'}}:{data:{revision:2,settings:mockSettings}}};
 const ctx=vm.createContext({window:{addEventListener(){}},document:{getElementById:el,createElement:()=>new Element(),addEventListener(){}},supabaseClient:{from:()=>query},calculateQuote,formatMoney,validateSettings,AbortSignal,setTimeout});
 await vm.runInContext('(async()=>{'+source+'})()',ctx);
 assert.equal(submit.disabled,true);assert.equal(el('retryBookingPrices').hidden,false);
 assert.throws(()=>ctx.window.getBookingQuote(),/ikke bekreftet/);
 await el('retryBookingPrices').events.click();
 assert.equal(submit.disabled,false);assert.equal(el('retryBookingPrices').hidden,true);
 assert.equal(ctx.window.getBookingQuote().pricingRevision,2);
 assert.equal(el('start').value,'2097-01-05');assert.equal(el('end').value,'2097-01-06');
});
