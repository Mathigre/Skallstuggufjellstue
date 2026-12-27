import { CHAT_MODEL } from './chat.js';

// Same public anon key as the existing admin app. All reads use the verified
// administrator's own JWT and existing RLS; this endpoint has no service key.
const BASE = 'https://rbphgvnwmzjeuvyrasvy.supabase.co';
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJicGhndm53bXpqZXV2eXJhc3Z5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQ0MjM3MjksImV4cCI6MjA4OTk5OTcyOX0.ug7k4jDtYwudivBJaWyKuCdwbt3GVnLXtWtpsBUhvEQ';
const origins = new Set(['https://skallstuggu-test.no','https://skallstuggu.no','https://www.skallstuggu.no','https://skallstuggufjellstue.pages.dev']);
const MONTHS = ['januar','februar','mars','april','mai','juni','juli','august','september','oktober','november','desember'];
const TIMEOUT = 10000;
const DAY = 86400000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asDate = d => new Date(d+'T00:00:00Z');
const iso = d => d.toISOString().slice(0,10);
const add = (d,n) => iso(new Date(asDate(d).getTime()+n*DAY));
const validDate = d => typeof d==='string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(asDate(d).getTime()) && iso(asDate(d))===d;
const osloToday = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Oslo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const clean = s => String(s??'').normalize('NFKC').toLocaleLowerCase('nb-NO').trim();
const active = b => b.status==='approved' && !b.cancelled_at;
const calendar = b => b.calendar_source_event_id!=null;
const payment = b => calendar(b) ? 'calendar' : ['paid','partial','unpaid'].includes(b.payment_status) ? b.payment_status : 'unknown';
const overlaps = (b,from,to) => b.start_date===b.end_date ? b.start_date>=from&&b.start_date<to : b.start_date<to&&b.end_date>from;
const monthRange = (year,month) => ({from:iso(new Date(Date.UTC(year,month,1))),to:iso(new Date(Date.UTC(year,month+1,1)))});
const fmt = d => new Intl.DateTimeFormat('nb-NO',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(asDate(d));
const label = p => ({paid:'Betalt',partial:'Delvis betalt',unpaid:'Ubetalt',unknown:'Ukjent betalingsstatus',calendar:'Kun kalender – betaling ikke registrert'}[p]);
const json = (body,status=200) => Response.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Vary':'Authorization'}});

function parseRange(question,today) {
 const dates=[...question.matchAll(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4})\b/g)].map(m=>m[0].includes('.')?m[0].split('.').reverse().map((x,i)=>i?x.padStart(2,'0'):x).join('-'):m[0]);
 if(dates.length) {
   if(dates.length>2||dates.some(d=>!validDate(d))||(dates[1]&&dates[1]<dates[0]))return {error:'Oppgi en gyldig periode, eksempelvis 2027-02-01 til 2027-02-28.'};
   return {from:dates[0],to:add(dates[1]||dates[0],1),...(dates[1]&&dates[1]>dates[0]?{checkout:dates[1]}:{})};
 }
 const natural=[...question.matchAll(new RegExp('\\b(\\d{1,2})\\.?(?:\\s*(?:–|-|til)\\s*(\\d{1,2})\\.?)?\\s+('+MONTHS.join('|')+')(?:\\s+(20\\d{2}))?\\b','gu'))];
 if(natural.length===1){const [,first,last,month,year]=natural[0];const m=MONTHS.indexOf(month), y=year?Number(year):Number(today.slice(0,4))+(m<Number(today.slice(5,7))-1?1:0);const dt=n=>`${y}-${String(m+1).padStart(2,'0')}-${String(n).padStart(2,'0')}`;const from=dt(first),end=dt(last||first);if(!validDate(from)||!validDate(end)||end<from)return {error:'Datoen er ikke gyldig.'};return {from,to:add(end,1),...(last&&end>from?{checkout:end}:{})};}
 if(natural.length>1)return {error:'Oppgi begge datoene som ÅÅÅÅ-MM-DD.'};
 const d=asDate(today),year=d.getUTCFullYear(),month=d.getUTCMonth();
 const week=question.match(/\buke\s*(\d{1,2})(?:\s*(?:i\s+)?(20\d{2}))?\b/u);
 if(week){
   const n=+week[1];
   const monday=y=>{const jan4=new Date(Date.UTC(y,0,4));return new Date(Date.UTC(y,0,4-((jan4.getUTCDay()+6)%7)+(n-1)*7));};
   if(n<1||n>53)return {error:'Ukenummeret er ugyldig.'};
   let y=week[2]?+week[2]:year,m=monday(y);
   if(!week[2]&&iso(new Date(m.getTime()+7*DAY))<=today){y++;m=monday(y);}
   if(new Date(m.getTime()+3*DAY).getUTCFullYear()!==y)return {error:'Ukenummeret finnes ikke i dette året.'};
   return {from:iso(m),to:iso(new Date(m.getTime()+7*DAY))};
 }
 if(/\bneste måned\b/u.test(question))return monthRange(year,month+1);
 if(/\b(?:denne måned(?:en)?|i måned(?:en)?)\b/u.test(question))return monthRange(year,month);
 if(/\b(?:neste uke|denne uka|denne uken|denne uke)\b/u.test(question)){const monday=add(today,-((d.getUTCDay()+6)%7)+(/neste uke/u.test(question)?7:0));return {from:monday,to:add(monday,7)};}
 const days=question.match(/\b(?:neste|kommende)\s+(\d{1,3})\s+dager\b/u);if(days&&+days[1]>=1&&+days[1]<=90)return {from:today,to:add(today,+days[1])};
 if(/\b(?:i dag|idag)\b/u.test(question))return {from:today,to:add(today,1)};
 if(/\bi morgen\b/u.test(question))return {from:add(today,1),to:add(today,2)};
 const matches=MONTHS.filter(m=>new RegExp('\\b'+m+'\\b','u').test(question));
 if(matches.length>1)return {error:'Velg én måned eller oppgi start- og sluttdato.'};
 if(matches.length===1){const m=MONTHS.indexOf(matches[0]),explicit=question.match(/\b20\d{2}\b/u);return monthRange(explicit?+explicit[0]:year+(m<month?1:0),m);}
 const y=question.match(/\b20\d{2}\b/u);if(y)return {from:y[0]+'-01-01',to:(+y[0]+1)+'-01-01'};
 if(/\b(?:neste|kommende) helg\b/u.test(question)){const days=(5-d.getUTCDay()+7)%7||7;const friday=add(today,days);return {from:friday,to:add(friday,3)};}
 return null;
}

