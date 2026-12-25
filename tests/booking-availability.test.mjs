import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../script.js',import.meta.url),'utf8');
class Element{
 constructor(){this.value='';this.className='';this.hidden=false;this.children=[];this.attributes={};this.events={};this.classList={add:c=>{this.className+=' '+c;}};this.style={};}
 addEventListener(name,handler){(this.events[name]??=[]).push(handler);}
 emit(name){for(const handler of this.events[name]||[])handler({target:this});}
 setAttribute(key,value){this.attributes[key]=value;}
 appendChild(node){this.children.push(node);}
 set innerHTML(value){this.children=[];}
}
function makeFixture(responses){
 const ids=['bookingForm','messageBox','calendar','monthTitle','bookingAvailability','start','end','calendarStatus','refreshCalendar'];
 const elements=Object.fromEntries(ids.map(id=>[id,new Element()]));
 const calls=[];
 const context=vm.createContext({
  window:{supabase:{createClient:()=>({})}},
  document:{getElementById:id=>elements[id],createElement:()=>new Element()},
  fetch:async(url,init)=>{
   calls.push(JSON.parse(init.body));const next=responses.shift();
   if(!next)throw Error('Unexpected API request');return next();
  },setTimeout,
 });
 vm.runInContext(source,context);
 return {context,elements,calls,select(start,end){elements.start.value=start;elements.end.value=end;elements.end.emit('input');},refresh:()=>vm.runInContext('loadCalendarBooking()',context)};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const booking={start_date:'2027-01-15',end_date:'2027-01-17'};
const ok=dates=>()=>Response.json({dates});
test('booking dates warn early for occupied calendar periods using the server overlap convention',async()=>{
 const f=makeFixture([ok([booking])]);await tick();const w=f.elements.bookingAvailability;
 assert.equal(w.hidden,true);
 f.select('2027-01-15','2027-01-17');assert.match(w.textContent,/overlapper en godkjent booking/);assert.match(w.className,/availability-conflict/);
 for(const [start,end] of [['2027-01-14','2027-01-15'],['2027-01-17','2027-01-18']]){
  f.select(start,end);assert.match(w.textContent,/ser ledig ut/);assert.match(w.textContent,/kontrolleres på nytt/);assert.doesNotMatch(w.className,/conflict/);
 }
 f.select('2027-01-17','2027-01-16');assert.equal(w.hidden,true);
 assert.deepEqual(f.calls,[{action:'calendar'}]);
});
test('failed calendar response does not represent dates as available; manual refresh updates warning',async()=>{
 const f=makeFixture([()=>new Response('<html>Bad gateway</html>',{status:502}),ok([booking])]);await tick();
 f.select('2027-01-15','2027-01-17');const w=f.elements.bookingAvailability;
 assert.match(w.textContent,/har ikke bekreftet ledighet/);
 assert.match(f.elements.calendarStatus.textContent,/kunne ikke lastes/);
 await f.refresh();assert.match(w.textContent,/overlapper/);
});
test('refresh removes stale warning only when latest approved calendar confirms dates',async()=>{
 const f=makeFixture([ok([booking]),ok([])]);await tick();f.select('2027-01-15','2027-01-17');assert.match(f.elements.bookingAvailability.textContent,/overlapper/);
 await f.refresh();assert.match(f.elements.bookingAvailability.textContent,/ser ledig ut/);
});
test('stale calendar response cannot overwrite a newer refresh',async()=>{
 let resolve;
 const f=makeFixture([()=>new Promise(r=>resolve=r),ok([booking])]);
 f.select('2027-01-15','2027-01-17');await f.refresh();
 resolve(Response.json({dates:[]}));await tick();
 assert.match(f.elements.bookingAvailability.textContent,/overlapper/);
});
test('month navigation from day 31 does not skip short months and calendar status is accessible',async()=>{
 const f=makeFixture([ok([booking])]);await tick();
 vm.runInContext('currentDate=new Date(2027,0,31);drawCalendar()',f.context);
 assert.equal(f.elements.calendar.children.length,31);
 assert.match(f.elements.calendar.children[14].attributes['aria-label'],/Ankomst for en booking/);
 assert.match(f.elements.calendar.children[15].attributes['aria-label'],/Opptatt/);
 assert.match(f.elements.calendar.children[16].attributes['aria-label'],/Avreise for en booking/);
 vm.runInContext('changeMonth(1)',f.context);
 assert.equal(f.elements.calendar.children.length,28);assert.match(f.elements.monthTitle.innerText,/februar/);
});
