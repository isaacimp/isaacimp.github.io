const { escapeHtml: esc, slugify, formatDate, formatShortDate, formatMonth, isoTimestamp } = require('./lib');

const LEMNISCATE = `<svg viewBox="0 0 130 100" fill="none" aria-hidden="true"><path d="M 101,50 C 101,64 80,64 65,50 C 50,36 29,36 29,50 C 29,64 50,64 65,50 C 80,36 101,36 101,50 Z" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const DAY_NIGHT_SUB = `<button class="plate-toggle" type="button" aria-label="Switch between day and night" title="Switch day / night" data-switch><span class="dn-day">Day</span><span class="dn-sep"> / </span><span class="dn-night">Night</span></button>`;
const PLATE_CAPTION = `<button class="plate-caption" type="button" aria-label="Switch between day and night" title="Switch day / night" data-switch><span class="dn-day">Day</span><span class="dn-sep"> / </span><span class="dn-night">Night</span></button>`;

const DOME_STARS = [
  ['28%', '22%', '0s', '7s'],
  ['62%', '18%', '2.1s', '9s'],
  ['45%', '31%', '4.2s', '11s'],
  ['72%', '38%', '1.3s', '8s'],
  ['22%', '46%', '3.5s', '10s'],
  ['53%', '14%', '5.4s', '7.5s'],
  ['36%', '55%', '0.8s', '9.5s'],
  ['66%', '56%', '2.9s', '8.5s']
].map(([l, t, d, dur]) => `<span class="star" style="left:${l};top:${t};animation-delay:${d};animation-duration:${dur}"></span>`).join('');

module.exports = function createTemplates({ site, css }) {
  const host = url => new URL(url).host;
  const isHere = (p, here) => (p === here ? ' aria-current="page"' : '');
  const tagLinks = tags => tags.map(tag => `<a href="/tags/#${slugify(tag)}">${esc(tag)}</a>`).join(', ');

  const header = here => `<a class="skip" href="#main">Skip to content</a>
<header class="bar">
<a class="brand" href="/">${LEMNISCATE}<span>${esc(site.name)}</span></a>
<nav aria-label="Site">
${site.nav.map(item => `<a href="${item.path}"${isHere(item.path, here)}>${esc(item.label)}</a>`).join('\n')}
</nav>
${DAY_NIGHT_SUB}
</header>`;

  const footer = `<footer class="bar foot">
<a href="#top">↑ Top</a>
<a href="/site.html">Index</a>
<a href="/feed.xml">Feed</a>
<a href="mailto:${esc(site.email)}">Email</a>
</footer>`;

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
      where: {
        and: [
          { href_matches: '/*' },
          { not: { href_matches: '/downloads/*' } },
          { not: { href_matches: '/pdfs/*' } },
          { not: { href_matches: '/feed.xml' } },
          { not: { selector_matches: '[download]' } }
        ]
      },
      eagerness: 'moderate'
    }]
  });

  const shell = ({ title, description, path, robots, here, landing, ogType = 'website', canonical = true, body }) => {
    const hasTerms = body.includes('class="term"');
    const ogBlock = canonical ? `<link rel="canonical" href="${site.url}${path}">
<meta property="og:site_name" content="${esc(site.author)}">
<meta property="og:type" content="${ogType}">
<meta property="og:title" content="${esc(title)}">
${description ? `<meta property="og:description" content="${esc(description)}">\n` : ''}<meta property="og:url" content="${site.url}${path}">
<meta property="og:image" content="${site.url}/img/cenotaph-day.jpg">
<meta property="og:image:width" content="1120">
<meta property="og:image:height" content="625">
<meta name="twitter:card" content="summary_large_image">
` : '';
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">\n` : ''}${robots ? `<meta name="robots" content="${esc(robots)}">\n` : ''}${ogBlock}<meta name="color-scheme" content="light dark">
<script>
${themeScript}${hasTerms ? `\n${tipScript}` : ''}
</script>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/atom+xml" title="${esc(site.name)}" href="/feed.xml">
<style>${css}</style>
<script type="speculationrules">${specRules}</script>
</head>
<body id="top"${landing ? ' class="is-home"' : ''}>
${landing ? body : `${header(here)}\n<main id="main">\n${body}\n</main>\n${footer}`}
</body>
</html>
`;
  };

  const builtRow = doc => {
    const href = doc.download ? doc.path : (doc.url || doc.path);
    const ext = !doc.download && doc.url ? ' target="_blank" rel="noopener"' : '';
    const extra = doc.download ? ` <a class="dl-tag" href="${esc(doc.download)}" download>(.dmg)</a>` : '';
    const desc = doc.description ? `<span class="desc">— ${esc(doc.description.replace(/\.$/, ''))}</span>` : '';
    return `<li><a href="${esc(href)}"${ext}>${esc(doc.title)}</a>${extra} ${desc}</li>`;
  };

  const home = ({ title, description, html, latestNow, projects, writing }) => shell({
    title: site.author,
    description,
    path: '/',
    landing: true,
    body: `<a class="skip" href="#main">Skip to content</a>
