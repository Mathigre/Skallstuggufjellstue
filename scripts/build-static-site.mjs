import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'dist');
const excluded = new Set([
  '.git', '.github', '.vscode', 'node_modules', 'dist', 'database', 'docs',
  'dokumenter', 'supabase', 'functions', 'tests', 'test-fixtures', 'work', 'outputs', 'scribe-prototype',
  'scripts', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
  'old-engine.mjs', 'ocr-test.html', 'preview-server.mjs', 'make-fixtures.cjs',
  'chatbot-knowledge.md',
]);

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const entry of await readdir(root, { withFileTypes: true })) {
  if (excluded.has(entry.name) || entry.name.startsWith('.')) continue;
  if (entry.name === 'admin') {
    await cp(path.join(root, entry.name), path.join(output, entry.name), {
      recursive: true,
      filter: (source) => {
        const relative = path.relative(root, source).split(path.sep);
        return !relative.includes('scribe-scanner') && !relative.includes('node_modules') && relative.join('/') !== 'admin/kvitteringer.html';
      },
    });
    continue;
  }
  await cp(path.join(root, entry.name), path.join(output, entry.name), { recursive: true });
}

// Publish the two visitor documents without including their editable source files.
await mkdir(path.join(output, 'dokumenter'), { recursive: true });
for (const name of ['Leiebetingelser_Skallstuggu.pdf', 'Personvern_Skallstuggu.pdf']) {
  const source = path.join(root, 'dokumenter', name);
  const bytes = await readFile(source);
  if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error(`Invalid public PDF: ${name}`);
  await cp(source, path.join(output, 'dokumenter', name));
}

async function addChatWidget(directory, relative = "") {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    const rel = path.posix.join(relative, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'admin') await addChatWidget(file, rel);
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith('.html') || entry.name === 'admin.html') continue;
    const html = await readFile(file, 'utf8');
    if (html.includes('/chatbot-widget.js') || !html.includes('</body>')) continue;
    await writeFile(file, html.replace('</body>', '  <script src="/chatbot-widget.js?v=assistant20261227" defer></script>\n</body>'));
  }
}

await addChatWidget(output);

