import {serveWithCloudflareOrigin} from '../shared/cloudflare-origin.ts';
import { calculateQuote } from './pricing.mjs';
import { invoiceLines } from './invoice-lines.mjs';
import { requireAdmin } from './auth.ts';
const COMPANY = 'apiskallstuggu';
const API = 'https://api.fiken.no/api/v2';
const cors = { 'Access-Control-Allow-Origin':'https://skallstuggu-test.no', 'Access-Control-Allow-Headers':'authorization,apikey,content-type,x-test-access', 'Access-Control-Allow-Methods':'POST,OPTIONS' };

// Only operation metadata is logged. Never log the request path with its query,
// provider error body, authorization, customer data or the draft/booking identifiers.
function fikenOperation(path, method, prefix) {
  const route=path.split('?')[0];
  if(route===prefix&&method==='GET')return 'company-check';
  if(route===prefix+'/invoices'&&method==='GET')return 'issued-invoice-check';
  if(route===prefix+'/contacts'&&['GET','POST'].includes(method))return method==='GET'?'customer-lookup':'customer-create';
  if(route===prefix+'/invoices/drafts'&&['GET','POST'].includes(method))return method==='GET'?'draft-lookup':'draft-create';
  if(route.startsWith(prefix+'/invoices/drafts/')&&/^\d+$/.test(route.slice((prefix+'/invoices/drafts/').length))&&['PUT','DELETE'].includes(method))return method==='PUT'?'draft-update':'draft-delete';
  throw new Error('Operasjonen er ikke tillatt i testintegrasjonen.');
}
function statusReason(status) {
  if(status===400||status===422)return 'validation-rejected';
  if(status===401||status===403)return 'authorization-rejected';
  if(status===404)return 'not-found';
  if(status===409)return 'conflict';
  if(status===429)return 'rate-limited';
  if(status>=500)return 'provider-error';
  return 'unexpected-status';
}

