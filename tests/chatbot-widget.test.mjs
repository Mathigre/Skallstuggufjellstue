import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const script = readFileSync(new URL('../chatbot-widget.js', import.meta.url), 'utf8');
function createWidget(responseFactory) {
  const requests = [];
  const elements = new Map();
  const node = () => ({
    children: [], handlers: {}, value: '', disabled: false, textContent: '',
    addEventListener(name, handler) { this.handlers[name] = handler; },
    setAttribute() {}, focus() {},
    append(child) { this.children.push(child); child.parent = this; },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
  });
  const root = { querySelector(selector) { if (!elements.has(selector)) elements.set(selector, node()); return elements.get(selector); } };
  const document = { body: node(), getElementById() { return null; }, createElement() { return { ...node(), attachShadow() { return root; } }; } };
  const fetch = async (url, options) => {
    requests.push({url,body:JSON.parse(options.body)});
    return responseFactory(requests.length);
  };
  vm.runInNewContext(script, {document, fetch, AbortSignal, Error, URL});
  async function send(text) {
    root.querySelector('input').value = text;
    await root.querySelector('form').handlers.submit({preventDefault(){}});
  }
  return {send,root,requests};
}

test('actual widget shows friendly fallback on gateway HTML, restores question, retries cleanly', async () => {
  const {send,root,requests} = createWidget(n => n === 1
    ? new Response('<html><h1>Bad Gateway</h1></html>',{status:502,headers:{'Content-Type':'text/html'}})
    : Response.json({answer:'Hytta ligger på Frolfjellet.'}));
  await send('Hvor ligger hytta?');
  assert.match(root.querySelector('.status').textContent,/midlertidig utilgjengelig/);
  assert.match(root.querySelector('.status').textContent,/906 88 873/);
  assert.doesNotMatch(root.querySelector('.status').textContent,/SyntaxError|Unexpected token|Bad Gateway/);
  assert.equal(root.querySelector('input').value,'Hvor ligger hytta?');
  assert.equal(root.querySelector('form button').disabled,false);
  assert.equal(root.querySelector('.messages').children.length,0);
  await send(root.querySelector('input').value);
  assert.equal(root.querySelector('.status').textContent,'');
  assert.equal(root.querySelector('.messages').children.length,2);
  assert.deepEqual(requests.map(r=>r.body.messages), [
    [{role:'user',content:'Hvor ligger hytta?'}],
    [{role:'user',content:'Hvor ligger hytta?'}],
  ]);
  assert.equal(requests[0].url,'/api/chat');
  assert.equal('knowledge' in requests[0].body,false);
});

test('actual widget handles rate limit and network failures without technical details',async()=>{
  const {send,root}=createWidget(n=>{
    if(n===1)return Response.json({error:'technical internal message'},{status:429});
    throw Error('internal network error');
  });
  await send('Hei');
  assert.equal(root.querySelector('.status').textContent,'Vent litt før du prøver igjen.');
  await send('Hei igjen');
  assert.match(root.querySelector('.status').textContent,/midlertidig utilgjengelig/);
  assert.doesNotMatch(root.querySelector('.status').textContent,/internal network error/);
  assert.equal(root.querySelector('form button').disabled,false);
});

test('AI identity is visible before any interaction and on every bot reply',async()=>{
  assert.match(script,/Dette er en AI-assistent, ikke en ansatt/);
  assert.match(script,/Hei! Jeg er Skallstuggus AI-assistent/);
  const {send,root}=createWidget(()=>Response.json({answer:'Hytta ligger på Frolfjellet.'}));
  await send('Hvor ligger hytta?');
  assert.equal(root.querySelector('.messages').children[0].textContent,'Hvor ligger hytta?');
  assert.equal(root.querySelector('.messages').children[1].textContent,'AI-assistent: Hytta ligger på Frolfjellet.');
});

test('bot renders named approved links as safe clickable anchors, not raw URLs',async()=>{
  const {send,root}=createWidget(()=>Response.json({answer:'Bestill her: https://skallstuggu-test.no/booking.html. [Svindel](https://evil.example/booking.html)',links:[{url:'https://skallstuggu-test.no/kontakt.html'},{url:'https://evil.example/'}]}));
  await send('booking');
  const bubble=root.querySelector('.messages').children[1];
  const all=bubble.children.flatMap(n=>[n,...n.children]);
  const anchors=all.filter(n=>n.href);
  assert.equal(anchors.length,2);
  assert.equal(anchors[0].href,'https://skallstuggu-test.no/booking.html');
  assert.equal(anchors[0].textContent,'Se ledige datoer og booking');
  assert.equal(anchors[1].textContent,'Kontakt og kart');
  assert.ok(all.every(n=>!n.textContent.includes('evil.example')));
});