// Give public pages a consistent Skallstuggu icon when saved to a phone's home screen.
async function addPublicAppIcons(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === 'admin' || entry.name.startsWith('.')) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) { await addPublicAppIcons(file); continue; }
    if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
    let html = await readFile(file, 'utf8');
    if (!/<\/head>/i.test(html)) continue;
    html = html
      .replace(/<link\b[^>]*rel=["'](?:apple-touch-icon|manifest)["'][^>]*>/gi, '')
      .replace(/<meta\b[^>]*name=["']apple-mobile-web-app-(?:capable|title)["'][^>]*>/gi, '');
    const tags = '<link rel="manifest" href="/manifest.json">' +
      '<link rel="apple-touch-icon" sizes="180x180" href="/images/app-icons/skallstuggu-180.png">' +
      '<meta name="apple-mobile-web-app-capable" content="yes">' +
      '<meta name="apple-mobile-web-app-title" content="Skallstuggu">' +
      '<meta name="theme-color" content="#8B4A2B">';
    await writeFile(file, html.replace(/<\/head>/i, tags + '</head>'));
  }
}
await addPublicAppIcons(output);

// Build a text index from public pages plus the separately maintained chatbot knowledge source.
// The markdown file is not copied as a standalone website page. Each heading becomes its own
// retrieval document so the Worker can select the most relevant material for a visitor question.
const visitorPages = ['index.html','booking.html','firmasamlinger.html','kontakt.html','lokaler.html','om.html','servering.html','turopplevelser.html'];
const decode = text => text.replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'");
function chunks(title, route, text) {
  const result=[]; let group=[];
  const flush=()=>{if(group.length){result.push({title,path:route,text:group.join('\n')});group=[];}};
  for(const line of text.split('\n').map(line=>line.replace(/\s+/g,' ').trim()).filter(Boolean)) {
    for(let n=0;n<line.length;n+=1800){const part=line.slice(n,n+1800);if(group.join('\n').length+part.length>2400)flush();group.push(part);}
  }
  flush(); return result;
}
const publicPages=[];
for(const rel of visitorPages){
  const html=await readFile(path.join(output,rel),'utf8');
  const title=decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||rel).trim());
  const main=html.replace(/<!--[\s\S]*?-->/g,' ').replace(/<(script|style|noscript|svg|nav|footer|head|header)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
  const text=decode(main.replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi,'\n@@HEADING@@$1\n')
    .replace(/<br\s*\/?\s*>|<\/(p|div|section|article|li|tr|aside)>/gi,'\n').replace(/<\/(td|th)>/gi,' | ')
    .replace(/<[^>]+>/g,' '));
  let heading=title, lines=[];
  const flush=()=>{publicPages.push(...chunks(heading,'/'+rel,lines.join('\n')));lines=[];};
  for(const line of text.split('\n')){if(line.includes('@@HEADING@@')){flush();heading=(title+' – '+line.replace('@@HEADING@@','').trim()).slice(0,200);}else lines.push(line);}
  flush();
}
// Only use PDF text snapshots if they correspond to the actual published PDF.
const {createHash}=await import('node:crypto');
const documents=JSON.parse(await readFile(path.join(root,'scripts','chatbot-public-docs.json'),'utf8'));
for(const doc of documents){
  const bytes=await readFile(path.join(output,'dokumenter',doc.name));
  if(createHash('sha256').update(bytes).digest('hex')!==doc.sha256){console.warn('Skipping outdated chatbot PDF text:',doc.name);continue;}
  for(const [i,text] of doc.pages.entries())publicPages.push(...chunks(doc.title+' – side '+(i+1),'/dokumenter/'+doc.name,text));
}
const knowledgeSource = await readFile(path.join(root, 'chatbot-knowledge.md'), 'utf8');
for (const section of knowledgeSource.split(/^##\s+/m).slice(1)) {
  const [headingLine, ...bodyLines] = section.split('\n');
  const heading = (headingLine || '').trim();
  const text = bodyLines.join('\n').trim();
  if (!heading || text.length < 40 || heading === 'Kilder og vedlikehold' || heading === 'Praktisk sikkerhet for boten') continue;
  const slug = heading.toLowerCase().replace(/[^a-z0-9æøå]+/g, '-').replace(/^-|-$/g, '');
  publicPages.push(...chunks('Skallstuggu kunnskapsbase: ' + heading, '/kunnskapskilde/' + slug, text));
}
await writeFile(path.join(output, 'chatbot-knowledge.json'), JSON.stringify(publicPages), 'utf8');

// Home-screen icons use PNG for iOS and Android compatibility.
const homeIcons = JSON.parse(await readFile(path.join(root, 'scripts', 'home-screen-icons.json'), 'utf8'));
await mkdir(path.join(output, 'images', 'app-icons'), { recursive: true });
for (const size of [180, 192, 512]) {
  const bytes = Buffer.from(homeIcons[String(size)], 'base64');
  if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
      bytes.readUInt32BE(16) !== size || bytes.readUInt32BE(20) !== size) {
    throw new Error('Invalid home-screen icon: ' + size);
  }
  await writeFile(path.join(output, 'images', 'app-icons', 'skallstuggu-' + size + '.png'), bytes);
}
const adminDirectory = path.join(output, 'admin');
for (const entry of await readdir(adminDirectory, { withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
  const file = path.join(adminDirectory, entry.name);
  let html = await readFile(file, 'utf8');
  html = html.replace(/<link\b[^>]*rel=["'](?:apple-touch-icon|manifest)["'][^>]*>/gi, '')
    .replace(/<meta\b[^>]*name=["']apple-mobile-web-app-(?:capable|title)["'][^>]*>/gi, '');
  const tags = '<link rel="manifest" href="/admin/manifest.json?v=logo2">' +
    '<link rel="apple-touch-icon" sizes="180x180" href="/images/app-icons/skallstuggu-180.png?v=logo2">' +
    '<meta name="apple-mobile-web-app-capable" content="yes">' +
    '<meta name="apple-mobile-web-app-title" content="Skallstuggu">';
  await writeFile(file, html.replace(/<\/head>/i, tags + '</head>'));
}