<div class="folio">
<header class="folio-top">
<span class="brand">${LEMNISCATE}<span>${esc(host(site.url))}${site.location ? ` · ${esc(site.location)}` : ''}</span><span class="top-sep" aria-hidden="true">·</span><a class="top-link" href="/reading/">Reading</a></span>
</header>

<div class="cenotaph-stage">
<svg class="orbit-diagram" viewBox="0 0 732 340" fill="none" aria-hidden="true">
<ellipse class="orbit-path" cx="366" cy="196" rx="266" ry="152"/>
<ellipse class="orbit-path-inner" cx="366" cy="196" rx="210" ry="118"/>
</svg>
<nav class="orbit-nav" aria-label="Site navigation">
${site.nav.slice(0, 6).map((item, idx) => `<a class="orbit-planet p-${idx}${idx < 3 ? ' is-west' : ' is-east'}" href="${item.path}"><span class="p-dot" aria-hidden="true"></span><span class="p-label">${esc(item.label)}</span></a>`).join('\n')}
</nav>
<div class="plate-wrap" data-dome-toggle title="Switch between day and night">
<img class="plate-light" src="/img/cenotaph-day.webp" width="1120" height="626" decoding="sync" fetchpriority="high" alt="Architectural cross-section of the Cenotaph for Newton, daylight">
<img class="plate-dark" src="/img/cenotaph-night.webp" width="1120" height="626" decoding="sync" aria-hidden="true" alt="Architectural cross-section of the Cenotaph for Newton, starry night">
<img class="dome-preview dome-preview-night" src="/img/cenotaph-night.webp" width="1120" height="626" decoding="sync" aria-hidden="true" alt="">
<img class="dome-preview dome-preview-day" src="/img/cenotaph-day.webp" width="1120" height="626" decoding="sync" aria-hidden="true" alt="">
<div class="dome-stars" aria-hidden="true">${DOME_STARS}</div>
</div>
<div class="caption-row">${PLATE_CAPTION}</div>
</div>

<div class="folio-head">
<h1>${esc(title)}</h1>
<div class="folio-bio">${html}</div>
</div>

<main id="main">
<section class="block">
<div class="sec-head">
<h2>Now${latestNow ? ` · ${formatShortDate(latestNow.date)}` : ''}</h2>
<a href="/now/">Archive →</a>
</div>
<div class="now-snippet">${latestNow ? latestNow.html : ''}</div>
</section>

<section class="block">
<div class="sec-head">
<h2>Built</h2>
<a href="/projects/">Details →</a>
</div>
<ul class="built-list">
${projects.map(builtRow).join('\n')}
</ul>
</section>

<section class="block">
<div class="sec-head">
<h2>Writing</h2>
<a href="/writing/">All (${writing.length})</a>
</div>
<ul class="w-list">
${writing.map(doc => `<li><a href="${doc.path}">${esc(doc.title)}</a><span class="date">${formatMonth(doc.date)}</span></li>`).join('\n')}
</ul>
</section>

<section class="block">
<div class="sec-head"><h2>Elsewhere</h2></div>
<div class="elsewhere">
<a href="/uses.html">Uses</a>
<a href="/bookmarks.html">Bookmarks</a>
<a href="/archive/">Archive</a>
${site.links.map(link => `<a href="${esc(link.url)}" target="_blank" rel="noopener">${esc(link.label)}</a>`).join('\n')}
<a href="mailto:${esc(site.email)}">${esc(site.email)}</a>
<a href="/feed.xml">Feed</a>
</div>
</section>
</main>

<footer class="colophon">
<span>${esc(site.maxim || 'Problems are inevitable. Problems are soluble.')}</span>
</footer>
</div>`
  });

  const page = doc => shell({
    title: `${doc.title} — ${site.name}`,
    description: doc.description,
    path: doc.path,
    robots: doc.robots,
    here: doc.archived ? '/archive/' : doc.path,
    body: `<h1>${esc(doc.title)}</h1>
