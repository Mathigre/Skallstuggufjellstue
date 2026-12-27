import { CHAT_MODEL } from './chat.js';
import { verifyAdmin } from './admin-assistant.js';
import { INTENTS, SAFE_WORDS } from '../../admin/mail-assistant-core.mjs';
const origins=new Set(['https://skallstuggu-test.no','https://skallstuggu.no','https://www.skallstuggu.no','https://skallstuggufjellstue.pages.dev']);
const allowed=new Set(SAFE_WORDS),intents=new Set(INTENTS);
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Vary':'Authorization'}});
// AI receives only predefined generic vocabulary selected from the user's
// question. No Gmail data, names, email addresses, message text or subject.
export async function interpretMailIntent(tokens,candidates,env){
 const fallback=candidates[0];
 if(typeof env?.AI?.run!=='function'||candidates.length===1)return {intent:fallback,ai:false};
 let timer;
 try{
  const output=await Promise.race([env.AI.run(CHAT_MODEL,{messages:[{role:'system',content:'Tolk en norsk, generell søkeforespørsel for en e-postinnboks. Returner kun én tillatt kategori, ingen andre ord. Ikke anta at du kjenner e-postene. important=viktige/oppfølging, unanswered=ubesvarte, unread=uleste, booking=bookingforespørsler, changes=avbestilling/endring, finance=faktura/betaling, practical=praktiske spørsmål, review=må vurderes, newsletter=reklame, answered=besvarte, all=alle.'},{role:'user',content:'Søkeord: '+tokens.join(' ')+'. Tillatte kategorier: '+candidates.join(', ')}],max_tokens:24,temperature:0,chat_template_kwargs:{enable_thinking:false}}),new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('timeout')),5000))]);
  const value=String(output?.choices?.[0]?.message?.content??output?.response??'').trim().toLowerCase();
  if(candidates.includes(value))return {intent:value,ai:true};
 }catch{}finally{clearTimeout(timer);}
 return {intent:fallback,ai:false};
}
export async function onRequestPost({request,env}){
 const origin=request.headers.get('Origin'),token=request.headers.get('Authorization')||'';
 if(!origins.has(origin)||new URL(request.url).origin!==origin)return json({error:'Forespørselen ble avvist.'},403);
 if(!/^Bearer [^\s]{10,4096}$/.test(token))return json({error:'Logg inn som administrator.'},401);
 try{if(!await verifyAdmin(token))return json({error:'Administratortilgang kreves.'},403);}catch{return json({error:'Logg inn på nytt som administrator.'},401);}
 let body;try{if(Number(request.headers.get('Content-Length')||0)>1500)return json({error:'For stort søk.'},413);const raw=await request.text();if(raw.length>1500)return json({error:'For stort søk.'},413);body=JSON.parse(raw);}catch{return json({error:'Ugyldig søk.'},400);}
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['tokens','candidates'].includes(k))||!Array.isArray(body.tokens)||body.tokens.length<1||body.tokens.length>24||body.tokens.some(x=>!allowed.has(x))||!Array.isArray(body.candidates)||body.candidates.length<1||body.candidates.length>INTENTS.length||body.candidates.some(x=>!intents.has(x)))return json({error:'Bare generelle søkekategorier kan tolkes av AI.'},400);
 return json(await interpretMailIntent(body.tokens,body.candidates,env));
}
