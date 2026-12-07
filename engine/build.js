const fs = require('fs');
const path = require('path');
const { marked } = require('marked');
const { readFile, readFolder, parseNowLog, writeFile, stripTags, readingMinutes, addHeadingIds, escapeHtml } = require('./lib');
const createTemplates = require('./templates');

const root = path.resolve(__dirname, '..');
const contentDir = path.join(root, 'content');
const distDir = path.join(root, 'dist');

const site = JSON.parse(fs.readFileSync(path.join(contentDir, 'site.json'), 'utf8'));
const css = fs.readFileSync(path.join(root, 'theme', 'style.css'), 'utf8').replace(/\n\s*/g, '');
const templates = createTemplates({ site, css });

const byDate = (a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug);
const byOrder = (a, b) => a.order - b.order || byDate(a, b);

const collections = [
  { dir: 'articles', title: 'Articles', index: '/articles/', url: slug => `/${slug}.html`, showDate: true, sort: byDate },
  { dir: 'posts', title: 'Posts', index: '/posts/', url: slug => `/posts/${slug}.html`, showDate: true, sort: byDate },
  { dir: 'projects', title: 'Projects', index: '/projects/', url: slug => `/projects/${slug}.html`, sort: byOrder }
];

const errors = [];
const output = new Map();
const listed = [];

let termCount = 0;

const markTerms = markdown => markdown.replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, (match, word, explanation) => {
  termCount += 1;
  const id = `term-${termCount}`;
  return `<span class="term" tabindex="0" aria-describedby="${id}">${escapeHtml(word.trim())}<span class="tip" id="${id}" role="tooltip">${escapeHtml(explanation.trim())}</span></span>`;
});

const render = markdown => marked.parse(markTerms(markdown), { gfm: true })
  .replace(/<li><input ((?:checked="" )?)disabled="" type="checkbox">([\s\S]*?)<\/li>/g, '<li class="task"><label><input $1disabled type="checkbox">$2</label></li>');

function add(urlPath, html, robots, unlisted) {
  const file = urlPath.endsWith('/') ? `${urlPath.slice(1)}index.html` : urlPath.slice(1);
  if (output.has(file)) throw new Error(`two pages write ${file}`);
  output.set(file, html);
  if (!robots && !unlisted && urlPath !== '/404.html') listed.push(urlPath);
}

function toDoc({ slug, data, body }, collection) {
  const date = data.date || '';
  if (!data.title) throw new Error('missing title');
  if (collection.showDate && !/^\d{4}-\d{2}(-\d{2})?$/.test(date)) throw new Error(`date "${date}" is not like 2026-10-28`);
  const { html, headings } = addHeadingIds(render(body));
  return {
    slug,
    title: data.title,
    date,
    description: data.description,
    tags: data.tags || [],
    robots: data.robots,
    unlisted: Boolean(data.unlisted),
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
  const docs = entries
    .map(entry => ({
      slug: entry.slug,
      date: entry.date,
      html: render(entry.body)
    }))
    .sort(byDate);
  const introHtml = intro ? render(intro).trim() : '';
  return {
    collection: { dir: 'now', title: parsed.data.title || 'Now', index: '/now/' },
    introHtml,
    introText: parsed.data.description || stripTags(introHtml) || undefined,
    docs
  };
}

function loadPages() {
  return readFolder(contentDir, ['now.md']).map(({ slug, data, body }) => ({
    title: data.title,
    description: data.description,
    robots: data.robots,
    path: `/${slug}.html`,
    html: render(body)
  }));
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
  const copies = [['theme/favicon.svg', 'favicon.svg'], ['content/img', 'img'], ['content/pdfs', 'pdfs']];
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
const projectsData = loaded.find(({ collection }) => collection.dir === 'projects');
const writing = loaded
  .filter(({ collection }) => collection.showDate)
  .flatMap(({ docs }) => docs)
  .filter(doc => !doc.unlisted)
  .sort(byDate);
const tags = tagGroups(writing);

const writingCollection = { dir: 'writing', title: 'Writing', index: '/writing/', showDate: true };

add('/', templates.home({
  title: home.data.title || site.author,
  description: home.data.description,
  html: render(home.body),
  latestNow: nowData.docs[0],
  projects: projectsData ? projectsData.docs : [],
  writing
}));

for (const page of pages) add(page.path, templates.page(page), page.robots);

add('/writing/', templates.list(
  writingCollection,
  '<p>Occasional notes and longer pieces.</p>',
  'Occasional notes and longer pieces.',
  writing
));

for (const { collection, introHtml, introText, docs } of loaded) {
  const visible = docs.filter(doc => !doc.unlisted);
  add(collection.index, templates.list(collection, introHtml, introText, visible));
  docs.forEach(doc => {
    const navList = collection.showDate && !doc.unlisted ? writing : visible;
    const navCollection = collection.showDate ? writingCollection : collection;
    const idx = navList.indexOf(doc);
    const before = idx > 0 ? navList[idx - 1] : null;
    const after = idx >= 0 && idx < navList.length - 1 ? navList[idx + 1] : null;
    add(doc.path, templates.item(doc, navCollection, before, after), doc.robots, doc.unlisted);
  });
}

add(nowData.collection.index, templates.now(nowData.collection, nowData.introHtml, nowData.introText, nowData.docs));
add('/site.html', templates.everything({
  pages,
  projects: projectsData ? projectsData.docs : [],
  writing,
  nowDocs: nowData.docs,
  tags
}));
add('/tags/', templates.tags(tags));
add('/404.html', templates.notFound());
output.set('feed.xml', templates.feed(writing));
output.set('sitemap.xml', sitemap());

fs.rmSync(distDir, { recursive: true, force: true });
for (const [file, content] of output) writeFile(path.join(distDir, file), content);
copyStatic();

console.log(`${output.size} files written to dist/`);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
}