export function makeHandler({ env, request=fetch, pause=ms=>new Promise(resolve=>setTimeout(resolve,ms)), log=entry=>console.warn(JSON.stringify(entry)) }) {
  return async req => {
    const json = (body,status=200) => Response.json(body,{status,headers:cors});
    if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
    if(req.method!=='POST')return json({error:'Kun POST er tillatt.'},405);
    try { await requireAdmin(req,env,request); } catch { return json({error:'Admininnlogging kreves.'},403); }
    const token=env('FIKEN_TOKEN'), dbUrl=env('SUPABASE_URL'), key=env('SUPABASE_SERVICE_ROLE_KEY');
    if(!token||!dbUrl||!key)return json({error:'Fiken-integrasjonen mangler serveroppsett.'},503);
    const dbHeaders={apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json',Prefer:'return=representation'};
    let locked=false, bookingId, state, previousState, uncertain=false;
    const requestId=crypto.randomUUID();
    const db=async(path,method='GET',body)=>{
      const response=await request(`${dbUrl}/rest/v1/${path}`,{method,headers:dbHeaders,signal:AbortSignal.timeout(20000),...(body?{body:JSON.stringify(body)}:{})});
      if(!response.ok)throw new Error('Kunne ikke lese eller lagre Fiken-status i databasen.');
      return response.status===204?[]:response.json();
    };
    const saveState=async values=>db(`fiken_booking_exports?booking_id=eq.${bookingId}`,'PATCH',{...values,updated_at:new Date().toISOString()});
    try {
      const body=await req.json(); bookingId=body.bookingId;
      if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookingId||'')||!['sync','cancel'].includes(body.action))return json({error:'Ugyldig booking eller handling.'},400);
      const claim=await db('fiken_test_lock?id=eq.1&request_id=is.null','PATCH',{request_id:requestId,locked_at:new Date().toISOString()});
      if(!claim.length)return json({error:'En Fiken-operasjon pågår. Vent og prøv igjen. Hvis dette vedvarer, må testlåsen kontrolleres.'},409);
      locked=true;
      const [booking]=await db(`bookings?id=eq.${bookingId}&select=id,name,email,phone,start_date,end_date,status,cancelled_at,linen_count,towel_count,full_cleaning,basement_rooms,garage_rooms,price_version,booking_total_ore,pricing_snapshot`);
      if(!booking)return json({error:'Bookingen finnes ikke.'},404);
      if(body.action==='sync'&&(booking.status!=='approved'||booking.cancelled_at))return json({error:'Bare godkjente bookinger kan få fakturautkast.'},409);
      if(body.action==='cancel'&&!booking.cancelled_at)return json({error:'Bookingen må avbestilles først.'},409);
      if(!['2026-09-17','season-v1'].includes(booking.price_version))return json({error:'Dette er en eldre booking uten den nye prisavtalen. Lag faktura manuelt.'},409);
      if(booking.price_version==='season-v1'&&!booking.pricing_snapshot)return json({error:'Prisavtalen mangler.'},409);
      const quote=calculateQuote({start:booking.start_date,end:booking.end_date,linen:booking.linen_count,towels:booking.towel_count,cleaning:booking.full_cleaning,basementRooms:booking.basement_rooms??false,garageRooms:booking.garage_rooms??false,settings:booking.pricing_snapshot||null});
      if(quote.total!==Number(booking.booking_total_ore))return json({error:'Prisgrunnlaget stemmer ikke. Kontroller bookingen.'},409);
      if(body.action==='sync'&&(!booking.name?.trim()||!booking.email||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(booking.email)))return json({error:'Kunden må ha navn og gyldig faktura-e-post.'},422);
      [state]=await db(`fiken_booking_exports?booking_id=eq.${bookingId}`);
      if(!state){ [state]=await db('fiken_booking_exports','POST',{booking_id:bookingId,company_slug:COMPANY,state:'idle'}); }
      const previous=state.state; previousState=previous;
      await saveState({state:'processing',request_id:requestId});
      const prefix=`/companies/${COMPANY}`;
      const api=async(path,method='GET',data)=>{
        const operation=fikenOperation(path,method,prefix);
        await pause(300);
        const apiRequestId=crypto.randomUUID();
        const report=(status,reason)=>{ try { log({event:'fiken-booking-api-error',requestId,apiRequestId,operation,method,status,reason}); } catch {} };
        let response;
        try { response=await request(API+path,{method,redirect:'error',signal:AbortSignal.timeout(20000),headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json','X-Request-ID':apiRequestId},...(data?{body:JSON.stringify(data)}:{})}); }
        catch { uncertain=uncertain||method!=='GET'; report(null,'network-error'); throw new Error(`Forbindelsen til Fiken ble brutt (${operation}). Kontroller resultatet i Fiken før nytt forsøk.`); }
        if(!response.ok){
          uncertain=uncertain||(method!=='GET'&&response.status>=500);
          report(response.status,statusReason(response.status));
          throw new Error(`Fiken avviste operasjonen (${response.status}, ${operation}). Kontroller kundedata og Fiken-oppsettet.`);
        }
        return response;
      };
      // Both pagination parameters are required by the documented API. Refuse
      // incomplete lists rather than create a duplicate when a search is capped.
      const apiList=async(path)=>{
        const separator=path.includes('?')?'&':'?';
        const response=await api(path+separator+'page=0&pageSize=100');
        const rows=await response.json();
        if(!Array.isArray(rows)||rows.length>=100||Number(response.headers.get('Fiken-Api-Page-Count')||'1')>1)
          throw new Error('Fiken-søket kunne ikke bekreftes fullstendig. Kontroller treffene før nytt forsøk.');
        return rows;
      };
      const company=await (await api(prefix)).json();
      if(company.testCompany!==true||company.slug!==COMPANY)throw new Error('Sperret: Fiken-foretaket er ikke det bekreftede testforetaket.');
      const invoices=await apiList(`${prefix}/invoices?invoiceDraftUuid=${bookingId}`);
      if(invoices.length)throw new Error('Utkastet er allerede gjort om til faktura i Fiken. Endring eller kreditering må håndteres der.');
      let drafts=await apiList(`${prefix}/invoices/drafts?uuid=${bookingId}`);
      let draft=drafts.find(item=>item.uuid===bookingId);
      if(['uncertain','processing'].includes(previous)&&!draft)throw new Error('Forrige sending har usikkert resultat. Kontroller Fiken før eksporten nullstilles.');
      if(body.action==='cancel'){
        if(draft){await api(`${prefix}/invoices/drafts/${draft.draftId}`,'DELETE');uncertain=true;}
        await saveState({state:'cancelled',draft_id:null});uncertain=false;
        return json({success:true,cancelled:true,company:company.name});
      }
      // Match exact name and email; never overwrite another contact's details.
      const contacts=await apiList(`${prefix}/contacts?email=${encodeURIComponent(booking.email)}&customer=true`);
      const matches=contacts.filter(c=>c.customer&&!c.inactive&&c.name?.trim()===booking.name.trim()&&c.email?.toLowerCase()===booking.email.toLowerCase());
      if(matches.length>1)throw new Error('Flere like kunder finnes i Fiken. Kontroller dem før eksport.');
      let customer=matches[0];
      if(!customer){
        // A membership number identifies a customer, not the customer's individual booking.
        await api(`${prefix}/contacts`,'POST',{name:booking.name.trim(),email:booking.email,customer:true});uncertain=true;
        const created=await apiList(`${prefix}/contacts?email=${encodeURIComponent(booking.email)}&customer=true`);
        const matches=created.filter(c=>c.customer&&!c.inactive&&c.name?.trim()===booking.name.trim()&&c.email?.toLowerCase()===booking.email.toLowerCase());
        customer=matches.length===1?matches[0]:null;
        if(!customer)throw new Error('Kunden kan være opprettet, men kunne ikke bekreftes. Kontroller Fiken.');
        uncertain=false;
      }
      if(!Number.isSafeInteger(customer.contactId)||customer.contactId<=0)throw new Error('Fiken-kunden har ugyldig identifikator.');
      const invoice={type:'invoice',uuid:bookingId,customerId:customer.contactId,daysUntilDueDate:14,currency:'NOK',roundingType:'round_whole',ourReference:`booking-${bookingId}`,invoiceText:`TESTFORETAK – Opphold ${booking.start_date} til ${booking.end_date}. MVA er beregnet per fakturalinje.`,lines:invoiceLines(quote)};
      await api(draft?`${prefix}/invoices/drafts/${draft.draftId}`:`${prefix}/invoices/drafts`,draft?'PUT':'POST',invoice);uncertain=true;
      drafts=await apiList(`${prefix}/invoices/drafts?uuid=${bookingId}`);
      draft=drafts.find(item=>item.uuid===bookingId);
      if(!draft||Number(draft.gross)!==quote.total){
        try { log({event:'fiken-booking-verification-error',requestId,operation:'verify-draft',reason:draft?'gross-mismatch':'draft-not-found'}); } catch {}
        throw new Error('Utkastet må kontrolleres i Fiken; totalbeløpet ble ikke bekreftet.');
      }
      await saveState({state:'ready',customer_id:customer.contactId,draft_id:draft.draftId});uncertain=false;
      return json({success:true,company:company.name,draftId:draft.draftId,customerId:customer.contactId,totalOre:quote.total,email:booking.email,sent:false});
    } catch(error){
      if(state){try{await saveState({state:uncertain||['uncertain','processing'].includes(previousState)?'uncertain':'error'});}catch{}}
      return json({error:error.message||'Fiken-utkastet kunne ikke oppdateres.'},502);
    } finally {
      if(locked){try{await db(`fiken_test_lock?id=eq.1&request_id=eq.${requestId}`,'PATCH',{request_id:null,locked_at:null});}catch{}}
    }
  };
}
if(typeof Deno!=='undefined')serveWithCloudflareOrigin(makeHandler({env:name=>Deno.env.get(name)}));