export function planQuery(raw,today=osloToday()) {
 const q=clean(raw);
 if(/\b(?:forfalt|forfallsdato|purr(?:ing|e)|inkasso)\b/u.test(q))return {kind:'due'};
 if(/\b(?:slett|kanseller|avbestill|endre|oppdater|godkjenn|marker|send|fakturer|betal|opprett|registrer)\b/u.test(q))return {kind:'readonly'};
 // Explicit person/identifier lookup wins before broad keywords or dates.
 const person=q.match(/^(?:finn|søk(?: etter)?|vis|hent)\s+(?:(?:booking(?:en|er)?|reservasjon(?:en|er)?)\s+(?:til|for|med navnet)\s+|(?:kunden?|gjesten?)\s+)(.+?)[?!]?$/u);
 if(person)return {kind:'search',term:person[1].trim()};
 const range=parseRange(q,today);
 if(range?.error)return {kind:'help',message:range.error};
 if(/\b(?:prioriter|oppfølging|følge opp|bør jeg gjøre|hva må jeg gjøre|hva bør jeg gjøre)\b/u.test(q))return {kind:'priority'};
 if(/\b(?:ledig|ledige|tilgjengelig)\b/u.test(q)&&/\bhelg(?:er|a|en)?\b/u.test(q))return {kind:'weekends',range:range||{from:today,to:add(today,60)}};
 if(/\b(?:ledig|ledige|tilgjengelig)\b/u.test(q))return range?{kind:'availability',range}:{kind:'help',message:'Hvilke datoer vil du sjekke? Prøv «Ledig 8.–10. januar 2027» eller «Ledige helger i mars».'};
 let filter='all';
 if(/\b(?:ikke betalt|ubetalte?|mangler betaling|betaling mangler|ikke gjort opp)\b/u.test(q))filter='unsettled';
 else if(/\b(?:delvis betalt|delbetalt[e]?)\b/u.test(q))filter='partial';
 else if(/\b(?:betalt[e]?|oppgjort[e]?)\b/u.test(q))filter='paid';
 else if(/\b(?:avbestilte?|avslåtte?|kansellerte?)\b/u.test(q))filter='cancelled';
 else if(/\b(?:forespørs(?:el|ler)(?:ne)?|venter på svar|ubehandlede?)\b/u.test(q))filter='pending';
 else if(/\b(?:ankomst(?:er|ene)?|kommer|innsjekk)\b/u.test(q))filter='arrival';
 else if(/\b(?:avreise(?:r|ne)?|utsjekk|reiser)\b/u.test(q))filter='departure';
 else if(/\b(?:google|kalenderreservasjon(?:er)?|kalenderimport)\b/u.test(q))filter='calendar';
 else if(/\b(?:godkjente?|bekreftede?)\b/u.test(q))filter='approved';
 if(filter!=='all'||range||/\b(?:bookinger|reservasjoner|oversikt|kommende|alle|booking)\b/u.test(q)){
   const effectiveRange=range||(['arrival','departure'].includes(filter)?{from:today,to:add(today,14)}:null);
   return {kind:'list',filter,range:effectiveRange,upcoming:!range&&/\b(?:kommende|fremtidige|neste)\b/u.test(q)};
 }
 const simple=q.match(/^(?:finn|søk(?: etter)?|vis|hent)\s+(.+?)[?!]?$/u);
 if(simple)return {kind:'search',term:simple[1].trim()};
 if(/^[\p{L}\p{N}\s@.+-]{2,80}$/u.test(q)&&q.split(/\s+/).length<=4&&!/\b(?:hva|hvem|hvordan|hvor|kan|skal|vil|er|hei)\b/u.test(q))return {kind:'search',term:q};
 return {kind:'help',message:'Prøv «Finn bookingen til Jensen», «Bookinger i februar», «Hvem har ikke betalt?» eller «Hva bør jeg følge opp?».'};
}

