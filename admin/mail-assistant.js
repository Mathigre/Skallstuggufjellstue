import {planMailQuery, selectMail, INTENT_LABELS} from './mail-assistant-core.mjs';
const card=document.getElementById('mailAssistant');
if(card)start(card);
function start(card){
 const form=card.querySelector('form'),input=card.querySelector('input'),button=form.querySelector('button'),result=card.querySelector('.mail-assistant-results'),suggestion=card.querySelector('.mail-assistant-counts');
 const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 let generation=0,signedOut=false,active=null;
 const elem=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
 const format=s=>{const d=new Date(s||'');return Number.isFinite(d.getTime())?new Intl.DateTimeFormat('nb-NO',{dateStyle:'medium',timeStyle:'short'}).format(d):'Dato ukjent';};
 function clear(){generation++;active?.abort();active=null;input.value='';result.replaceChildren();suggestion.replaceChildren();button.disabled=false;}
 window.adminClient.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'){signedOut=true;clear();card.hidden=true;}});
 window.addEventListener('pagehide',clear);
 async function loadThreads(signal){
   // Direct authenticated SELECT; the existing admin-only RLS is the authority.
   // Select preview, not full body/attachments; never send these rows to AI.
   const fields='id,source,subject,preview,contact_name,contact_email,contact_phone,category,category_manual,last_incoming_at,last_outgoing_at,read_at,answered_through_at,last_message_at';
   const rows=[],seen=new Set();let expected=null;
   const limit=200,cap=2000;
   for(let offset=0;offset<cap;offset+=limit){
     if(signal.aborted)throw new DOMException('Avbrutt','AbortError');
     const batch=await window.adminClient.from('mail_threads').select(fields,{count:'exact'}).order('last_message_at',{ascending:false}).order('id',{ascending:true}).range(offset,offset+limit-1).abortSignal(signal);
     if(batch.error||!Array.isArray(batch.data)||!Number.isSafeInteger(batch.count)||batch.count<0||(expected!==null&&expected!==batch.count))throw Error('Innboksen kunne ikke hentes fullstendig.');
     expected=batch.count;
     for(const t of batch.data){if(!UUID.test(t?.id||'')||seen.has(t.id))throw Error('Innboksen ble endret under søket. Prøv igjen.');seen.add(t.id);rows.push(t);}
     if(rows.length>=Math.min(expected,cap))return {rows,total:expected,partial:expected>cap};
     if(batch.data.length!==limit)throw Error('Innboksen kunne ikke hentes fullstendig.');
   }
   return {rows,total:expected,partial:true};
 }
 async function refine(plan,signal){
   if(!plan.generic||!plan.candidates||plan.candidates.length<2)return {plan,ai:false};
   try{
     const headers=await window.adminHeaders();
     const r=await fetch('/api/mail-assistant',{method:'POST',headers:{Authorization:headers.Authorization,'Content-Type':'application/json'},body:JSON.stringify({tokens:plan.tokens,candidates:plan.candidates}),signal,cache:'no-store'});
     if(!r.ok)return {plan,ai:false};
     const data=await r.json();
     if(plan.candidates.includes(data?.intent)&&data.ai===true)return {plan:{...plan,intent:data.intent},ai:true};
   }catch{}
   return {plan,ai:false};
 }
 function show(output,all,ai){
   result.replaceChildren();
   suggestion.replaceChildren();
   for(const key of ['important','unanswered','unread','review']){
      const tag=elem('button',(INTENT_LABELS[key]||key)+': '+output.counts[key],'mail-assistant-chip');
      tag.type='button';tag.addEventListener('click',()=>{input.value=INTENT_LABELS[key];run({intent:key,generic:false});});suggestion.append(tag);
   }
   result.append(elem('p',output.message,'mail-assistant-summary'));
   result.append(elem('p','Sist kontrollert kl. '+new Intl.DateTimeFormat('nb-NO',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Oslo'}).format(new Date()),'mail-assistant-note'));
   result.append(elem('p',(ai?'AI tolket søkekategorien. ':'')+'Sorteringen bygger på emne, avsender, forhåndsvisning og registrert svarstatus. Den er et forslag; kategorier og e-post endres ikke.','mail-assistant-note'));
   if(all.partial)result.append(elem('p','Søker bare i de '+all.rows.length+' nyeste av '+all.total+' samtalene. Eldre meldinger kan finnes i vanlig søk eller Gmail.','mail-assistant-warning'));
   const grid=elem('div',null,'mail-assistant-grid');
   for(const t of output.items){
     const link=elem('a',null,'mail-assistant-result');
     link.href='mail.html?thread='+encodeURIComponent(t.id);
     const status=t.test?'Systemtest':t.unanswered?'Ubesvart':t.unread?'Ulest':t.last_outgoing_at?'Besvart':'Registrert';
     link.append(elem('strong',t.subject||'(Uten emne)'),elem('span',(t.contact_name||t.contact_email||'Ukjent avsender')+' · '+format(t.last_message_at)),elem('span',status+' · '+t.reasons.join(' · '),'mail-assistant-tags'),elem('span','Åpne samtalen →','mail-assistant-open'));grid.append(link);
   }
   if(grid.childElementCount)result.append(grid);
   if(output.total>output.items.length)result.append(elem('p','Viser '+output.items.length+' av '+output.total+' treff. Avgrens søket for å se flere.','mail-assistant-note'));
 }
 async function run(given){
   if(signedOut||!await window.adminReady||signedOut)return;
   const request=++generation;active?.abort();active=new AbortController();const signal=active.signal;
   button.disabled=true;result.replaceChildren(elem('p','Søker i den importerte innboksen …','mail-assistant-note'));suggestion.replaceChildren();
   const timer=setTimeout(()=>{if(request===generation)active?.abort();},30000);
   try{
     const plan=given||planMailQuery(input.value);
     if(plan.intent==='help'){result.replaceChildren(elem('p',plan.message,'mail-assistant-note'));return;}
     const [{plan:resolved,ai},all]=await Promise.all([refine(plan,signal),loadThreads(signal)]);
     if(request!==generation||signedOut)return;
     show(selectMail(all.rows,resolved),all,ai);
   }catch(error){
     if(request===generation&&!signedOut)result.replaceChildren(elem('p',signal.aborted?'Søket tok for lang tid. Prøv igjen.':'Kunne ikke hente en oppdatert innboks. Prøv igjen; ingen e-post er endret.','mail-assistant-warning'));
   }finally{clearTimeout(timer);if(request===generation){button.disabled=false;active=null;}}
 }
 form.addEventListener('submit',e=>{e.preventDefault();run();});
 for(const chip of card.querySelectorAll('[data-intent]'))chip.addEventListener('click',()=>{input.value=chip.textContent;run({intent:chip.dataset.intent,generic:false});});
 window.adminReady.then(user=>{if(user&&!signedOut){card.hidden=false;run({intent:'important',generic:false});
   document.getElementById('refreshMail')?.addEventListener('click',()=>run(input.value.trim()?undefined:{intent:'important',generic:false}));
   setInterval(()=>{if(!document.hidden&&!signedOut&&!active&&!input.value.trim())run({intent:'important',generic:false});},60000);
 }});
}
