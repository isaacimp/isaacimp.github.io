const fs = require('fs');
const path = require('path');
const { Marked } = require('marked');
const {
  readFile, readFolder, parseNowLog, writeFile, stripTags, readingMinutes,
  addHeadingIds, escapeHtml, isValidDate, imageDimensions, minifyCss
} = require('./lib');
const createTemplates = require('./templates');

const root = path.resolve(__dirname, '..');
const contentDir = path.join(root, 'content');
const distDir = path.join(root, 'dist');

const site = JSON.parse(fs.readFileSync(path.join(contentDir, 'site.json'), 'utf8'));
const css = minifyCss(fs.readFileSync(path.join(root, 'theme', 'style.css'), 'utf8'));
const templates = createTemplates({ site, css });

const byDate = (a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug);
const byOrder = (a, b) => a.order - b.order || byDate(a, b);

const collections = [
  { dir: 'writing', title: 'Writing', index: '/writing/', url: slug => `/writing/${slug}.html`, showDate: true, sort: byDate },
  { dir: 'projects', title: 'Projects', index: '/projects/', url: slug => `/projects/${slug}.html`, sort: byOrder }
];

const errors = [];
const output = new Map();
const listed = [];

let termCount = 0;

const md = new Marked({
  gfm: true,
  renderer: {
    image({ href, title, text }) {
      let dims = null;
      if (href && href.startsWith('/img/')) {
        dims = imageDimensions(path.join(contentDir, href.slice(1)));
      }
      const attrs = [
        `src="${escapeHtml(href)}"`,
        `alt="${escapeHtml(text || '')}"`,
        title ? `title="${escapeHtml(title)}"` : '',
        dims ? `width="${dims.width}" height="${dims.height}"` : '',
        'loading="lazy"',
        'decoding="async"'
      ].filter(Boolean).join(' ');
      return `<img ${attrs}>`;
    },
    listitem(item) {
      if (!item.task) return false;
      const checked = item.checked ? ' checked' : '';
      const inlineTokens = [];
      const blockTokens = [];
      for (const token of item.tokens) {
        if (token.type === 'checkbox') continue;
        if (token.type === 'list') blockTokens.push(token);
        else inlineTokens.push(token);
      }
      const label = this.parser.parse(inlineTokens, false).trim();
      const nested = blockTokens.length ? `\n${this.parser.parse(blockTokens, false)}` : '';
      return `<li class="task"><label><input${checked} disabled type="checkbox"> ${label}</label>${nested}</li>\n`;
    }
  },
  extensions: [{
    name: 'term',
    level: 'inline',
    start(src) { return src.indexOf('[['); },
    tokenizer(src) {
      const match = src.match(/^\[\[([^|\]]+)\|([^\]]+)\]\]/);
      if (match) {
        return { type: 'term', raw: match[0], word: match[1].trim(), explanation: match[2].trim() };
      }
    },
    renderer(token) {
      termCount += 1;
      const id = `term-${termCount}`;
      return `<span class="term" tabindex="0" aria-describedby="${id}">${escapeHtml(token.word)}<span class="tip" id="${id}" role="tooltip">${escapeHtml(token.explanation)}</span></span>`;
    }
  }]
});

const render = markdown => md.parse(markdown);

function add(urlPath, html, robots, unlisted) {
  const file = urlPath.endsWith('/') ? `${urlPath.slice(1)}index.html` : urlPath.slice(1);
  if (output.has(file)) throw new Error(`two pages write ${file}`);
  output.set(file, html);
  if (!robots && !unlisted && urlPath !== '/404.html') listed.push(urlPath);
}

function toDoc({ slug, data, body }, collection) {
  const date = data.date || '';
  if (!data.title) throw new Error('missing title');
  if (collection.showDate && !isValidDate(date)) throw new Error(`date "${date}" is not a valid YYYY-MM or YYYY-MM-DD date`);
  if (date && !collection.showDate && !isValidDate(date)) throw new Error(`date "${date}" is not a valid YYYY-MM or YYYY-MM-DD date`);
  const { html, headings } = addHeadingIds(render(body));
  return {
    slug,
    title: data.title,
    date,
    description: data.description,
    tags: data.tags || [],
    robots: data.robots,
    unlisted: Boolean(data.unlisted),
    archived: Boolean(data.archived),
    url: data.url,
    download: data.download,
    order: data.order === undefined ? 999 : Number(data.order),
    path: collection.url(slug),
    minutes: readingMinutes(html),
    headings,
    html
  };
}

function load(collection) {
  const intro = render(readFile(path.join(contentDir, collection.dir, 'index.md')).body).trim();
  const docs = [];
  for (const source of readFolder(path.join(contentDir, collection.dir))) {
    try {
      docs.push(toDoc(source, collection));
    } catch (error) {
      errors.push(`${path.relative(root, source.file)}: ${error.message}`);
    }
  }
  docs.sort(collection.sort);
  return { collection, introHtml: intro, introText: stripTags(intro) || undefined, docs };
}

