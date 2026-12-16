'use strict';

(function () {
  const API_BASE = 'https://isaac-library.imorrisperrott.workers.dev';
  const OWNER_KEY_STORAGE = 'library_owner_key_v1';
  const LAYOUT_STORAGE = 'library_layout_v1';
  const ITEMS_CACHE_STORAGE = 'library_items_cache_v1';

  const TYPE_LABELS = {
    book: 'Book',
    film: 'Film',
    video: 'Video',
    essay: 'Essay',
    podcast: 'Podcast',
    paper: 'Paper',
    other: 'Other',
  };

  const TYPE_PLURALS = {
    book: 'Books',
    film: 'Films',
    video: 'Videos',
    essay: 'Essays',
    podcast: 'Podcasts',
    paper: 'Papers',
    other: 'Other',
  };

  const STATUS_LABELS = {
    favourite: 'Favourite',
    active: 'Currently',
    queue: 'Queue',
    log: 'Logged',
  };

  const TYPE_ORDER = ['book', 'film', 'video', 'essay', 'podcast', 'paper', 'other'];

  const state = {
    items: [],
    stats: null,
    loading: true,
    error: null,
    layout: 'shelf',       // shelf | table
    shelf: 'all',          // all | favourite | queue | log
    type: 'book',          // book (default) | all | film | video | essay | podcast | paper | other
    year: 'all',
    category: 'all',
    priority: 'all',
    search: '',
    sortCol: 'date',       // date | title | creator | type | category | times
    sortDir: 'desc',       // asc | desc
    selectedId: null,      // item currently open in detail folio
    editingNotes: false,   // writing/editing notes inside detail folio
    notesDraft: '',
    notesTab: 'write',     // write | preview
    editingMeta: false,    // editing metadata record inside detail folio
    editingCover: false,   // choosing/uploading cover inside detail folio
    coverCandidates: null, // null = not loaded, [] = none, [...] = loaded
    coverLoading: false,
    coverUploading: false,
    brokenCovers: new Set(),
    editMode: false,
    ownerKey: '',
    ownerAuthed: false,
    showBreakdown: false,
    toastTimer: null,
  };

  const $ = (id) => document.getElementById(id);

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function extractYear(item) {
    const m = (item.sort_date || '').match(/^(\d{4})/);
    return m ? m[1] : '';
  }

  function topCategory(cat) {
    return cat ? cat.split('>')[0].trim() : '';
  }

  function hashTone(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    return Math.abs(h) % 4;
  }

  function shortHash(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  function coverImgSrc(item) {
    if (!item.cover_url) return '';
    return `${API_BASE}/api/cover-img/${encodeURIComponent(item.id)}?v=${shortHash(item.cover_url)}`;
  }

  function toast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
  }

  /* ------------------------------------------------------------------------
     Safe Zero-Dependency Markdown Renderer for Reading Notes
     Supports: paragraphs, ## / ### headings, > blockquotes, - / 1. lists,
     --- dividers, **bold**, *italic*, `code`, and [links](https://...)
     ------------------------------------------------------------------------ */
  function renderInlineMd(raw) {
    let s = esc(raw);
    // Inline code first (protect content inside backticks)
    const codes = [];
    s = s.replace(/`([^`]+)`/g, (_, c) => {
      codes.push(`<code>${c}</code>`);
      return `\x00CODE${codes.length - 1}\x00`;
    });
    // Links [label](https://...)
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    // Bold & italic
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[\s(])\*([^*]+)\*(?=[\s).,!?;:]|$)/g, '$1<em>$2</em>');
    // Restore code spans
    s = s.replace(/\x00CODE(\d+)\x00/g, (_, idx) => codes[Number(idx)]);
    return s;
  }

  function renderNoteMarkdown(md) {
    if (!md || !md.trim()) return '';
    const lines = md.replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) { i++; continue; }

      // Horizontal rule
      if (/^(?:---|\*\*\*|___)$/.test(trimmed)) {
        out.push('<hr>');
        i++;
        continue;
      }

      // Headings
      const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        const tag = hMatch[1].length <= 2 ? 'h4' : 'h5';
        out.push(`<${tag}>${renderInlineMd(hMatch[2])}</${tag}>`);
        i++;
        continue;
      }

      // Blockquote
      if (/^>\s?/.test(trimmed)) {
        const qLines = [];
        while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        const paras = qLines.join('\n').split(/\n\s*\n/).map((p) => `<p>${renderInlineMd(p.replace(/\n/g, ' '))}</p>`).join('');
        out.push(`<blockquote>${paras}</blockquote>`);
        continue;
      }

      // Unordered list
      if (/^[-*+]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
          items.push(`<li>${renderInlineMd(lines[i].trim().replace(/^[-*+]\s+/, ''))}</li>`);
          i++;
        }
        out.push(`<ul>${items.join('')}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(`<li>${renderInlineMd(lines[i].trim().replace(/^\d+\.\s+/, ''))}</li>`);
          i++;
        }
        out.push(`<ol>${items.join('')}</ol>`);
        continue;
      }

      // Paragraph
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(?:#{1,4}\s+|>\s?|[-*+]\s+|\d+\.\s+|---|\*\*\*|___)/.test(lines[i].trim())
      ) {
        pLines.push(lines[i].trim());
        i++;
      }
      out.push(`<p>${renderInlineMd(pLines.join(' '))}</p>`);
    }

    return out.join('');
  }

  /* ------------------------------------------------------------------------
     Theme Sync (shared with isaacmp.xyz)
     ------------------------------------------------------------------------ */
  function isDark() {
    const t = document.documentElement.dataset.theme;
    return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function toggleTheme() {
    const next = isDark() ? 'light' : 'dark';
    const flip = () => {
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('theme', next); } catch (_) {}
    };
    if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.startViewTransition(flip);
    } else {
      flip();
    }
  }

  /* ------------------------------------------------------------------------
     API Calls
     ------------------------------------------------------------------------ */
  async function apiFetch(path, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    if (state.ownerKey) headers['Authorization'] = `Bearer ${state.ownerKey}`;
    if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      cache: options.method && options.method !== 'GET' ? 'no-store' : (state.ownerAuthed ? 'no-store' : 'default'),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function hydrateFromCache() {
    try {
      const raw = localStorage.getItem(ITEMS_CACHE_STORAGE);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.items)) return false;
      state.items = parsed.items;
      state.stats = parsed.stats || null;
      state.loading = false;
      return true;
    } catch (_) {
      return false;
    }
  }

  async function loadItems(forceRender = false) {
    const hadItems = state.items.length > 0;
    if (!hadItems) state.loading = true;
    state.error = null;
    const prevSnapshot = hadItems ? JSON.stringify(state.items) : '';
    try {
      const data = await apiFetch('/api/items');
      const nextItems = data.items || [];
      const nextStats = data.stats || null;
      const nextSnapshot = JSON.stringify(nextItems);
      state.items = nextItems;
      state.stats = nextStats;
      try {
        localStorage.setItem(ITEMS_CACHE_STORAGE, JSON.stringify({ items: nextItems, stats: nextStats, updatedAt: data.updatedAt || '' }));
      } catch (_) {}
      state.loading = false;
      if (forceRender || !hadItems || nextSnapshot !== prevSnapshot) {
        renderAll();
        if (state.selectedId) renderDetail();
      }
    } catch (err) {
      state.loading = false;
      if (!hadItems) {
        state.error = err.message || 'Could not reach library database.';
        renderAll();
      }
    }
  }

  async function verifyKey(key) {
    const prev = state.ownerKey;
    state.ownerKey = key;
    try {
      await apiFetch('/api/auth/verify', { method: 'POST' });
      state.ownerAuthed = true;
      try { localStorage.setItem(OWNER_KEY_STORAGE, key); } catch (_) {}
      return true;
    } catch (_) {
      state.ownerKey = prev;
      state.ownerAuthed = false;
      return false;
    }
  }

  /* ------------------------------------------------------------------------
     Filtering & Sorting
     ------------------------------------------------------------------------ */
  function matchesSearch(item, q) {
    if (!q) return true;
    const hay = [item.title, item.creator, item.type, item.category, item.via, item.note, item.finished, item.url]
      .join(' ')
      .toLowerCase();
    return q.split(/\s+/).every((word) => hay.includes(word));
  }

  function scopedItems() {
    if (state.type === 'all') return state.items;
    return state.items.filter((i) => i.type === state.type);
  }

  function shelfItems(shelf) {
    const base = scopedItems();
    if (shelf === 'all') return base;
    return base.filter((i) => i.status === shelf);
  }

  function filteredItems() {
    const q = state.search.trim().toLowerCase();
    return shelfItems(state.shelf).filter((item) => {
      if (state.category !== 'all' && topCategory(item.category) !== state.category) return false;
      if (state.shelf === 'queue' && state.priority !== 'all') {
        if ((item.priority || '') !== state.priority) return false;
      }
      if ((state.shelf === 'all' || state.shelf === 'log') && state.year !== 'all') {
        const y = extractYear(item);
        if (state.year === 'undated') {
          if (y) return false;
        } else if (y !== state.year) {
          return false;
        }
      }
      return matchesSearch(item, q);
    });
  }

  function sortItems(list) {
    const dir = state.sortDir === 'asc' ? 1 : -1;
    const col = state.sortCol;
    return [...list].sort((a, b) => {
      if (col === 'date') {
        const da = a.sort_date || '';
        const db = b.sort_date || '';
        if (da && !db) return -1;
        if (!da && db) return 1;
        if (da !== db) return da < db ? -dir : dir;
        return a.title.localeCompare(b.title);
      }
      if (col === 'times') {
        if (a.times !== b.times) return (a.times - b.times) * dir;
        return a.title.localeCompare(b.title);
      }
      const key = col === 'creator' ? 'creator' : col === 'category' ? 'category' : col === 'type' ? 'type' : 'title';
      const va = (a[key] || '').toLowerCase();
      const vb = (b[key] || '').toLowerCase();
      if (va && !vb) return -1;
      if (!va && vb) return 1;
      if (va !== vb) return va.localeCompare(vb) * dir;
      return (b.sort_date || '').localeCompare(a.sort_date || '');
    });
  }

  /* ------------------------------------------------------------------------
     Cover Plate Renderer (Untouched Art | Matted Specimen | Typographic Cloth)
     ------------------------------------------------------------------------ */
  function renderCoverPlate(item, opts = {}) {
    const hasCover = Boolean(item.cover_url) && !state.brokenCovers.has(item.id);
    const isWidescreen = item.type === 'video' || item.type === 'essay' || item.type === 'paper';
    const imgSrc = hasCover ? coverImgSrc(item) : '';
    const loadAttrs = opts.eager ? 'fetchpriority="high" decoding="async"' : 'loading="lazy" decoding="async"';

    if (hasCover && !isWidescreen) {
      return `<div class="cover-slot">
        <img class="cover-img-natural" src="${esc(imgSrc)}" alt="${esc(item.title)}" ${loadAttrs} data-cover-id="${esc(item.id)}">
      </div>`;
    }

    if (hasCover && isWidescreen) {
      return `<div class="cover-slot"><div class="cover-frame">
        <div class="cover-specimen">
          <div class="specimen-thumb-wrap">
            <img class="specimen-thumb" src="${esc(imgSrc)}" alt="${esc(item.title)}" ${loadAttrs} data-cover-id="${esc(item.id)}">
          </div>
          <div class="specimen-body">
            <div class="specimen-kicker">${esc(TYPE_LABELS[item.type] || item.type)}${item.category ? ` · ${esc(topCategory(item.category))}` : ''}</div>
            <div class="specimen-title">${esc(item.title)}</div>
            ${item.creator ? `<div class="specimen-creator">${esc(item.creator)}</div>` : ''}
          </div>
        </div>
      </div></div>`;
    }

    // Archival Typographic Cloth Cover (for books/media with no cover added)
    const tone = hashTone(item.title + item.creator);
    const kicker = [TYPE_LABELS[item.type] || item.type, topCategory(item.category)].filter(Boolean).join(' · ');
    return `<div class="cover-slot"><div class="cover-frame">
      <div class="cover-typo tone-${tone}">
        <div class="typo-top">${esc(kicker)}</div>
        <div class="typo-center">
          <div class="typo-title">${esc(item.title)}</div>
          <div class="typo-rule"></div>
        </div>
        <div class="typo-creator">${esc(item.creator || '—')}</div>
      </div>
    </div></div>`;
  }

  /* ------------------------------------------------------------------------
     Header, Tabs, Facets, Controls
     ------------------------------------------------------------------------ */
  function renderHeader() {
    // Clean title-only header (Currently Reading now renders in its own showcase above the shelf)
  }

  function plainExcerpt(md) {
    if (!md) return '';
    return md
      .replace(/^#+\s+/gm, '')
      .replace(/^>\s?/gm, '')
      .replace(/[*_`]/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function renderCurrentlyReading(activeList) {
    const heading = state.type === 'book' ? 'Currently Reading' : 'Currently';
    if (!activeList.length) {
      if (state.editMode && state.ownerAuthed) {
        return `<section class="currently-block is-empty" aria-label="${heading}">
          <div class="currently-head"><h2>${heading}</h2></div>
          <p class="empty-state" style="padding:0">None yet — add a book with shelf “Currently” or open any book and click “Reading now”.</p>
        </section>`;
      }
      return '';
    }
    const showType = state.type === 'all' && new Set(activeList.map((i) => i.type)).size > 1;
    const singleCls = activeList.length === 1 ? ' is-single' : '';

    return `<section class="currently-block" aria-label="${heading}">
      <div class="currently-head">
        <h2>${heading}</h2>
        ${activeList.length > 1 ? `<span>${activeList.length}</span>` : ''}
      </div>
      <ul class="currently-grid${singleCls}">
        ${activeList.map((item) => {
          const meta = [];
          if (showType) meta.push(TYPE_LABELS[item.type].toLowerCase());
          if (item.category) meta.push(esc(item.category));
          if (item.via) meta.push(`via ${esc(item.via)}`);
          if (item.note) meta.push('<span class="has-notes-tag">notes</span>');
          const excerpt = plainExcerpt(item.note);

          return `<li>
            <button type="button" class="currently-btn" data-open-id="${esc(item.id)}">
              <div class="currently-cover">${renderCoverPlate(item, { eager: true })}</div>
              <div class="currently-info">
                <div class="currently-title">${esc(item.title)}</div>
                ${item.creator ? `<div class="currently-creator">${esc(item.creator)}</div>` : ''}
                ${meta.length ? `<div class="currently-meta">${meta.join(' · ')}</div>` : ''}
                ${excerpt ? `<p class="currently-excerpt">${esc(excerpt)}</p>` : ''}
              </div>
            </button>
          </li>`;
        }).join('')}
      </ul>
    </section>`;
  }

  function renderTabsAndFacets() {
    const scoped = scopedItems();
    const counts = {
      all: scoped.length,
      favourite: scoped.filter((i) => i.status === 'favourite').length,
      queue: scoped.filter((i) => i.status === 'queue').length,
      log: scoped.filter((i) => i.status === 'log').length,
    };
    document.querySelectorAll('.tab').forEach((btn) => {
      const s = btn.dataset.shelf;
      btn.setAttribute('aria-selected', String(s === state.shelf));
      const span = btn.querySelector('.tab-n');
      if (span) span.textContent = state.loading ? '' : String(counts[s] ?? 0);
    });

    document.querySelectorAll('.layout-btn').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.layout === state.layout));
    });

    // Populate side media scope dropdown (Books default, plus All media and any present types)
    const allTypeCounts = {};
    for (const item of state.items) allTypeCounts[item.type] = (allTypeCounts[item.type] || 0) + 1;
    const scopeEl = $('media-scope');
    if (scopeEl) {
      const nonBookTypes = TYPE_ORDER.filter((t) => t !== 'book' && ((allTypeCounts[t] || 0) > 0 || state.editMode || state.type === t));
      const opts = [
        `<option value="book"${state.type === 'book' ? ' selected' : ''}>Books</option>`,
        ...nonBookTypes.map((t) => `<option value="${t}"${state.type === t ? ' selected' : ''}>${TYPE_PLURALS[t]}${allTypeCounts[t] ? ` (${allTypeCounts[t]})` : ''}</option>`),
        `<option value="all"${state.type === 'all' ? ' selected' : ''}>All media</option>`,
      ];
      scopeEl.innerHTML = opts.join('');
    }

    const base = shelfItems(state.shelf);
    const controls = $('view-controls');
    const html = [];
    const cats = [...new Set(base.map((i) => topCategory(i.category)).filter(Boolean))].sort((a, b) => a.localeCompare(b));

    const allCats = [...new Set(state.items.map((i) => i.category).filter(Boolean))].sort();
    const dl = $('category-suggestions');
    if (dl) dl.innerHTML = allCats.map((c) => `<option value="${esc(c)}">`).join('');

    // Keep Shelf view ultra-clean; show Year/Topic/Priority dropdowns in Table view (or if actively filtered)
    const showDropdowns = state.layout === 'table' || state.year !== 'all' || state.category !== 'all' || state.priority !== 'all';
    if (showDropdowns) {
      if (state.shelf === 'all' || state.shelf === 'log') {
        const years = [...new Set(base.map(extractYear).filter(Boolean))].sort((a, b) => b.localeCompare(a));
        const hasUndated = base.some((i) => !extractYear(i));
        if (years.length) {
          html.push(`<select id="ctrl-year" class="select-inline" aria-label="Filter by year">
            <option value="all"${state.year === 'all' ? ' selected' : ''}>All years</option>
            ${years.map((y) => `<option value="${y}"${state.year === y ? ' selected' : ''}>${y}</option>`).join('')}
            ${hasUndated ? `<option value="undated"${state.year === 'undated' ? ' selected' : ''}>Undated</option>` : ''}
          </select>`);
        }
      }

      if (state.shelf === 'queue' && base.some((i) => i.priority)) {
        html.push(`<select id="ctrl-priority" class="select-inline" aria-label="Filter by priority">
          <option value="all"${state.priority === 'all' ? ' selected' : ''}>All priority</option>
          <option value="up-next"${state.priority === 'up-next' ? ' selected' : ''}>Up next</option>
          <option value="queued"${state.priority === 'queued' ? ' selected' : ''}>Queued</option>
          <option value="someday"${state.priority === 'someday' ? ' selected' : ''}>Someday</option>
        </select>`);
      }

      if (cats.length) {
        html.push(`<select id="ctrl-category" class="select-inline" aria-label="Filter by topic">
          <option value="all"${state.category === 'all' ? ' selected' : ''}>All topics</option>
          ${cats.map((c) => `<option value="${esc(c)}"${state.category === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}
        </select>`);
      }
    }

    controls.innerHTML = html.join('');
    const filterBar = $('filter-bar');
    if (filterBar) filterBar.hidden = html.length === 0;

    const af = $('active-filters');
    const activeBits = [];
    if (state.year !== 'all') activeBits.push(`year: ${state.year}`);
    if (state.category !== 'all') activeBits.push(`topic: ${state.category}`);
    if (state.priority !== 'all') activeBits.push(`priority: ${state.priority}`);
    if (state.search.trim()) activeBits.push(`“${state.search.trim()}”`);

    if (activeBits.length) {
      af.hidden = false;
      af.innerHTML = `<span>Filtered by ${esc(activeBits.join(' · '))}</span> <button type="button" class="clear-filter" id="btn-clear-filters">Clear</button>`;
    } else {
      af.hidden = true;
      af.innerHTML = '';
    }
  }

  /* ------------------------------------------------------------------------
     Shelf View (Bookshelf / Cover Array)
     ------------------------------------------------------------------------ */
  function renderShelfCards(list) {
    const showType = state.type === 'all' && new Set(list.map((i) => i.type)).size > 1;
    return `<ul class="shelf-grid">${list.map((item, idx) => {
      const meta = [];
      if (showType) meta.push(TYPE_LABELS[item.type].toLowerCase());
      if (item.finished) meta.push(esc(item.finished));
      else if (item.status === 'queue') meta.push(esc(item.priority || 'queue'));
      if (item.times > 1) meta.push(`<span class="meta-times">${item.times}×</span>`);
      if (item.status === 'favourite') meta.push('<span class="meta-fav" title="Favourite">★</span>');
      else if (item.status === 'active') meta.push('<span class="meta-active">now</span>');
      if (item.note) meta.push('<span class="has-notes-tag">notes</span>');

      return `<li class="shelf-card">
        <button type="button" class="shelf-btn" data-open-id="${esc(item.id)}">
          ${renderCoverPlate(item, { eager: idx < 6 })}
          <div class="card-caption">
            <div class="card-title">${esc(item.title)}</div>
            ${item.creator ? `<div class="card-creator">${esc(item.creator)}</div>` : ''}
            ${meta.length ? `<div class="card-meta">${meta.join(' · ')}</div>` : ''}
          </div>
        </button>
      </li>`;
    }).join('')}</ul>`;
  }

  function renderShelfView(list) {
    if (!list.length) return `<p class="empty-state">No matching entries.</p>`;
    const sorted = sortItems(list);

    // If viewing Queue with priorities, group cleanly by priority
    if (state.shelf === 'queue' && sorted.some((i) => i.priority)) {
      const groups = [
        ['up-next', 'Up Next'],
        ['queued', 'Queued'],
        ['someday', 'Someday'],
        ['', 'Unsorted'],
      ];
      return groups.map(([key, label]) => {
        const subset = sorted.filter((i) => (i.priority || '') === key);
        if (!subset.length) return '';
        return `<section class="shelf-group">
          <div class="shelf-group-head"><h2>${label}</h2><span>${subset.length}</span></div>
          ${renderShelfCards(subset)}
        </section>`;
      }).join('');
    }

    return renderShelfCards(sorted);
  }

  /* ------------------------------------------------------------------------
     Raw Database Table View
     ------------------------------------------------------------------------ */
  function sortArrow(col) {
    if (state.sortCol !== col) return '';
    return state.sortDir === 'asc' ? ' ↑' : ' ↓';
  }

  function renderTableView(list) {
    if (!list.length) return `<p class="empty-state">No matching entries.</p>`;
    const sorted = sortItems(list);
    const th = (col, label, cls) => {
      const ariaSort = state.sortCol === col ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : '';
      return `<th class="${cls}"><button type="button" class="sort-btn" data-sort="${col}"${ariaSort ? ` aria-sort="${ariaSort}"` : ''}>${label}${sortArrow(col)}</button></th>`;
    };

    const rows = sorted.map((item) => {
      const statusBadge =
        state.shelf === 'all'
          ? item.status === 'favourite'
            ? '<span class="status-dot is-fav" title="Favourite">★</span>'
            : item.status === 'active'
              ? '<span class="status-dot is-active" title="Currently">now</span>'
              : item.status === 'queue'
                ? '<span class="status-dot" title="Queue">queue</span>'
                : ''
          : '';
      const noteBadge = item.note ? '<span class="note-dot" title="Has notes">notes</span>' : '';
      const dateText = item.finished ? esc(item.finished) : '—';
      const timesText = item.times > 1 ? `<span class="times-badge">${item.times}×</span>` : '';
      const catHtml = item.category
        ? `<button type="button" class="cat-btn" data-filter-cat="${esc(topCategory(item.category))}">${esc(item.category)}</button>`
        : '';

      return `<tr class="data-row" data-open-id="${esc(item.id)}">
        <td><span class="type-tag">${esc(TYPE_LABELS[item.type] || item.type)}</span></td>
        <td class="cell-title"><span class="cell-title-text">${esc(item.title)}</span>${statusBadge}${noteBadge}</td>
        <td class="cell-creator">${esc(item.creator)}</td>
        <td class="cell-date">${dateText}</td>
        <td>${catHtml}</td>
        <td class="col-times">${timesText}</td>
      </tr>`;
    }).join('');

    return `<table class="data-table">
      <thead><tr>
        ${th('type', 'Type', 'col-type')}
        ${th('title', 'Title', 'col-title')}
        ${th('creator', 'Creator', 'col-creator')}
        ${th('date', 'Date', 'col-date')}
        ${th('category', 'Topic', 'col-cat')}
        ${th('times', '×', 'col-times')}
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  }

  /* ------------------------------------------------------------------------
     Detail Folio & Remade Notes Modal
     ------------------------------------------------------------------------ */
  function openDetail(id) {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    state.selectedId = id;
    state.editingNotes = false;
    state.editingMeta = false;
    state.editingCover = false;
    state.coverCandidates = null;
    state.coverLoading = false;
    state.coverUploading = false;
    state.notesDraft = item.note || '';
    state.notesTab = 'write';
    document.body.classList.add('modal-open');
    $('detail-backdrop').hidden = false;
    renderDetail();
    $('detail-sheet')?.focus();

    const targetHash = `#item=${encodeURIComponent(id)}`;
    if (location.hash !== targetHash) {
      history.replaceState(null, '', `${location.pathname}${location.search}${targetHash}`);
    }
  }

  function closeDetail() {
    state.selectedId = null;
    state.editingNotes = false;
    state.editingMeta = false;
    state.editingCover = false;
    state.coverCandidates = null;
    document.body.classList.remove('modal-open');
    $('detail-backdrop').hidden = true;
    const shelfHash = { all: '#all', favourite: '#favourites', queue: '#queue', log: '#log' }[state.shelf] || '#all';
    if (location.hash.startsWith('#item=')) {
      history.replaceState(null, '', `${location.pathname}${location.search}${shelfHash}`);
    }
  }

  function renderDetail() {
    const container = $('detail-content');
    if (!container || !state.selectedId) return;
    const item = state.items.find((i) => i.id === state.selectedId);
    if (!item) { closeDetail(); return; }

    const isOwner = state.editMode && state.ownerAuthed;
    const eyebrow = `${TYPE_LABELS[item.type] || item.type} · ${STATUS_LABELS[item.status] || item.status}`;

    const recordRows = [
      ['status', STATUS_LABELS[item.status] || item.status],
      ['date', item.finished || '—'],
      ['times', `${item.times || 1}×`],
    ];
    if (item.category) {
      recordRows.push(['topic', `<button type="button" class="cat-btn" data-detail-cat="${esc(topCategory(item.category))}">${esc(item.category)}</button>`]);
    }
    if (item.priority) recordRows.push(['priority', esc(item.priority)]);
    if (item.via) recordRows.push(['via', esc(item.via)]);
    if (item.updated_at) recordRows.push(['updated', esc(item.updated_at.slice(0, 10))]);

    const ownerBar = isOwner ? `<div class="detail-owner-bar">
      ${item.status === 'queue' || item.status === 'active' ? `<button type="button" class="btn-subtle" data-detail-act="finish">Finish</button>` : ''}
      ${item.status !== 'active' ? `<button type="button" class="btn-subtle" data-detail-act="active">Reading now</button>` : ''}
      ${item.status === 'log' || item.status === 'favourite' ? `<button type="button" class="btn-subtle" data-detail-act="reread">+1×</button>` : ''}
      <button type="button" class="btn-subtle" data-detail-act="fav">${item.status === 'favourite' ? 'Remove Favourite' : 'Favourite'}</button>
      <button type="button" class="btn-subtle" data-detail-act="toggle-cover">${state.editingCover ? 'Close cover picker' : 'Change cover'}</button>
      <button type="button" class="btn-subtle" data-detail-act="toggle-meta">${state.editingMeta ? 'Hide record editor' : 'Edit record'}</button>
    </div>` : '';

    let coverPickerHtml = '';
    if (isOwner && state.editingCover) {
      let editionsBlock = '';
      if (item.type === 'book') {
        if (state.coverLoading) {
          editionsBlock = `<div class="cover-editions-head"><span>Searching editions…</span></div>`;
        } else if (Array.isArray(state.coverCandidates) && state.coverCandidates.length) {
          editionsBlock = `
            <div class="cover-editions-head">
              <span>Editions (${state.coverCandidates.length}) — click to apply</span>
              <button type="button" class="owner-link" data-detail-act="reload-covers">Refresh</button>
            </div>
            <div class="cover-candidates">
              ${state.coverCandidates.map((c) => `
                <button type="button" class="cover-cand-btn${item.cover_url === c.url ? ' is-current' : ''}" data-pick-cover="${esc(c.url)}" title="Use cover (${esc(c.source)})">
                  <img src="${esc(c.url)}" alt="" loading="lazy">
                </button>
              `).join('')}
            </div>`;
        } else if (Array.isArray(state.coverCandidates)) {
          editionsBlock = `<div class="cover-editions-head"><span>No alternate editions found automatically — upload an image or paste any cover URL above.</span></div>`;
        }
      }

      const currentUrlVal = item.cover_url && !item.cover_url.startsWith('blob:') ? item.cover_url : '';
      coverPickerHtml = `<div class="cover-picker">
        <div class="cover-picker-head">
          <span>Book / Media Cover</span>
          <button type="button" class="owner-link" data-detail-act="toggle-cover">Close</button>
        </div>
        <div class="cover-picker-controls">
          <input type="file" id="cover-file-input" accept="image/*" hidden>
          <button type="button" class="btn-primary" id="cover-upload-btn"${state.coverUploading ? ' disabled' : ''}>${state.coverUploading ? 'Uploading…' : 'Upload image…'}</button>
          <button type="button" class="btn-subtle" data-detail-act="clear-cover">Use typographic cover</button>
        </div>
        <form id="cover-url-form" class="cover-url-form">
          <input type="url" id="cover-paste-url" value="${esc(currentUrlVal)}" placeholder="Or paste any cover image URL (https://…)">
          <button type="submit" class="btn-subtle">Use URL</button>
        </form>
        ${editionsBlock}
      </div>`;
    }

    const metaEditor = isOwner && state.editingMeta ? `<div class="detail-edit-panel">
      <form id="detail-meta-form" class="detail-edit-form">
        <label class="span-2">Title<input type="text" name="title" value="${esc(item.title)}" required></label>
        <label class="span-2">Creator<input type="text" name="creator" value="${esc(item.creator)}"></label>
        <label class="span-4">Source URL<input type="url" name="url" value="${esc(item.url)}" placeholder="https://…"></label>
        <label class="span-4">Cover image URL
          <div class="cover-input-row">
            <input type="text" name="cover_url" id="detail-cover-input" value="${esc(item.cover_url || '')}" placeholder="Leave blank for typographic cover">
            <button type="button" class="btn-subtle" id="detail-find-cover">Find cover</button>
            <button type="button" class="btn-ghost" id="detail-clear-cover">Clear</button>
          </div>
        </label>
        <label>Type
          <select name="type">
            ${TYPE_ORDER.map((t) => `<option value="${t}"${item.type === t ? ' selected' : ''}>${TYPE_LABELS[t]}</option>`).join('')}
          </select>
        </label>
        <label>Shelf
          <select name="status">
            <option value="log"${item.status === 'log' ? ' selected' : ''}>Log</option>
            <option value="queue"${item.status === 'queue' ? ' selected' : ''}>Queue</option>
            <option value="active"${item.status === 'active' ? ' selected' : ''}>Currently</option>
            <option value="favourite"${item.status === 'favourite' ? ' selected' : ''}>Favourite</option>
          </select>
        </label>
        <label>Date<input type="text" name="finished" value="${esc(item.finished)}" placeholder="2026-12-15"></label>
        <label>Times<input type="number" name="times" min="1" value="${esc(item.times || 1)}"></label>
        <label class="span-2">Topic<input type="text" name="category" value="${esc(item.category)}" list="category-suggestions"></label>
        <label>Priority
          <select name="priority">
            <option value=""${!item.priority ? ' selected' : ''}>None</option>
            <option value="up-next"${item.priority === 'up-next' ? ' selected' : ''}>up-next</option>
            <option value="queued"${item.priority === 'queued' ? ' selected' : ''}>queued</option>
            <option value="someday"${item.priority === 'someday' ? ' selected' : ''}>someday</option>
          </select>
        </label>
        <label>Via<input type="text" name="via" value="${esc(item.via)}"></label>
        <div class="detail-edit-footer">
          <button type="button" class="owner-link danger" data-detail-act="delete">Delete entry</button>
          <div class="notes-editor-actions">
            <button type="button" class="btn-ghost" data-detail-act="toggle-meta">Cancel</button>
            <button type="submit" class="btn-primary">Save record</button>
          </div>
        </div>
      </form>
    </div>` : '';

    // Notes body (Reader vs Markdown Composer)
    let notesBody = '';
    if (isOwner && state.editingNotes) {
      const previewHtml = renderNoteMarkdown(state.notesDraft) || '<p class="notes-empty">Nothing to preview yet.</p>';
      notesBody = `<div class="notes-editor">
        <div class="notes-editor-tabs">
          <div class="notes-tab-group">
            <button type="button" class="notes-tab" data-notes-tab="write" aria-pressed="${state.notesTab === 'write'}">Write</button>
            <button type="button" class="notes-tab" data-notes-tab="preview" aria-pressed="${state.notesTab === 'preview'}">Preview</button>
          </div>
          <span>${state.notesDraft.trim() ? `${state.notesDraft.trim().split(/\s+/).length} words` : '0 words'}</span>
        </div>
        ${state.notesTab === 'write'
          ? `<textarea id="detail-notes-textarea" class="notes-textarea" placeholder="Write thoughts, excerpts (> quote), headings (## Section), or bullet points (- item)…">${esc(state.notesDraft)}</textarea>`
          : `<div class="notes-preview-box notes-prose">${previewHtml}</div>`}
        <div class="notes-editor-footer">
          <span class="notes-hint">Markdown · **bold** · *italic* · &gt; quote · ## heading · Cmd+S</span>
          <div class="notes-editor-actions">
            <button type="button" class="btn-ghost" data-detail-act="cancel-notes">Cancel</button>
            <button type="button" class="btn-primary" id="save-notes-btn" data-detail-act="save-notes">Save notes</button>
          </div>
        </div>
      </div>`;
    } else if (item.note && item.note.trim()) {
      notesBody = `<div class="notes-prose">${renderNoteMarkdown(item.note)}</div>`;
    } else {
      notesBody = `<p class="notes-empty">No notes recorded yet.</p>`;
    }

    const rawJson = JSON.stringify({
      id: item.id,
      type: item.type,
      status: item.status,
      title: item.title,
      creator: item.creator,
      finished: item.finished,
      sort_date: item.sort_date,
      times: item.times,
      category: item.category,
      priority: item.priority,
      via: item.via,
      url: item.url,
      cover_url: item.cover_url,
      updated_at: item.updated_at,
    }, null, 2);

    container.innerHTML = `
      <div class="detail-topbar">
        <span class="detail-eyebrow">${esc(eyebrow)}</span>
        <button type="button" class="detail-close" data-detail-act="close" aria-label="Close">Close [esc]</button>
      </div>

      <div class="detail-hero">
        <div class="detail-cover-col">
          ${renderCoverPlate(item, { eager: true })}
          ${isOwner ? `<button type="button" class="owner-link cover-change-trigger" data-detail-act="toggle-cover">${state.editingCover ? 'Close cover' : 'Change cover'}</button>` : ''}
        </div>
        <div>
          <h2 id="detail-title" class="detail-title">${esc(item.title)}</h2>
          ${item.creator ? `<p class="detail-creator">${esc(item.creator)}</p>` : ''}
          ${item.url ? `<a class="detail-source-link" href="${esc(item.url)}" target="_blank" rel="noopener">Open source ↗</a>` : ''}
          <dl class="record-grid">
            ${recordRows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}
          </dl>
          ${ownerBar}
        </div>
      </div>

      ${coverPickerHtml}
      ${metaEditor}

      <section class="detail-notes-section" aria-label="Notes">
        <div class="notes-head">
          <h3>Notes</h3>
          ${isOwner && !state.editingNotes ? `<button type="button" class="owner-link" data-detail-act="edit-notes">${item.note ? 'Edit notes' : 'Write notes'}</button>` : ''}
        </div>
        ${notesBody}
      </section>

      <details class="raw-record">
        <summary>Raw database record</summary>
        <pre>${esc(rawJson)}</pre>
      </details>
    `;

    attachCoverFallbackHandlers(container);
  }

  /* ------------------------------------------------------------------------
     Cover Image Fallback (switches broken / 1x1 images to Typographic Cover)
     ------------------------------------------------------------------------ */
  function attachCoverFallbackHandlers(root) {
    root.querySelectorAll('img[data-cover-id]').forEach((img) => {
      const id = img.dataset.coverId;
      const fail = () => {
        if (state.brokenCovers.has(id)) return;
        state.brokenCovers.add(id);
        renderAll();
        if (state.selectedId === id) renderDetail();
      };
      img.addEventListener('error', fail, { once: true });
      img.addEventListener('load', () => {
        if (img.naturalWidth < 20 || img.naturalHeight < 20) fail();
      }, { once: true });
    });
  }

  /* ------------------------------------------------------------------------
     Breakdown & Summary
     ------------------------------------------------------------------------ */
  function renderBreakdown() {
    const el = $('breakdown-section');
    const toggle = $('toggle-breakdown');
    if (toggle) toggle.setAttribute('aria-expanded', String(state.showBreakdown));
    if (!state.showBreakdown || !state.stats) { el.hidden = true; return; }
    el.hidden = false;

    const renderBars = (entries, kind) => {
      if (!entries.length) return '<p class="empty-state" style="padding:0.5rem 0">None yet</p>';
      const max = Math.max(...entries.map(([, n]) => n), 1);
      return `<ul class="stat-bars">${entries.map(([k, n]) => {
        const pct = Math.max(4, Math.round((n / max) * 100));
        const label = kind === 'type' ? (TYPE_PLURALS[k] || k) : k;
        return `<li>
          <button type="button" class="stat-row-btn" data-stat-kind="${kind}" data-stat-val="${esc(k)}">
            <span class="stat-top"><span class="stat-label">${esc(label)}</span><span class="stat-count">${n}</span></span>
            <div class="stat-track"><div class="stat-fill" style="width:${pct}%"></div></div>
          </button>
        </li>`;
      }).join('')}</ul>`;
    };

    const byType = Object.entries(state.stats.byType || {}).sort((a, b) => b[1] - a[1]);
    const byYear = Object.entries(state.stats.byYear || {}).sort((a, b) => b[0].localeCompare(a[0]));
    const byCat = Object.entries(state.stats.byCategory || {}).sort((a, b) => b[1] - a[1]).slice(0, 10);

    el.innerHTML = `
      <div class="breakdown-col"><h2>By Type</h2>${renderBars(byType, 'type')}</div>
      <div class="breakdown-col"><h2>By Year</h2>${renderBars(byYear, 'year')}</div>
      <div class="breakdown-col"><h2>By Topic</h2>${renderBars(byCat, 'category')}</div>
    `;
  }

  function renderSummary() {
    const el = $('summary-line');
    if (!el || !state.stats) return;
    const parts = [`${state.stats.total} total`];
    for (const t of TYPE_ORDER) {
      const n = state.stats.byType[t];
      if (n) parts.push(`${n} ${n === 1 ? TYPE_LABELS[t].toLowerCase() : TYPE_PLURALS[t].toLowerCase()}`);
    }
    el.textContent = parts.join(' · ');
  }

  function renderOwnerPanels() {
    const authPanel = $('owner-auth-panel');
    const qaPanel = $('owner-quick-add');
    const syncBar = $('owner-sync-bar');
    const status = $('owner-status');

    if (!state.editMode) {
      authPanel.hidden = true;
      qaPanel.hidden = true;
      syncBar.hidden = true;
      document.body.classList.remove('has-owner-bar');
      return;
    }

    if (!state.ownerAuthed) {
      authPanel.hidden = false;
      qaPanel.hidden = true;
      syncBar.hidden = true;
      document.body.classList.remove('has-owner-bar');
    } else {
      authPanel.hidden = true;
      qaPanel.hidden = false;
      syncBar.hidden = false;
      document.body.classList.add('has-owner-bar');
      if (status) status.textContent = `Connected · Cloudflare D1 (${state.items.length} items)`;
    }
  }

  function renderAll() {
    renderHeader();
    renderOwnerPanels();
    renderTabsAndFacets();

    const root = $('view-root');
    if (state.loading) {
      root.innerHTML = `<p class="empty-state">Loading…</p>`;
    } else if (state.error) {
      root.innerHTML = `<p class="empty-state">${esc(state.error)}</p>`;
    } else {
      const list = filteredItems();
      const activeList = state.shelf === 'all' ? list.filter((i) => i.status === 'active') : [];
      const mainList = activeList.length ? list.filter((i) => i.status !== 'active') : list;
      const topHtml = renderCurrentlyReading(activeList);
      const bodyHtml = mainList.length
        ? (state.layout === 'table' ? renderTableView(mainList) : renderShelfView(mainList))
        : (activeList.length ? '' : `<p class="empty-state">No matching entries.</p>`);
      root.innerHTML = topHtml + bodyHtml;
      attachCoverFallbackHandlers(root);
    }

    renderBreakdown();
    renderSummary();
  }

  /* ------------------------------------------------------------------------
     URL Hash & Layout Persistence
     ------------------------------------------------------------------------ */
  function readHash() {
    const h = (location.hash || '').replace(/^#/, '');
    if (h.startsWith('item=')) {
      const id = decodeURIComponent(h.slice(5));
      if (id) state.selectedId = id;
      return;
    }
    const low = h.toLowerCase();
    if (low === 'favourites' || low === 'favorites' || low === 'favourite' || low === 'canon') state.shelf = 'favourite';
    else if (low === 'queue' || low === 'to-read') state.shelf = 'queue';
    else if (low === 'log') state.shelf = 'log';
    else state.shelf = 'all';
  }

  function setShelf(next) {
    state.shelf = next;
    state.year = 'all';
    state.priority = 'all';
    const hashMap = { all: '#all', favourite: '#favourites', queue: '#queue', log: '#log' };
    if (location.hash !== hashMap[next]) {
      history.replaceState(null, '', `${location.pathname}${location.search}${hashMap[next]}`);
    }
    renderAll();
  }

  function setLayout(next) {
    state.layout = next === 'table' ? 'table' : 'shelf';
    try { localStorage.setItem(LAYOUT_STORAGE, state.layout); } catch (_) {}
    renderAll();
  }

  /* ------------------------------------------------------------------------
     Owner Mode Actions (Live Cloudflare D1)
     ------------------------------------------------------------------------ */
  async function enterEditMode() {
    state.editMode = true;
    if (!state.ownerAuthed) {
      let saved = '';
      try { saved = localStorage.getItem(OWNER_KEY_STORAGE) || ''; } catch (_) {}
      if (saved) {
        const ok = await verifyKey(saved);
        if (!ok) { try { localStorage.removeItem(OWNER_KEY_STORAGE); } catch (_) {} }
      }
    }
    renderAll();
    if (state.selectedId) renderDetail();
    if (!state.ownerAuthed) $('owner-key-input')?.focus();
    else if (!state.selectedId) $('qa-url')?.focus();
  }

  function exitEditMode() {
    state.editMode = false;
    state.editingNotes = false;
    state.editingMeta = false;
    if (location.search.includes('edit')) {
      const u = new URL(location.href);
      u.searchParams.delete('edit');
      history.replaceState(null, '', u.pathname + u.search + u.hash);
    }
    renderAll();
    if (state.selectedId) renderDetail();
  }

  async function doUnfurl(urlVal) {
    const btn = $('qa-unfurl-btn');
    if (!urlVal || !/^https?:\/\//i.test(urlVal.trim())) return;
    if (btn) { btn.disabled = true; btn.textContent = '…'; }
    try {
      const meta = await apiFetch(`/api/unfurl?url=${encodeURIComponent(urlVal.trim())}`);
      if (meta.title && !$('qa-title').value.trim()) $('qa-title').value = meta.title;
      if (meta.creator && !$('qa-creator').value.trim()) $('qa-creator').value = meta.creator;
      if (meta.type) $('qa-type').value = meta.type;
      if (meta.url) $('qa-url').value = meta.url;
      if (meta.cover_url && !$('qa-cover').value.trim()) $('qa-cover').value = meta.cover_url;
      toast(`Fetched: ${meta.title || meta.type}`);
    } catch (_) {
      toast('Could not auto-fill URL — enter title manually');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Fetch'; }
    }
  }

  async function findCoverFor(title, creator, type) {
    if (!title) { toast('Enter a title first'); return ''; }
    const q = new URLSearchParams({ title, creator: creator || '', type: type || 'book' });
    const data = await apiFetch(`/api/cover?${q.toString()}`);
    return data.cover_url || '';
  }

  async function loadCoverCandidates(item) {
    if (!item || item.type !== 'book') {
      state.coverCandidates = [];
      return;
    }
    state.coverLoading = true;
    renderDetail();
    try {
      const q = new URLSearchParams({ title: item.title, creator: item.creator || '', type: item.type });
      const data = await apiFetch(`/api/cover?${q.toString()}`);
      state.coverCandidates = Array.isArray(data.candidates) ? data.candidates : [];
    } catch (_) {
      state.coverCandidates = [];
    } finally {
      state.coverLoading = false;
      renderDetail();
    }
  }

  async function applyCoverUrl(item, nextUrl) {
    try {
      state.brokenCovers.delete(item.id);
      await apiFetch(`/api/items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ cover_url: nextUrl }),
      });
      await loadItems(true);
      toast(nextUrl ? 'Cover updated' : 'Switched to typographic cover');
    } catch (err) {
      toast(err.message || 'Could not update cover');
    }
  }

  function resizeImageToJpeg(file, maxHeight = 760, quality = 0.86) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read file'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file'));
        img.onload = () => {
          const scale = img.height > maxHeight ? maxHeight / img.height : 1;
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx2d = canvas.getContext('2d');
          ctx2d.fillStyle = '#ffffff';
          ctx2d.fillRect(0, 0, w, h);
          ctx2d.drawImage(img, 0, 0, w, h);
          canvas.toBlob(
            (blob) => (blob ? resolve(blob) : reject(new Error('Image encoding failed'))),
            'image/jpeg',
            quality,
          );
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function uploadCoverFile(item, file) {
    if (!file) return;
    state.coverUploading = true;
    renderDetail();
    try {
      const blob = await resizeImageToJpeg(file, 760, 0.86);
      const res = await fetch(`${API_BASE}/api/items/${encodeURIComponent(item.id)}/cover`, {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${state.ownerKey}`,
          'Content-Type': 'image/jpeg',
        },
        body: blob,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
      state.brokenCovers.delete(item.id);
      state.coverUploading = false;
      state.editingCover = false;
      await loadItems(true);
      toast('Cover uploaded');
    } catch (err) {
      state.coverUploading = false;
      renderDetail();
      toast(err.message || 'Cover upload failed');
    }
  }

  async function handleQuickAdd(e) {
    e.preventDefault();
    const urlVal = $('qa-url').value.trim();
    const title = $('qa-title').value.trim();
    if (!title && !urlVal) {
      toast('Enter a title or paste a URL');
      $('qa-title').focus();
      return;
    }

    const submit = $('qa-submit');
    submit.disabled = true;
    try {
      const payload = {
        url: urlVal,
        title,
        creator: $('qa-creator').value.trim(),
        cover_url: $('qa-cover').value.trim(),
        type: $('qa-type').value,
        status: $('qa-status').value,
        finished: $('qa-finished').value.trim(),
        category: $('qa-category').value.trim(),
        times: $('qa-times').value.trim() || undefined,
        priority: $('qa-priority').value,
        via: $('qa-via').value.trim(),
        note: $('qa-note').value,
      };
      const { item } = await apiFetch('/api/items', { method: 'POST', body: JSON.stringify(payload) });
      $('quick-add-form').reset();
      if (state.type !== 'all' && state.type !== item.type) state.type = item.type;
      await loadItems(true);
      toast(`Added “${item.title}”`);
    } catch (err) {
      toast(err.message || 'Failed to add item');
    } finally {
      submit.disabled = false;
    }
  }

  async function saveNotes() {
    const item = state.items.find((i) => i.id === state.selectedId);
    if (!item) return;
    const btn = $('save-notes-btn');
    if (btn) btn.disabled = true;
    try {
      await apiFetch(`/api/items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ note: state.notesDraft }),
      });
      state.editingNotes = false;
      await loadItems();
      toast('Notes saved');
    } catch (err) {
      toast(err.message || 'Could not save notes');
      if (btn) btn.disabled = false;
    }
  }

  async function handleDetailAction(act) {
    const item = state.items.find((i) => i.id === state.selectedId);
    if (act === 'close') { closeDetail(); return; }
    if (!item) return;

    if (act === 'edit-notes') {
      state.notesDraft = item.note || '';
      state.notesTab = 'write';
      state.editingNotes = true;
      renderDetail();
      $('detail-notes-textarea')?.focus();
      return;
    }
    if (act === 'cancel-notes') {
      state.editingNotes = false;
      renderDetail();
      return;
    }
    if (act === 'save-notes') {
      await saveNotes();
      return;
    }
    if (act === 'toggle-meta') {
      state.editingMeta = !state.editingMeta;
      if (state.editingMeta) state.editingCover = false;
      renderDetail();
      return;
    }
    if (act === 'toggle-cover') {
      state.editingCover = !state.editingCover;
      if (state.editingCover) {
        state.editingMeta = false;
        renderDetail();
        if (state.coverCandidates === null) loadCoverCandidates(item);
      } else {
        renderDetail();
      }
      return;
    }
    if (act === 'reload-covers') {
      loadCoverCandidates(item);
      return;
    }
    if (act === 'clear-cover') {
      await applyCoverUrl(item, '');
      return;
    }

    try {
      if (act === 'finish') {
        await apiFetch(`/api/items/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'log', finished: item.finished || todayIso(), priority: '' }),
        });
        await loadItems(true);
        toast(`Logged “${item.title}”`);
      } else if (act === 'active') {
        await apiFetch(`/api/items/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'active', priority: '' }),
        });
        await loadItems(true);
        toast(`Moved “${item.title}” to Currently Reading`);
      } else if (act === 'reread') {
        const nextTimes = (item.times || 1) + 1;
        const today = todayIso();
        const nextFinished = item.finished ? `${item.finished}, ${today}` : today;
        await apiFetch(`/api/items/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ times: nextTimes, finished: nextFinished }),
        });
        await loadItems();
        toast(`${item.title} → ${nextTimes}×`);
      } else if (act === 'fav') {
        const nextStatus = item.status === 'favourite' ? 'log' : 'favourite';
        await apiFetch(`/api/items/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: nextStatus }),
        });
        await loadItems();
        toast(nextStatus === 'favourite' ? 'Added to Favourites' : 'Moved to Log');
      } else if (act === 'delete') {
        if (!confirm(`Delete “${item.title}” from your library?`)) return;
        await apiFetch(`/api/items/${item.id}`, { method: 'DELETE' });
        closeDetail();
        await loadItems();
        toast(`Deleted “${item.title}”`);
      }
    } catch (err) {
      toast(err.message || 'Update failed');
    }
  }

  async function handleDetailMetaSubmit(form) {
    const item = state.items.find((i) => i.id === state.selectedId);
    if (!item) return;
    const fd = new FormData(form);
    const payload = {
      title: String(fd.get('title') || '').trim(),
      creator: String(fd.get('creator') || '').trim(),
      url: String(fd.get('url') || '').trim(),
      cover_url: String(fd.get('cover_url') || '').trim(),
      type: String(fd.get('type') || 'book'),
      status: String(fd.get('status') || 'log'),
      finished: String(fd.get('finished') || '').trim(),
      times: Number.parseInt(String(fd.get('times') || '1'), 10) || 1,
      category: String(fd.get('category') || '').trim(),
      priority: String(fd.get('priority') || ''),
      via: String(fd.get('via') || '').trim(),
    };
    try {
      state.brokenCovers.delete(item.id);
      await apiFetch(`/api/items/${item.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
      state.editingMeta = false;
      await loadItems();
      toast(`Saved “${payload.title}”`);
    } catch (err) {
      toast(err.message || 'Could not save record');
    }
  }

  /* ------------------------------------------------------------------------
     Events & Initialization
     ------------------------------------------------------------------------ */
  function bindEvents() {
    $('theme-toggle')?.addEventListener('click', toggleTheme);

    // Header "Currently:" item click
    $('folio-sub')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-open-id]');
      if (btn) openDetail(btn.dataset.openId);
    });

    // Shelf tabs
    document.querySelectorAll('.tab').forEach((btn) => {
      btn.addEventListener('click', () => setShelf(btn.dataset.shelf));
    });

    // Layout toggle (Shelf / Table)
    document.querySelectorAll('.layout-btn').forEach((btn) => {
      btn.addEventListener('click', () => setLayout(btn.dataset.layout));
    });

    // Media scope dropdown (Books default, plus All media / Films / Videos...)
    $('media-scope')?.addEventListener('change', (e) => {
      state.type = e.target.value;
      state.year = 'all';
      state.category = 'all';
      renderAll();
    });

    // Inline controls
    $('view-controls')?.addEventListener('change', (e) => {
      const t = e.target;
      if (t.id === 'ctrl-year') state.year = t.value;
      else if (t.id === 'ctrl-category') state.category = t.value;
      else if (t.id === 'ctrl-priority') state.priority = t.value;
      renderAll();
    });

    $('search-input')?.addEventListener('input', (e) => {
      state.search = e.target.value;
      renderAll();
    });

    $('active-filters')?.addEventListener('click', (e) => {
      if (!e.target.closest('#btn-clear-filters')) return;
      state.year = 'all';
      state.category = 'all';
      state.priority = 'all';
      state.search = '';
      if ($('search-input')) $('search-input').value = '';
      renderAll();
    });

    // Main view clicks (Shelf card click, Table row click, Table sort, Topic filter)
    $('view-root')?.addEventListener('click', (e) => {
      const sortBtn = e.target.closest('.sort-btn');
      if (sortBtn) {
        const col = sortBtn.dataset.sort;
        if (state.sortCol === col) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        else { state.sortCol = col; state.sortDir = col === 'date' || col === 'times' ? 'desc' : 'asc'; }
        renderAll();
        return;
      }

      const catBtn = e.target.closest('[data-filter-cat]');
      if (catBtn) {
        e.stopPropagation();
        const c = catBtn.dataset.filterCat;
        state.category = state.category === c ? 'all' : c;
        renderAll();
        return;
      }

      const openEl = e.target.closest('[data-open-id]');
      if (openEl) {
        openDetail(openEl.dataset.openId);
      }
    });

    // Detail Modal Backdrop & Content Events
    $('detail-backdrop')?.addEventListener('click', (e) => {
      if (e.target === $('detail-backdrop')) closeDetail();
    });

    $('detail-content')?.addEventListener('click', async (e) => {
      const actBtn = e.target.closest('[data-detail-act]');
      if (actBtn) {
        handleDetailAction(actBtn.dataset.detailAct);
        return;
      }

      const tabBtn = e.target.closest('[data-notes-tab]');
      if (tabBtn) {
        state.notesTab = tabBtn.dataset.notesTab;
        renderDetail();
        if (state.notesTab === 'write') $('detail-notes-textarea')?.focus();
        return;
      }

      const catBtn = e.target.closest('[data-detail-cat]');
      if (catBtn) {
        state.category = catBtn.dataset.detailCat;
        closeDetail();
        renderAll();
        return;
      }

      const pickBtn = e.target.closest('[data-pick-cover]');
      if (pickBtn) {
        const item = state.items.find((i) => i.id === state.selectedId);
        if (item) applyCoverUrl(item, pickBtn.dataset.pickCover);
        return;
      }

      if (e.target.id === 'cover-upload-btn') {
        $('cover-file-input')?.click();
        return;
      }

      if (e.target.id === 'detail-find-cover') {
        const form = $('detail-meta-form');
        const fd = new FormData(form);
        const btn = e.target;
        btn.disabled = true;
        btn.textContent = '…';
        try {
          const url = await findCoverFor(String(fd.get('title') || ''), String(fd.get('creator') || ''), String(fd.get('type') || 'book'));
          if (url) {
            $('detail-cover-input').value = url;
            toast('Found cover');
          } else {
            toast('No cover found — will use typographic cover');
          }
        } catch (_) {
          toast('Cover lookup failed');
        } finally {
          btn.disabled = false;
          btn.textContent = 'Find cover';
        }
        return;
      }

      if (e.target.id === 'detail-clear-cover') {
        const input = $('detail-cover-input');
        if (input) input.value = '';
      }
    });

    $('detail-content')?.addEventListener('input', (e) => {
      if (e.target.id === 'detail-notes-textarea') {
        state.notesDraft = e.target.value;
      }
    });

    $('detail-content')?.addEventListener('change', (e) => {
      if (e.target.id === 'cover-file-input') {
        const file = e.target.files?.[0];
        const item = state.items.find((i) => i.id === state.selectedId);
        if (file && item) uploadCoverFile(item, file);
        e.target.value = '';
      }
    });

    $('detail-content')?.addEventListener('submit', (e) => {
      if (e.target.id === 'detail-meta-form') {
        e.preventDefault();
        handleDetailMetaSubmit(e.target);
        return;
      }
      if (e.target.id === 'cover-url-form') {
        e.preventDefault();
        const item = state.items.find((i) => i.id === state.selectedId);
        const val = ($('cover-paste-url')?.value || '').trim();
        if (item) applyCoverUrl(item, val);
      }
    });

    // Breakdown toggle & clicks
    $('toggle-breakdown')?.addEventListener('click', () => {
      state.showBreakdown = !state.showBreakdown;
      renderBreakdown();
    });

    $('breakdown-section')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.stat-row-btn');
      if (!btn) return;
      const { statKind, statVal } = btn.dataset;
      if (statKind === 'type') state.type = state.type === statVal ? 'all' : statVal;
      else if (statKind === 'year') { state.shelf = 'all'; state.year = state.year === statVal ? 'all' : statVal; }
      else if (statKind === 'category') state.category = state.category === statVal ? 'all' : statVal;
      renderAll();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    // Auth form
    $('auth-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('owner-key-input');
      const errEl = $('auth-error');
      const btn = $('auth-submit');
      const key = input.value.trim();
      if (!key) return;
      btn.disabled = true;
      errEl.hidden = true;
      const ok = await verifyKey(key);
      btn.disabled = false;
      if (ok) {
        input.value = '';
        toast('Unlocked');
        await loadItems();
        if (!state.selectedId) $('qa-url')?.focus();
      } else {
        errEl.textContent = 'Invalid owner key.';
        errEl.hidden = false;
      }
    });

    $('auth-cancel')?.addEventListener('click', exitEditMode);

    // Quick add & unfurl
    $('quick-add-form')?.addEventListener('submit', handleQuickAdd);
    $('qa-unfurl-btn')?.addEventListener('click', () => doUnfurl($('qa-url').value));
    $('qa-url')?.addEventListener('paste', (e) => {
      const pasted = e.clipboardData?.getData('text') || '';
      if (/^https?:\/\//i.test(pasted.trim())) setTimeout(() => doUnfurl($('qa-url').value), 30);
    });

    $('qa-find-cover-btn')?.addEventListener('click', async () => {
      const btn = $('qa-find-cover-btn');
      btn.disabled = true;
      btn.textContent = '…';
      try {
        const url = await findCoverFor($('qa-title').value.trim(), $('qa-creator').value.trim(), $('qa-type').value);
        if (url) { $('qa-cover').value = url; toast('Found cover'); }
        else toast('No cover found');
      } catch (_) {
        toast('Cover lookup failed');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Find';
      }
    });

    $('qa-more-btn')?.addEventListener('click', () => {
      const more = $('qa-more');
      const open = more.hidden;
      more.hidden = !open;
      $('qa-more-btn').setAttribute('aria-expanded', String(open));
    });

    $('qa-today-btn')?.addEventListener('click', () => { $('qa-finished').value = todayIso(); });

    $('btn-exit-edit')?.addEventListener('click', exitEditMode);
    $('btn-sign-out')?.addEventListener('click', () => {
      state.ownerKey = '';
      state.ownerAuthed = false;
      try { localStorage.removeItem(OWNER_KEY_STORAGE); } catch (_) {}
      exitEditMode();
      toast('Signed out');
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      // Cmd+S / Ctrl+S while editing notes
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && state.selectedId && state.editingNotes) {
        e.preventDefault();
        saveNotes();
        return;
      }

      const a = document.activeElement;
      const inField = a && (a.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(a.tagName));

      if (e.key === 'Escape') {
        if (state.selectedId) {
          if (state.editingNotes) { state.editingNotes = false; renderDetail(); return; }
          if (state.editingCover) { state.editingCover = false; renderDetail(); return; }
          if (state.editingMeta) { state.editingMeta = false; renderDetail(); return; }
          closeDetail();
          return;
        }
        if (state.search) { state.search = ''; if ($('search-input')) $('search-input').value = ''; renderAll(); return; }
        if (inField) a.blur();
        return;
      }
      if (inField || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '/') { e.preventDefault(); $('search-input')?.focus(); }
      else if (e.key === 'v') setLayout(state.layout === 'shelf' ? 'table' : 'shelf');
      else if (e.key === '1') setShelf('all');
      else if (e.key === '2') setShelf('favourite');
      else if (e.key === '3') setShelf('queue');
      else if (e.key === '4') setShelf('log');
      else if (e.key === 'd' || e.key === 't') toggleTheme();
      else if (e.key === 'E' && e.shiftKey) {
        e.preventDefault();
        if (state.editMode) exitEditMode();
        else enterEditMode();
      }
    });

    addEventListener('hashchange', () => {
      readHash();
      if (state.selectedId && location.hash.startsWith('#item=')) {
        openDetail(state.selectedId);
      } else {
        if (state.selectedId) closeDetail();
        renderAll();
      }
    });
  }

  try {
    const savedLayout = localStorage.getItem(LAYOUT_STORAGE);
    if (savedLayout === 'table' || savedLayout === 'shelf') state.layout = savedLayout;
  } catch (_) {}

  readHash();
  bindEvents();
  if (new URLSearchParams(location.search).has('edit')) {
    enterEditMode();
  }
  if (hydrateFromCache()) {
    renderAll();
    if (state.selectedId) openDetail(state.selectedId);
  }
  loadItems().then(() => {
    if (state.selectedId && $('detail-backdrop').hidden) openDetail(state.selectedId);
  });
})();
