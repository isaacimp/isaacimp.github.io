const ALLOWED_TYPES = new Set(['book', 'film', 'video', 'essay', 'podcast', 'paper', 'other']);
const ALLOWED_STATUSES = new Set(['favourite', 'active', 'queue', 'log']);
const ALLOWED_PRIORITIES = new Set(['', 'up-next', 'queued', 'someday']);
const WRITE_ORIGINS = new Set([
  'https://isaacmp.xyz',
  'https://www.isaacmp.xyz',
  'http://localhost:8000',
  'http://127.0.0.1:8000',
]);

function corsHeaders(request, allowAnyOrigin = false) {
  const origin = request.headers.get('Origin');
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
  };
  if (allowAnyOrigin) {
    headers['Access-Control-Allow-Origin'] = '*';
  } else if (origin && WRITE_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return headers;
}

function jsonResponse(request, data, status = 200, extraHeaders = {}, allowAnyOrigin = false) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(request, allowAnyOrigin),
      ...extraHeaders,
    },
  });
}

async function verifyOwner(request, env) {
  const expected = env.OWNER_KEY;
  if (!expected) return false;
  const auth = request.headers.get('Authorization') || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const provided = match[1].trim();
  if (!provided) return false;

  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(provided)),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

function cleanStr(val, maxLen = 500) {
  if (val == null) return '';
  return String(val).trim().slice(0, maxLen);
}

function cleanNote(val) {
  if (val == null) return '';
  return String(val).replace(/\r\n/g, '\n').trim().slice(0, 50000);
}

function sanitizeUrl(raw) {
  const s = cleanStr(raw, 2000);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.toString();
  } catch {
    return '';
  }
}

function computeSortDate(finished) {
  if (!finished) return '';
  const parts = String(finished).split(',').map((s) => s.trim()).filter(Boolean);
  let best = '';
  for (const part of parts) {
    let candidate = '';
    const full = part.match(/\b((?:19|20)\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/);
    if (full) {
      candidate = `${full[1]}-${full[2]}-${full[3]}`;
    } else {
      const ym = part.match(/\b((?:19|20)\d{2})-(0[1-9]|1[0-2])\b/);
      if (ym) {
        candidate = `${ym[1]}-${ym[2]}-00`;
      } else {
        const y = part.match(/\b((?:19|20)\d{2})\b/);
        if (y) candidate = `${y[1]}-00-00`;
      }
    }
    if (candidate && candidate > best) best = candidate;
  }
  return best;
}

function inferTimes(finished, rawTimes) {
  const n = Number.parseInt(rawTimes, 10);
  if (Number.isFinite(n) && n >= 1) return Math.min(n, 999);
  if (finished) {
    const parts = String(finished).split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 1) return parts.length;
  }
  return 1;
}

function normalizeType(raw) {
  const t = cleanStr(raw, 32).toLowerCase();
  if (t === 'movie') return 'film';
  if (t === 'youtube' || t === 'yt' || t === 'lecture') return 'video';
  if (t === 'article' || t === 'blog') return 'essay';
  return ALLOWED_TYPES.has(t) ? t : 'book';
}

function normalizeStatus(raw) {
  const s = cleanStr(raw, 32).toLowerCase();
  if (s === 'favorite' || s === 'favourites' || s === 'favorites' || s === 'canon') return 'favourite';
  if (s === 'current' || s === 'reading' || s === 'watching' || s === 'in-progress') return 'active';
  if (s === 'to-read' || s === 'watchlist' || s === 'saved') return 'queue';
  if (s === 'logged' || s === 'finished' || s === 'done') return 'log';
  return ALLOWED_STATUSES.has(s) ? s : 'log';
}

function normalizePriority(raw) {
  const p = cleanStr(raw, 32).toLowerCase();
  return ALLOWED_PRIORITIES.has(p) ? p : '';
}

function isBlockedHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) return true;
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

function decodeEntities(str) {
  if (!str) return '';
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function readBoundedText(response, maxBytes = 65536) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const slice = total + value.byteLength > maxBytes ? value.subarray(0, maxBytes - total) : value;
      chunks.push(slice);
      total += slice.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(out);
}

