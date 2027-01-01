#!/usr/bin/env node
/* Optional Markdown helper for /writing/:
   Turns site/writing/posts/*.md into plain HTML files + site/writing/index.html + site/feed.xml.
   Run: node tools/build-writing.js */
const fs = require('fs');
const path = require('path');
const { Marked } = require('marked');

const siteDir = path.resolve(__dirname, '..', 'site');
const postsDir = path.join(siteDir, 'writing', 'posts');
const outDir = path.join(siteDir, 'writing');
const SITE = { name: 'Isaac', author: 'Isaac Morris-Perrott', url: 'https://isaacmp.xyz', email: 'mail@isaacmp.xyz' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const formatDate = iso => { const [y, m, d] = iso.split('-'); return d ? `${MONTHS[m - 1]} ${Number(d)}, ${y}` : `${MONTHS[m - 1]} ${y}`; };
const isoTs = iso => `${iso.split('-').length === 2 ? `${iso}-01` : iso}T00:00:00Z`;
const byDate = (a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug);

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

const pageShell = ({ title, description, urlPath, current, ogType = 'website', ogImage = '', body }) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">\n` : ''}<link rel="canonical" href="${SITE.url}${urlPath}">
<meta property="og:site_name" content="${esc(SITE.author)}">
<meta property="og:type" content="${ogType}">
<meta property="og:title" content="${esc(title)}">
${description ? `<meta property="og:description" content="${esc(description)}">\n` : ''}<meta property="og:url" content="${SITE.url}${urlPath}">
${ogImage ? `<meta property="og:image" content="${SITE.url}${esc(ogImage)}">\n` : ''}<meta name="color-scheme" content="light dark">
<script src="/assets/theme.js"></script>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/atom+xml" title="${esc(SITE.name)}" href="/feed.xml">
<link rel="stylesheet" href="/assets/page.css">
</head>
<body id="top">
<a class="skip" href="#main">Skip to content</a>
<header class="w-nav">
  <a class="w-home" href="/" aria-label="Home" title="Home">
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 9.5L12 3l9 6.5V20a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9.5z"/>
      <polyline points="9 22 9 12 15 12 15 22"/>
    </svg>
  </a>
  <div class="w-nav-right">
    <nav class="w-links" aria-label="Navigation">
      <a href="/writing/"${current === 'writing' ? ' aria-current="page"' : ''}>Writing</a>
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
<main id="main" class="w-main">
${body}
</main>
<footer class="w-foot" aria-label="Links">
  <a href="/feed.xml" aria-label="Atom Feed" title="Atom Feed"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/></svg></a>
  <a href="https://x.com/urbrainonsugar" target="_blank" rel="noopener" aria-label="X" title="X"><svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg></a>
  <a href="mailto:${esc(SITE.email)}" aria-label="Email" title="Email"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><polyline points="3 7 12 13 21 7"/></svg></a>
</footer>
</body>
</html>
`;

const md = new Marked({ gfm: true });
const posts = fs.readdirSync(postsDir)
  .filter(f => f.endsWith('.md') && !f.startsWith('_'))
  .map(f => {
    const slug = f.slice(0, -3);
    const { data, body } = parseFile(fs.readFileSync(path.join(postsDir, f), 'utf8'));
    if (!data.title) throw new Error(`writing/posts/${f}: missing title`);
    if (!data.date) throw new Error(`writing/posts/${f}: missing date`);
    return {
      slug,
      title: data.title,
      date: data.date,
      description: data.description || '',
      image: data.image || '',
      imageAlt: data.image_alt || data.title,
      unlisted: Boolean(data.unlisted),
      archived: Boolean(data.archived),
      path: `/writing/${slug}.html`,
      html: md.parse(body)
    };
  })
  .sort(byDate);

for (const post of posts) {
  const headerHtml = post.image
    ? `<header class="w-header w-header-has-thumb">
<div class="w-header-text">
<h1>${esc(post.title)}</h1>
<time class="w-date" datetime="${post.date}">${formatDate(post.date)}</time>
</div>
<img class="w-hero-thumb" src="${esc(post.image)}" width="112" height="112" alt="${esc(post.imageAlt)}" decoding="async">
</header>`
    : `<header class="w-header">
<h1>${esc(post.title)}</h1>
<time class="w-date" datetime="${post.date}">${formatDate(post.date)}</time>
</header>`;
  const html = pageShell({
    title: `${post.title} — ${SITE.name}`,
    description: post.description,
    urlPath: post.path,
    current: 'writing',
    ogType: 'article',
    ogImage: post.image,
    body: `<article class="w-article">
${headerHtml}
<div class="w-body">
${post.html}</div>
</article>`
  });
  fs.writeFileSync(path.join(outDir, `${post.slug}.html`), html);
}

const visible = posts.filter(p => !p.unlisted && !p.archived);
const anyThumb = visible.some(d => d.image);
const rows = visible.map(d => {
  const thumb = d.image
    ? `<img class="w-row-thumb" src="${esc(d.image)}" width="40" height="40" alt="" loading="lazy" decoding="async">`
    : (anyThumb ? `<span class="w-row-thumb w-row-thumb-empty" aria-hidden="true"></span>` : '');
  if (anyThumb) {
    return `<article class="w-row w-row-grid"><a class="w-row-link" href="${d.path}">${thumb}<span class="w-row-title">${esc(d.title)}</span><time class="w-row-date" datetime="${d.date}">${formatDate(d.date)}</time></a></article>`;
  }
  return `<article class="w-row"><a class="w-row-title" href="${d.path}">${esc(d.title)}</a><time class="w-row-date" datetime="${d.date}">${formatDate(d.date)}</time></article>`;
}).join('\n');

fs.writeFileSync(path.join(outDir, 'index.html'), pageShell({
  title: `Writing — ${SITE.name}`,
  description: 'Occasional notes and longer pieces.',
  urlPath: '/writing/',
  current: 'writing',
  body: `<h1 class="w-index-title">Posts</h1>\n<div class="w-posts">\n${rows}\n</div>`
}));

const abs = html => html.replace(/\b(src|href)="\/(?!\/)/g, `$1="${SITE.url}/`);
const feed = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:base="${SITE.url}/">
<title>${esc(SITE.author)}</title>
<link href="${SITE.url}/"/>
<link rel="self" href="${SITE.url}/feed.xml"/>
<id>${SITE.url}/</id>
<updated>${visible.length ? isoTs(visible[0].date) : new Date().toISOString()}</updated>
<author><name>${esc(SITE.author)}</name></author>
${visible.map(d => `<entry>
<title>${esc(d.title)}</title>
<link href="${SITE.url}${d.path}"/>
<id>${SITE.url}${d.path}</id>
<updated>${isoTs(d.date)}</updated>
${d.description ? `<summary>${esc(d.description)}</summary>\n` : ''}<content type="html">${esc(abs(d.html))}</content>
</entry>`).join('\n')}
</feed>
`;
fs.writeFileSync(path.join(siteDir, 'feed.xml'), feed);

const homeFile = path.join(siteDir, 'index.html');
if (fs.existsSync(homeFile)) {
  const home = fs.readFileSync(homeFile, 'utf8');
  const marker = /<!-- writing:start -->[\s\S]*?<!-- writing:end -->/;
  if (marker.test(home)) {
    const shortMonth = iso => { const [y, m] = iso.split('-'); return `${MONTHS[m - 1]} ${y}`; };
    const topPosts = visible.slice(0, 5);
    const homeHasThumb = topPosts.some(d => d.image);
    const homeRows = topPosts.map(d => {
      const thumb = d.image
        ? `<img class="w-thumb" src="${esc(d.image)}" width="40" height="40" alt="" loading="lazy" decoding="async">`
        : (homeHasThumb ? `<span class="w-thumb w-thumb-empty" aria-hidden="true"></span>` : '');
      return `        <li><a class="w-item${homeHasThumb ? ' w-item-has-thumb' : ''}" href="${d.path}">${thumb}<span class="w-item-title">${esc(d.title)}</span><span class="date">${shortMonth(d.date)}</span></a></li>`;
    }).join('\n');
    const block = `<!-- writing:start -->\n      <div class="sec-head">\n        <h2>Writing</h2>\n        <a href="/writing/">All (${visible.length})</a>\n      </div>\n      <ul class="w-list">\n${homeRows}\n      </ul>\n      <!-- writing:end -->`;
    fs.writeFileSync(homeFile, home.replace(marker, block));
  }
}

console.log(`Built ${posts.length} writing post(s) -> site/writing/ + site/feed.xml + site/index.html`);
