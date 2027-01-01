const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const { Marked } = require('marked');

const root = __dirname;
const contentDir = path.join(root, 'content');
const layoutDir = path.join(root, 'layout');
const readingDir = path.join(root, 'reading');
const distDir = path.join(root, 'dist');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WORDS_PER_MINUTE = 230;
const LEMNISCATE = `<svg viewBox="0 0 130 100" fill="none" aria-hidden="true"><path d="M 101,50 C 101,64 80,64 65,50 C 50,36 29,36 29,50 C 29,64 50,64 65,50 C 80,36 101,36 101,50 Z" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const DOME_STARS = [
  ['28%', '22%', '0s', '7s'], ['62%', '18%', '2.1s', '9s'], ['45%', '31%', '4.2s', '11s'], ['72%', '38%', '1.3s', '8s'],
  ['22%', '46%', '3.5s', '10s'], ['53%', '14%', '5.4s', '7.5s'], ['36%', '55%', '0.8s', '9.5s'], ['66%', '56%', '2.9s', '8.5s']
].map(([l, t, d, dur]) => `<span class="star" style="left:${l};top:${t};animation-delay:${d};animation-duration:${dur}"></span>`).join('');

/* ---------- Helpers ---------- */
const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const stripTags = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const slugify = text => text.toLowerCase().replace(/&[a-z]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const host = url => new URL(url).host;
const fill = (tpl, vars) => tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => (k in vars ? vars[k] : ''));
const byDate = (a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug);
const byOrder = (a, b) => a.order - b.order || byDate(a, b);

const formatDate = iso => { const [y, m, d] = iso.split('-'); return d ? `${MONTHS[m - 1]} ${Number(d)}, ${y}` : `${MONTHS[m - 1]} ${y}`; };
const formatShortDate = iso => { const [, m, d] = iso.split('-'); return d ? `${MONTHS[m - 1]} ${Number(d)}` : MONTHS[m - 1]; };
const formatMonth = iso => { const [y, m] = iso.split('-'); return `${MONTHS[m - 1]} ${y}`; };
const isoTimestamp = iso => `${iso.split('-').length === 2 ? `${iso}-01` : iso}T00:00:00Z`;

const readingMinutes = html => {
  const words = stripTags(html.replace(/<span class="tip"[^>]*>[\s\S]*?<\/span>/g, '')).split(' ').filter(Boolean).length;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
};

function isValidDate(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : 1];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const check = new Date(Date.UTC(y, mo - 1, d));
  return check.getUTCFullYear() === y && check.getUTCMonth() === mo - 1 && check.getUTCDate() === d;
}

function imageDimensions(file) {
  if (!fs.existsSync(file)) return null;
  const buf = fs.readFileSync(file);
  if (buf.length < 24) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (buf.toString('ascii', 0, 3) === 'GIF') return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) { const bits = buf.readUInt32LE(21); return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }; }
    if (chunk === 'VP8X' && buf.length >= 30) return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length && buf[i] === 0xff) {
      while (i < buf.length && buf[i] === 0xff) i += 1;
      const marker = buf[i++];
      if (marker === 0xd9 || marker === 0xda) break;
      if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) continue;
      if (i + 2 > buf.length) break;
      const len = buf.readUInt16BE(i);
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
        return i + 7 <= buf.length ? { width: buf.readUInt16BE(i + 5), height: buf.readUInt16BE(i + 3) } : null;
      }
      i += len;
    }
  }
  return null;
}

function minifyCss(source) {
  const strings = [];
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(["'])(?:\\.|(?!\1)[^\\])*\1/g, m => { strings.push(m); return `__STR_${strings.length - 1}__`; })
    .replace(/\s+/g, ' ').replace(/\s*([{};,])\s*/g, '$1').replace(/;}/g, '}').trim()
    .replace(/__STR_(\d+)__/g, (_, i) => strings[Number(i)]);
}

function addHeadingIds(html) {
  const headings = [];
  const used = new Set();
  const decode = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const result = html.replace(/<h2>([\s\S]*?)<\/h2>/g, (_, inner) => {
    const text = decode(stripTags(inner));
    let id = slugify(text) || 'section';
    while (used.has(id)) id += '-';
    used.add(id);
    headings.push({ id, text });
    return `<h2 id="${id}">${inner}</h2>`;
  });
  return { html: result, headings };
}

function parseFile(source) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const data = {};
  let body = source;
  if (match) {
    const unquote = s => (/^".*"$/.test(s) ? (() => { try { return JSON.parse(s); } catch { return s.slice(1, -1); } })() : s.replace(/^'(.*)'$/, '$1'));
    const parseVal = s => (s === 'true' ? true : s === 'false' ? false : s.startsWith('[') ? s.slice(1, -1).split(',').map(x => unquote(x.trim())).filter(Boolean) : unquote(s));
    for (const line of match[1].split(/\r?\n/)) {
      if (/^\s*#/.test(line)) continue;
      const colon = line.indexOf(':');
      if (colon > 0) data[line.slice(0, colon).trim()] = parseVal(line.slice(colon + 1).trim());
    }
    body = match[2];
  }
  if (!data.title) {
    const h1 = body.match(/^\s*#\s+(.+?)\r?\n([\s\S]*)$/);
    if (h1) {
      data.title = h1[1].trim();
      body = h1[2].replace(/^\r?\n/, '');
    }
  }
  return { data, body };
}

function parseNowLog(body) {
  const introLines = [], entries = [];
  let current = null;
  for (const line of body.split(/\r?\n/)) {
    const match = line.match(/^##\s+(\d{4}-\d{2}(?:-\d{2})?)\s*$/);
    if (match) {
      if (current) entries.push({ date: current.date, slug: current.date, body: current.lines.join('\n').trim() });
      current = { date: match[1], lines: [] };
    } else if (current) current.lines.push(line);
    else introLines.push(line);
  }
  if (current) entries.push({ date: current.date, slug: current.date, body: current.lines.join('\n').trim() });
  return { intro: introLines.join('\n').trim(), entries };
}

function loadHeroSvg(artKey) {
  const safe = String(artKey || '').replace(/[^a-z0-9_-]/gi, '');
  if (!safe) return '';
  const file = path.join(contentDir, 'img', 'heroes', `${safe}.svg`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
}

function parseHeroes(body) {
  const introLines = [], entries = [];
  let current = null, inMeta = false;
  const finish = () => {
    if (!current) return;
    entries.push({
      name: current.name,
      slug: slugify(current.name),
      meta: current.meta,
      body: current.lines.join('\n').trim()
    });
  };
  for (const line of body.split(/\r?\n/)) {
    const match = line.match(/^##\s+(.+?)\s*$/);
    if (match) {
      finish();
      current = { name: match[1].trim(), meta: {}, lines: [] };
      inMeta = true;
    } else if (current) {
      if (inMeta) {
        const kv = line.match(/^(art|bg|ink|accent|dates|role|image|quote|caption):\s*(.+)$/i);
        if (kv) { current.meta[kv[1].toLowerCase()] = kv[2].trim(); continue; }
        if (!line.trim()) { inMeta = false; continue; }
        inMeta = false;
      }
      current.lines.push(line);
    } else {
      introLines.push(line);
    }
  }
  finish();
  return { intro: introLines.join('\n').trim(), entries };
}

const readFile = file => (fs.existsSync(file) ? parseFile(fs.readFileSync(file, 'utf8')) : { data: {}, body: '' });
const readLayout = name => fs.readFileSync(path.join(layoutDir, name), 'utf8');
const writeFile = (file, content) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); };

function readFolder(dir, exclude = []) {
  if (!fs.existsSync(dir)) return [];
  const skip = new Set(['index.md', ...exclude]);
  return fs.readdirSync(dir)
    .filter(name => name.endsWith('.md') && !name.startsWith('_') && !skip.has(name))
    .sort()
    .map(name => ({ slug: name.replace(/\.md$/, ''), file: path.join(dir, name), ...readFile(path.join(dir, name)) }));
}

/* ---------- Site Build ---------- */
function build() {
  const site = JSON.parse(fs.readFileSync(path.join(contentDir, 'site.json'), 'utf8'));
  const css = minifyCss(readLayout('style.css'));
  const homeTpl = readLayout('home.html');
  const archiveTpl = readLayout('archive.html');
  const subpageTpl = readLayout('subpage.html');
  const wikiTpl = fs.existsSync(path.join(layoutDir, 'wiki.html')) ? readLayout('wiki.html') : '';

  let termCount = 0;
  const md = new Marked({
    gfm: true,
    renderer: {
      image({ href, title, text }) {
        const dims = href && href.startsWith('/img/') ? imageDimensions(path.join(contentDir, href.slice(1))) : null;
        return `<img ${[`src="${esc(href)}"`, `alt="${esc(text || '')}"`, title ? `title="${esc(title)}"` : '', dims ? `width="${dims.width}" height="${dims.height}"` : '', 'loading="lazy"', 'decoding="async"'].filter(Boolean).join(' ')}>`;
      },
      listitem(item) {
        if (!item.task) return false;
        const inlineTokens = [], blockTokens = [];
        for (const token of item.tokens) {
          if (token.type === 'checkbox') continue;
          (token.type === 'list' ? blockTokens : inlineTokens).push(token);
        }
        const label = this.parser.parse(inlineTokens, false).trim();
        const nested = blockTokens.length ? `\n${this.parser.parse(blockTokens, false)}` : '';
        return `<li class="task"><label><input${item.checked ? ' checked' : ''} disabled type="checkbox"> ${label}</label>${nested}</li>\n`;
      }
    },
    extensions: [{
      name: 'term',
      level: 'inline',
      start: src => src.indexOf('[['),
      tokenizer(src) {
        const m = src.match(/^\[\[([^|\]]+)\|([^\]]+)\]\]/);
        return m ? { type: 'term', raw: m[0], word: m[1].trim(), explanation: m[2].trim() } : undefined;
      },
      renderer(token) {
        const id = `term-${++termCount}`;
        return `<span class="term" tabindex="0" aria-describedby="${id}">${esc(token.word)}<span class="tip" id="${id}" role="tooltip">${esc(token.explanation)}</span></span>`;
      }
    }]
  });
  const render = markdown => md.parse(markdown);

  const themeScript = `function isDark(){const t=document.documentElement.dataset.theme;return t?t==='dark':matchMedia('(prefers-color-scheme: dark)').matches}