function rowView(b) {
 return {id:b.id,name:typeof b.name==='string'?b.name.slice(0,200):'Ukjent',start:b.start_date,end:b.end_date,
   status:b.cancelled_at||b.status==='rejected'?'Avslått / avbestilt':calendar(b)?'Kalenderreservasjon':active(b)?'Godkjent':'Forespørsel',
   payment:active(b)?label(payment(b)):'Ikke relevant',totalOre:Number.isSafeInteger(b.booking_total_ore)&&b.booking_total_ore>0&&!calendar(b)?b.booking_total_ore:null};
}
function matchTerm(b,term) {
 const normalized=clean(term), digits=normalized.replace(/\D/g,'');
 return [b.name,b.email,b.id].some(v=>clean(v).includes(normalized)) ||
  (digits.length>=5&&/^[+\d\s()-]+$/.test(normalized)&&String(b.phone??'').replace(/\D/g,'').includes(digits));
}
function filterRows(rows,plan,today) {
 let result=rows;
 if(plan.kind==='search')return result.filter(b=>matchTerm(b,plan.term));
 const f=plan.filter;
 if(f==='cancelled')result=result.filter(b=>b.cancelled_at||b.status==='rejected');
 else if(f==='pending')result=result.filter(b=>!b.cancelled_at&&['pending','requested','request'].includes(b.status));
 else if(f==='unsettled')result=result.filter(b=>active(b)&&['unpaid','partial'].includes(payment(b)));
 else if(['paid','partial'].includes(f))result=result.filter(b=>active(b)&&payment(b)===f);
 else if(f==='calendar')result=result.filter(b=>active(b)&&calendar(b));
 else if(['approved','arrival','departure'].includes(f))result=result.filter(active);
 else result=result.filter(b=>!b.cancelled_at&&b.status!=='rejected');
 if(plan.upcoming)result=result.filter(b=>b.end_date>=today);
 if(plan.range){const {from,to}=plan.range;result=result.filter(b=> f==='arrival'?b.start_date>=from&&b.start_date<to:f==='departure'?b.end_date>=from&&b.end_date<to:overlaps(b,from,to));}
 return result;
}