function extractMeta(html, attrName, attrVal) {
  const re1 = new RegExp(`<meta[^>]+${attrName}=["']${attrVal}["'][^>]+content=["']([^"']+)["']`, 'i');
  const m1 = html.match(re1);
  if (m1) return decodeEntities(m1[1]);
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+${attrName}=["']${attrVal}["']`, 'i');
  const m2 = html.match(re2);
  if (m2) return decodeEntities(m2[1]);
  return '';
}

function sanitizeCoverRef(raw) {
  const s = cleanStr(raw, 2000);
  if (!s) return '';
  if (/^blob:[a-zA-Z0-9._-]{1,64}$/.test(s)) return s;
  return sanitizeUrl(s);
}

async function lookupBookCovers(title, creator = '') {
  if (!title) return [];
  const seen = new Set();
  const candidates = [];
  const add = (url, source) => {
    const clean = sanitizeUrl(url);
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    candidates.push({ url: clean, source });
  };

  // Open Library Search (collect covers across matching works & editions)
  try {
    const params = new URLSearchParams({
      title,
      limit: '10',
      fields: 'cover_i,editions,editions.cover_i',
    });
    if (creator) params.set('author', creator);
    const res = await fetch(`https://openlibrary.org/search.json?${params.toString()}`, {
      headers: { 'User-Agent': 'isaac-library/1.0 (+https://isaacmp.xyz/library/)' },
    });
    if (res.ok) {
      const data = await res.json();
      for (const doc of data.docs || []) {
        if (doc.cover_i) add(`https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`, 'Open Library');
        for (const ed of doc.editions?.docs || []) {
          if (ed.cover_i) add(`https://covers.openlibrary.org/b/id/${ed.cover_i}-L.jpg`, 'Open Library');
        }
        if (candidates.length >= 10) break;
      }
    }
  } catch {
    // fall through
  }

  // Google Books (extra edition covers)
  try {
    const q = creator ? `intitle:${title} inauthor:${creator}` : `intitle:${title}`;
    const res = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=8`, {
      headers: { 'User-Agent': 'isaac-library/1.0' },
    });
    if (res.ok) {
      const data = await res.json();
      for (const item of data.items || []) {
        const links = item.volumeInfo?.imageLinks;
        const thumb = links?.thumbnail || links?.smallThumbnail;
        if (thumb) {
          add(thumb.replace(/^http:\/\//i, 'https://').replace(/&edge=curl/i, '').replace(/zoom=1/i, 'zoom=2'), 'Google Books');
        }
        if (candidates.length >= 14) break;
      }
    }
  } catch {
    // ignore
  }

  return candidates.slice(0, 12);
}

async function lookupBookCover(title, creator = '') {
  const list = await lookupBookCovers(title, creator);
  return list[0]?.url || '';
}

async function unfurlUrl(rawUrl) {
  const safeUrl = sanitizeUrl(rawUrl);
  if (!safeUrl) throw new Error('Invalid URL');
  const parsed = new URL(safeUrl);
  if (isBlockedHost(parsed.hostname)) throw new Error('Blocked host');

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(safeUrl)}&format=json`;
    const res = await fetch(oembedUrl, { headers: { 'User-Agent': 'isaac-library/1.0' } });
    if (res.ok) {
      const data = await res.json();
      return {
        type: 'video',
        title: cleanStr(data.title, 300),
        creator: cleanStr(data.author_name, 200),
        url: safeUrl,
        cover_url: sanitizeUrl(data.thumbnail_url || ''),
      };
    }
  }

  if (host === 'vimeo.com') {
    const oembedUrl = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(safeUrl)}`;
    const res = await fetch(oembedUrl, { headers: { 'User-Agent': 'isaac-library/1.0' } });
    if (res.ok) {
      const data = await res.json();
      return {
        type: 'video',
        title: cleanStr(data.title, 300),
        creator: cleanStr(data.author_name, 200),
        url: safeUrl,
        cover_url: sanitizeUrl(data.thumbnail_url || ''),
      };
    }
  }

  const res = await fetch(safeUrl, {
    redirect: 'follow',
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; isaac-library/1.0; +https://isaacmp.xyz/library/)',
      'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
    },
  });
  if (!res.ok) throw new Error(`Upstream HTTP ${res.status}`);

  const html = await readBoundedText(res, 65536);
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const rawTitle =
    extractMeta(html, 'name', 'citation_title') ||
    extractMeta(html, 'property', 'og:title') ||
    extractMeta(html, 'name', 'twitter:title') ||
    (titleMatch ? decodeEntities(titleMatch[1]) : '');

  const rawCreator =
    extractMeta(html, 'name', 'citation_author') ||
    extractMeta(html, 'name', 'author') ||
    extractMeta(html, 'property', 'article:author') ||
    extractMeta(html, 'property', 'og:site_name') ||
    host;

  const rawCover =
    extractMeta(html, 'property', 'og:image') ||
    extractMeta(html, 'name', 'twitter:image') ||
    '';

  let coverUrl = '';
  if (rawCover) {
    try {
      coverUrl = sanitizeUrl(new URL(rawCover, safeUrl).toString());
    } catch {
      coverUrl = '';
    }
  }

  let inferredType = 'essay';
  if (host === 'arxiv.org' || host === 'doi.org' || (host.endsWith('.edu') && safeUrl.includes('.pdf'))) {
    inferredType = 'paper';
  } else if (host === 'letterboxd.com' || host === 'imdb.com' || host === 'm.imdb.com') {
    inferredType = 'film';
  } else if (host === 'goodreads.com' || host === 'openlibrary.org') {
    inferredType = 'book';
  } else if (host === 'podcasts.apple.com' || host === 'overcast.fm' || (host === 'open.spotify.com' && parsed.pathname.includes('/episode'))) {
    inferredType = 'podcast';
  }

  let cleanedTitle = cleanStr(rawTitle, 300);
  if (host === 'letterboxd.com') {
    cleanedTitle = cleanedTitle.replace(/\s*\(\d{4}\).*$/, '').trim();
  }

  return {
    type: inferredType,
    title: cleanedTitle,
    creator: cleanStr(rawCreator, 200),
    url: safeUrl,
    cover_url: coverUrl,
  };
}

function buildStats(items) {
  const byType = {};
  const byStatus = { favourite: 0, active: 0, queue: 0, log: 0 };
  const byYear = {};
  const byCategory = {};

  for (const item of items) {
    byType[item.type] = (byType[item.type] || 0) + 1;
    if (item.status in byStatus) byStatus[item.status] += 1;

    const yearMatch = (item.sort_date || '').match(/^(\d{4})/);
    if (yearMatch && (item.status === 'log' || item.status === 'favourite')) {
      const y = yearMatch[1];
      byYear[y] = (byYear[y] || 0) + 1;
    }

    if (item.category) {
      const top = item.category.split('>')[0].trim();
      if (top) byCategory[top] = (byCategory[top] || 0) + 1;
    }
  }

  return { total: items.length, byType, byStatus, byYear, byCategory };
}

function toCsvCell(val) {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function exportCsv(items) {
  const cols = ['id', 'type', 'status', 'title', 'creator', 'url', 'cover_url', 'finished', 'times', 'category', 'priority', 'via', 'note', 'created_at'];
  const lines = [cols.join(',')];
  for (const item of items) {
    lines.push(cols.map((c) => toCsvCell(item[c])).join(','));
  }
  return lines.join('\n') + '\n';
}

function exportMarkdown(items) {
  const groups = [
    ['favourite', 'Favourites'],
    ['active', 'Currently'],
    ['queue', 'Queue'],
    ['log', 'Log'],
  ];
  const out = ['# Library', ''];
  for (const [status, heading] of groups) {
    const list = items.filter((i) => i.status === status);
    out.push(`## ${heading}`);
    out.push('');
    for (const i of list) {
      const head = i.creator ? `- **${i.title}** — ${i.creator}` : `- **${i.title}**`;
      out.push(head);
      if (i.type && i.type !== 'book') out.push(`  type: ${i.type}`);
      if (i.url) out.push(`  url: ${i.url}`);
      if (i.cover_url) out.push(`  cover: ${i.cover_url}`);
      if (i.finished) out.push(`  finished: ${i.finished}`);
      if (i.times > 1) out.push(`  times: ${i.times}`);
      if (i.priority) out.push(`  priority: ${i.priority}`);
      if (i.category) out.push(`  category: ${i.category}`);
      if (i.via) out.push(`  via: ${i.via}`);
      if (i.note) {
        const noteLines = i.note.split('\n');
        out.push(`  note: ${noteLines[0]}`);
        for (const extra of noteLines.slice(1)) out.push(`    ${extra}`);
      }
      out.push('');
    }
  }
  return out.join('\n');
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === 'OPTIONS') {
      const isPublic = pathname === '/api/items' || pathname === '/api/export' || pathname === '/health';
      return new Response(null, { status: 204, headers: corsHeaders(request, isPublic) });
    }

    try {
      if (pathname === '/health' && request.method === 'GET') {
        return jsonResponse(request, { ok: true, service: 'isaac-library' }, 200, {}, true);
      }

      const coverImgMatch = pathname.match(/^\/api\/cover-img\/([a-zA-Z0-9_-]{1,64})$/);
      if (coverImgMatch && request.method === 'GET') {
        const id = coverImgMatch[1];
        const cache = caches.default;
        const cacheKey = new Request(url.toString(), { method: 'GET' });
        const cached = await cache.match(cacheKey);
        if (cached) return cached;

        const row = await env.DB.prepare('SELECT cover_url FROM items WHERE id = ?').bind(id).first();
        const rawRef = row ? cleanStr(row.cover_url, 2000) : '';
        if (!rawRef) {
          return new Response('Not found', { status: 404, headers: corsHeaders(request, true) });
        }

        // Serve uploaded cover stored in D1 cover_blobs
        if (rawRef.startsWith('blob:')) {
          const blobRow = await env.DB.prepare('SELECT content_type, data FROM cover_blobs WHERE item_id = ?').bind(id).first();
          if (!blobRow || !blobRow.data) {
            return new Response('Not found', { status: 404, headers: corsHeaders(request, true) });
          }
          const bytes = new Uint8Array(blobRow.data);
          const headers = new Headers({
            'Content-Type': blobRow.content_type || 'image/jpeg',
            'Cache-Control': 'public, max-age=31536000, immutable',
            'Access-Control-Allow-Origin': '*',
          });
          const resp = new Response(bytes, { status: 200, headers });
          ctx.waitUntil(cache.put(cacheKey, resp.clone()).catch(() => {}));
          return resp;
        }

        const coverUrl = sanitizeUrl(rawRef);
        if (!coverUrl) {
          return new Response('Not found', { status: 404, headers: corsHeaders(request, true) });
        }

        const parsedCover = new URL(coverUrl);
        if (isBlockedHost(parsedCover.hostname)) {
          return new Response('Forbidden', { status: 403, headers: corsHeaders(request, true) });
        }

        const upstream = await fetch(coverUrl, {
          redirect: 'follow',
          headers: { 'User-Agent': 'isaac-library/1.0 (+https://isaacmp.xyz/library/)' },
          cf: { cacheEverything: true, cacheTtl: 2592000 },
        });
        if (!upstream.ok || !upstream.body) {
          return new Response('Upstream error', { status: 502, headers: corsHeaders(request, true) });
        }

        const contentType = upstream.headers.get('Content-Type') || 'image/jpeg';
        if (!contentType.toLowerCase().startsWith('image/')) {
          return new Response('Invalid content type', { status: 415, headers: corsHeaders(request, true) });
        }

        const headers = new Headers({
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=31536000, immutable',
          'Access-Control-Allow-Origin': '*',
        });
        const [toClient, toCache] = upstream.body.tee();
        const clientResp = new Response(toClient, { status: 200, headers });
        const cacheResp = new Response(toCache, { status: 200, headers });
        ctx.waitUntil(cache.put(cacheKey, cacheResp).catch(() => {}));
        return clientResp;
      }

      if (pathname === '/api/items' && request.method === 'GET') {
        const typeFilter = url.searchParams.get('type');
        const statusFilter = url.searchParams.get('status');

        const clauses = [];
        const params = [];
        if (typeFilter && ALLOWED_TYPES.has(typeFilter)) {
          clauses.push('type = ?');
          params.push(typeFilter);
        }
        if (statusFilter && ALLOWED_STATUSES.has(statusFilter)) {
          clauses.push('status = ?');
          params.push(statusFilter);
        }

        const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
        const sql = `SELECT * FROM items ${where} ORDER BY sort_date DESC, position ASC, created_at DESC`;
        const stmt = params.length ? env.DB.prepare(sql).bind(...params) : env.DB.prepare(sql);
        const { results } = await stmt.all();
        const items = results || [];
        const stats = buildStats(items);
        const updatedAt = items.reduce((max, i) => (i.updated_at > max ? i.updated_at : max), '');

        const hasAuth = Boolean(request.headers.get('Authorization'));
        return jsonResponse(
          request,
          { items, stats, updatedAt },
          200,
          { 'Cache-Control': hasAuth ? 'no-store' : 'public, max-age=15, stale-while-revalidate=60' },
          true,
        );
      }

      if (pathname === '/api/export' && request.method === 'GET') {
        const format = (url.searchParams.get('format') || 'json').toLowerCase();
        const { results } = await env.DB.prepare(
          'SELECT * FROM items ORDER BY status ASC, sort_date DESC, position ASC, created_at DESC',
        ).all();
        const items = results || [];

        if (format === 'csv') {
          return new Response(exportCsv(items), {
            status: 200,
            headers: {
              'Content-Type': 'text/csv; charset=utf-8',
              'Content-Disposition': 'attachment; filename="library.csv"',
              ...corsHeaders(request, true),
            },
          });
        }
        if (format === 'md' || format === 'markdown') {
          return new Response(exportMarkdown(items), {
            status: 200,
            headers: {
              'Content-Type': 'text/markdown; charset=utf-8',
              'Content-Disposition': 'attachment; filename="library.md"',
              ...corsHeaders(request, true),
            },
          });
        }
        return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), count: items.length, items }, null, 2) + '\n', {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="library.json"',
            ...corsHeaders(request, true),
          },
        });
      }

      if (pathname === '/api/auth/verify' && request.method === 'POST') {
        const ok = await verifyOwner(request, env);
        if (!ok) {
          console.log(JSON.stringify({ event: 'auth_failed', path: pathname }));
          return jsonResponse(request, { ok: false, error: 'Invalid owner key' }, 401);
        }
        return jsonResponse(request, { ok: true }, 200);
      }

      if (pathname === '/api/unfurl' && request.method === 'GET') {
        if (!(await verifyOwner(request, env))) {
          return jsonResponse(request, { error: 'Unauthorized' }, 401);
        }
        const target = url.searchParams.get('url') || '';
        try {
          const meta = await unfurlUrl(target);
          return jsonResponse(request, meta, 200);
        } catch (err) {
          console.error(JSON.stringify({ event: 'unfurl_error', target, error: err instanceof Error ? err.message : String(err) }));
          return jsonResponse(request, { error: 'Could not fetch metadata for URL' }, 422);
        }
      }

      if (pathname === '/api/cover' && request.method === 'GET') {
        if (!(await verifyOwner(request, env))) {
          return jsonResponse(request, { error: 'Unauthorized' }, 401);
        }
        const title = cleanStr(url.searchParams.get('title'), 300);
        const creator = cleanStr(url.searchParams.get('creator'), 200);
        const type = normalizeType(url.searchParams.get('type') || 'book');
        if (!title) return jsonResponse(request, { error: 'Title is required' }, 400);

        let candidates = [];
        if (type === 'book') {
          candidates = await lookupBookCovers(title, creator);
        }
        return jsonResponse(request, { cover_url: candidates[0]?.url || '', candidates }, 200);
      }

      const coverUploadMatch = pathname.match(/^\/api\/items\/([a-zA-Z0-9_-]{1,64})\/cover$/);
      if (coverUploadMatch && request.method === 'PUT') {
        if (!(await verifyOwner(request, env))) {
          return jsonResponse(request, { error: 'Unauthorized' }, 401);
        }
        const id = coverUploadMatch[1];
        const existing = await env.DB.prepare('SELECT id FROM items WHERE id = ?').bind(id).first();
        if (!existing) {
          return jsonResponse(request, { error: 'Item not found' }, 404);
        }
        const ct = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
        if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(ct)) {
          return jsonResponse(request, { error: 'Upload must be JPEG, PNG, WebP, or GIF' }, 415);
        }
        const buf = await request.arrayBuffer();
        if (!buf.byteLength || buf.byteLength > 600 * 1024) {
          return jsonResponse(request, { error: 'Image must be under 600 KB' }, 413);
        }
        const bytes = new Uint8Array(buf);
        const now = new Date().toISOString();
        const blobRef = `blob:${Date.now().toString(36)}`;

        await env.DB.prepare(
          `INSERT INTO cover_blobs (item_id, content_type, data, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(item_id) DO UPDATE SET content_type = excluded.content_type, data = excluded.data, updated_at = excluded.updated_at`,
        )
          .bind(id, ct, bytes, now)
          .run();

        await env.DB.prepare('UPDATE items SET cover_url = ?, updated_at = ? WHERE id = ?')
          .bind(blobRef, now, id)
          .run();

        const updated = await env.DB.prepare('SELECT * FROM items WHERE id = ?').bind(id).first();
        console.log(JSON.stringify({ event: 'cover_uploaded', id, bytes: bytes.byteLength, contentType: ct }));
        return jsonResponse(request, { item: updated }, 200);
      }

      if (pathname === '/api/items' && request.method === 'POST') {
        if (!(await verifyOwner(request, env))) {
          return jsonResponse(request, { error: 'Unauthorized' }, 401);
        }
        let body;
        try {
          body = await request.json();
        } catch {
          return jsonResponse(request, { error: 'Invalid JSON body' }, 400);
        }

        let urlVal = sanitizeUrl(body.url);
        let title = cleanStr(body.title, 300);
        let creator = cleanStr(body.creator, 200);
        let coverUrl = sanitizeUrl(body.cover_url);
        let type = body.type ? normalizeType(body.type) : '';

        if (!title && urlVal) {
          try {
            const meta = await unfurlUrl(urlVal);
            title = meta.title || urlVal;
            if (!creator) creator = meta.creator || '';
            if (!type) type = meta.type || 'essay';
            if (!coverUrl && meta.cover_url) coverUrl = meta.cover_url;
            urlVal = meta.url || urlVal;
          } catch {
            title = urlVal;
          }
        }

        if (!title) {
          return jsonResponse(request, { error: 'Title or URL is required' }, 400);
        }

        const finalType = type || normalizeType(body.type || 'book');
        if (!coverUrl && finalType === 'book' && body.auto_cover !== false) {
          coverUrl = await lookupBookCover(title, creator);
        }

        const status = normalizeStatus(body.status || 'log');
        const priority = status === 'queue' ? normalizePriority(body.priority) : '';
        const finished = cleanStr(body.finished, 120);
        const sortDate = computeSortDate(finished);
        const times = inferTimes(finished, body.times);
        const category = cleanStr(body.category, 160);
        const via = cleanStr(body.via, 160);
        const note = cleanNote(body.note);
        const position = Number.isFinite(Number(body.position)) ? Number(body.position) : 0;
        const id = crypto.randomUUID();
        const now = new Date().toISOString();

        await env.DB.prepare(
          `INSERT INTO items (id, type, title, creator, url, cover_url, status, priority, finished, sort_date, times, category, via, note, position, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
          .bind(id, finalType, title, creator, urlVal, coverUrl, status, priority, finished, sortDate, times, category, via, note, position, now, now)
          .run();

        const item = await env.DB.prepare('SELECT * FROM items WHERE id = ?').bind(id).first();
        console.log(JSON.stringify({ event: 'item_created', id, type: finalType, status }));
        return jsonResponse(request, { item }, 201);
      }

      const itemMatch = pathname.match(/^\/api\/items\/([a-zA-Z0-9_-]{1,64})$/);
      if (itemMatch) {
        if (!(await verifyOwner(request, env))) {
          return jsonResponse(request, { error: 'Unauthorized' }, 401);
        }
        const id = itemMatch[1];

        if (request.method === 'DELETE') {
          await env.DB.prepare('DELETE FROM cover_blobs WHERE item_id = ?').bind(id).run();
          const res = await env.DB.prepare('DELETE FROM items WHERE id = ?').bind(id).run();
          if (!res.meta?.changes) {
            return jsonResponse(request, { error: 'Item not found' }, 404);
          }
          console.log(JSON.stringify({ event: 'item_deleted', id }));
          return jsonResponse(request, { ok: true, id }, 200);
        }

        if (request.method === 'PATCH') {
          const existing = await env.DB.prepare('SELECT * FROM items WHERE id = ?').bind(id).first();
          if (!existing) {
            return jsonResponse(request, { error: 'Item not found' }, 404);
          }
          let body;
          try {
            body = await request.json();
          } catch {
            return jsonResponse(request, { error: 'Invalid JSON body' }, 400);
          }

          const title = body.title !== undefined ? cleanStr(body.title, 300) : existing.title;
          if (!title) return jsonResponse(request, { error: 'Title cannot be empty' }, 400);

          const type = body.type !== undefined ? normalizeType(body.type) : existing.type;
          const creator = body.creator !== undefined ? cleanStr(body.creator, 200) : existing.creator;
          const urlVal = body.url !== undefined ? sanitizeUrl(body.url) : existing.url;
          const coverUrl = body.cover_url !== undefined ? sanitizeCoverRef(body.cover_url) : (existing.cover_url || '');
          if (body.cover_url !== undefined && !coverUrl.startsWith('blob:')) {
            await env.DB.prepare('DELETE FROM cover_blobs WHERE item_id = ?').bind(id).run();
          }
          const status = body.status !== undefined ? normalizeStatus(body.status) : existing.status;
          const priority = body.priority !== undefined ? normalizePriority(body.priority) : (status === 'queue' ? existing.priority : '');
          const finished = body.finished !== undefined ? cleanStr(body.finished, 120) : existing.finished;
          const sortDate = computeSortDate(finished);
          const times = body.times !== undefined ? inferTimes(finished, body.times) : existing.times;
          const category = body.category !== undefined ? cleanStr(body.category, 160) : existing.category;
          const via = body.via !== undefined ? cleanStr(body.via, 160) : existing.via;
          const note = body.note !== undefined ? cleanNote(body.note) : existing.note;
          const position = body.position !== undefined && Number.isFinite(Number(body.position)) ? Number(body.position) : existing.position;
          const now = new Date().toISOString();

          await env.DB.prepare(
            `UPDATE items
             SET type = ?, title = ?, creator = ?, url = ?, cover_url = ?, status = ?, priority = ?, finished = ?, sort_date = ?, times = ?, category = ?, via = ?, note = ?, position = ?, updated_at = ?
             WHERE id = ?`,
          )
            .bind(type, title, creator, urlVal, coverUrl, status, priority, finished, sortDate, times, category, via, note, position, now, id)
            .run();

          const updated = await env.DB.prepare('SELECT * FROM items WHERE id = ?').bind(id).first();
          console.log(JSON.stringify({ event: 'item_updated', id, status }));
          return jsonResponse(request, { item: updated }, 200);
        }
      }

      return jsonResponse(request, { error: 'Not found' }, 404, {}, true);
    } catch (err) {
      console.error(JSON.stringify({
        event: 'unhandled_error',
        method: request.method,
        path: pathname,
        error: err instanceof Error ? err.message : String(err),
      }));
      return jsonResponse(request, { error: 'Internal server error' }, 500, {}, true);
    }
  },
};