function syncPlates(){const d=isDark(),l=document.querySelector('.plate-light'),n=document.querySelector('.plate-dark');if(l&&n){l.setAttribute('aria-hidden',String(d));n.setAttribute('aria-hidden',String(!d))}}
function applyTheme(){let t=null;try{t=localStorage.getItem('theme')}catch{}if(t)document.documentElement.dataset.theme=t;else delete document.documentElement.dataset.theme;syncPlates()}
function toggleTheme(){const r=document.documentElement,d=isDark(),flip=()=>{r.classList.add('switching');r.dataset.theme=d?'light':'dark';try{localStorage.setItem('theme',r.dataset.theme)}catch{}syncPlates()};if(document.startViewTransition&&!matchMedia('(prefers-reduced-motion: reduce)').matches){const vt=document.startViewTransition(flip);vt.finished.finally(()=>r.classList.remove('switching'))}else{flip();requestAnimationFrame(()=>r.classList.remove('switching'))}}
applyTheme();document.documentElement.classList.add('js');
addEventListener('DOMContentLoaded',syncPlates);addEventListener('pageshow',applyTheme);document.addEventListener('prerenderingchange',applyTheme);
document.addEventListener('click',e=>{if(e.target.closest('.plate-toggle,.plate-caption,[data-dome-toggle]'))toggleTheme()});
document.addEventListener('keydown',e=>{const a=document.activeElement;if(e.key==='d'&&!e.repeat&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!a?.isContentEditable&&!/INPUT|TEXTAREA|SELECT/.test(a?.tagName||''))toggleTheme()});
addEventListener('DOMContentLoaded',()=>{const st=document.querySelector('.cenotaph-stage'),pw=document.querySelector('.plate-wrap');if(!st||!pw)return;let t=0;const cancel=()=>{if(t){clearTimeout(t);t=0}};const open=()=>{cancel();st.classList.add('orbit-open')};const close=()=>{if(!t)t=setTimeout(()=>{t=0;st.classList.remove('orbit-open')},220)};pw.addEventListener('pointerenter',e=>{if(e.pointerType!=='touch')open()});document.addEventListener('pointermove',e=>{if(e.pointerType==='touch'||!st.classList.contains('orbit-open'))return;const r=st.getBoundingClientRect(),p=48;const inside=e.clientX>=r.left-p&&e.clientX<=r.right+p&&e.clientY>=r.top-p&&e.clientY<=r.bottom+p;if(inside)cancel();else close()},{passive:true});document.addEventListener('pointerleave',close);st.addEventListener('focusin',open);st.addEventListener('focusout',e=>{if(!st.contains(e.relatedTarget))close()})});`;

  const tipScript = `let openTerm=null;
