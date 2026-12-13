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

const readingMinutes = html => {
  const visible = html.replace(/<span class="tip"[^>]*>[\s\S]*?<\/span>/g, '');
  const words = stripTags(visible).split(' ').filter(Boolean).length;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
};

function isValidDate(iso) {
  const match = String(iso || '').match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = match[3] ? Number(match[3]) : 1;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

function imageDimensions(file) {
  if (!fs.existsSync(file)) return null;
  const buf = fs.readFileSync(file);
  if (buf.length < 24) return null;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // GIF
  if (buf.toString('ascii', 0, 3) === 'GIF') {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }
  // WebP
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
    if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
      const bits = buf.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8X' && buf.length >= 30) {
      return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
    }
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) break;
      while (i < buf.length && buf[i] === 0xff) i += 1;
      const marker = buf[i];
      i += 1;
      if (marker === 0xd9 || marker === 0xda) break;
      if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) continue;
      if (i + 2 > buf.length) break;
      const len = buf.readUInt16BE(i);
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (i + 7 <= buf.length) {
          return { width: buf.readUInt16BE(i + 5), height: buf.readUInt16BE(i + 3) };
        }
        break;
      }
      i += len;
    }
  }
  return null;
}

function minifyCss(source) {
  const strings = [];
  const masked = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(["'])(?:\\.|(?!\1)[^\\])*\1/g, match => {
      strings.push(match);
      return `__STR_${strings.length - 1}__`;
    });
  return masked
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};,])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim()
    .replace(/__STR_(\d+)__/g, (_, i) => strings[Number(i)]);
}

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
  if (/^".*"$/.test(text)) {
    try { return JSON.parse(text); } catch { return text.slice(1, -1); }
  }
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
  escapeHtml, stripTags, slugify, readingMinutes, isValidDate, imageDimensions, minifyCss,
  formatDate, formatShortDate, formatMonth, isoTimestamp,
  addHeadingIds, parseNowLog, readFile, readFolder, writeFile
};