function loadNow() {
  const file = path.join(contentDir, 'now.md');
  const parsed = readFile(file);
  const { intro, entries } = parseNowLog(parsed.body);
  const docs = [];
  for (const entry of entries) {
    if (!isValidDate(entry.date)) {
      errors.push(`${path.relative(root, file)}: invalid date heading "${entry.date}"`);
      continue;
    }
    docs.push({
      slug: entry.slug,
      date: entry.date,
      html: render(entry.body)
    });
  }
  docs.sort(byDate);
  const introHtml = intro ? render(intro).trim() : '';
  return {
    collection: { dir: 'now', title: parsed.data.title || 'Now', index: '/now/' },
    introHtml,
    introText: parsed.data.description || stripTags(introHtml) || undefined,
    docs
  };
}

function loadPages() {
  const pages = [];
  for (const { slug, file, data, body } of readFolder(contentDir, ['now.md'])) {
    if (!data.title) {
      errors.push(`${path.relative(root, file)}: missing title`);
      continue;
    }
    const { html } = addHeadingIds(render(body));
    pages.push({
      title: data.title,
      description: data.description,
      robots: data.robots,
      unlisted: Boolean(data.unlisted),
      archived: Boolean(data.archived),
      path: `/${slug}.html`,
      html
    });
  }
  return pages;
}

function tagGroups(writing) {
  const groups = new Map();
  for (const doc of writing) {
    for (const tag of doc.tags) groups.set(tag, [...(groups.get(tag) || []), doc]);
  }
  return [...groups.keys()].sort().map(tag => ({ tag, docs: groups.get(tag).sort(byDate) }));
}

function sitemap() {
  const urls = listed.map(urlPath => `  <url><loc>${site.url}${urlPath}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

function copyStatic() {
  const copies = [['theme/favicon.svg', 'favicon.svg'], ['content/img', 'img'], ['content/pdfs', 'pdfs'], ['library', 'library'], ['reading', 'reading']];
  for (const [from, to] of copies) {
    if (fs.existsSync(path.join(root, from))) fs.cpSync(path.join(root, from), path.join(distDir, to), { recursive: true });
  }
  const publicDir = path.join(root, 'public');
  if (fs.existsSync(publicDir)) {
    for (const name of fs.readdirSync(publicDir)) fs.cpSync(path.join(publicDir, name), path.join(distDir, name), { recursive: true });
  }
}

const home = readFile(path.join(contentDir, 'index.md'));
const pages = loadPages();
const loaded = collections.map(load);
const nowData = loadNow();
const writingData = loaded.find(({ collection }) => collection.dir === 'writing');
const projectsData = loaded.find(({ collection }) => collection.dir === 'projects');
const writing = writingData ? writingData.docs.filter(doc => !doc.unlisted && !doc.archived) : [];
const projects = projectsData ? projectsData.docs.filter(doc => !doc.unlisted && !doc.archived) : [];
const archivedWriting = writingData ? writingData.docs.filter(doc => !doc.unlisted && doc.archived) : [];
const archivedProjects = projectsData ? projectsData.docs.filter(doc => !doc.unlisted && doc.archived) : [];
const activePages = pages.filter(p => !p.unlisted && !p.archived);
const archivedPages = pages.filter(p => !p.unlisted && p.archived);
const tags = tagGroups(writing);

add('/', templates.home({
  title: home.data.title || site.author,
  description: home.data.description,
  html: render(home.body),
  latestNow: nowData.docs[0],
  projects,
  writing
}));

for (const page of pages) add(page.path, templates.page(page), page.robots, page.unlisted);

for (const { collection, introHtml, introText, docs } of loaded) {
  const visible = docs.filter(doc => !doc.unlisted && !doc.archived);
  const archived = docs.filter(doc => !doc.unlisted && doc.archived);
  add(collection.index, templates.list(collection, introHtml, introText, visible, archived.length));
  docs.forEach(doc => {
    const group = doc.archived ? archived : visible;
    const idx = group.indexOf(doc);
    const before = idx > 0 ? group[idx - 1] : null;
    const after = idx >= 0 && idx < group.length - 1 ? group[idx + 1] : null;
    add(doc.path, templates.item(doc, collection, before, after), doc.robots, doc.unlisted);
  });
}

add('/archive/', templates.archive({
  projects: archivedProjects,
  writing: archivedWriting,
  pages: archivedPages,
  projectCollection: projectsData.collection,
  writingCollection: writingData.collection
}));

add(nowData.collection.index, templates.now(nowData.collection, nowData.introHtml, nowData.introText, nowData.docs));
add('/site.html', templates.everything({
  pages: activePages,
  projects,
  writing,
  archived: [...archivedProjects, ...archivedWriting, ...archivedPages],
  nowDocs: nowData.docs,
  tags
}));
add('/tags/', templates.tags(tags));
if (fs.existsSync(path.join(root, 'reading', 'index.html'))) listed.push('/reading/');
add('/404.html', templates.notFound());
output.set('feed.xml', templates.feed(writing));
output.set('sitemap.xml', sitemap());

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}

fs.rmSync(distDir, { recursive: true, force: true });
for (const [file, content] of output) writeFile(path.join(distDir, file), content);
copyStatic();

console.log(`${output.size} files written to dist/`);