function hideTip(){if(openTerm)openTerm.classList.remove('show');openTerm=null}
function showTip(term){if(term===openTerm)return;hideTip();term.classList.add('show');openTerm=term;const tip=term.querySelector('.tip'),word=term.getClientRects()[0];if(!tip||!word)return;const gap=8,left=Math.min(Math.max(gap,word.left+word.width/2-tip.offsetWidth/2),innerWidth-tip.offsetWidth-gap),above=word.top-tip.offsetHeight-gap;tip.style.left=left+'px';tip.style.top=(above>=gap?above:word.bottom+gap)+'px'}
document.addEventListener('pointerover',e=>{if(e.pointerType==='touch')return;const t=e.target.closest('.term');if(t)showTip(t)});
document.addEventListener('pointerout',e=>{const t=e.target.closest('.term');if(t&&e.pointerType!=='touch'&&!t.contains(e.relatedTarget)&&document.activeElement!==t)hideTip()});
document.addEventListener('pointerdown',e=>{const t=e.target.closest('.term');if(t&&e.pointerType==='touch'){e.preventDefault();if(t===openTerm)hideTip();else showTip(t);return}if(openTerm&&!openTerm.contains(e.target))hideTip()});
document.addEventListener('focusin',e=>{const t=e.target.closest('.term');if(t)showTip(t)});
document.addEventListener('focusout',e=>{if(e.target.closest('.term'))hideTip()});
document.addEventListener('keydown',e=>{if(e.key==='Escape')hideTip()});
addEventListener('scroll',hideTip,{passive:true});addEventListener('resize',hideTip);`;

  const specRules = JSON.stringify({
    prerender: [{
      where: { and: [{ href_matches: '/*' }, { not: { href_matches: '/downloads/*' } }, { not: { href_matches: '/pdfs/*' } }, { not: { href_matches: '/feed.xml' } }, { not: { selector_matches: '[download]' } }] },
      eagerness: 'moderate'
    }]
  });

  const wikiScript = `addEventListener('DOMContentLoaded',()=>{const inp=document.getElementById('wiki-search'),box=document.getElementById('wiki-search-results'),tog=document.getElementById('wiki-rail-toggle'),body=document.getElementById('wiki-rail-body');if(tog&&body){tog.addEventListener('click',()=>{const open=body.classList.toggle('is-open');tog.setAttribute('aria-expanded',String(open));tog.textContent=open?'Index ▴':'Index ▾'})}if(!inp||!box)return;let idx=null,active=-1,hits=[];const load=async()=>{if(idx)return idx;try{idx=await fetch('/health/search.json').then(r=>r.json())}catch{idx=[]}return idx};const escH=s=>String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');const render=(list)=>{hits=list;active=list.length?0:-1;if(!inp.value.trim()){box.hidden=true;box.innerHTML='';return}box.hidden=false;if(!list.length){box.innerHTML='<div class="ws-empty">No matching entries</div>';return}box.innerHTML=list.slice(0,8).map((x,i)=>'<a class="ws-hit'+(i===0?' is-active':'')+'" href="'+x.path+'" role="option"><span class="ws-title">'+escH(x.title)+'</span><span class="ws-cat">'+escH(x.category)+'</span>'+(x.summary?'<span class="ws-sum">'+escH(x.summary)+'</span>':'')+'</a>').join('')};inp.addEventListener('focus',load);inp.addEventListener('input',async()=>{const q=inp.value.trim().toLowerCase();if(!q){render([]);return}const data=await load();const words=q.split(/\\s+/);const res=data.filter(x=>{const hay=[x.title,x.category,x.summary,x.protocol,...(x.aliases||[]),...(x.headings||[])].join(' ').toLowerCase();return words.every(w=>hay.includes(w))});res.sort((a,b)=>(b.title.toLowerCase().includes(q)?1:0)-(a.title.toLowerCase().includes(q)?1:0));render(res)});inp.addEventListener('keydown',e=>{if(e.key==='Escape'){inp.value='';render([]);inp.blur();return}if(!hits.length)return;if(e.key==='ArrowDown'){e.preventDefault();active=(active+1)%Math.min(hits.length,8)}else if(e.key==='ArrowUp'){e.preventDefault();active=(active-1+Math.min(hits.length,8))%Math.min(hits.length,8)}else if(e.key==='Enter'&&active>=0){e.preventDefault();location.href=hits[active].path;return}else return;box.querySelectorAll('.ws-hit').forEach((el,i)=>el.classList.toggle('is-active',i===active))});document.addEventListener('click',e=>{if(!e.target.closest('.wiki-search-wrap')){box.hidden=true}});document.addEventListener('keydown',e=>{const a=document.activeElement;if(e.key==='/'&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!a?.isContentEditable&&!/INPUT|TEXTAREA|SELECT/.test(a?.tagName||'')){e.preventDefault();inp.focus();inp.select()}})});`;

  const heroesScript = `addEventListener('DOMContentLoaded',()=>{const cards=[...document.querySelectorAll('.hero-card')];const stops=[...document.querySelectorAll('.hero-snap-stop')];if(!cards.length)return;const dots=[...document.querySelectorAll('.hero-rail a')];const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;let tops=[],cur=-1,raf=0;const measure=()=>{const deck=document.querySelector('.heroes-deck'),vh=innerHeight||900,isMobile=matchMedia('(max-width: 52rem)').matches;let y=deck?deck.offsetTop:0;tops=cards.map((c,i)=>{const t=y,h=c.offsetHeight;c.style.top=isMobile?'':Math.min(0,Math.round(vh-h))+'px';if(stops[i])stops[i].style.height=h+'px';y+=h;return t})};const sync=()=>{raf=0;const probe=scrollY+(innerHeight||900)*0.45;let idx=0;for(let i=0;i<tops.length;i++){if(probe>=tops[i])idx=i}if(idx===cur)return;cur=idx;const id=cards[idx]?.dataset.hero;if(id)dots.forEach(a=>a.classList.toggle('is-active',a.getAttribute('href')==='#'+id))};const onScroll=()=>{if(!raf)raf=requestAnimationFrame(sync)};const jumpTo=i=>{measure();const k=Math.max(0,Math.min(cards.length-1,i));window.scrollTo({top:tops[k],behavior:reduced?'auto':'smooth'});const id=cards[k]?.dataset.hero;if(id&&history.replaceState)history.replaceState(null,'','#'+id)};measure();sync();addEventListener('load',()=>{measure();sync()});addEventListener('scroll',onScroll,{passive:true});addEventListener('resize',()=>{measure();sync()});if(location.hash){const i=cards.findIndex(c=>'#'+c.dataset.hero===location.hash);if(i>0)requestAnimationFrame(()=>window.scrollTo({top:tops[i],behavior:'auto'}))}document.querySelectorAll('.heroes-index a[href^="#"],.hero-rail a[href^="#"]').forEach(a=>{a.addEventListener('click',e=>{const i=cards.findIndex(c=>'#'+c.dataset.hero===a.getAttribute('href'));if(i<0)return;e.preventDefault();jumpTo(i)})});document.addEventListener('keydown',e=>{const a=document.activeElement;if(a?.isContentEditable||/INPUT|TEXTAREA|SELECT/.test(a?.tagName||'')||e.metaKey||e.ctrlKey||e.altKey)return;if(e.key==='ArrowDown'||e.key==='j'){e.preventDefault();jumpTo((cur<0?0:cur)+1)}else if(e.key==='ArrowUp'||e.key==='k'){e.preventDefault();jumpTo((cur<0?0:cur)-1)}})});`;

  const minimalNavItems = [
    { label: 'Writing', path: '/writing/' },
    { label: 'Projects', path: '/projects/' },
    { label: 'Reading', path: '/reading/' }
  ];

  const shell = ({ title, description, path: urlPath, robots, here, landing, wiki, heroes, sidebar, ogType = 'website', canonical = true, body }) => {
    const hasTerms = body.includes('class="term"');
    const ogBlock = canonical ? `<link rel="canonical" href="${site.url}${urlPath}">
<meta property="og:site_name" content="${esc(site.author)}">
<meta property="og:type" content="${ogType}">
<meta property="og:title" content="${esc(title)}">
${description ? `<meta property="og:description" content="${esc(description)}">\n` : ''}<meta property="og:url" content="${site.url}${urlPath}">
<meta property="og:image" content="${site.url}/img/cenotaph-day.jpg">
<meta property="og:image:width" content="1120">
<meta property="og:image:height" content="625">
<meta name="twitter:card" content="summary_large_image">
` : '';
    const minNavHtml = minimalNavItems.map(item => `<a href="${item.path}"${item.path === here ? ' aria-current="page"' : ''}>${esc(item.label)}</a>`).join('\n      ');
    const inner = landing
      ? body
      : wiki
        ? fill(wikiTpl, { minNav: minNavHtml, sidebar: sidebar || '', body, email: esc(site.email) })
        : fill(subpageTpl, { minNav: minNavHtml, body, email: esc(site.email) });
    const bodyCls = landing
      ? ' class="is-home"'
      : heroes
        ? ' class="is-heroes"'
        : wiki
          ? ' class="is-wiki is-minimal"'
          : ' class="is-minimal"';
    const tickerTag = landing ? '<script defer src="/ticker.js"></script>\n' : '';
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">\n` : ''}${robots ? `<meta name="robots" content="${esc(robots)}">\n` : ''}${ogBlock}<meta name="color-scheme" content="light dark">
<script>
${themeScript}${hasTerms ? `\n${tipScript}` : ''}${wiki ? `\n${wikiScript}` : ''}${heroes ? `\n${heroesScript}` : ''}
</script>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/atom+xml" title="${esc(site.name)}" href="/feed.xml">
<style>${css}</style>
${tickerTag}<script type="speculationrules">${specRules}</script>
</head>
<body id="top"${bodyCls}>
${inner}
</body>
</html>
`;
  };

  const collections = [
    { dir: 'writing', title: 'Writing', index: '/writing/', url: slug => `/writing/${slug}.html`, showDate: true, sort: byDate },
    { dir: 'projects', title: 'Projects', index: '/projects/', url: slug => `/projects/${slug}.html`, sort: byOrder }
  ];

  const errors = [], output = new Map(), listed = [];
  const add = (urlPath, html, robots, unlisted) => {
    const file = urlPath.endsWith('/') ? `${urlPath.slice(1)}index.html` : urlPath.slice(1);
    if (output.has(file)) throw new Error(`two pages write ${file}`);
    output.set(file, html);
    if (!robots && !unlisted && urlPath !== '/404.html') listed.push(urlPath);
  };

  const loadCollection = col => {
    const introHtml = render(readFile(path.join(contentDir, col.dir, 'index.md')).body).trim();
    const docs = [];
    for (const src of readFolder(path.join(contentDir, col.dir))) {
      try {
        const date = src.data.date || '';
        if (!src.data.title) throw new Error('missing title');
        if ((col.showDate || date) && !isValidDate(date)) throw new Error(`invalid date "${date}"`);
        const { html, headings } = addHeadingIds(render(src.body));
        docs.push({
          slug: src.slug, title: src.data.title, date, description: src.data.description,
          tags: src.data.tags || [], robots: src.data.robots, unlisted: Boolean(src.data.unlisted),
          archived: Boolean(src.data.archived), url: src.data.url, download: src.data.download,
          order: src.data.order === undefined ? 999 : Number(src.data.order),
          path: col.url(src.slug), minutes: readingMinutes(html), headings, html
        });
      } catch (err) { errors.push(`${path.relative(root, src.file)}: ${err.message}`); }
    }
    docs.sort(col.sort);
    return { col, introHtml, introText: stripTags(introHtml) || undefined, docs };
  };

  const row = (doc, col) => {
    const when = col.showDate ? `<time datetime="${doc.date}">${formatMonth(doc.date)}</time>` : '';
    const side = col.showDate ? `<span class="size">${doc.minutes} min</span>` : doc.url ? `<a class="out" href="${esc(doc.url)}" target="_blank" rel="noopener">${esc(host(doc.url))}</a>` : doc.download ? `<span class="size">macOS app</span>` : '';
    return `<li>${when}<a class="title" href="${doc.path}">${esc(doc.title)}</a>${side}${doc.description ? `<p>${esc(doc.description)}</p>` : ''}</li>`;
  };
  const intro = html => (html ? `<div class="intro">\n${html}</div>\n` : '');
  const tagLinks = tags => tags.map(t => `<a href="/tags/#${slugify(t)}">${esc(t)}</a>`).join(', ');
  const branch = (label, p, children = [], style = '') => {
    const name = p ? `<a href="${esc(p)}">${esc(label)}</a>` : esc(label);
    return children.length
      ? `<li>${name} <span class="count">${children.length}</span>\n<ul${style ? ` class="${style}"` : ''}>\n${children.map(([l, cp]) => `<li><a href="${esc(cp)}">${esc(l)}</a></li>`).join('\n')}\n</ul></li>`
      : `<li>${name}</li>`;
  };

  const homeSrc = readFile(path.join(contentDir, 'index.md'));
  const pages = readFolder(contentDir, ['now.md', 'heroes.md']).reduce((acc, src) => {
    if (!src.data.title) { errors.push(`${path.relative(root, src.file)}: missing title`); return acc; }
    acc.push({ title: src.data.title, description: src.data.description, robots: src.data.robots, unlisted: Boolean(src.data.unlisted), archived: Boolean(src.data.archived), path: `/${src.slug}.html`, html: addHeadingIds(render(src.body)).html });
    return acc;
  }, []);

  const loaded = collections.map(loadCollection);
  const writingData = loaded.find(x => x.col.dir === 'writing');
  const projectsData = loaded.find(x => x.col.dir === 'projects');

  const nowParsed = readFile(path.join(contentDir, 'now.md'));
  const nowLog = parseNowLog(nowParsed.body);
  const nowDocs = nowLog.entries.filter(e => {
    if (isValidDate(e.date)) return true;
    errors.push(`content/now.md: invalid date heading "${e.date}"`);
    return false;
  }).map(e => ({ slug: e.slug, date: e.date, html: render(e.body) })).sort(byDate);
  const nowIntroHtml = nowLog.intro ? render(nowLog.intro).trim() : '';

  const writing = writingData.docs.filter(d => !d.unlisted && !d.archived);
  const projects = projectsData.docs.filter(d => !d.unlisted && !d.archived);
  const archivedWriting = writingData.docs.filter(d => !d.unlisted && d.archived);
  const archivedProjects = projectsData.docs.filter(d => !d.unlisted && d.archived);
  const activePages = pages.filter(p => !p.unlisted && !p.archived);
  const archivedPages = pages.filter(p => !p.unlisted && p.archived);

  const tagMap = new Map();
  for (const doc of writing) for (const tag of doc.tags) tagMap.set(tag, [...(tagMap.get(tag) || []), doc]);
  const tags = [...tagMap.keys()].sort().map(tag => ({ tag, docs: tagMap.get(tag).sort(byDate) }));

  // Homepage (from layout/home.html)
  const latestNow = nowDocs[0];
  add('/', shell({
    title: site.author,
    description: homeSrc.data.description,
    path: '/',
    landing: true,
    body: fill(homeTpl, {
      lemniscate: LEMNISCATE,
      host: esc(host(site.url)),
      location: site.location ? ` · ${esc(site.location)}` : '',
      orbitNav: (() => {
        const items = site.nav.slice(0, 8);
        const half = Math.ceil(items.length / 2);
        return items.map((item, i) => `<a class="orbit-planet p-${i}${i < half ? ' is-west' : ' is-east'}" href="${item.path}"><span class="p-dot" aria-hidden="true"></span><span class="p-label">${esc(item.label)}</span></a>`).join('\n      ');
      })(),
      domeStars: DOME_STARS,
      title: esc(homeSrc.data.title || site.author),
      bio: render(homeSrc.body),
      nowDate: latestNow ? ` · ${formatShortDate(latestNow.date)}` : '',
      now: latestNow ? latestNow.html : '',
      projects: projects.map(doc => {
        const href = doc.download ? doc.path : (doc.url || doc.path);
        const ext = !doc.download && doc.url ? ' target="_blank" rel="noopener"' : '';
        const dl = doc.download ? ` <a class="dl-tag" href="${esc(doc.download)}" download>(.dmg)</a>` : '';
        const desc = doc.description ? `<span class="desc">${esc(doc.description.replace(/\.$/, ''))}</span>` : '';
        return `<li><span class="built-name"><a href="${esc(href)}"${ext}>${esc(doc.title)}</a>${dl}</span>${desc}</li>`;
      }).join('\n        '),
      writingCount: writing.length,
      writing: writing.map(doc => `<li><a href="${doc.path}">${esc(doc.title)}</a><span class="date">${formatMonth(doc.date)}</span></li>`).join('\n        '),
      links: site.links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join('\n        '),
      footerLinks: site.links.map(l => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener"><span>${esc(l.label)}</span><span class="foot-arr" aria-hidden="true">↗</span></a></li>`).join('\n          '),
      email: esc(site.email),
      maxim: esc(site.maxim || 'Problems are inevitable. Problems are soluble.')
    })
  }));

  // Standalone pages
  for (const p of pages) {
    add(p.path, shell({
      title: `${p.title} — ${site.name}`, description: p.description, path: p.path, robots: p.robots,
      here: p.archived ? '/archive/' : p.path,
      body: `<article class="w-article">\n<header class="w-header">\n<h1>${esc(p.title)}</h1>\n${p.archived ? '<span class="w-date"><a href="/archive/">Archived</a></span>\n' : ''}</header>\n<div class="w-body">\n${p.html}</div>\n</article>`
    }), p.robots, p.unlisted);
  }

  // Projects & Writing collections
  for (const { col, introText, docs } of loaded) {
    const visible = docs.filter(d => !d.unlisted && !d.archived);
    const archived = docs.filter(d => !d.unlisted && d.archived);
    if (col.dir === 'writing') {
      const writingRows = visible.map(d =>
        `<article class="w-row"><a class="w-row-title" href="${d.path}">${esc(d.title)}</a><time class="w-row-date" datetime="${d.date}">${formatDate(d.date)}</time></article>`
      ).join('\n');
      add(col.index, shell({
        title: `${col.title} — ${site.name}`, description: introText, path: col.index, here: col.index,
        body: `<h1 class="w-index-title">Posts</h1>\n<div class="w-posts">\n${writingRows}\n</div>${archived.length ? `\n<p class="w-archive"><a href="/archive/">${archived.length} archived →</a></p>` : ''}`
      }));

      docs.forEach(doc => {
        add(doc.path, shell({
          title: `${doc.title} — ${site.name}`, description: doc.description, path: doc.path, robots: doc.robots,
          here: doc.archived ? '/archive/' : col.index, ogType: 'article',
          body: `<article class="w-article">\n<header class="w-header">\n<h1>${esc(doc.title)}</h1>\n<time class="w-date" datetime="${doc.date}">${formatDate(doc.date)}</time>\n</header>\n<div class="w-body">\n${doc.html}</div>\n</article>`
        }), doc.robots, doc.unlisted);
      });
      continue;
    }

    const projectRows = visible.map(d => {
      const side = d.url
        ? `<a class="w-row-meta" href="${esc(d.url)}" target="_blank" rel="noopener">${esc(host(d.url))}</a>`
        : d.download ? `<span class="w-row-meta">macOS app</span>` : '';
      return `<article class="w-row"><a class="w-row-title" href="${d.path}">${esc(d.title)}</a>${side}</article>`;
    }).join('\n');
    add(col.index, shell({
      title: `${col.title} — ${site.name}`, description: introText, path: col.index, here: col.index,
      body: `<h1 class="w-index-title">${esc(col.title)}</h1>\n<div class="w-posts">\n${projectRows}\n</div>${archived.length ? `\n<p class="w-archive"><a href="/archive/">${archived.length} archived →</a></p>` : ''}`
    }));

    docs.forEach(doc => {
      const metaParts = [
        doc.archived && '<a href="/archive/">Archived</a>',
        doc.url && `<a href="${esc(doc.url)}" target="_blank" rel="noopener">${esc(host(doc.url))} ↗</a>`,
        doc.download && `<a href="${esc(doc.download)}" download>macOS (.dmg)</a>`
      ].filter(Boolean);
      add(doc.path, shell({
        title: `${doc.title} — ${site.name}`, description: doc.description, path: doc.path, robots: doc.robots,
        here: doc.archived ? '/archive/' : col.index, ogType: 'website',
        body: `<article class="w-article">\n<header class="w-header">\n<h1>${esc(doc.title)}</h1>\n${metaParts.length ? `<div class="w-date">${metaParts.join(' · ')}</div>\n` : ''}</header>\n<div class="w-body">\n${doc.html}</div>\n</article>`
      }), doc.robots, doc.unlisted);
    });
  }

  // Archive (from layout/archive.html)
  const archiveSections = [];
  if (archivedProjects.length) {
    archiveSections.push(`<section class="w-section">\n<h2 class="w-subhead">Projects</h2>\n<div class="w-posts">\n${archivedProjects.map(d => `<article class="w-row"><a class="w-row-title" href="${d.path}">${esc(d.title)}</a>${d.url ? `<a class="w-row-meta" href="${esc(d.url)}" target="_blank" rel="noopener">${esc(host(d.url))}</a>` : ''}</article>`).join('\n')}\n</div>\n</section>`);
  }
  if (archivedWriting.length) {
    archiveSections.push(`<section class="w-section">\n<h2 class="w-subhead">Writing</h2>\n<div class="w-posts">\n${archivedWriting.map(d => `<article class="w-row"><a class="w-row-title" href="${d.path}">${esc(d.title)}</a><time class="w-row-date" datetime="${d.date}">${formatDate(d.date)}</time></article>`).join('\n')}\n</div>\n</section>`);
  }
  if (archivedPages.length) {
    archiveSections.push(`<section class="w-section">\n<h2 class="w-subhead">Pages</h2>\n<div class="w-posts">\n${archivedPages.map(d => `<article class="w-row"><a class="w-row-title" href="${d.path}">${esc(d.title)}</a></article>`).join('\n')}\n</div>\n</section>`);
  }
  add('/archive/', shell({
    title: `Archive — ${site.name}`, description: `Older projects, writing, and experiments from ${site.name}.`,
    path: '/archive/', here: '/archive/',
    body: fill(archiveTpl, {
      count: archivedProjects.length + archivedWriting.length + archivedPages.length,
      sections: archiveSections.length ? archiveSections.join('\n') : '<p class="w-date">Nothing archived yet.</p>'
    })
  }));

  // Intellectual Heroes (/heroes.html) — alternating graphite-sketch scroll chapters
  const heroesFile = path.join(contentDir, 'heroes.md');
  if (fs.existsSync(heroesFile)) {
    const heroesSrc = readFile(heroesFile);
    const parsedHeroes = parseHeroes(heroesSrc.body);
    const heroesIntroHtml = parsedHeroes.intro ? render(parsedHeroes.intro).trim() : '';
    const heroIndexLinks = parsedHeroes.entries.map((h, i) =>
      `<a href="#${h.slug}"><span class="hero-idx-num">${String(i + 1).padStart(2, '0')}</span>${esc(h.name)}</a>`
    ).join('\n      ');

    const heroPalettes = [
      ['#F6BE00', '#111111', '#183BE0'],
      ['#183BE0', '#FFFDF6', '#FFD84D'],
      ['#E63B2E', '#FFFDF6', '#FFD84D'],
      ['#0F7A4D', '#FFFDF6', '#F6BE00']
    ];
    const heroChapters = parsedHeroes.entries.map((h, i) => {
      const side = i % 2 === 0 ? 'left' : 'right';
      const [defBg, defInk, defAcc] = heroPalettes[i % heroPalettes.length];
      const styleVars = `--h-bg:${esc(h.meta.bg || defBg)};--h-ink:${esc(h.meta.ink || defInk)};--h-acc:${esc(h.meta.accent || defAcc)}`;
      const artKey = h.meta.art || h.slug;
      let artHtml = loadHeroSvg(artKey);
      if (!artHtml && h.meta.image) {
        const dims = h.meta.image.startsWith('/img/') ? imageDimensions(path.join(contentDir, h.meta.image.slice(1))) : null;
        artHtml = `<img class="hero-art" src="${esc(h.meta.image)}" alt="Portrait of ${esc(h.name)}"${dims ? ` width="${dims.width}" height="${dims.height}"` : ''} decoding="async">`;
      }
      const num = String(i + 1).padStart(2, '0');
      return `<section class="hero-card hero-chapter" data-hero="${h.slug}" data-side="${side}" style="${styleVars};z-index:${i + 2}">
  <span class="hero-bg-num" aria-hidden="true">${num}</span>
  <div class="hero-stage">
    <div class="hero-figure">
      ${artHtml}
    </div>
    <div class="hero-copy">
      <div class="hero-num-tag">${num}</div>
      <h2 class="hero-name">${esc(h.name)}</h2>
      <div class="hero-prose">
${render(h.body)}      </div>
    </div>
  </div>
</section>`;
    }).join('\n');

    const railLinks = [
      `<a href="#heroes-cover" class="is-active" aria-label="Intro" title="Intro">00</a>`,
      ...parsedHeroes.entries.map((h, i) => `<a href="#${h.slug}" aria-label="${esc(h.name)}" title="${esc(h.name)}">${String(i + 1).padStart(2, '0')}</a>`)
    ].join('\n  ');

    const snapStops = [
      `<div class="hero-snap-stop" id="heroes-cover"></div>`,
      ...parsedHeroes.entries.map(h => `<div class="hero-snap-stop" id="${h.slug}"></div>`)
    ].join('\n  ');

    const heroesBody = `<nav class="hero-rail" aria-label="Chapters">
  ${railLinks}
</nav>
<div class="heroes-deck">
<div class="hero-snap-track" aria-hidden="true">
  ${snapStops}
</div>
<section class="hero-card heroes-lead is-in" data-hero="heroes-cover" style="z-index:1">
  <h1>${esc(heroesSrc.data.title || 'Intellectual Heroes')}</h1>
  ${heroesIntroHtml ? `<div class="heroes-intro">${heroesIntroHtml}</div>` : ''}
  ${heroIndexLinks ? `<nav class="heroes-index" aria-label="Jump to person">\n      ${heroIndexLinks}\n  </nav>` : ''}
</section>
${heroChapters}
</div>`;

    add('/heroes.html', shell({
      title: `${heroesSrc.data.title || 'Intellectual Heroes'} — ${site.name}`,
      description: heroesSrc.data.description,
      path: '/heroes.html',
      here: '/heroes.html',
      robots: heroesSrc.data.robots,
      heroes: true,
      body: heroesBody
    }), heroesSrc.data.robots, Boolean(heroesSrc.data.unlisted));
  }

  // Now, Index, Tags, 404, Redirect, Feed, Sitemap, CNAME, robots.txt
  add('/now/', shell({
    title: `${nowParsed.data.title || 'Now'} — ${site.name}`, description: nowParsed.data.description || stripTags(nowIntroHtml) || undefined,
    path: '/now/', here: '/now/',
    body: `<article class="w-article">\n<header class="w-header">\n<h1>${esc(nowParsed.data.title || 'Now')}</h1>\n</header>\n${nowIntroHtml ? `<div class="w-body w-intro">${nowIntroHtml}</div>\n` : ''}${nowDocs.map(e => `<section class="w-entry" id="${e.slug}">\n<h2><a href="#${e.slug}">${formatDate(e.date)}</a></h2>\n<div class="w-body">\n${e.html}</div>\n</section>`).join('\n')}\n</article>`
  }));

  add('/site.html', shell({
    title: `Index — ${site.name}`, description: `Index page for ${site.name}.`, path: '/site.html', here: '/site.html',
    body: `<h1 class="w-index-title">Index</h1>\n<ul class="w-tree">\n${branch('Home', '/')}\n${branch('Now', '/now/', nowDocs.map(d => [formatDate(d.date), `/now/#${d.slug}`]), 'inline')}\n${branch('Projects', '/projects/', projects.map(d => [d.title, d.path]))}\n${branch('Writing', '/writing/', writing.map(d => [d.title, d.path]))}\n${branch('Reading', '/reading/')}\n${branch('Heroes', '/heroes.html')}\n${branch('Health', '/health/')}\n${branch('Archive', '/archive/', [...archivedProjects, ...archivedWriting, ...archivedPages].map(d => [d.title, d.path]))}\n${activePages.map(d => branch(d.title, d.path)).join('\n')}\n${branch('Tags', '/tags/', tags.map(g => [g.tag, `/tags/#${slugify(g.tag)}`]), 'inline')}\n${branch('Feed', '/feed.xml')}\n${branch('Elsewhere', '', [...site.links.map(l => [l.label, l.url]), ['Email', `mailto:${site.email}`]])}\n</ul>`
  }));

  add('/tags/', shell({
    title: `Tags — ${site.name}`, description: `Everything on ${site.name} by tag.`, path: '/tags/', here: '/writing/',
    body: `<h1 class="w-index-title">Tags</h1>\n${tags.map(g => `<section class="w-section" id="${slugify(g.tag)}">\n<h2 class="w-subhead">${esc(g.tag)}</h2>\n<div class="w-posts">\n${g.docs.map(d => `<article class="w-row"><a class="w-row-title" href="${d.path}">${esc(d.title)}</a><time class="w-row-date" datetime="${d.date}">${formatDate(d.date)}</time></article>`).join('\n')}\n</div>\n</section>`).join('\n')}`
  }));

  if (fs.existsSync(path.join(readingDir, 'index.html'))) listed.push('/reading/');

  // Health Wiki (/health/) — Obsidian-friendly Markdown + [[wikilinks]] + backlink contexts + wanted pages + search index
  const healthDir = path.join(contentDir, 'health');
  if (wikiTpl && fs.existsSync(healthDir)) {
    const wikiHome = readFile(path.join(healthDir, 'index.md'));
    const wikiPublic = site.nav.some(n => n.path === '/health/');
    const toList = v => (Array.isArray(v) ? v : v ? [String(v)] : []).map(s => String(s).trim()).filter(Boolean);
    const wikiDocs = [];
    for (const src of readFolder(healthDir)) {
      const updated = src.data.updated || src.data.date || '';
      if (updated && !isValidDate(updated)) {
        errors.push(`${path.relative(root, src.file)}: invalid updated date "${updated}"`);
        continue;
      }
      const title = src.data.title || src.slug.replace(/-/g, ' ');
      wikiDocs.push({
        slug: src.slug,
        title,
        category: src.data.category || 'Notes',
        updated,
        protocol: src.data.protocol || '',
        summary: src.data.summary || src.data.description || '',
        aliases: toList(src.data.aliases),
        relatedRaw: toList(src.data.related),
        order: src.data.order === undefined ? 999 : Number(src.data.order),
        unlisted: Boolean(src.data.unlisted),
        path: `/health/${src.slug}.html`,
        rawBody: src.body,
        outlinks: new Set(),
        backlinks: new Set(),
        backlinkSnippets: new Map(),
        redlinks: new Set()
      });
    }

    const normKey = s => String(s || '').trim().toLowerCase();
    const wikiLookup = new Map();
    for (const doc of wikiDocs) {
      wikiLookup.set(normKey(doc.slug), doc);
      wikiLookup.set(normKey(doc.title), doc);
      for (const a of doc.aliases) wikiLookup.set(normKey(a), doc);
    }

    const findWikiTarget = raw => {
      const hashIdx = raw.indexOf('#');
      const pagePart = (hashIdx > -1 ? raw.slice(0, hashIdx) : raw).trim();
      const frag = hashIdx > -1 ? slugify(raw.slice(hashIdx + 1).trim()) : '';
      const target = wikiLookup.get(normKey(pagePart)) || wikiLookup.get(slugify(pagePart)) || null;
      return { target, pagePart, frag };
    };

    const cleanSnippet = raw => {
      const text = raw
        .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, (_, left, right) => {
          const { target } = findWikiTarget(left);
          return target ? right.trim() : left.trim();
        })
        .replace(/\[\[([^\]]+)\]\]/g, (_, inner) => inner.split('#')[0].trim())
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/[*_`>#]/g, '')
        .replace(/^[-+]\s+/, '')
        .replace(/\s+/g, ' ')
        .trim();
      return text.length > 170 ? `${text.slice(0, 167).replace(/\s+\S*$/, '')}…` : text;
    };

    const wantedMap = new Map(); // normKey -> { label, sources: Set<doc> }
    const recordWanted = (label, currentDoc) => {
      if (!currentDoc || currentDoc.unlisted) return;
      const k = normKey(label);
      if (!wantedMap.has(k)) wantedMap.set(k, { label, sources: new Set() });
      wantedMap.get(k).sources.add(currentDoc);
    };

    const resolveWikiLinks = (source, currentDoc, trackGraph = true) => {
      if (!source) return '';
      const codeSpans = [];
      const masked = source.replace(/```[\s\S]*?```|`[^`\n]+`/g, m => {
        codeSpans.push(m);
        return `\x00WCODE${codeSpans.length - 1}\x00`;
      });
      const linked = masked.replace(/\[\[([^\]]+)\]\]/g, (full, inner) => {
        const pipe = inner.indexOf('|');
        if (pipe > -1) {
          const left = inner.slice(0, pipe).trim();
          const right = inner.slice(pipe + 1).trim();
          const { target, frag } = findWikiTarget(left);
          if (target) {
            if (trackGraph && currentDoc && target !== currentDoc) {
              currentDoc.outlinks.add(target);
              target.backlinks.add(currentDoc);
            }
            const href = frag ? `${target.path}#${frag}` : target.path;
            return `<a class="wiki-link" href="${href}">${esc(right || target.title)}</a>`;
          }
          // Not a wiki page — preserve [[word|tooltip]] syntax for the glossary extension
          return full;
        }
        const key = inner.trim();
        const { target, pagePart, frag } = findWikiTarget(key);
        if (target) {
          if (trackGraph && currentDoc && target !== currentDoc) {
            currentDoc.outlinks.add(target);
            target.backlinks.add(currentDoc);
          }
          const href = frag ? `${target.path}#${frag}` : target.path;
          const display = frag ? `${pagePart} § ${inner.slice(inner.indexOf('#') + 1).trim()}` : key;
          return `<a class="wiki-link" href="${href}">${esc(display)}</a>`;
        }
        if (trackGraph && currentDoc) {
          currentDoc.redlinks.add(pagePart);
          recordWanted(pagePart, currentDoc);
        }
        return `<span class="wiki-redlink" title="Entry not written yet">${esc(pagePart)}</span>`;
      });
      return linked.replace(/\x00WCODE(\d+)\x00/g, (_, i) => codeSpans[Number(i)]);
    };

    const collectBacklinkSnippets = doc => {
      const blocks = doc.rawBody.split(/\n+/).map(b => b.trim()).filter(b => b && !b.startsWith('#') && !b.startsWith('|'));
      for (const block of blocks) {
        const matches = [...block.matchAll(/\[\[([^\]]+)\]\]/g)];
        for (const m of matches) {
          const inner = m[1];
          const left = inner.includes('|') ? inner.slice(0, inner.indexOf('|')).trim() : inner.trim();
          const { target } = findWikiTarget(left);
          if (target && target !== doc && !target.backlinkSnippets.has(doc)) {
            const snippet = cleanSnippet(block);
            if (snippet) target.backlinkSnippets.set(doc, snippet);
          }
        }
      }
    };

    for (const doc of wikiDocs) {
      const resolved = resolveWikiLinks(doc.rawBody, doc, true);
      const { html, headings } = addHeadingIds(render(resolved));
      doc.html = html;
      doc.headings = headings;
      doc.minutes = readingMinutes(html);
      doc.protocolHtml = doc.protocol ? resolveWikiLinks(esc(doc.protocol), doc, true) : '';
      collectBacklinkSnippets(doc);
    }

    const visibleWiki = wikiDocs.filter(d => !d.unlisted);
    const catRank = ['Foundations', 'Protocols', 'Environment', 'Nutrition', 'Sleep', 'Substances', 'Experiments', 'Notes'];
    const catMap = new Map();
    for (const doc of visibleWiki) {
      catMap.set(doc.category, [...(catMap.get(doc.category) || []), doc]);
    }
    const wikiCategories = [...catMap.keys()].sort((a, b) => {
      const ia = catRank.indexOf(a), ib = catRank.indexOf(b);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      return a.localeCompare(b);
    }).map(name => ({
      name,
      id: `cat-${slugify(name)}`,
      docs: catMap.get(name).sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))
    }));

    const wantedList = [...wantedMap.values()]
      .sort((a, b) => b.sources.size - a.sources.size || a.label.localeCompare(b.label));

    const totalConnections = visibleWiki.reduce((sum, d) => sum + d.outlinks.size, 0);

    const renderSidebar = activePath => {
      const overviewActive = activePath === '/health/' ? ' aria-current="page"' : '';
      return `<ul class="wiki-tree">
<li class="wiki-overview-item"><a href="/health/"${overviewActive}>Overview</a>${wantedList.length ? ` <span class="wiki-rail-sep">·</span> <a href="/health/#wanted">Unwritten (${wantedList.length})</a>` : ''}</li>
${wikiCategories.map(cat => `<li class="wiki-cat-group">
<a class="wiki-cat-label" href="/health/#${cat.id}">${esc(cat.name)} <span class="count">${cat.docs.length}</span></a>
<ul>
${cat.docs.map(d => `<li><a href="${d.path}"${d.path === activePath ? ' aria-current="page"' : ''}>${esc(d.title)}</a></li>`).join('\n')}
</ul>
</li>`).join('\n')}
</ul>`;
    };

    const renderNavbox = activePath => `<nav class="wiki-navbox" aria-label="Health Compendium index">
<div class="wiki-navbox-head"><a href="/health/">Health Compendium</a><span>${visibleWiki.length} entries</span></div>
<div class="wiki-navbox-rows">
${wikiCategories.map(cat => `<div class="wiki-navbox-row">
<a class="wn-cat" href="/health/#${cat.id}">${esc(cat.name)}</a>
<div class="wn-links">${cat.docs.map(d => d.path === activePath ? `<span class="wn-here" aria-current="page">${esc(d.title)}</span>` : `<a href="${d.path}">${esc(d.title)}</a>`).join('<span class="wn-sep" aria-hidden="true"> · </span>')}</div>
</div>`).join('\n')}
</div>
</nav>`;

    // Individual wiki article pages
    for (const doc of wikiDocs) {
      const outlinks = [...doc.outlinks].filter(x => !x.unlisted).sort((a, b) => a.title.localeCompare(b.title));
      const backlinks = [...doc.backlinks].filter(x => !x.unlisted).sort((a, b) => a.title.localeCompare(b.title));

      // Compute related pages (explicit `related`, 2-hop graph connections, and same-category siblings)
      const directSet = new Set([doc, ...outlinks, ...backlinks]);
      const relatedScores = new Map();
      const bump = (target, pts) => {
        if (!target || target === doc || target.unlisted) return;
        relatedScores.set(target, (relatedScores.get(target) || 0) + pts);
      };
      for (const r of doc.relatedRaw) {
        const { target } = findWikiTarget(r);
        if (target) bump(target, 10);
      }
      for (const neighbor of [...outlinks, ...backlinks]) {
        for (const hop of [...neighbor.outlinks, ...neighbor.backlinks]) {
          if (!directSet.has(hop)) bump(hop, 2);
        }
      }
      for (const sibling of visibleWiki) {
        if (sibling.category === doc.category && sibling !== doc) bump(sibling, 1);
      }
      const relatedDocs = [...relatedScores.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].title.localeCompare(b[0].title))
        .map(([d]) => d)
        .slice(0, 6);

      const inlineLinks = list => list.map(x => `<a href="${x.path}">${esc(x.title)}</a>`).join(', ');
      const catId = `cat-${slugify(doc.category)}`;

      const infoRows = [
        ['Category', `<a href="/health/#${catId}">${esc(doc.category)}</a>`],
        doc.updated && ['Updated', `<time datetime="${doc.updated}">${formatDate(doc.updated)}</time>`],
        doc.protocolHtml && ['Protocol', `<span class="wiki-info-prose">${doc.protocolHtml}</span>`],
        outlinks.length && ['Links to', `<span class="wiki-info-links">${inlineLinks(outlinks)}</span>`],
        backlinks.length && ['Linked from', `<span class="wiki-info-links">${inlineLinks(backlinks)}</span>`]
      ].filter(Boolean);

      const infobox = infoRows.length ? `<aside class="wiki-infobox" aria-label="Entry ledger">
<dl class="wiki-infobox-grid">
${infoRows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('\n')}
</dl>
</aside>` : '';

      const hatParts = [
        doc.aliases.length ? `<em>Also: ${doc.aliases.map(esc).join(', ')}</em>` : '',
        doc.updated ? `Updated <time datetime="${doc.updated}">${formatDate(doc.updated)}</time>` : '',
        `${outlinks.length + backlinks.length} ${outlinks.length + backlinks.length === 1 ? 'connection' : 'connections'}`
      ].filter(Boolean);
      const hatnote = `<p class="wiki-hatnote">${hatParts.join(' <span aria-hidden="true">·</span> ')}</p>`;

      const toc = doc.headings.length < 2 ? '' : `<nav class="wiki-toc" aria-label="Contents">
<p class="wiki-toc-label">Contents</p>
<ol>
${doc.headings.map((h, i) => `<li><span class="wiki-toc-num">${String(i + 1).padStart(2, '0')}</span><a href="#${h.id}">${esc(h.text)}</a></li>`).join('\n')}
</ol>
</nav>`;

      const backlinksHtml = backlinks.length ? `<section class="wiki-backlinks" aria-label="What links here">
<div class="sec-head"><h2>What links here</h2><span class="count">${backlinks.length}</span></div>
<ul class="wiki-backlink-list">
${backlinks.map(b => {
  const ctx = doc.backlinkSnippets.get(b) || b.summary;
  return `<li><a class="wiki-bl-title" href="${b.path}">${esc(b.title)}</a><span class="wiki-bl-cat">${esc(b.category)}</span>${ctx ? `<p class="wiki-bl-ctx">${esc(ctx)}</p>` : ''}</li>`;
}).join('\n')}
</ul>
</section>` : '';

      const seeAlsoHtml = relatedDocs.length ? `<section class="wiki-seealso" aria-label="See also">
<span class="wiki-seealso-label">See also</span>
<span class="wiki-seealso-links">${relatedDocs.map(d => `<a href="${d.path}">${esc(d.title)}</a>`).join('<span aria-hidden="true"> · </span>')}</span>
</section>` : '';

      const bodyHtml = toc && doc.html.includes('<h2 ')
        ? doc.html.replace('<h2 ', `${toc}\n<h2 `)
        : `${toc}${doc.html}`;

      const articleBody = `<div class="wiki-crumb"><a href="/health/">Health</a> <span aria-hidden="true">/</span> <a href="/health/#${catId}">${esc(doc.category)}</a></div>
<article class="wiki-article">
<h1 class="wiki-title">${esc(doc.title)}</h1>
${hatnote}
${doc.summary ? `<p class="wiki-lead">${esc(doc.summary)}</p>` : ''}
<div class="wiki-body">
${infobox}
<div class="prose wiki-prose">
${bodyHtml}</div>
</div>
</article>
${backlinksHtml}
${seeAlsoHtml}
${renderNavbox(doc.path)}`;

      add(doc.path, shell({
        title: `${doc.title} — Health — ${site.name}`,
        description: doc.summary || doc.protocol,
        path: doc.path,
        here: '/health/',
        wiki: true,
        sidebar: renderSidebar(doc.path),
        body: articleBody
      }), undefined, !wikiPublic || doc.unlisted);
    }

    // /health/ Main Encyclopedia Frontispiece
    const homeResolved = resolveWikiLinks(wikiHome.body, null, false);
    const homeHtml = homeResolved.trim() ? render(homeResolved) : '';
    const latestUpdated = visibleWiki.map(d => d.updated).filter(Boolean).sort().pop() || '';
    const activeProtocols = visibleWiki.filter(d => d.protocol);
    const recentEntries = visibleWiki.filter(d => d.updated).sort((a, b) => b.updated.localeCompare(a.updated) || a.title.localeCompare(b.title)).slice(0, 8);

    const protocolsHtml = activeProtocols.length ? `<section class="wiki-section" id="protocols">
<div class="sec-head"><h2>Current Protocols</h2><span class="count">${activeProtocols.length}</span></div>
<table class="wiki-proto-table">
<thead><tr><th>Topic</th><th>Current approach</th></tr></thead>
<tbody>
${activeProtocols.map(d => `<tr>
<td class="wp-topic"><a href="${d.path}">${esc(d.title)}</a></td>
<td class="wp-proto">${d.protocolHtml}</td>
</tr>`).join('\n')}
</tbody>
</table>
</section>` : '';

    const directoryHtml = visibleWiki.length ? `<section class="wiki-section" id="compendium">
<div class="sec-head"><h2>Compendium</h2><span class="count">${visibleWiki.length} entries</span></div>
<div class="wiki-dir-grid">
${wikiCategories.map(cat => `<div class="wiki-dir-cat" id="${cat.id}">
<h3>${esc(cat.name)} <span class="count">${cat.docs.length}</span></h3>
<ul>
${cat.docs.map(d => {
  const conn = d.outlinks.size + d.backlinks.size;
  return `<li>
<div class="wd-row"><a href="${d.path}">${esc(d.title)}</a>${conn ? `<span class="wd-conn">${conn} ${conn === 1 ? 'link' : 'links'}</span>` : ''}</div>
${d.summary ? `<p>${esc(d.summary)}</p>` : ''}
</li>`;
}).join('\n')}
</ul>
</div>`).join('\n')}
</div>
</section>` : `<section class="wiki-section" id="compendium">
<p class="meta">No entries published yet.</p>
</section>`;

    const wantedHtml = wantedList.length ? `<section class="wiki-section" id="wanted">
<div class="sec-head"><h2>Unwritten Topics</h2><span class="count">${wantedList.length}</span></div>
<ul class="wiki-wanted-list">
${wantedList.map(w => {
  const srcs = [...w.sources].sort((a, b) => a.title.localeCompare(b.title));
  return `<li><span class="wiki-redlink">${esc(w.label)}</span><span class="wiki-wanted-from">← ${srcs.map(s => `<a href="${s.path}">${esc(s.title)}</a>`).join(', ')}</span></li>`;
}).join('\n')}
</ul>
</section>` : '';

    const recentHtml = recentEntries.length ? `<section class="wiki-section" id="recent">
<div class="sec-head"><h2>Recently Updated</h2></div>
<ul class="w-list">
${recentEntries.map(d => `<li><a href="${d.path}">${esc(d.title)}</a><span class="date">${formatDate(d.updated)}</span></li>`).join('\n')}
</ul>
</section>` : '';

    const statsParts = visibleWiki.length ? [
      `${visibleWiki.length} ${visibleWiki.length === 1 ? 'entry' : 'entries'}`,
      `${totalConnections} internal ${totalConnections === 1 ? 'link' : 'links'}`,
      wantedList.length ? `<a href="#wanted">${wantedList.length} unwritten</a>` : '',
      latestUpdated ? `Updated ${formatDate(latestUpdated)}` : ''
    ].filter(Boolean) : [];

    const wikiHomeBody = `<div class="wiki-crumb"><span>Compendium</span></div>
<h1 class="wiki-title">${esc(wikiHome.data.title || 'Health')}</h1>
${statsParts.length ? `<p class="wiki-hatnote">${statsParts.join(' <span aria-hidden="true">·</span> ')}</p>\n` : ''}${homeHtml ? `<div class="prose wiki-prose wiki-home-intro">${homeHtml}</div>` : ''}
${protocolsHtml}
${directoryHtml}
${wantedHtml}
${recentHtml}`;

    add('/health/', shell({
      title: `${wikiHome.data.title || 'Health'} — ${site.name}`,
      description: wikiHome.data.description || 'Personal health and longevity wiki, protocols, and notes.',
      path: '/health/',
      here: '/health/',
      wiki: true,
      sidebar: renderSidebar('/health/'),
      body: wikiHomeBody
    }), undefined, !wikiPublic);

    output.set('health/search.json', JSON.stringify(visibleWiki.map(d => ({
      title: d.title,
      path: d.path,
      category: d.category,
      summary: d.summary,
      protocol: d.protocol,
      aliases: d.aliases,
      headings: d.headings.map(h => h.text)
    }))));
  }

  add('/404.html', shell({
    title: `Not found — ${site.name}`, path: '/404.html', robots: 'noindex', canonical: false, here: '',
    body: `<article class="w-article">\n<header class="w-header">\n<h1>Not found</h1>\n</header>\n<div class="w-body">\n<p>Nothing lives at this address. Return <a href="/">home</a> or view the <a href="/site.html">index</a>.</p>\n</div>\n</article>`
  }));

  // Legacy /library/ → /reading/ redirect
  output.set('library/index.html', `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Redirecting to Reading — ${esc(site.name)}</title>\n<meta http-equiv="refresh" content="0;url=/reading/">\n<link rel="canonical" href="${site.url}/reading/">\n<script>location.replace('/reading/' + location.search + location.hash);</script>\n</head>\n<body><p>Moved to <a href="/reading/">/reading/</a>.</p></body>\n</html>\n`);

  const abs = html => html.replace(/\b(src|href)="\/(?!\/)/g, `$1="${site.url}/`);
  output.set('feed.xml', `<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom" xml:base="${site.url}/">\n<title>${esc(site.author)}</title>\n<link href="${site.url}/"/>\n<link rel="self" href="${site.url}/feed.xml"/>\n<id>${site.url}/</id>\n<updated>${writing.length ? isoTimestamp(writing[0].date) : new Date().toISOString()}</updated>\n<author><name>${esc(site.author)}</name></author>\n${writing.map(d => `<entry>\n<title>${esc(d.title)}</title>\n<link href="${site.url}${d.path}"/>\n<id>${site.url}${d.path}</id>\n<updated>${isoTimestamp(d.date)}</updated>\n${d.description ? `<summary>${esc(d.description)}</summary>\n` : ''}<content type="html">${esc(abs(d.html.replace(/<span class="tip"[^>]*>([\s\S]*?)<\/span>/g, ' ($1)')))}</content>\n</entry>`).join('\n')}\n</feed>\n`);
  output.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${listed.map(u => `  <url><loc>${site.url}${u}</loc></url>`).join('\n')}\n</urlset>\n`);
  output.set('CNAME', `${host(site.url)}\n`);
  output.set('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${site.url}/sitemap.xml\n`);

  if (errors.length) { console.error(errors.join('\n')); process.exit(1); }

  fs.rmSync(distDir, { recursive: true, force: true });
  for (const [file, content] of output) writeFile(path.join(distDir, file), content);

  // Copy static assets
  const copies = [
    [path.join(layoutDir, 'favicon.svg'), path.join(distDir, 'favicon.svg')],
    [path.join(layoutDir, 'ticker.js'), path.join(distDir, 'ticker.js')],
    [path.join(contentDir, 'img'), path.join(distDir, 'img')],
    [path.join(contentDir, 'pdfs'), path.join(distDir, 'pdfs')],
    [path.join(contentDir, 'downloads'), path.join(distDir, 'downloads')],
  ];
  for (const [from, to] of copies) if (fs.existsSync(from)) fs.cpSync(from, to, { recursive: true });
  for (const name of ['index.html', 'style.css', 'app.js']) {
    const src = path.join(readingDir, name);
    if (fs.existsSync(src)) writeFile(path.join(distDir, 'reading', name), fs.readFileSync(src));
  }

  console.log(`${output.size} files written to dist/`);
}