export function answerQuery(rows,plan,today=osloToday()) {
 if(plan.kind==='help')return {answer:plan.message,bookings:[]};
 if(plan.kind==='due')return {answer:'Forfallsdato og fakturanummer finnes ikke som strukturerte felt i dagens bookingregister. Jeg kan vise registrert ubetalt/delbetalt, men ikke påstå at en faktura har forfalt. Sjekk regnskapsførerens system.',bookings:[]};
 if(plan.kind==='readonly')return {answer:'AI-assistenten er skrivebeskyttet. Den kan finne bookinger, men ikke endre, godkjenne, sende, fakturere eller markere betaling.',bookings:[]};
 if(plan.kind==='weekends'||plan.kind==='availability'){
   const {from}=plan.range,to=plan.kind==='availability'?(plan.range.checkout||plan.range.to):plan.range.to,start=from<today?today:from;
   if(to<=start)return {answer:'Perioden er passert. Velg fremtidige datoer.',bookings:[]};
   if((asDate(to)-asDate(start))/DAY>366)return {answer:'Avgrens ledighetssøket til høyst ett år.',bookings:[]};
   const blocking=rows.filter(active);
   if(plan.kind==='availability'){
     if(from<today)return {answer:'Perioden starter i fortiden. Oppgi en fremtidig innsjekksdato.',bookings:[]};
     const conflicts=blocking.filter(b=>overlaps(b,start,to));
     const pending=rows.filter(b=>!b.cancelled_at&&['pending','requested','request'].includes(b.status)&&overlaps(b,start,to));
     const note=pending.length?' Det finnes også '+pending.length+' avventende forespørsler.':'';
     return {answer:(conflicts.length?'Det finnes godkjente reservasjoner i perioden.':'Ingen godkjente reservasjoner overlapper overnattingsperioden. Dette er ikke en bekreftet reservasjon.')+' '+fmt(start)+' – '+fmt(to)+' (utsjekk).'+note+' Kontroller tider før godkjenning.',bookings:[...conflicts,...pending].slice(0,40).map(rowView),total:conflicts.length+pending.length};
   }
   const weekends=[];for(let fri=start;fri<to;fri=add(fri,1)){if(asDate(fri).getUTCDay()!==5)continue;const sun=add(fri,2);if(sun>=to)continue;if(!blocking.some(b=>overlaps(b,fri,sun)||b.start_date===sun&&b.end_date===sun))weekends.push({start:fri,end:sun});}
   return {answer:weekends.length?`Fant ${weekends.length} helger (fredag–søndag) uten overlappende godkjente reservasjoner. Kontroller innsjekk/utsjekk og forespørsler før godkjenning.`:'Ingen hele ledige fredag–søndag-perioder i søkeintervallet.',weekends:weekends.slice(0,30),bookings:[],total:weekends.length};
 }
 if(plan.kind==='priority'){
   const pending=filterRows(rows,{filter:'pending'},today);
   const unsettled=filterRows(rows,{filter:'unsettled',upcoming:true},today);
   const arrivals=filterRows(rows,{filter:'arrival',range:{from:today,to:add(today,14)}},today);
   const unknown=rows.filter(b=>active(b)&&!calendar(b)&&payment(b)==='unknown'&&b.end_date>=today);
   const unique=[...new Map([...pending,...unsettled,...arrivals,...unknown].map(b=>[b.id,b])).values()];
   return {answer:`Registrert status: ${pending.length} ubehandlede forespørsler, ${unsettled.length} kommende ubetalte/delbetalte bookinger, ${arrivals.length} ankomster neste 14 dager og ${unknown.length} med ukjent betalingsstatus. Betaling er ikke avstemt mot bank/regnskap.`,bookings:unique.slice(0,40).map(rowView),total:unique.length,priorityFlags:{requests:pending.length>0,unsettled:unsettled.length>0,arrivals:arrivals.length>0,unknown:unknown.length>0}};
 }
 const matches=filterRows(rows,plan,today).sort((a,b)=>a.start_date.localeCompare(b.start_date)||a.id.localeCompare(b.id));
 const context=plan.range?` Periode: ${fmt(plan.range.from)} – ${fmt(add(plan.range.to,-1))}.`:'';
 const financial=['paid','unsettled','partial'].includes(plan.filter);
 const note=financial?' Viser bare registrert status for godkjente bookinger, ikke Google-kalenderreservasjoner. Ikke verifisert mot bank eller fakturaforfall.':'';
 return {answer:`Fant ${matches.length} booking${matches.length===1?'':'er'}.${context}${note}`,bookings:matches.slice(0,40).map(rowView),total:matches.length};
}

