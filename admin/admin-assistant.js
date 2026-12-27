(() => {
 const card=document.getElementById('adminAssistant');if(!card)return;
 const form=card.querySelector('form'),input=card.querySelector('input'),button=form.querySelector('button'),result=card.querySelector('.assistant-results');
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 let current=0,controller=null,signedOut=false;
 const node=(tag,content,cls)=>{const el=document.createElement(tag);if(content!=null)el.textContent=content;if(cls)el.className=cls;return el;};
 const formatDate=s=>{const d=new Date(s+'T12:00:00Z');return Number.isFinite(d.getTime())?d.toLocaleDateString('nb-NO',{day:'numeric',month:'short',year:'numeric',timeZone:'Europe/Oslo'}):'Ukjent dato';};
 const money=ore=>new Intl.NumberFormat('nb-NO',{style:'currency',currency:'NOK',maximumFractionDigits:2}).format(ore/100);
 function clear(){current++;controller?.abort();controller=null;result.replaceChildren();input.value='';button.disabled=false;}
 window.adminClient.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'){signedOut=true;clear();card.hidden=true;}});
 window.addEventListener('pagehide',clear);
 function render(data) {
   result.replaceChildren(node('p',data.answer));
   if(typeof data.recommendation==='string')result.append(node('p','Forslag fra AI-assistenten: '+data.recommendation,'assistant-recommend'));
   const grid=node('div',null,'assistant-result-grid');
   for(const b of (data.bookings||[])){
     if(!uuid.test(b.id||''))continue;
     const link=node('a',null,'assistant-result');link.href='admin.html?booking='+encodeURIComponent(b.id);
     link.append(node('strong',b.name||'Ukjent'),node('span',formatDate(b.start)+' – '+formatDate(b.end)),node('span',b.status+' · '+b.payment));
     if(Number.isSafeInteger(b.totalOre)&&b.totalOre>0)link.append(node('span','Registrert total: '+money(b.totalOre)));
     link.append(node('span','Åpne booking →','assistant-open'));grid.append(link);
   }
   for(const w of (data.weekends||[])){const tile=node('div',null,'assistant-result');tile.append(node('strong','Ledig helg'),node('span',formatDate(w.start)+' – '+formatDate(w.end)));grid.append(tile);}
   if(grid.childElementCount)result.append(grid);
   if(Number.isInteger(data.total)&&data.total>grid.childElementCount)result.append(node('p','Viser '+grid.childElementCount+' av '+data.total+' treff. Avgrens spørsmålet for å se flere.','assistant-muted'));
   if(typeof data.checkedAt==='string'){const checked=new Date(data.checkedAt);if(Number.isFinite(checked.getTime()))result.append(node('p','Hentet fra bookingregisteret kl. '+checked.toLocaleTimeString('nb-NO',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Oslo'})+'. Ingen endringer gjort.','assistant-muted'));}
 }
 async function ask(question){
   if(signedOut||!await window.adminReady)return;
   question=String(question||'').trim();if(!question)return;
   controller?.abort();const request=++current;controller=new AbortController();const signal=controller.signal;
   button.disabled=true;result.replaceChildren(node('p','Henter oppdatert bookingoversikt …','assistant-muted'));
   const timer=setTimeout(()=>controller&&request===current&&controller.abort(),32000);
   try{
     const headers=await window.adminHeaders();
     if(request!==current||signedOut)return;
     const response=await fetch('/api/admin-assistant',{method:'POST',headers:{'Content-Type':'application/json',Authorization:headers.Authorization},body:JSON.stringify({question}),signal,cache:'no-store'});
     const data=await response.json().catch(()=>null);
     if(request!==current||signedOut)return;
     if(!response.ok||typeof data?.answer!=='string')throw Error(response.status===401||response.status===403?'Logg inn på nytt som administrator.':'Kunne ikke hente oppdatert bookingoversikt. Prøv igjen.');
     render(data);
   }catch(error){if(request===current&&!signedOut)result.replaceChildren(node('p',error.name==='AbortError'?'Det tok for lang tid å hente bookinger. Prøv igjen.':error.message==='Logg inn på nytt som administrator.'||error.message==='Logg inn på nytt.'?'Logg inn på nytt som administrator.':'Kunne ikke hente oppdatert bookingoversikt. Prøv igjen.','assistant-error'));}
   finally{clearTimeout(timer);if(request===current){button.disabled=false;controller=null;}}
 }
 form.addEventListener('submit',e=>{e.preventDefault();ask(input.value);});
 card.querySelectorAll('[data-question]').forEach(chip=>chip.addEventListener('click',()=>{input.value=chip.dataset.question;ask(input.value);}));
 window.adminReady.then(user=>{if(user&&!signedOut)card.hidden=false;});
})();
