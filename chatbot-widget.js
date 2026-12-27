(() => {
  if (document.getElementById("skallstuggu-chat-host")) return;

  const host = document.createElement("div");
  host.id = "skallstuggu-chat-host";
  document.body.append(host);
  const root = host.attachShadow({ mode: "open" });

  root.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; }
      .launcher {
        position: fixed; right: 22px; bottom: 22px; z-index: 2147483000;
        border: 0; border-radius: 999px; padding: 14px 20px;
        background: #8b4a2b; color: #fff; box-shadow: 0 5px 22px #0003;
        font: 600 16px/1.2 Arial, sans-serif; cursor: pointer;
      }
      .launcher:focus-visible, button:focus-visible, input:focus-visible {
        outline: 3px solid #d9972b; outline-offset: 3px;
      }
      .panel {
        position: fixed; right: 22px; bottom: 84px; z-index: 2147483000;
        width: min(380px, calc(100vw - 28px)); height: min(520px, calc(100dvh - 120px));
        display: flex; flex-direction: column; overflow: hidden;
        border: 1px solid #e4d4c5; border-radius: 16px; background: #fffdf9;
        box-shadow: 0 12px 40px #0003; color: #29231f; font: 15px/1.45 Arial, sans-serif;
      }
      .panel[hidden] { display: none; }
      header { display:flex; align-items:center; justify-content:space-between; padding:15px 17px; background:#8b4a2b; color:white; }
      header strong { font-size:17px; }
      .close { border:0; background:transparent; color:white; font-size:24px; cursor:pointer; padding:0 4px; }
      .notice { margin:0; padding:9px 15px; background:#f8f1e3; font-size:12px; color:#57493e; }
      .messages { flex:1; overflow:auto; padding:14px; display:flex; flex-direction:column; gap:10px; }
      .bubble { max-width:88%; white-space:pre-wrap; overflow-wrap:anywhere; padding:10px 12px; border-radius:13px; }
      .bot { align-self:flex-start; background:#f2ebe4; }
      .bot a { color:#6d3519; font-weight:600; text-decoration:underline; text-underline-offset:3px; }
      .sources { margin-top:8px; display:flex; flex-direction:column; gap:5px; font-size:13px; }
      .user { align-self:flex-end; background:#8b4a2b; color:white; }
      form { display:flex; gap:8px; padding:12px; border-top:1px solid #e8ded5; }
      input { min-width:0; flex:1; border:1px solid #cdbdaf; border-radius:9px; padding:11px; font:inherit; }
      form button { border:0; border-radius:9px; padding:0 15px; background:#8b4a2b; color:white; font:600 14px Arial,sans-serif; cursor:pointer; }
      form button:disabled { opacity:.6; cursor:wait; }
      .status { min-height:18px; padding:0 13px 8px; font-size:12px; color:#62564c; }
      @media (max-width:480px) {
        .launcher { right:14px; bottom:14px; }
        .panel { right:10px; bottom:76px; height:min(520px, calc(100dvh - 100px)); width:calc(100vw - 20px); }
      }
    </style>
    <button class="launcher" type="button" aria-haspopup="dialog" aria-expanded="false">Spør Skallstuggus AI-bot</button>
    <section class="panel" role="dialog" aria-label="Spør Skallstuggus AI-bot" hidden>
      <header><strong>Spør Skallstuggus AI-bot</strong><button class="close" type="button" aria-label="Lukk chat">×</button></header>
      <p class="notice">Dette er en AI-assistent, ikke en ansatt. Svarene bygger på offentlig informasjon. AI kan ta feil og kan ikke opprette eller bekrefte bestillinger.</p>
      <div class="messages" aria-live="polite">
        <div class="bubble bot">Hei! Jeg er Skallstuggus AI-assistent. Spør om Skallstuggu, priser eller ledige datoer.</div>
      </div>
      <div class="status" aria-live="polite"></div>
      <form><input name="message" maxlength="1000" autocomplete="off" placeholder="Skriv et spørsmål…" aria-label="Skriv et spørsmål" required><button type="submit">Send</button></form>
    </section>
  `;

  const launcher = root.querySelector(".launcher");
  const panel = root.querySelector(".panel");
  const close = root.querySelector(".close");
  const form = root.querySelector("form");
  const input = root.querySelector("input");
  const submit = root.querySelector('form button');
  const messagesEl = root.querySelector(".messages");
  const status = root.querySelector(".status");
  const conversation = [];
  const unavailable = "Chatten er midlertidig utilgjengelig. Prøv igjen om litt, eller kontakt Skallstuggu på telefon 906 88 873 / skallstuggupost@gmail.com. Du kan fortsatt bruke bookingsiden.";

  function toggle(open) {
    panel.hidden = !open;
    launcher.setAttribute("aria-expanded", String(open));
    if (open) input.focus();
    else launcher.focus();
  }
  const PAGE_LABELS = {
    "/":"Forsiden","/index.html":"Forsiden","/booking.html":"Se ledige datoer og booking",
    "/lokaler.html":"Lokaler og priser","/servering.html":"Meny og servering","/firmasamlinger.html":"Kurs og firmasamlinger",
    "/om.html":"Om Skallstuggu","/turopplevelser.html":"Turer og opplevelser","/kontakt.html":"Kontakt og kart",
    "/dokumenter/Leiebetingelser_Skallstuggu.pdf":"Leiebetingelser (PDF)","/dokumenter/Personvern_Skallstuggu.pdf":"Personvern (PDF)"
  };
  function safeLink(raw) {
    try {
      const url=new URL(raw);
      if (url.protocol!=="https:" || url.username || url.password || url.port || url.search || url.hash) return null;
      if (["skallstuggu-test.no","skallstuggu.no","www.skallstuggu.no"].includes(url.hostname) && PAGE_LABELS[url.pathname])
        return {url:url.href,label:PAGE_LABELS[url.pathname],key:url.pathname};
      if(url.hostname==="www.facebook.com" && /^\/Skallstuggu\/?$/i.test(url.pathname))
        return {url:url.href,label:"Skallstuggu på Facebook",key:"facebook"};
    }catch{}
    return null;
  }
  function addMessage(role, text, links=[]) {
    const bubble = document.createElement("div");
    bubble.className = "bubble " + (role === "user" ? "user" : "bot");
    const plain=role==="user"?text:"AI-assistent: "+text;
    const pattern=/\[[^\]\n]+\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()\]]+)/gi;
    const seen=new Set();
    const appendText=t=>{if(t){const span=document.createElement("span");span.textContent=t;bubble.append(span);}};
    const appendLink=(link,target=bubble)=>{const anchor=document.createElement("a");anchor.href=link.url;anchor.textContent=link.label;anchor.target="_blank";anchor.rel="noopener noreferrer";target.append(anchor);seen.add(link.key);};
    if(role==="user"||!pattern.test(plain))bubble.textContent=plain;
    else{
      pattern.lastIndex=0;let offset=0;
      for(const match of plain.matchAll(pattern)){
        appendText(plain.slice(offset,match.index));
        const raw=match[1]||match[2],clean=raw.replace(/[.,;!?]+$/,"");
        const link=safeLink(clean);
        if(link)appendLink(link);else appendText("Lenke ikke tilgjengelig");
        appendText(raw.slice(clean.length));offset=match.index+match[0].length;
      }
      appendText(plain.slice(offset));
    }
    if(role!=="user"&&Array.isArray(links)){
      const box=document.createElement("div");box.className="sources";
      for(const item of links.slice(0,3)){const link=safeLink(item?.url);if(link&&!seen.has(link.key))appendLink(link,box);}
      if(box.children.length) {const label=document.createElement("span");label.textContent="Relevante nettsider:";bubble.append(label);bubble.append(box);}
    }
    messagesEl.append(bubble);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return bubble;
  }

  launcher.addEventListener("click", () => toggle(panel.hidden));
  close.addEventListener("click", () => toggle(false));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || submit.disabled) return;
    conversation.push({ role: "user", content: text });
    const pendingBubble = addMessage("user", text);
    input.value = "";
    submit.disabled = true;
    status.textContent = "Søker på nettsiden og skriver svar…";
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: conversation.slice(-8) }),
        signal: AbortSignal.timeout(30000),
      });
      // Cloudflare can return HTML or plain text on a gateway error.
      // Avoid exposing parser errors or arbitrary upstream error bodies to guests.
      const data = await response.json().catch(() => null);
      if (!response.ok || typeof data?.answer !== "string" || !data.answer.trim()) {
        const message = response.status === 429 ? "Vent litt før du prøver igjen." : unavailable;
        throw new Error(message);
      }
      conversation.push({ role: "assistant", content: data.answer });
      addMessage("assistant", data.answer, data.links);
      status.textContent = "";
    } catch (error) {
      // A failed request is not part of the conversation; allow safe retries.
      conversation.pop();
      pendingBubble.remove();
      if (!input.value.trim()) input.value = text;
      status.textContent = error instanceof Error && error.message === "Vent litt før du prøver igjen."
        ? error.message : unavailable;
    } finally {
      submit.disabled = false;
      input.focus();
    }
  });
})();