async function fetchJson(path,headers) {
 const response=await fetch(BASE+path,{headers,signal:AbortSignal.timeout(TIMEOUT)});
 if(!response.ok)throw Error('Upstream rejected');
 return {data:await response.json(),range:response.headers.get('Content-Range')};
}
export async function verifyAdmin(token) {
 const headers={apikey:ANON,Authorization:token};
 const {data:user}=await fetchJson('/auth/v1/user',headers);
 if(!UUID.test(user?.id||'')||user.is_anonymous)return null;
 const {data:members}=await fetchJson('/rest/v1/admin_users?select=user_id&user_id=eq.'+encodeURIComponent(user.id)+'&limit=1',headers);
 return Array.isArray(members)&&members.some(m=>m.user_id===user.id)?headers:null;
}
async function loadBookings(headers,includeContact) {
 const select='id,name,start_date,end_date,status,payment_status,cancelled_at,calendar_source_event_id,booking_total_ore'+(includeContact?',email,phone':'');
 const rows=[],seen=new Set();let expected=null;
 for(let offset=0;offset<=5000;){
   const {data,range}=await fetchJson('/rest/v1/bookings?select='+select+'&order=id.asc&limit=200&offset='+offset,{...headers,Prefer:'count=exact'});
   const total=Number(range?.split('/').at(-1));
   if(!Array.isArray(data)||!Number.isSafeInteger(total)||total<0||total>5000||(expected!==null&&expected!==total))throw Error('Incomplete booking data');
   expected=total;
   for(const b of data){
     if(!UUID.test(b?.id||'')||seen.has(b.id)||!validDate(b.start_date)||!validDate(b.end_date)||b.end_date<b.start_date||typeof b.status!=='string')throw Error('Invalid booking data');
     seen.add(b.id);rows.push(b);
   }
   if(rows.length===expected)return rows;
   if(!data.length||rows.length>expected)throw Error('Incomplete booking data');
   offset+=data.length;
 }
 throw Error('Too many bookings');
}

// Model receives only four boolean categories, never names, dates, searches,
// amounts or customer messages. A fixed enum is verified against the flags.
const priorityLabels={requests:'Behandle uavklarte forespørsler først.',unsettled:'Kontroller ubetalte/delbetalte bookinger mot regnskapet.',arrivals:'Gå gjennom de kommende ankomstene og praktiske detaljer.',unknown:'Avklar ukjent betalingsstatus før økonomisk oppfølging.'};
export async function choosePriority(flags,env) {
 const candidates=Object.keys(priorityLabels).filter(k=>flags[k]===true);
 if(!candidates.length)return 'Ingen oppfølgingskategorier ble funnet i registeret.';
 let choice=candidates[0];
 if(typeof env?.AI?.run==='function'){
   let timer;
   try{
     const data=await Promise.race([env.AI.run(CHAT_MODEL,{messages:[{role:'system',content:'Velg ett oppfølgingstema for en fjellstue. Svar bare med ett av alternativene. Ikke finn på fakta.'},{role:'user',content:candidates.join(', ')}],max_tokens:25,temperature:0,chat_template_kwargs:{enable_thinking:false}}),new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('timeout')),5000))]);
     const value=String(data?.choices?.[0]?.message?.content??data?.response??'').trim().toLowerCase();
     if(candidates.includes(value))choice=value;
   }catch{}finally{clearTimeout(timer);}
 }
 return priorityLabels[choice];
}
export async function onRequestPost({request,env}) {
 const origin=request.headers.get('Origin'),token=request.headers.get('Authorization')||'';
 if(!origins.has(origin)||new URL(request.url).origin!==origin)return json({error:'Forespørselen ble avvist.'},403);
 if(!/^Bearer [^\s]{10,4096}$/.test(token))return json({error:'Logg inn som administrator.'},401);
 let headers;
 try{headers=await verifyAdmin(token);}catch{return json({error:'Kunne ikke verifisere administratortilgang. Logg inn på nytt.'},401);}
 if(!headers)return json({error:'Administratortilgang kreves.'},403);
 try {
   if(Number(request.headers.get('Content-Length')||0)>4000)return json({error:'Spørsmålet er for langt.'},413);
   const body=await request.text();
   if(body.length>4000)return json({error:'Spørsmålet er for langt.'},413);
   let raw;try{raw=JSON.parse(body);}catch{return json({error:'Ugyldig spørsmål.'},400);}
   if(typeof raw?.question!=='string'||!raw.question.trim()||raw.question.length>300)return json({error:'Skriv et spørsmål på 1–300 tegn.'},400);
   const today=osloToday(),plan=planQuery(raw.question,today);
   const rows=['help','readonly','due'].includes(plan.kind)?[]:await loadBookings(headers,plan.kind==='search');
   const answer=answerQuery(rows,plan,today);
   if(answer.priorityFlags){answer.recommendation=await choosePriority(answer.priorityFlags,env);delete answer.priorityFlags;}
   return json({...answer,checkedAt:new Date().toISOString()});
 }catch{return json({error:'Kunne ikke hente en fullstendig og oppdatert bookingoversikt. Prøv igjen.'},503);}
}
