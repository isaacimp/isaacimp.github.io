#!/usr/bin/env node
/* Optional Markdown helper for /health/:
   Turns site/health/notes/*.md into site/health/*.html + site/health/search.json with [[wikilinks]] & backlinks.
   Run: node tools/build-health.js */
const fs = require('fs');
const path = require('path');
const { Marked } = require('marked');

const siteDir = path.resolve(__dirname, '..', 'site');
const notesDir = path.join(siteDir, 'health', 'notes');
const outDir = path.join(siteDir, 'health');
const SITE = { name: 'Isaac', author: 'Isaac Morris-Perrott', url: 'https://isaacmp.xyz', email: 'mail@isaacmp.xyz' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const stripTags = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const slugify = text => text.toLowerCase().replace(/&[a-z]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const formatDate = iso => { const [y, m, d] = iso.split('-'); return d ? `${MONTHS[m - 1]} ${Number(d)}, ${y}` : `${MONTHS[m - 1]} ${y}`; };
const toList = v => (Array.isArray(v) ? v : v ? [String(v)] : []).map(s => String(s).trim()).filter(Boolean);

function parseFile(source) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const data = {};
  let body = source;
  if (match) {
    const unquote = s => (/^".*"$/.test(s) ? (() => { try { return JSON.parse(s); } catch { return s.slice(1, -1); } })() : s.replace(/^'(.*)'$/, '$1'));
    const parseVal = s => (s === 'true' ? true : s === 'false' ? false : s.startsWith('[') ? s.slice(1, -1).split(',').map(x => unquote(x.trim())).filter(Boolean) : unquote(s));
    for (const line of match[1].split(/\r?\n/)) {
      if (/^\s*#/.test(line)) continue;
      const c = line.indexOf(':');
      if (c > 0) data[line.slice(0, c).trim()] = parseVal(line.slice(c + 1).trim());
    }
    body = match[2];
  }
  if (!data.title) {
    const h1 = body.match(/^\s*#\s+(.+?)\r?\n([\s\S]*)$/);
    if (h1) { data.title = h1[1].trim(); body = h1[2].replace(/^\r?\n/, ''); }
  }
  return { data, body };
}

function addHeadingIds(html) {
  const headings = [], used = new Set();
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

const wikiScript = `addEventListener('DOMContentLoaded',()=>{const inp=document.getElementById('wiki-search'),box=document.getElementById('wiki-search-results'),tog=document.getElementById('wiki-rail-toggle'),body=document.getElementById('wiki-rail-body');if(tog&&body){tog.addEventListener('click',()=>{const open=body.classList.toggle('is-open');tog.setAttribute('aria-expanded',String(open));tog.textContent=open?'Index ▴':'Index ▾'})}if(!inp||!box)return;let idx=null,active=-1,hits=[];const load=async()=>{if(idx)return idx;try{idx=await fetch('/health/search.json').then(r=>r.json())}catch{idx=[]}return idx};const escH=s=>String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');const render=list=>{hits=list;active=list.length?0:-1;if(!inp.value.trim()){box.hidden=true;box.innerHTML='';return}box.hidden=false;if(!list.length){box.innerHTML='<div class="ws-empty">No matching entries</div>';return}box.innerHTML=list.slice(0,8).map((x,i)=>'<a class="ws-hit'+(i===0?' is-active':'')+'" href="'+x.path+'" role="option"><span class="ws-title">'+escH(x.title)+'</span><span class="ws-cat">'+escH(x.category)+'</span>'+(x.summary?'<span class="ws-sum">'+escH(x.summary)+'</span>':'')+'</a>').join('')};inp.addEventListener('focus',load);inp.addEventListener('input',async()=>{const q=inp.value.trim().toLowerCase();if(!q){render([]);return}const data=await load();const words=q.split(/\\s+/);const res=data.filter(x=>{const hay=[x.title,x.category,x.summary,x.protocol,...(x.aliases||[]),...(x.headings||[])].join(' ').toLowerCase();return words.every(w=>hay.includes(w))});res.sort((a,b)=>(b.title.toLowerCase().includes(q)?1:0)-(a.title.toLowerCase().includes(q)?1:0));render(res)});inp.addEventListener('keydown',e=>{if(e.key==='Escape'){inp.value='';render([]);inp.blur();return}if(!hits.length)return;if(e.key==='ArrowDown'){e.preventDefault();active=(active+1)%Math.min(hits.length,8)}else if(e.key==='ArrowUp'){e.preventDefault();active=(active-1+Math.min(hits.length,8))%Math.min(hits.length,8)}else if(e.key==='Enter'&&active>=0){e.preventDefault();location.href=hits[active].path;return}else return;box.querySelectorAll('.ws-hit').forEach((el,i)=>el.classList.toggle('is-active',i===active))});document.addEventListener('click',e=>{if(!e.target.closest('.wiki-search-wrap'))box.hidden=true});document.addEventListener('keydown',e=>{const a=document.activeElement;if(e.key==='/'&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!a?.isContentEditable&&!/INPUT|TEXTAREA|SELECT/.test(a?.tagName||'')){e.preventDefault();inp.focus();inp.select()}})});`;

const wikiShell = ({ title, description, urlPath, sidebar, body }) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">\n` : ''}<link rel="canonical" href="${SITE.url}${urlPath}">
<meta name="color-scheme" content="light dark">
<script src="/assets/theme.js"></script>
<script>${wikiScript}</script>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/page.css">
<link rel="stylesheet" href="/health/wiki.css">
</head>
<body id="top">
<a class="skip" href="#main">Skip to content</a>
<header class="w-nav w-nav-wide">
  <a class="w-home" href="/" aria-label="Home" title="Home">
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9.5L12 3l9 6.5V20a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9.5z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
  </a>
  <div class="w-nav-right">
    <nav class="w-links" aria-label="Navigation">
      <a href="/writing/">Writing</a>
      <a href="/projects/">Projects</a>
      <a href="/reading/">Reading</a>
    </nav>
    <span class="w-sep" aria-hidden="true">|</span>
    <button class="w-mode plate-toggle" type="button" aria-label="Toggle light and dark theme" title="Toggle theme" data-switch>
      <svg class="w-icon-sun" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><line x1="12" y1="2" x2="12" y2="4"/><line x1="12" y1="20" x2="12" y2="22"/><line x1="4.93" y1="4.93" x2="6.34" y2="6.34"/><line x1="17.66" y1="17.66" x2="19.07" y2="19.07"/><line x1="2" y1="12" x2="4" y2="12"/><line x1="20" y1="12" x2="22" y2="12"/><line x1="4.93" y1="19.07" x2="6.34" y2="17.66"/><line x1="17.66" y1="6.34" x2="19.07" y2="4.93"/></svg>
      <svg class="w-icon-moon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
    </button>
  </div>
</header>
<div class="wiki-shell">
  <aside class="wiki-rail" aria-label="Health wiki index">
    <div class="wiki-rail-top">
      <a class="wiki-home-link" href="/health/">Health Compendium</a>
      <button type="button" class="wiki-rail-toggle" id="wiki-rail-toggle" aria-expanded="false" aria-controls="wiki-rail-body">Index ▾</button>
    </div>
    <div class="wiki-search-wrap">
      <input type="search" id="wiki-search" class="wiki-search" placeholder="Search wiki… (/)" aria-label="Search health wiki" autocomplete="off" spellcheck="false">
      <div id="wiki-search-results" class="wiki-search-results" hidden role="listbox"></div>
    </div>
    <nav id="wiki-rail-body" class="wiki-rail-body" aria-label="Topics">${sidebar}</nav>
  </aside>
  <main id="main" class="wiki-main">
${body}
  </main>
</div>
<footer class="w-foot" aria-label="Links">
  <a href="/feed.xml" aria-label="Atom Feed" title="Atom Feed"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/></svg></a>
  <a href="https://x.com/urbrainonsugar" target="_blank" rel="noopener" aria-label="X" title="X"><svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg></a>
  <a href="mailto:${esc(SITE.email)}" aria-label="Email" title="Email"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><polyline points="3 7 12 13 21 7"/></svg></a>
</footer>
</body>
</html>
`;

const md = new Marked({ gfm: true });
const wikiHome = parseFile(fs.readFileSync(path.join(notesDir, 'index.md'), 'utf8'));
const docs = fs.readdirSync(notesDir)
  .filter(f => f.endsWith('.md') && f !== 'index.md' && !f.startsWith('_'))
  .map(f => {
    const slug = f.slice(0, -3);
    const { data, body } = parseFile(fs.readFileSync(path.join(notesDir, f), 'utf8'));
    return {
      slug,
      title: data.title || slug.replace(/-/g, ' '),
      category: data.category || 'Notes',
      updated: data.updated || data.date || '',
      protocol: data.protocol || '',
      summary: data.summary || data.description || '',
      aliases: toList(data.aliases),
      relatedRaw: toList(data.related),
      order: data.order === undefined ? 999 : Number(data.order),
      unlisted: Boolean(data.unlisted),
      path: `/health/${slug}.html`,
      rawBody: body,
      outlinks: new Set(),
      backlinks: new Set(),
      backlinkSnippets: new Map()
    };
  });

const norm = s => String(s || '').trim().toLowerCase();
const lookup = new Map();
for (const d of docs) {
  lookup.set(norm(d.slug), d);
  lookup.set(norm(d.title), d);
  for (const a of d.aliases) lookup.set(norm(a), d);
}
const findTarget = raw => {
  const hi = raw.indexOf('#');
  const page = (hi > -1 ? raw.slice(0, hi) : raw).trim();
  const frag = hi > -1 ? slugify(raw.slice(hi + 1).trim()) : '';
  return { target: lookup.get(norm(page)) || lookup.get(slugify(page)) || null, page, frag };
};

const wanted = new Map();
const resolveLinks = (markdown, srcDoc, record = true) => {
  const parts = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return parts.map((part, idx) => {
    if (idx % 2 === 1) return part;
    return part.replace(/\[\[([^[\]]+)\]\]/g, (_, inner) => {
      const pipe = inner.indexOf('|');
      const rawTarget = (pipe > -1 ? inner.slice(0, pipe) : inner).trim();
      const label = (pipe > -1 ? inner.slice(pipe + 1) : rawTarget.replace(/#.*$/, '')).trim();
      const { target, page, frag } = findTarget(rawTarget);
      if (target) {
        if (record && srcDoc && target !== srcDoc) {
          srcDoc.outlinks.add(target);
          target.backlinks.add(srcDoc);
        }
        return `<a class="wiki-link" href="${target.path}${frag ? `#${frag}` : ''}">${esc(label || target.title)}</a>`;
      }
      if (record && srcDoc && !srcDoc.unlisted) {
        const k = slugify(page);
        if (k) {
          const rec = wanted.get(k) || { label: page, sources: new Set() };
          rec.sources.add(srcDoc);
          wanted.set(k, rec);
        }
      }
      return `<span class="wiki-redlink" title="Unwritten topic: ${esc(page)}">${esc(label || page)}</span>`;
    });
  }).join('');
};

for (const d of docs) {
  const resolved = resolveLinks(d.rawBody, d, true);
  const { html, headings } = addHeadingIds(md.parse(resolved));
  d.html = html;
  d.headings = headings;
  d.protocolHtml = d.protocol ? md.parseInline(resolveLinks(d.protocol, d, false)) : '';
}

const visible = docs.filter(d => !d.unlisted);
const catMap = new Map();
for (const d of visible) catMap.set(d.category, [...(catMap.get(d.category) || []), d]);
const catRank = ['Foundations', 'Core', 'Sleep', 'Training', 'Nutrition', 'Supplements', 'Biomarkers', 'Environment', 'Notes'];
const categories = [...catMap.keys()].sort((a, b) => {
  const ia = catRank.indexOf(a), ib = catRank.indexOf(b);
  return (ia !== -1 || ib !== -1) ? (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib) : a.localeCompare(b);
}).map(name => ({ name, id: `cat-${slugify(name)}`, docs: catMap.get(name).sort((a, b) => a.order - b.order || a.title.localeCompare(b.title)) }));
const wantedList = [...wanted.values()].sort((a, b) => b.sources.size - a.sources.size || a.label.localeCompare(b.label));

const renderSidebar = active => `<ul class="wiki-tree">
<li class="wiki-overview-item"><a href="/health/"${active === '/health/' ? ' aria-current="page"' : ''}>Overview</a>${wantedList.length ? ` <span class="wiki-rail-sep">·</span> <a href="/health/#wanted">Unwritten (${wantedList.length})</a>` : ''}</li>
${categories.map(c => `<li class="wiki-cat-group"><a class="wiki-cat-label" href="/health/#${c.id}">${esc(c.name)} (${c.docs.length})</a><ul>${c.docs.map(d => `<li><a href="${d.path}"${d.path === active ? ' aria-current="page"' : ''}>${esc(d.title)}</a></li>`).join('')}</ul></li>`).join('\n')}
</ul>`;

for (const d of docs) {
  const outlinks = [...d.outlinks].filter(x => !x.unlisted).sort((a, b) => a.title.localeCompare(b.title));
  const backlinks = [...d.backlinks].filter(x => !x.unlisted).sort((a, b) => a.title.localeCompare(b.title));
  const catId = `cat-${slugify(d.category)}`;
  const infoRows = [
    ['Category', `<a href="/health/#${catId}">${esc(d.category)}</a>`],
    d.updated && ['Updated', `<time datetime="${d.updated}">${formatDate(d.updated)}</time>`],
    d.protocolHtml && ['Protocol', d.protocolHtml],
    outlinks.length && ['Links to', outlinks.map(x => `<a href="${x.path}">${esc(x.title)}</a>`).join(', ')],
    backlinks.length && ['Linked from', backlinks.map(x => `<a href="${x.path}">${esc(x.title)}</a>`).join(', ')]
  ].filter(Boolean);
  const infobox = infoRows.length ? `<aside class="wiki-infobox"><dl class="wiki-infobox-grid">${infoRows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></aside>` : '';
  const toc = d.headings.length < 2 ? '' : `<nav class="wiki-toc"><p class="wiki-toc-label">Contents</p><ol>${d.headings.map((h, i) => `<li><span class="wiki-toc-num">${String(i + 1).padStart(2, '0')}</span><a href="#${h.id}">${esc(h.text)}</a></li>`).join('')}</ol></nav>`;
  const backlinksHtml = backlinks.length ? `<section class="wiki-backlinks"><div class="wiki-sec-head"><h2>What links here</h2><span class="count">${backlinks.length}</span></div><ul class="wiki-backlink-list">${backlinks.map(b => `<li><a class="wiki-bl-title" href="${b.path}">${esc(b.title)}</a><span class="wiki-bl-cat">${esc(b.category)}</span>${b.summary ? `<p class="wiki-bl-ctx">${esc(b.summary)}</p>` : ''}</li>`).join('')}</ul></section>` : '';
  const body = `<div class="wiki-crumb"><a href="/health/">Health</a> / <a href="/health/#${catId}">${esc(d.category)}</a></div>
<article class="wiki-article">
<h1 class="wiki-title">${esc(d.title)}</h1>
${d.summary ? `<p class="wiki-lead">${esc(d.summary)}</p>` : ''}
<div class="wiki-body">${infobox}<div class="w-body wiki-prose">${toc}${d.html}</div></div>
</article>${backlinksHtml}`;
  fs.writeFileSync(path.join(outDir, `${d.slug}.html`), wikiShell({ title: `${d.title} — Health — ${SITE.name}`, description: d.summary || d.protocol, urlPath: d.path, sidebar: renderSidebar(d.path), body }));
}

const homeHtml = md.parse(resolveLinks(wikiHome.body, null, false));
const activeProtocols = visible.filter(d => d.protocol);
const protocolsHtml = activeProtocols.length ? `<section class="wiki-section" id="protocols"><div class="wiki-sec-head"><h2>Current Protocols</h2><span class="count">${activeProtocols.length}</span></div><table class="wiki-proto-table"><thead><tr><th>Topic</th><th>Current approach</th></tr></thead><tbody>${activeProtocols.map(d => `<tr><td class="wp-topic"><a href="${d.path}">${esc(d.title)}</a></td><td class="wp-proto">${d.protocolHtml}</td></tr>`).join('')}</tbody></table></section>` : '';
const directoryHtml = `<section class="wiki-section" id="compendium"><div class="wiki-sec-head"><h2>Compendium</h2><span class="count">${visible.length}</span></div><div class="wiki-dir-grid">${categories.map(c => `<div class="wiki-dir-cat" id="${c.id}"><h3>${esc(c.name)} (${c.docs.length})</h3><ul>${c.docs.map(d => `<li><div class="wd-row"><a href="${d.path}">${esc(d.title)}</a></div>${d.summary ? `<p>${esc(d.summary)}</p>` : ''}</li>`).join('')}</ul></div>`).join('')}</div></section>`;
const wantedHtml = wantedList.length ? `<section class="wiki-section" id="wanted"><div class="wiki-sec-head"><h2>Unwritten Topics</h2><span class="count">${wantedList.length}</span></div><ul class="wiki-wanted-list">${wantedList.map(w => `<li><span class="wiki-redlink">${esc(w.label)}</span><span class="wiki-wanted-from">← ${[...w.sources].map(s => `<a href="${s.path}">${esc(s.title)}</a>`).join(', ')}</span></li>`).join('')}</ul></section>` : '';

fs.writeFileSync(path.join(outDir, 'index.html'), wikiShell({
  title: `${wikiHome.data.title || 'Health'} — ${SITE.name}`,
  description: wikiHome.data.description || 'Personal health and longevity wiki.',
  urlPath: '/health/',
  sidebar: renderSidebar('/health/'),
  body: `<div class="wiki-crumb">Compendium</div><h1 class="wiki-title">${esc(wikiHome.data.title || 'Health')}</h1><div class="w-body wiki-prose">${homeHtml}</div>${protocolsHtml}${directoryHtml}${wantedHtml}`
}));

fs.writeFileSync(path.join(outDir, 'search.json'), JSON.stringify(visible.map(d => ({
  title: d.title, path: d.path, category: d.category, summary: d.summary, protocol: d.protocol, aliases: d.aliases, headings: d.headings.map(h => h.text)
}))));

console.log(`Built ${docs.length} health wiki note(s) -> site/health/`);