/* ---------- Dev Server (node build.js --dev) ---------- */
function serve() {
  const port = Number(process.env.PORT) || 8000;
  const types = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
    '.xml': 'application/xml', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain', '.md': 'text/markdown; charset=utf-8',
    '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp',
    '.dmg': 'application/x-apple-diskimage'
  };
  const rebuild = () => spawnSync(process.execPath, [__filename], { stdio: 'inherit' });
  rebuild();

  let timer;
  for (const dir of ['content', 'layout', 'reading']) {
    if (!fs.existsSync(path.join(root, dir))) continue;
    fs.watch(path.join(root, dir), { recursive: true }, () => { clearTimeout(timer); timer = setTimeout(rebuild, 200); });
  }

  http.createServer((req, res) => {
    const [rawPath, query] = req.url.split('?');
    let urlPath;
    try { urlPath = decodeURIComponent(rawPath); } catch { res.writeHead(400); return res.end('Bad Request'); }
    const resolved = path.resolve(distDir, '.' + urlPath);
    const inside = resolved === distDir || resolved.startsWith(distDir + path.sep);
    if (inside && !urlPath.endsWith('/') && fs.existsSync(resolved) && fs.statSync(resolved).isDirectory() && fs.existsSync(path.join(resolved, 'index.html'))) {
      res.writeHead(301, { Location: `${rawPath}/${query ? `?${query}` : ''}` });
      return res.end();
    }
    const file = urlPath.endsWith('/') ? path.join(resolved, 'index.html') : resolved;
    if (!inside || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      const notFound = path.join(distDir, '404.html');
      res.writeHead(404, { 'Content-Type': types['.html'] });
      return res.end(fs.existsSync(notFound) ? fs.readFileSync(notFound) : 'Not found');
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  }).listen(port, () => console.log(`http://localhost:${port}`));
}

if (process.argv.includes('--dev')) serve();
else build();