${doc.archived ? '<p class="meta"><a href="/archive/">Archived</a></p>\n' : ''}<div class="prose">
${doc.html}</div>`
  });

  const intro = html => (html ? `<div class="intro">\n${html}</div>\n` : '');

  const row = (doc, collection) => {
    const when = collection.showDate ? `<time datetime="${doc.date}">${formatMonth(doc.date)}</time>` : '';
    const side = collection.showDate
      ? `<span class="size">${doc.minutes} min</span>`
      : doc.url ? `<a class="out" href="${esc(doc.url)}" target="_blank" rel="noopener">${esc(host(doc.url))}</a>`
        : doc.download ? `<span class="size">macOS app</span>` : '';
    const about = doc.description ? `<p>${esc(doc.description)}</p>` : '';
    return `<li>${when}<a class="title" href="${doc.path}">${esc(doc.title)}</a>${side}${about}</li>`;
  };

  const list = (collection, introHtml, introText, docs, archivedCount = 0) => shell({
    title: `${collection.title} — ${site.name}`,
    description: introText,
    path: collection.index,
    here: collection.index,
    body: `<h1>${esc(collection.title)} <span class="count">${docs.length}</span></h1>
${intro(introHtml)}<ul class="rows${collection.showDate ? ' dated' : ''}">
${docs.map(doc => row(doc, collection)).join('\n')}
</ul>${archivedCount ? `\n<p class="archive-note"><a href="/archive/">${archivedCount} archived →</a></p>` : ''}`
  });

  const contents = headings => (headings.length < 3 ? '' : `<nav class="toc" aria-label="Contents">
<p>Contents</p>
<ol>
${headings.map(heading => `<li><a href="#${heading.id}">${esc(heading.text)}</a></li>`).join('\n')}
</ol>
</nav>
`);

  const meta = (doc, collection) => {
    const parts = collection.showDate
      ? [doc.archived && '<a href="/archive/">Archived</a>', `<time datetime="${doc.date}">${formatDate(doc.date)}</time>`, `${doc.minutes} min read`, doc.tags.length && tagLinks(doc.tags)]
      : [doc.archived && '<a href="/archive/">Archived</a>', doc.url && `<a class="out" href="${esc(doc.url)}" target="_blank" rel="noopener">${esc(host(doc.url))}</a>`, doc.download && `<a href="${esc(doc.download)}" download>macOS (.dmg)</a>`, doc.description && esc(doc.description)];
    return parts.filter(Boolean).join(' · ');
  };

  const pager = (collection, before, after, isArchived = false) => {
    const [first, second] = collection.showDate ? ['Newer', 'Older'] : ['Previous', 'Next'];
    const link = (doc, label, rel) => (doc ? `<a href="${doc.path}" rel="${rel}"><span>${label}</span>${esc(doc.title)}</a>` : '<span></span>');
    const center = isArchived
      ? '<a href="/archive/">Archive</a>'
      : `<a href="${collection.index}">All ${collection.title.toLowerCase()}</a>`;
    return `<nav class="pager" aria-label="More ${collection.title.toLowerCase()}">
${link(before, first, 'prev')}
${center}
${link(after, second, 'next')}
</nav>`;
  };

  const item = (doc, collection, before, after) => shell({
    title: `${doc.title} — ${site.name}`,
    description: doc.description,
    path: doc.path,
    robots: doc.robots,
    here: doc.archived ? '/archive/' : collection.index,
    ogType: collection.showDate ? 'article' : 'website',
    body: `<article>
<h1>${esc(doc.title)}</h1>
<p class="meta">${meta(doc, collection)}</p>
${contents(doc.headings)}<div class="prose">
${doc.html}</div>
</article>
${pager(collection, before, after, doc.archived)}`
  });

  const archive = ({ projects, writing, pages, projectCollection, writingCollection }) => {
    const total = projects.length + writing.length + pages.length;
    const sections = [];
    if (projects.length) {
      sections.push(`<section>
<h2>Projects <span class="count">${projects.length}</span></h2>
<ul class="rows">
${projects.map(doc => row(doc, projectCollection)).join('\n')}
</ul>
</section>`);
    }
    if (writing.length) {
      sections.push(`<section>
<h2>Writing <span class="count">${writing.length}</span></h2>
<ul class="rows dated">
${writing.map(doc => row(doc, writingCollection)).join('\n')}
</ul>
</section>`);
    }
    if (pages.length) {
      sections.push(`<section>
<h2>Pages <span class="count">${pages.length}</span></h2>
<ul class="rows">
${pages.map(doc => `<li><a class="title" href="${doc.path}">${esc(doc.title)}</a>${doc.description ? `<p>${esc(doc.description)}</p>` : ''}</li>`).join('\n')}
</ul>
</section>`);
    }
    return shell({
      title: `Archive — ${site.name}`,
      description: `Older stuff from ${site.name}.`,
      path: '/archive/',
      here: '/archive/',
      body: `<h1>Archive <span class="count">${total}</span></h1>
