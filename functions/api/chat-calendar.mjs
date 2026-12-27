// Deterministic guest calendar parsing. All availability is evaluated from
// fresh public booking intervals; the language model never invents dates.
const DAY=86400000;
const MONTHS=['januar','februar','mars','april','mai','juni','juli','august','september','oktober','november','desember'];
const SHORT=['jan','feb','mar','apr','mai','jun','jul','aug','sep','okt','nov','des'];
const AVAIL=/\b(?:ledig\p{L}*|tilgjengelig\p{L}*|opptatt\p{L}*|fullbook\p{L}*|booke|bookes|reservere|reserveres)\b/iu;
const PRICE=/\b(?:pris\p{L}*|koster|kostnad\p{L}*|hvor mye|ukespris)\b/iu;
const WEEKEND=/\b(?:helg\p{L}*|fredag\s*(?:–|-|til)\s*søndag)\b/iu;
const DATE_LEAD=/^(?:\s*(?:for|i|fra|til|hele|den|det|da|på|om|og|uke|ukene|week|neste|kommende|denne|dette|helg\p{L}*)[\s-]*)*(?:\d|januar|februar|mars|april|mai|juni|juli|august|september|oktober|november|desember|år|uke|helg|morgen|dag)/iu;
const FOLLOW=/^(?:hvorfor(?: kan du ikke det)?|hva finner du ut|hva fant du ut|kan du sjekke(?: det)?|sjekk(?: det)?|hva med det|prøv igjen|ja|ok(?:ei)?|alle sammen|hele perioden|hele året)[.?!\s]*$/iu;
const iso=d=>d.toISOString().slice(0,10);
const date=s=>new Date(s+'T00:00:00Z');
const add=(s,n)=>iso(new Date(date(s).getTime()+n*DAY));
const valid=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(date(s).getTime())&&iso(date(s))===s;
function yyyy(y,m,d){return String(y).padStart(4,'0')+'-'+String(m+1).padStart(2,'0')+'-'+String(d).padStart(2,'0');}
function nowOslo(){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Oslo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
function monday(y,w){if(!Number.isInteger(w)||w<1||w>53)return null;const jan4=new Date(Date.UTC(y,0,4));const d=new Date(Date.UTC(y,0,4-((jan4.getUTCDay()+6)%7)+(w-1)*7));return new Date(d.getTime()+3*DAY).getUTCFullYear()===y?iso(d):null;}
const monthRange=(y,m)=>({start:iso(new Date(Date.UTC(y,m,1))),end:iso(new Date(Date.UTC(y,m+1,1))),kind:'month',year:y});
function yearFrom(q,today){const y=+today.slice(0,4);if(/\b(?:neste år|til neste år)\b/iu.test(q))return y+1;if(/\b(?:i år|dette året)\b/iu.test(q))return y;const explicit=q.match(/\b(20\d{2})\b/u);return explicit?+explicit[1]:null;}
function selectYear(q,today,inherited){return yearFrom(q,today)??inherited??null;}
function yearForMonth(m,today){return +today.slice(0,4)+(m<+today.slice(5,7)-1?1:0);}
function naturalDate(d,month,y){const m=MONTHS.indexOf(month);return m<0?null:yyyy(y,m,+d);}
function parsePeriod(q,today,inheritedYear=null){
 q=q.toLocaleLowerCase('nb-NO').normalize('NFKC').trim();
 const year=selectYear(q,today,inheritedYear),current=+today.slice(0,4);
 const exact=[...q.matchAll(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4})\b/gu)].map(m=>m[0].includes('.')?m[0].split('.').reverse().map((x,i)=>i?x.padStart(2,'0'):x).join('-'):m[0]);
 if(exact.length){if(exact.length>2||exact.some(x=>!valid(x))||(exact[1]&&exact[1]<=exact[0]))return {error:'Oppgi gyldig innsjekks- og utsjekksdato, for eksempel 08.01.2027 til 10.01.2027.'};return {start:exact[0],end:exact[1]||add(exact[0],1),kind:'dates',year:+exact[0].slice(0,4)};}
 const wk=q.match(/\b(?:uke(?:ne)?|week)\s*(\d{1,2})(?:\s*(?:[-–—]|til|t\.o\.m\.?|og)\s*(?:uke\s*)?(\d{1,2}))?\b/u);
 if(wk){const a=+wk[1],b=wk[2]?+wk[2]:a;if(a<1||b>53||a>b)return {error:'Oppgi et gyldig ukenummer eller en periode, for eksempel uke 40–45.'};
  let y=year??current,start=monday(y,a),last=monday(y,b);
  if(year===null&&(!last||add(last,7)<=today)){y++;start=monday(y,a);last=monday(y,b);}
  if(!start||!last)return {error:'Ukenummeret finnes ikke i valgt år. Oppgi datoene eller et annet ukenummer.'};
  return {start,end:add(last,7),kind:a===b?'week':'weeks',year:y,firstWeek:a,lastWeek:b};
 }
 const monthNames=MONTHS.join('|');
 // Single-month date ranges, e.g. 8. til 10. januar 2027.
 const shared=q.match(new RegExp('\\b(\\d{1,2})\\.?\\s*(?:til|[-–—])\\s*(\\d{1,2})\\.?\\s+('+monthNames+')(?:\\s+(20\\d{2}))?\\b','u'));
 if(shared){const [,a,b,m,y0]=shared;const y=y0?+y0:(year??yearForMonth(MONTHS.indexOf(m),today));const start=naturalDate(a,m,y),end=naturalDate(b,m,y);if(!valid(start)||!valid(end)||end<=start)return {error:'Datoene er ikke gyldige. Skriv innsjekk og utsjekk.'};return {start,end,kind:'dates',year:y};}
 const dates=[...q.matchAll(new RegExp('\\b(\\d{1,2})\\.?\\s+('+monthNames+')(?:\\s+(20\\d{2}))?\\b','gu'))];
 if(dates.length){
  if(dates.length>2)return {error:'Oppgi én sammenhengende periode om gangen.'};
  const [,a,m,y0]=dates[0],other=dates[1];let y=y0?+y0:other?.[3]?+other[3]-(MONTHS.indexOf(other[2])<MONTHS.indexOf(m)?1:0):(year??yearForMonth(MONTHS.indexOf(m),today));
  const start=naturalDate(a,m,y);let end=valid(start)?add(start,1):null;
  if(other){const [,b,m2,y2]=other;end=naturalDate(b,m2,y2?+y2:y+(MONTHS.indexOf(m2)<MONTHS.indexOf(m)?1:0));}
  if(!valid(start)||!valid(end)||end<=start)return {error:'Datoene er ikke gyldige. Skriv innsjekk og utsjekk.'};
  return {start,end,kind:'dates',year:y};
 }
 const months=MONTHS.filter(m=>new RegExp('\\b'+m+'\\b','u').test(q));
 if(months.length===1){const m=MONTHS.indexOf(months[0]),y=year??yearForMonth(m,today);return monthRange(y,m);}
 if(months.length>1)return {error:'Oppgi datoene eller én måned om gangen.'};
 if(/\b(?:neste helg|kommende helg|denne helgen|denne helga)\b/u.test(q)){const d=date(today).getUTCDay();let delta=(5-d+7)%7;if(/neste helg/u.test(q)&&delta===0)delta=7;const start=add(today,delta);return {start,end:add(start,2),kind:'weekend',year:+start.slice(0,4)};}
 if(/\b(?:i dag|idag)\b/u.test(q))return {start:today,end:add(today,1),kind:'dates',year:current};
 if(/\bi morgen\b/u.test(q)){const start=add(today,1);return {start,end:add(start,1),kind:'dates',year:current};}
 if(/\b(?:neste uke|denne uka|denne uken)\b/u.test(q)){const d=date(today).getUTCDay();const start=add(today,-((d+6)%7)+(/neste uke/u.test(q)?7:0));return {start,end:add(start,7),kind:'week',year:+start.slice(0,4)};}
 const y0=yearFrom(q,today);
 if((y0!==null||year!==null&&/\bhele året\b/u.test(q))&&!/\b(?:uke|ukene|week)\b/u.test(q))return {start:yyyy(y0??year,0,1),end:yyyy((y0??year)+1,0,1),kind:'year',year:y0??year};
 return null;
}
function isPeriodOnly(q,today){
 const s=q.trim();if(!DATE_LEAD.test(s))return false;
 const p=parsePeriod(s,today);
 if(!p)return false;
 // Don't treat a new unrelated question containing a date as a follow-up.
 return !/\b(?:mat|tur|hund|kjæledyr|servering|sengeplasser|parkering|innsjekk|utsjekk|nøkkel|navn|hvem|adresse|kontakt|fotball|selskap|hvorfor)\b/iu.test(s);
}
export function resolveCalendarConversation(messages,today=nowOslo()){
 const user=messages.filter(m=>m.role==='user').map(m=>m.content);
 const q=user.at(-1)||'',explicitAvail=AVAIL.test(q),explicitPrice=PRICE.test(q),periodOnly=isPeriodOnly(q,today),follow=FOLLOW.test(q);
 const currentPeriod=parsePeriod(q,today);
 const eligible=explicitAvail||explicitPrice||periodOnly||follow;
 if(!eligible)return null;
 let avail=explicitAvail,price=explicitPrice,weekends=WEEKEND.test(q),historicYear=null,priorPeriod=null;
 // Only context for terse follow-ups. Do not let an older question hijack
 // a different, independently meaningful request.
 if(periodOnly||follow||(explicitAvail||explicitPrice)&&!currentPeriod){
   for(let i=user.length-2;i>=0;i--){
    const prev=user[i],prevAvail=AVAIL.test(prev),prevPrice=PRICE.test(prev),prevOnly=isPeriodOnly(prev,today),prevFollow=FOLLOW.test(prev);
    if(!(prevAvail||prevPrice||prevOnly||prevFollow))break;
    const y=yearFrom(prev,today);
    if(historicYear===null&&y!==null)historicYear=y;
    if(!priorPeriod){const found=parsePeriod(prev,today);if(found&&!found.error)priorPeriod=found;}
    if(!weekends&&WEEKEND.test(prev))weekends=true;
    if(prevAvail||prevPrice){
     if(!explicitAvail&&!explicitPrice){avail=prevAvail;price=prevPrice;}
     break;
    }
   }
 }
 // A lone week or date is sufficient to check availability, even after
 // previous context is truncated by the client.
 if((periodOnly||follow&&priorPeriod)&&!avail&&!price)avail=true;
 if(!avail&&!price)return null;
 let period=parsePeriod(q,today,historicYear);
 if(!period&&follow)period=priorPeriod;
 if(!period&&(explicitAvail||explicitPrice)&&!currentPeriod&&priorPeriod&&!periodOnly)period=priorPeriod;
 if(!period&&avail&&weekends&&!price){period={start:today,end:add(today,56),kind:'weekends',year:+today.slice(0,4)};}
 return {avail,price,weekends,period,today,question:q};
}
const compact=s=>s.slice(8,10)+'.'+s.slice(5,7);
const fmt=s=>new Intl.DateTimeFormat('nb-NO',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(date(s));
const DAY_NAMES=['søndag','mandag','tirsdag','onsdag','torsdag','fredag','lørdag'];
const blocking=(b,start,end)=>b.start_date===b.end_date?b.start_date>=start&&b.start_date<end:b.start_date<end&&b.end_date>start;
const reservationsDisclaimer='Dette er en kontroll av kalenderen nå, ikke en bekreftet reservasjon. Bestill på https://skallstuggu-test.no/booking.html.';
export function formatAvailability(plan,bookings){
 const p=plan.period;
 if(!p)return 'Hvilke datoer, hvilken uke eller hvilket år vil du sjekke? Jeg kan også vise ledige helger i et helt år.';
 if(p.error)return p.error;
 if(p.end<=plan.today)return 'Den perioden er passert. Oppgi framtidige datoer for å sjekke ledighet.';
 if(p.kind==='dates'&&p.start<plan.today)return 'Perioden starter i fortiden. Oppgi framtidige datoer for å sjekke ledighet.';
 const start=p.start<plan.today?plan.today:p.start,end=p.end;
 const count=Math.round((date(end)-date(start))/DAY);
 if(!Number.isInteger(count)||count<1||count>371)return 'Oppgi en sammenhengende periode på høyst ett år.';
 if(plan.weekends||['year','month','weekends'].includes(p.kind)&&count>31){
   // Friday to Sunday = Friday and Saturday nights; period defines Fridays.
   const weekendDates=[];
   for(let fri=start;fri<end;fri=add(fri,1)){
     if(date(fri).getUTCDay()!==5)continue;
     const sun=add(fri,2);
     if(!bookings.some(b=>blocking(b,fri,sun)))weekendDates.push({fri,sun});
   }
   const range=p.kind==='year'?'innsjekk i '+p.year:fmt(start)+'–'+fmt(add(end,-1));
   const lines=[];
   for(const w of weekendDates){const key=SHORT[+w.fri.slice(5,7)-1];let group=lines.at(-1);if(!group||group.key!==key){group={key,values:[]};lines.push(group);}group.values.push(compact(w.fri)+'–'+compact(w.sun));}
   const desc=weekendDates.length?'Ledige hele helger (fredag–søndag, '+range+'): '+weekendDates.length+'\n'+lines.map(x=>x.key+': '+x.values.join(', ')).join('\n'):'Ingen hele ledige fredag–søndag-helger i perioden '+range+'.';
   return desc+'\n'+reservationsDisclaimer;
 }
 const nights=Array.from({length:count},(_,i)=>add(start,i));
 const occupied=nights.filter(d=>bookings.some(b=>blocking(b,d,add(d,1))));
 const available=nights.filter(d=>!occupied.includes(d));
 let title=p.kind==='week'&&p.firstWeek?('Uke '+p.firstWeek+' i '+p.year+': '):'Perioden '+fmt(start)+'–'+fmt(end)+' (utsjekk): ';
 if(p.kind==='weeks'){
   const weeks=[];for(let i=0,w=p.firstWeek;w<=p.lastWeek;w++,i++){const from=add(p.start,7*i),to=add(from,7);const scope=nights.filter(d=>d>=from&&d<to);if(scope.length)weeks.push('Uke '+w+': '+available.filter(d=>d>=from&&d<to).length+' av '+scope.length+' netter ledig');}
   return 'Uke '+p.firstWeek+'–'+p.lastWeek+' i '+p.year+': '+weeks.join('; ')+'. '+reservationsDisclaimer;
 }
 if(nights.length>31)return title+available.length+' av '+nights.length+' overnattingsnetter er ledige. Be om en uke eller helger for detaljene. '+reservationsDisclaimer;
 const label=d=>DAY_NAMES[date(d).getUTCDay()]+' '+compact(d);
 const parts=[title.trim()];
 if(p.kind==='dates'&&count>1)parts.push(occupied.length?'Hele perioden er ikke ledig.':'Hele perioden er ledig ifølge kalenderen.');
 parts.push(available.length?'Ledige netter: '+available.map(label).join(', ')+'.':'Perioden er fullbooket ifølge kalenderen akkurat nå.');
 if(occupied.length)parts.push('Opptatte netter: '+occupied.map(label).join(', ')+'.');
 // Keep the complete list compact and the conversation under its history limit.
 return parts.join(' ')+' '+reservationsDisclaimer;
}
