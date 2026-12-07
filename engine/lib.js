const fs = require('fs');
const path = require('path');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WORDS_PER_MINUTE = 230;

const escapeHtml = value => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const stripTags = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const slugify = text => text.toLowerCase().replace(/&[a-z]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const readingMinutes = html => Math.max(1, Math.round(stripTags(html).split(' ').length / WORDS_PER_MINUTE));

function formatDate(iso) {
  const [year, month, day] = iso.split('-');
  return day ? `${MONTHS[month - 1]} ${Number(day)}, ${year}` : `${MONTHS[month - 1]} ${year}`;
}

function formatShortDate(iso) {
  const [, month, day] = iso.split('-');
  return day ? `${MONTHS[month - 1]} ${Number(day)}` : `${MONTHS[month - 1]}`;
}

function formatMonth(iso) {
  const [year, month] = iso.split('-');
  return `${MONTHS[month - 1]} ${year}`;
}

function isoTimestamp(iso) {
  const parts = iso.split('-');
  const full = parts.length === 2 ? `${parts[0]}-${parts[1]}-01` : iso;
  return `${full}T00:00:00Z`;
}

function addHeadingIds(html) {
  const headings = [];
  const used = new Set();
  const result = html.replace(/<h2>([\s\S]*?)<\/h2>/g, (match, inner) => {
    const text = stripTags(inner);
    let id = slugify(text) || 'section';
    while (used.has(id)) id += '-';
    used.add(id);
    headings.push({ id, text });
    return `<h2 id="${id}">${inner}</h2>`;
  });
  return { html: result, headings };
}

function unquote(text) {
  if (/^".*"$/.test(text)) return JSON.parse(text);
  return text.replace(/^'(.*)'$/, '$1');
}

function parseValue(text) {
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (!text.startsWith('[')) return unquote(text);
  return text.slice(1, -1).split(',').map(item => unquote(item.trim())).filter(Boolean);
}

function parseFile(source) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { data: {}, body: source };
  const data = {};
  for (const line of match[1].split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon > 0) data[line.slice(0, colon).trim()] = parseValue(line.slice(colon + 1).trim());
  }
  return { data, body: match[2] };
}

function parseNowLog(body) {
  const lines = body.split(/\r?\n/);
  const introLines = [];
  const entries = [];
  let current = null;
  for (const line of lines) {
    const match = line.match(/^##\s+(\d{4}-\d{2}(?:-\d{2})?)\s*$/);
    if (match) {
      if (current) entries.push({ date: current.date, slug: current.date, body: current.lines.join('\n').trim() });
      current = { date: match[1], lines: [] };
    } else if (current) {
      current.lines.push(line);
    } else {
      introLines.push(line);
    }
  }
  if (current) entries.push({ date: current.date, slug: current.date, body: current.lines.join('\n').trim() });
  return { intro: introLines.join('\n').trim(), entries };
}

function readFile(file) {
  return fs.existsSync(file) ? parseFile(fs.readFileSync(file, 'utf8')) : { data: {}, body: '' };
}

function readFolder(dir, exclude = []) {
  if (!fs.existsSync(dir)) return [];
  const skip = new Set(['index.md', ...exclude]);
  return fs.readdirSync(dir)
    .filter(name => name.endsWith('.md') && !name.startsWith('_') && !skip.has(name))
    .sort()
    .map(name => ({ slug: name.replace(/\.md$/, ''), file: path.join(dir, name), ...readFile(path.join(dir, name)) }));
}

function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

module.exports = {
  escapeHtml, stripTags, slugify, readingMinutes,
  formatDate, formatShortDate, formatMonth, isoTimestamp,
  addHeadingIds, parseNowLog, readFile, readFolder, writeFile
};