<div class="intro">
<p>Older stuff.</p>
</div>
${sections.length ? sections.join('\n') : '<p class="meta">Nothing archived yet.</p>'}`
    });
  };

  const now = (collection, introHtml, introText, entries) => shell({
    title: `${collection.title} — ${site.name}`,
    description: introText,
    path: collection.index,
    here: collection.index,
    body: `<h1>${esc(collection.title)}</h1>
${intro(introHtml)}${entries.map(entry => `<section class="entry" id="${entry.slug}">
<h2><a href="#${entry.slug}">${formatDate(entry.date)}</a></h2>
<div class="prose">
${entry.html}</div>
</section>`).join('\n')}`
  });

  const branch = (label, p, children = [], style = '') => {
    const name = p ? `<a href="${esc(p)}">${esc(label)}</a>` : esc(label);
    if (!children.length) return `<li>${name}</li>`;
    return `<li>${name} <span class="count">${children.length}</span>
<ul${style ? ` class="${style}"` : ''}>
${children.map(([childLabel, childPath]) => `<li><a href="${esc(childPath)}">${esc(childLabel)}</a></li>`).join('\n')}
</ul></li>`;
  };

  const everything = ({ pages, projects, writing, archived = [], nowDocs, tags }) => shell({
    title: `Index — ${site.name}`,
    description: `Index page for ${site.name}.`,
    path: '/site.html',
    here: '/site.html',
    body: `<h1>Index</h1>
<ul class="tree">
${branch('Home', '/')}
${branch('Now', '/now/', nowDocs.map(doc => [formatDate(doc.date), `/now/#${doc.slug}`]), 'inline')}
${branch('Projects', '/projects/', projects.map(doc => [doc.title, doc.path]))}
${branch('Writing', '/writing/', writing.map(doc => [doc.title, doc.path]))}
${branch('Reading', '/reading/')}
${branch('Archive', '/archive/', archived.map(doc => [doc.title, doc.path]))}
${pages.map(doc => branch(doc.title, doc.path)).join('\n')}
${branch('Tags', '/tags/', tags.map(group => [group.tag, `/tags/#${slugify(group.tag)}`]), 'inline')}
${branch('Feed', '/feed.xml')}
${branch('Elsewhere', '', [...site.links.map(link => [link.label, link.url]), ['Email', `mailto:${site.email}`]])}
</ul>`
  });

  const tags = groups => shell({
    title: `Tags — ${site.name}`,
    description: `Everything on ${site.name} by tag.`,
    path: '/tags/',
    here: '/writing/',
    body: `<h1>Tags</h1>
${groups.map(group => `<section class="tag" id="${slugify(group.tag)}">
<h2>${esc(group.tag)} <span class="count">${group.docs.length}</span></h2>
<ul class="rows dated">
${group.docs.map(doc => `<li><time datetime="${doc.date}">${formatMonth(doc.date)}</time><a class="title" href="${doc.path}">${esc(doc.title)}</a><span class="size">${doc.minutes} min</span></li>`).join('\n')}
</ul>
</section>`).join('\n')}`
  });

  const notFound = () => shell({
    title: `Not found — ${site.name}`,
    path: '/404.html',
    robots: 'noindex',
    canonical: false,
    here: '',
    body: `<h1>Not found</h1>
<p>Nothing lives at this address. Return <a href="/">home</a> or view the <a href="/site.html">index</a>.</p>`
  });

  const absolutizeUrls = html => html.replace(/\b(src|href)="\/(?!\/)/g, `$1="${site.url}/`);

  const feed = docs => `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:base="${site.url}/">
<title>${esc(site.author)}</title>
<link href="${site.url}/"/>
<link rel="self" href="${site.url}/feed.xml"/>
<id>${site.url}/</id>
<updated>${docs.length ? isoTimestamp(docs[0].date) : new Date().toISOString()}</updated>
<author><name>${esc(site.author)}</name></author>
${docs.map(doc => `<entry>
<title>${esc(doc.title)}</title>
<link href="${site.url}${doc.path}"/>
<id>${site.url}${doc.path}</id>
<updated>${isoTimestamp(doc.date)}</updated>
${doc.description ? `<summary>${esc(doc.description)}</summary>\n` : ''}<content type="html">${esc(absolutizeUrls(doc.html.replace(/<span class="tip"[^>]*>([\s\S]*?)<\/span>/g, ' ($1)')))}</content>
</entry>`).join('\n')}
</feed>
`;

  return { home, page, list, item, archive, now, everything, tags, notFound, feed };
};
