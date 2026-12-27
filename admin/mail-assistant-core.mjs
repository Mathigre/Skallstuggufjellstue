// Local search and prioritisation. Mail content never goes to the AI worker.
export const INTENTS=Object.freeze(['important','unanswered','unread','booking','changes','finance','practical','review','newsletter','answered','all']);
export const INTENT_LABELS=Object.freeze({important:'Viktig å følge opp',unanswered:'Ubesvarte',unread:'Uleste',booking:'Bookingforespørsler',changes:'Endring/avbestilling',finance:'Faktura og betaling',practical:'Praktiske spørsmål',review:'Må vurderes',newsletter:'Nyhetsbrev/reklame',answered:'Besvarte',all:'Alle henvendelser',search:'Søketreff',help:'Hjelp'});
// Only generic, predetermined descriptors, never actual names, email
// addresses, dates, subjects, snippets or arbitrary user-entered text.
export const SAFE_WORDS=Object.freeze(['viktig','viktige','haster','haste','prioriter','prioritere','prioritet','oppfølging','følge','opp','ubestemte','ubesvart','ubesvarte','ulest','uleste','ny','nye','besvart','besvarte','booking','bookinger','bookingforespørsel','bookingforespørsler','reservasjon','reservasjoner','ledig','ledige','dato','endringer','endring','avbestilling','avbestillinger','kansellering','klage','faktura','fakturaer','betaling','betalinger','betalt','pris','priser','økonomi','praktiske','praktisk','spørsmål','sengetøy','rengjøring','vask','innsjekk','utsjekk','nøkkel','parkering','mat','vurderes','usikre','nyhetsbrev','reklame','kampanje','alle','mail','mailer','e-post','e-poster','henvendelse','henvendelser','samtaler','finn','vis','hent','hva','hvilke','hvem','bør','skal','må','jeg','vi','har','ikke','som','trenger','noe','med','på','for','til','om','først','nå','svar','svare','siste','dag','dager','uke','uken','denne','i','fra','er','kan','hjelp','meg','å','ønsker']);
const safe=new Set(SAFE_WORDS);
const normalize=s=>String(s??'').normalize('NFKC').toLocaleLowerCase('nb-NO').trim();
const time=s=>{const n=Date.parse(s||'');return Number.isFinite(n)?n:null;};
const has=(t,rx)=>rx.test(t);
export function describeThread(t){
 const subject=normalize(t.subject),preview=normalize(t.preview),text=subject+' '+preview;
 const incoming=time(t.last_incoming_at),answered=time(t.answered_through_at),read=time(t.read_at);
 const unanswered=typeof t.unanswered==='boolean'?t.unanswered:incoming!==null&&(answered===null||incoming>answered);
 const unread=typeof t.unread==='boolean'?t.unread:incoming!==null&&(read===null||incoming>read);
 const test=/^test onyx\b/u.test(subject);
 // Multiple tags can coexist. Category changes remain manual in the inbox.
 const tags=[];
 if(has(text,/\b(?:avbestill\p{L}*|kansell\p{L}*|ombook\p{L}*|endring\p{L}*|endre|klage\p{L}*|reklamasjon\p{L}*)\b/u))tags.push('changes');
 if(has(text,/\b(?:book\p{L}*|reserv\p{L}*|ledig\p{L}*|overnatt\p{L}*|leie\p{L}*|bestill\p{L}*|tilbud\p{L}*|bryllup|firmatur|selskap\p{L}*)\b/u))tags.push('booking');
 if(has(text,/\b(?:faktura\p{L}*|betal\p{L}*|regnskap\p{L}*|forfalt|depositum|pris\p{L}*|krediter\p{L}*|refunder\p{L}*)\b/u))tags.push('finance');
 if(has(text,/\b(?:sengetøy|håndkl\p{L}*|sluttrengjør\p{L}*|rengjør\p{L}*|vask\p{L}*|innsjekk\p{L}*|utsjekk\p{L}*|nøkkel\p{L}*|parkering|servering|mat|meny|hund|wi-fi|wifi|adkomst|veibeskrivelse)\b/u))tags.push('practical');
 const urgent=has(text,/\b(?:haster|akutt|snarest|frist|i morgen|i dag|problem\p{L}*|feil|forfalt)\b/u);
 let priority=0;
 if(unanswered)priority+=40;
 if(unread)priority+=8;
 if(tags.includes('changes'))priority+=30;
 if(tags.includes('booking'))priority+=22;
 if(tags.includes('finance'))priority+=16;
 if(tags.includes('practical'))priority+=9;
 if(urgent)priority+=26;
 if(t.category==='customer')priority+=15;
 if(t.category==='review')priority+=4;
 if(t.category==='newsletter')priority-=70;
 if(test)priority-=150;
 const critical=urgent||tags.includes('changes');
 const important=unanswered&&!test&&(t.category!=='newsletter'||critical);
 const reasons=[];
 if(urgent)reasons.push('Mulig tidssensitiv melding');
 if(unanswered)reasons.push('Ubesvart');
 if(unread)reasons.push('Ulest');
 for(const k of tags)reasons.push(INTENT_LABELS[k]);
 if(t.category==='review')reasons.push('Plassering må vurderes');
 if(t.category_manual)reasons.push('Manuell plassering beholdes');
 if(test)reasons.unshift('Systemtest');
 if(!reasons.length)reasons.push('Ingen tydelig prioritet');
 return {...t,tags,urgent,unanswered,unread,important,priority,test,reasons};
}
export function planMailQuery(input){
 const raw=String(input??'').trim().slice(0,300),q=normalize(raw);
 if(!q)return {intent:'important',generic:true,tokens:['viktig']};
 if(/\b(?:slett|send|videresend|arkiver|flytt|blokker|marker|endre kategori)\b/u.test(q))return {intent:'help',message:'Assistenten er skrivebeskyttet. Åpne en samtale for å svare eller endre plassering selv.'};
 // Explicit searches and quoted terms are private, passed ONLY to local search.
 const direct=q.match(/^(?:finn|vis|søk(?: etter)?|hent)\s+(?:(?:(viktige|ubesvarte|uleste|besvarte)\s+)?(?:mail(?:er)?|e-post(?:er)?|henvendelser|samtaler)\s+(?:fra|med|om|til)\s+)(.+?)[?!]?$/u);
 const quoted=raw.match(/["«]([^"»]+)["»]/u);
 if(quoted)return {intent:'search',term:normalize(quoted[1]),generic:false};
 if(direct)return {intent:'search',term:direct[2].trim(),generic:false,status:({ubesvarte:'unanswered',uleste:'unread',besvarte:'answered'})[direct[1]],importantOnly:direct[1]==='viktige'};
 const qtokens=q.match(/[\p{L}-]+/gu)||[];
 const tokens=qtokens.filter(w=>safe.has(w)).slice(0,24);
 const generic=qtokens.length>0&&qtokens.every(w=>safe.has(w))&&!/[\d@]/u.test(q);
 const found=[];
 const add=(key,condition)=>{if(condition&&!found.includes(key))found.push(key);};
 add('important',/\b(?:viktig\p{L}*|haster|haste|prioriter\p{L}*|oppfølging|følge opp|svare først|trenger svar)\b/u.test(q));
 add('unanswered',/\b(?:ub(e)?svarte?|ikke (?:har )?svart|ikke besvart|venter på svar)\b/u.test(q));
 add('unread',/\b(?:ulest\p{L}*|nye)\b/u.test(q));
 add('answered',!/ikke\s+(?:har\s+)?(?:svart|besvart)/u.test(q)&&/\b(?:besvart\p{L}*|har svart)\b/u.test(q));
 add('changes',/\b(?:avbestill\p{L}*|kansell\p{L}*|endring\p{L}*|klage\p{L}*)\b/u.test(q));
 add('finance',/\b(?:faktura\p{L}*|betal\p{L}*|økonomi|pris\p{L}*)\b/u.test(q));
 add('booking',/\b(?:book\p{L}*|reservasjon\p{L}*|ledig\p{L}*)\b/u.test(q));
 add('practical',/\b(?:praktisk\p{L}*|sengetøy|rengjør\p{L}*|vask|innsjekk|utsjekk|nøkkel|parkering|mat)\b/u.test(q));
 add('review',/\b(?:vurderes|usikre)\b/u.test(q));
 add('newsletter',/\b(?:nyhetsbrev|reklame|kampanje)\b/u.test(q));
 add('all',/\balle\b/u.test(q)&&found.length===0);
 const sinceDays=/\b(?:i dag|idag)\b/u.test(q)?1:/\b(?:denne uke[n]?|siste uke)\b/u.test(q)?7:null;
 // Preserve compound filters without model guessing.
 const status=found.find(k=>['unanswered','unread','answered'].includes(k));
 const topic=found.find(k=>['booking','changes','finance','practical','review','newsletter'].includes(k));
 if(status&&topic)return {intent:topic,status,generic:false,sinceDays};
 if(found.length===1)return {intent:found[0],generic,tokens,sinceDays,candidates:[found[0]]};
 if(found.length>1)return {intent:found[0],generic,tokens,sinceDays,candidates:found};
 if(generic&&tokens.length>1)return {intent:'important',generic:true,tokens,sinceDays,candidates:INTENTS};
 // Names, subject fragments and other literal queries are only processed locally.
 const literal=q.replace(/^(?:finn|vis|hent|søk(?: etter)?)\s+/u,'').replace(/[?!]$/u,'').trim();
 if(literal.length>=2)return {intent:'search',term:literal,generic:false,sinceDays};
 return {intent:'help',message:'Prøv «Viktige mailer», «Ubesvarte bookingforespørsler» eller «Finn mail fra Jensen».'};
}
export function selectMail(rows,plan,now=Date.now()){
 if(plan.intent==='help')return {items:[],total:0,counts:{},message:plan.message};
 let items=rows.map(describeThread);
 const counts={important:items.filter(t=>t.important).length,unanswered:items.filter(t=>t.unanswered).length,unread:items.filter(t=>t.unread).length,review:items.filter(t=>t.category==='review').length};
 const matchStatus=(t,s)=>s==='unanswered'?t.unanswered:s==='unread'?t.unread:s==='answered'?!t.unanswered&&time(t.last_outgoing_at)!==null:true;
 if(plan.status)items=items.filter(t=>matchStatus(t,plan.status));
 if(plan.importantOnly)items=items.filter(t=>t.important);
 if(plan.sinceDays)items=items.filter(t=>(time(t.last_incoming_at)??time(t.last_message_at)??0)>=now-plan.sinceDays*86400000);
 switch(plan.intent){
 case 'important':items=items.filter(t=>t.important);break;
 case 'unanswered':items=items.filter(t=>t.unanswered);break;
 case 'unread':items=items.filter(t=>t.unread);break;
 case 'answered':items=items.filter(t=>matchStatus(t,'answered'));break;
 case 'review':items=items.filter(t=>t.category==='review');break;
 case 'newsletter':items=items.filter(t=>t.category==='newsletter');break;
 case 'booking':case 'changes':case 'finance':case 'practical':items=items.filter(t=>t.tags.includes(plan.intent));break;
 case 'search':{const term=normalize(plan.term);items=items.filter(t=>[t.contact_name,t.contact_email,t.contact_phone,t.subject,t.preview].some(s=>normalize(s).includes(term))||(/^[+\d\s()-]+$/u.test(term)&&term.replace(/\D/g,'').length>=5&&String(t.contact_phone??'').replace(/\D/g,'').includes(term.replace(/\D/g,''))));break;}
 }
 items.sort((a,b)=>plan.intent==='important'||plan.intent==='unanswered'?b.priority-a.priority||(time(b.last_message_at)??0)-(time(a.last_message_at)??0): (time(b.last_message_at)??0)-(time(a.last_message_at)??0)||b.priority-a.priority);
 return {items:items.slice(0,60),total:items.length,counts,message:INTENT_LABELS[plan.intent]+': '+items.length+' treff.'};
}
