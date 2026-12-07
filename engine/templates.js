const { escapeHtml: esc, slugify, formatDate, formatShortDate, formatMonth, isoTimestamp } = require('./lib');

const LEMNISCATE = `<svg viewBox="0 0 130 100" fill="none" aria-hidden="true"><path d="M 101,50 C 101,64 80,64 65,50 C 50,36 29,36 29,50 C 29,64 50,64 65,50 C 80,36 101,36 101,50 Z" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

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
<button class="mode" type="button" aria-label="Switch between day and night mode" title="Day or night (press d)" data-switch><span class="to-dark">night</span><span class="to-light">day</span></button>
</header>`;

  const footer = `<footer class="bar foot">
<a href="#top">↑ Top</a>
<a href="/site.html">Index</a>
<a href="/feed.xml">Feed</a>
<a href="mailto:${esc(site.email)}">Email</a>
</footer>`;

  const shell = ({ title, description, path, robots, here, landing, body }) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">\n` : ''}<link rel="canonical" href="${site.url}${path}">
${robots ? `<meta name="robots" content="${esc(robots)}">\n` : ''}<meta property="og:type" content="${landing ? 'website' : 'article'}">
<meta property="og:title" content="${esc(title)}">
${description ? `<meta property="og:description" content="${esc(description)}">\n` : ''}<meta property="og:url" content="${site.url}${path}">
<meta name="color-scheme" content="light dark">
<script>
function applyTheme() {
  let theme = null;
  try { theme = localStorage.getItem('theme'); } catch {}
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
}
function toggleTheme() {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  const flip = () => {
    root.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('theme', root.dataset.theme); } catch {}
  };
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(flip);
  else flip();
}
applyTheme();
document.documentElement.classList.add('js');
addEventListener('pageshow', applyTheme);
document.addEventListener('prerenderingchange', applyTheme);
document.addEventListener('click', event => {
  if (event.target.closest('.mode, [data-dome-toggle]')) toggleTheme();
});
let openTerm = null;
function hideTip() {
  if (openTerm) openTerm.classList.remove('show');
  openTerm = null;
}
function showTip(term) {
  if (term === openTerm) return;
  hideTip();
  term.classList.add('show');
  openTerm = term;
  const tip = term.querySelector('.tip');
  const word = term.getClientRects()[0];
  const gap = 8;
  const left = Math.min(Math.max(gap, word.left + word.width / 2 - tip.offsetWidth / 2), innerWidth - tip.offsetWidth - gap);
  const above = word.top - tip.offsetHeight - gap;
  tip.style.left = left + 'px';
  tip.style.top = (above >= gap ? above : word.bottom + gap) + 'px';
}
document.addEventListener('pointerover', event => {
  const term = event.target.closest('.term');
  if (term) showTip(term);
});
document.addEventListener('pointerout', event => {
  const term = event.target.closest('.term');
  if (term && event.pointerType !== 'touch' && !term.contains(event.relatedTarget) && document.activeElement !== term) hideTip();
});
document.addEventListener('focusin', event => {
  const term = event.target.closest('.term');
  if (term) showTip(term);
});
document.addEventListener('focusout', event => {
  if (event.target.closest('.term')) hideTip();
});
document.addEventListener('pointerdown', event => {
  if (openTerm && !openTerm.contains(event.target)) hideTip();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') hideTip();
  if (event.key === 'd' && !event.metaKey && !event.ctrlKey && !event.altKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) {
    toggleTheme();
  }
});
addEventListener('scroll', hideTip, { passive: true });
addEventListener('resize', hideTip);
</script>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/atom+xml" title="${esc(site.name)}" href="/feed.xml">
<style>${css}</style>
<script type="speculationrules">{"prerender":[{"where":{"href_matches":"/*"},"eagerness":"moderate"}]}</script>
</head>
<body id="top"${landing ? ' class="is-home"' : ''}>
${landing ? body : `${header(here)}\n<main id="main">\n${body}\n</main>\n${footer}`}
</body>
</html>
`;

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
<span class="brand">${LEMNISCATE}<span>${esc(host(site.url))}${site.location ? ` · ${esc(site.location)}` : ''}</span></span>
<button class="mode" type="button" aria-label="Switch between day and night mode" title="Day or night (press d)" data-switch><span class="to-dark">night</span><span class="to-light">day</span></button>
</header>

<div class="plate-wrap" data-dome-toggle title="Click dome for day / night">
<img class="plate-light" src="/img/cenotaph-day.jpg" decoding="sync" fetchpriority="high" alt="Architectural cross-section of the Cenotaph for Newton, daylight">
<img class="plate-dark" src="/img/cenotaph-night.jpg" decoding="sync" fetchpriority="high" alt="Architectural cross-section of the Cenotaph for Newton, starry night">
<div class="dome-stars" aria-hidden="true">${DOME_STARS}</div>
</div>

<div class="folio-head">
<h1>${esc(title)}</h1>
<div class="folio-bio">${html}</div>
</div>

<main id="main">
<div class="two-col">
<section>
<div class="sec-head">
<h2>Now${latestNow ? ` · ${formatShortDate(latestNow.date)}` : ''}</h2>
<a href="/now/">Archive →</a>
</div>
<div class="now-snippet">${latestNow ? latestNow.html : ''}</div>
</section>

<section>
<div class="sec-head">
<h2>Built</h2>
<a href="/projects/">Details →</a>
</div>
<ul class="built-list">
${projects.map(builtRow).join('\n')}
</ul>
</section>
</div>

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
${site.links.map(link => `<a href="${esc(link.url)}" target="_blank" rel="noopener">${esc(link.label)}</a>`).join('\n')}
<a href="mailto:${esc(site.email)}">${esc(site.email)}</a>
<a href="/feed.xml">Feed</a>
</div>
</section>
</main>

<footer class="colophon">
<span>${esc(site.maxim || 'Problems are inevitable. Problems are soluble.')}</span>
<span data-switch>press d for day/night</span>
</footer>
</div>`
  });

  const page = doc => shell({
    title: `${doc.title} — ${site.name}`,
    description: doc.description,
    path: doc.path,
    robots: doc.robots,
    here: doc.path,
    body: `<h1>${esc(doc.title)}</h1>
<div class="prose">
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

  const list = (collection, introHtml, introText, docs) => shell({
    title: `${collection.title} — ${site.name}`,
    description: introText,
    path: collection.index,
    here: collection.index,
    body: `<h1>${esc(collection.title)} <span class="count">${docs.length}</span></h1>
${intro(introHtml)}<ul class="rows${collection.showDate ? ' dated' : ''}">
${docs.map(doc => row(doc, collection)).join('\n')}
</ul>`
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
      ? [`<time datetime="${doc.date}">${formatDate(doc.date)}</time>`, `${doc.minutes} min read`, doc.tags.length && tagLinks(doc.tags)]
      : [doc.url && `<a class="out" href="${esc(doc.url)}" target="_blank" rel="noopener">${esc(host(doc.url))}</a>`, doc.download && `<a href="${esc(doc.download)}" download>macOS (.dmg)</a>`, doc.description && esc(doc.description)];
    return parts.filter(Boolean).join(' · ');
  };

  const pager = (collection, before, after) => {
    const [first, second] = collection.showDate ? ['Newer', 'Older'] : ['Previous', 'Next'];
    const link = (doc, label, rel) => (doc ? `<a href="${doc.path}" rel="${rel}"><span>${label}</span>${esc(doc.title)}</a>` : '<span></span>');
    return `<nav class="pager" aria-label="More ${collection.title.toLowerCase()}">
${link(before, first, 'prev')}
<a href="${collection.index}">All ${collection.title.toLowerCase()}</a>
${link(after, second, 'next')}
</nav>`;
  };

  const item = (doc, collection, before, after) => shell({
    title: `${doc.title} — ${site.name}`,
    description: doc.description,
    path: doc.path,
    robots: doc.robots,
    here: collection.index,
    body: `<article>
<h1>${esc(doc.title)}</h1>
<p class="meta">${meta(doc, collection)}</p>
${contents(doc.headings)}<div class="prose">
${doc.html}</div>
</article>
${pager(collection, before, after)}`
  });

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

  const everything = ({ pages, projects, writing, nowDocs, tags }) => shell({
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
    here: '',
    body: `<h1>Not found</h1>
<p>Nothing lives at this address. Return <a href="/">home</a> or view the <a href="/site.html">index</a>.</p>`
  });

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
${doc.description ? `<summary>${esc(doc.description)}</summary>\n` : ''}<content type="html">${esc(doc.html.replace(/<span class="tip"[^>]*>([\s\S]*?)<\/span>/g, ' ($1)'))}</content>
</entry>`).join('\n')}
</feed>
`;

  return { home, page, list, item, now, everything, tags, notFound, feed };
};
