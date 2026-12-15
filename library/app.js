'use strict';

(function () {
  const API_BASE = 'https://isaac-library.imorrisperrott.workers.dev';
  const OWNER_KEY_STORAGE = 'library_owner_key_v1';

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

  const TYPE_ORDER = ['book', 'film', 'video', 'essay', 'podcast', 'paper', 'other'];

  const state = {
    items: [],
    stats: null,
    loading: true,
    error: null,
    shelf: 'all',          // all | favourite | queue | log
    type: 'all',           // all | book | film | video | essay | podcast | paper | other
    year: 'all',           // all | YYYY | undated
    category: 'all',
    priority: 'all',
    search: '',
    sortCol: 'date',       // date | title | creator | type | category | times
    sortDir: 'desc',       // asc | desc
    favSort: 'curated',    // curated | times | recent
    expandedIds: new Set(),
    editingId: null,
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
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function extractYear(item) {
    const m = (item.sort_date || '').match(/^(\d{4})/);
    return m ? m[1] : '';
  }

  function topCategory(cat) {
    if (!cat) return '';
    return cat.split('>')[0].trim();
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
    if (state.ownerKey) {
      headers['Authorization'] = `Bearer ${state.ownerKey}`;
    }
    if (options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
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

  async function loadItems() {
    state.loading = true;
    state.error = null;
    try {
      const data = await apiFetch('/api/items');
      state.items = data.items || [];
      state.stats = data.stats || null;
    } catch (err) {
      state.error = err.message || 'Could not reach library database.';
    } finally {
      state.loading = false;
      renderAll();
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

  function shelfItems(shelf) {
    if (shelf === 'all') return state.items;
    return state.items.filter((i) => i.status === shelf);
  }

  function filteredItems() {
    const q = state.search.trim().toLowerCase();
    return shelfItems(state.shelf).filter((item) => {
      if (state.type !== 'all' && item.type !== state.type) return false;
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

  function sortTableItems(list) {
    const dir = state.sortDir === 'asc' ? 1 : -1;
    const col = state.sortCol;
    return [...list].sort((a, b) => {
      if (col === 'date') {
        const da = a.sort_date || '';
        const db = b.sort_date || '';
        if (da && !db) return -1; // undated always calmly at bottom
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
     Rendering Helpers
     ------------------------------------------------------------------------ */
  function renderTitleHtml(item) {
    if (item.url) {
      return `<a class="ext-link" href="${esc(item.url)}" target="_blank" rel="noopener">${esc(item.title)}</a>`;
    }
    return esc(item.title);
  }

  function renderOwnerActions(item) {
    if (!state.editMode || !state.ownerAuthed) return '';
    const bits = [];
    if (item.status === 'queue' || item.status === 'active') {
      bits.push(`<button type="button" class="owner-link" data-act="finish" data-id="${esc(item.id)}">Finish</button>`);
    }
    if (item.status === 'log' || item.status === 'favourite') {
      bits.push(`<button type="button" class="owner-link" data-act="reread" data-id="${esc(item.id)}">+1×</button>`);
    }
    bits.push(`<button type="button" class="owner-link" data-act="fav" data-id="${esc(item.id)}">${item.status === 'favourite' ? 'Unfav' : 'Fav'}</button>`);
    bits.push(`<button type="button" class="owner-link" data-act="edit" data-id="${esc(item.id)}">${state.editingId === item.id ? 'Close' : 'Edit'}</button>`);
    return `<span class="owner-actions">${bits.join('')}</span>`;
  }

  function renderInlineEditor(item) {
    if (!state.editMode || !state.ownerAuthed || state.editingId !== item.id) return '';
    return `
      <div class="inline-edit-box">
        <form class="inline-edit-form" data-edit-id="${esc(item.id)}">
          <input type="text" name="title" class="span-2" value="${esc(item.title)}" placeholder="Title" required>
          <input type="text" name="creator" class="span-2" value="${esc(item.creator)}" placeholder="Author / Director / Channel">
          <input type="url" name="url" class="span-4" value="${esc(item.url)}" placeholder="URL (optional)">
          <select name="type" aria-label="Type">
            ${TYPE_ORDER.map((t) => `<option value="${t}"${item.type === t ? ' selected' : ''}>${TYPE_LABELS[t]}</option>`).join('')}
          </select>
          <select name="status" aria-label="Shelf">
            <option value="log"${item.status === 'log' ? ' selected' : ''}>Log</option>
            <option value="queue"${item.status === 'queue' ? ' selected' : ''}>Queue</option>
            <option value="active"${item.status === 'active' ? ' selected' : ''}>Currently</option>
            <option value="favourite"${item.status === 'favourite' ? ' selected' : ''}>Favourite</option>
          </select>
          <input type="text" name="finished" value="${esc(item.finished)}" placeholder="Date (e.g. 2026-12-15)">
          <input type="number" name="times" min="1" value="${esc(item.times || 1)}" placeholder="Times">
          <input type="text" name="category" class="span-2" value="${esc(item.category)}" placeholder="Category" list="category-suggestions">
          <select name="priority" aria-label="Priority">
            <option value=""${!item.priority ? ' selected' : ''}>No priority</option>
            <option value="up-next"${item.priority === 'up-next' ? ' selected' : ''}>up-next</option>
            <option value="queued"${item.priority === 'queued' ? ' selected' : ''}>queued</option>
            <option value="someday"${item.priority === 'someday' ? ' selected' : ''}>someday</option>
          </select>
          <input type="text" name="via" value="${esc(item.via)}" placeholder="Via">
          <input type="text" name="note" class="span-4" value="${esc(item.note)}" placeholder="Personal note">
          <div class="inline-edit-footer">
            <button type="button" class="owner-link danger" data-act="delete" data-id="${esc(item.id)}">Delete</button>
            <div class="inline-edit-footer-right">
              <button type="button" class="btn-ghost" data-act="cancel-edit">Cancel</button>
              <button type="submit" class="btn-primary">Save</button>
            </div>
          </div>
        </form>
      </div>
    `;
  }

  /* ------------------------------------------------------------------------
     Header Subtitle, Tabs, Type Facets, Controls
     ------------------------------------------------------------------------ */
  function renderHeader() {
    const sub = $('folio-sub');
    if (state.loading) {
      sub.textContent = 'Loading…';
      return;
    }
    if (state.error) {
      sub.textContent = state.error;
      return;
    }
    const active = state.items.filter((i) => i.status === 'active');
    if (active.length) {
      const parts = active.map((item) => {
        const title = item.url
          ? `<a href="${esc(item.url)}" target="_blank" rel="noopener"><strong>${esc(item.title)}</strong></a>`
          : `<strong>${esc(item.title)}</strong>`;
        return item.creator ? `${title} — ${esc(item.creator)}` : title;
      });
      sub.innerHTML = `Currently: ${parts.join('<span class="sub-sep">·</span>')}`;
    } else {
      sub.textContent = 'Books, films, videos, essays, and other things worth keeping track of.';
    }
  }

  function renderTabsAndFacets() {
    // Shelf tab counts
    const counts = {
      all: state.items.length,
      favourite: state.items.filter((i) => i.status === 'favourite').length,
      queue: state.items.filter((i) => i.status === 'queue').length,
      log: state.items.filter((i) => i.status === 'log').length,
    };
    document.querySelectorAll('.tab').forEach((btn) => {
      const s = btn.dataset.shelf;
      btn.setAttribute('aria-selected', String(s === state.shelf));
      const span = btn.querySelector('.tab-n');
      if (span) span.textContent = state.loading ? '' : String(counts[s] ?? 0);
    });

    // Type facet counts within current shelf
    const base = shelfItems(state.shelf);
    const typeCounts = {};
    for (const item of base) {
      typeCounts[item.type] = (typeCounts[item.type] || 0) + 1;
    }
    const typesToShow = TYPE_ORDER.filter((t) => (typeCounts[t] || 0) > 0 || state.type === t);

    const typeBar = $('type-bar');
    if (typesToShow.length <= 1 && !state.editMode) {
      typeBar.hidden = true;
    } else {
      typeBar.hidden = false;
      const list = state.editMode ? TYPE_ORDER : typesToShow;
      const chips = [
        `<button type="button" class="type-chip" data-type="all" aria-pressed="${state.type === 'all'}">All <span class="n">${base.length}</span></button>`,
        ...list.map((t) => `<button type="button" class="type-chip" data-type="${t}" aria-pressed="${state.type === t}">${TYPE_PLURALS[t]} <span class="n">${typeCounts[t] || 0}</span></button>`),
      ];
      typeBar.innerHTML = chips.join('');
    }

    // Inline controls (Year / Category / Priority / Sort)
    const controls = $('view-controls');
    const html = [];
    const cats = [...new Set(base.map((i) => topCategory(i.category)).filter(Boolean))].sort((a, b) => a.localeCompare(b));

    // Populate datalist for quick-add category autocomplete
    const allCats = [...new Set(state.items.map((i) => i.category).filter(Boolean))].sort();
    const dl = $('category-suggestions');
    if (dl) dl.innerHTML = allCats.map((c) => `<option value="${esc(c)}">`).join('');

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

    if (state.shelf === 'queue') {
      const hasPri = base.some((i) => i.priority);
      if (hasPri) {
        html.push(`<select id="ctrl-priority" class="select-inline" aria-label="Filter by priority">
          <option value="all"${state.priority === 'all' ? ' selected' : ''}>All priority</option>
          <option value="up-next"${state.priority === 'up-next' ? ' selected' : ''}>Up next</option>
          <option value="queued"${state.priority === 'queued' ? ' selected' : ''}>Queued</option>
          <option value="someday"${state.priority === 'someday' ? ' selected' : ''}>Someday</option>
        </select>`);
      }
    }

    if (state.shelf === 'favourite') {
      html.push(`<select id="ctrl-fav-sort" class="select-inline" aria-label="Sort favourites">
        <option value="curated"${state.favSort === 'curated' ? ' selected' : ''}>Curated</option>
        <option value="times"${state.favSort === 'times' ? ' selected' : ''}>Most returned to</option>
        <option value="recent"${state.favSort === 'recent' ? ' selected' : ''}>Most recent</option>
      </select>`);
    }

    if (cats.length) {
      html.push(`<select id="ctrl-category" class="select-inline" aria-label="Filter by category">
        <option value="all"${state.category === 'all' ? ' selected' : ''}>All topics</option>
        ${cats.map((c) => `<option value="${esc(c)}"${state.category === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}
      </select>`);
    }

    controls.innerHTML = html.join('');

    // Active filter banner
    const af = $('active-filters');
    const activeBits = [];
    if (state.type !== 'all') activeBits.push(`type: ${TYPE_LABELS[state.type]}`);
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
     Main View Renderers
     ------------------------------------------------------------------------ */
  function sortArrow(col) {
    if (state.sortCol !== col) return '';
    return state.sortDir === 'asc' ? ' ↑' : ' ↓';
  }

  function renderTable(list) {
    if (!list.length) {
      return `<p class="empty-state">No matching entries.</p>`;
    }
    const sorted = sortTableItems(list);
    const th = (col, label, cls) => {
      const ariaSort = state.sortCol === col ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : '';
      return `<th class="${cls}"><button type="button" class="sort-btn" data-sort="${col}"${ariaSort ? ` aria-sort="${ariaSort}"` : ''}>${label}${sortArrow(col)}</button></th>`;
    };

    const rows = sorted.map((item) => {
      const hasNote = Boolean(item.note);
      const expanded = state.expandedIds.has(item.id);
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
      const noteMark = hasNote ? `<span class="note-indicator" title="Click row to toggle note">${expanded ? '−' : '+'}</span>` : '';
      const dateText = item.finished ? esc(item.finished) : '—';
      const timesText = item.times > 1 ? `<span class="times-badge">${item.times}×</span>` : '';
      const catHtml = item.category
        ? `<button type="button" class="cat-btn" data-filter-cat="${esc(topCategory(item.category))}">${esc(item.category)}</button>`
        : '';

      let tr = `<tr class="data-row${hasNote ? ' has-note' : ''}" data-row-id="${esc(item.id)}">
        <td><span class="type-tag">${esc(TYPE_LABELS[item.type] || item.type)}</span></td>
        <td class="cell-title">${renderTitleHtml(item)}${statusBadge}${noteMark}${renderOwnerActions(item)}</td>
        <td class="cell-creator">${esc(item.creator)}</td>
        <td class="cell-date">${dateText}</td>
        <td>${catHtml}</td>
        <td class="col-times">${timesText}</td>
      </tr>`;

      if ((hasNote && expanded) || (state.editMode && state.editingId === item.id)) {
        tr += `<tr class="data-note-row"><td colspan="6">
          ${hasNote && expanded ? `<p class="data-note-text">${esc(item.note)}</p>` : ''}
          ${renderInlineEditor(item)}
        </td></tr>`;
      }
      return tr;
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

  function renderFavourites(list) {
    if (!list.length) return `<p class="empty-state">No favourites yet.</p>`;
    const sorted = [...list].sort((a, b) => {
      if (state.favSort === 'times') return (b.times - a.times) || a.title.localeCompare(b.title);
      if (state.favSort === 'recent') return (b.sort_date || '').localeCompare(a.sort_date || '');
      return (a.position - b.position) || (b.created_at || '').localeCompare(a.created_at || '');
    });

    return `<ul class="fav-list">${sorted.map((item) => {
      const meta = [];
      meta.push(`<span class="type-tag">${esc(TYPE_LABELS[item.type] || item.type)}</span>`);
      if (item.times > 1) meta.push(`<span class="times-badge">${item.times}×</span>`);
      if (item.finished) meta.push(`<span>${esc(item.finished)}</span>`);
      if (item.category) meta.push(`<button type="button" class="cat-btn" data-filter-cat="${esc(topCategory(item.category))}">${esc(item.category)}</button>`);

      return `<li class="fav-entry">
        <div class="fav-top">
          <div class="fav-heading">
            <span class="fav-title">${renderTitleHtml(item)}</span>
            ${item.creator ? `<span class="fav-creator">— ${esc(item.creator)}</span>` : ''}
            ${renderOwnerActions(item)}
          </div>
          <div class="fav-meta">${meta.join('')}</div>
        </div>
        ${item.note ? `<p class="fav-note">${esc(item.note)}</p>` : ''}
        ${renderInlineEditor(item)}
      </li>`;
    }).join('')}</ul>`;
  }

  function renderQueue(list) {
    if (!list.length) return `<p class="empty-state">Queue is empty.</p>`;
    const hasPriorities = list.some((i) => i.priority);
    const groups = hasPriorities
      ? [
          ['up-next', 'Up Next'],
          ['queued', 'Queued'],
          ['someday', 'Someday'],
          ['', 'Unsorted'],
        ]
      : [[null, null]];

    return groups.map(([key, label]) => {
      const subset = key === null ? list : list.filter((i) => (i.priority || '') === key);
      if (!subset.length) return '';
      const rows = subset.map((item) => {
        const meta = [];
        if (item.category) meta.push(`<button type="button" class="cat-btn" data-filter-cat="${esc(topCategory(item.category))}">${esc(item.category)}</button>`);
        if (item.via) meta.push(`<span>via ${esc(item.via)}</span>`);
        return `<li class="queue-item">
          <div class="queue-row">
            <div class="queue-main">
              <span class="type-tag">${esc(TYPE_LABELS[item.type] || item.type)}</span>
              <span class="queue-title">${renderTitleHtml(item)}</span>
              ${item.creator ? `<span class="queue-creator">— ${esc(item.creator)}</span>` : ''}
              ${renderOwnerActions(item)}
            </div>
            ${meta.length ? `<div class="queue-meta">${meta.join('')}</div>` : ''}
          </div>
          ${item.note ? `<p class="queue-note">${esc(item.note)}</p>` : ''}
          ${renderInlineEditor(item)}
        </li>`;
      }).join('');

      return `<section class="queue-group">
        ${label ? `<h2 class="queue-heading">${label}</h2>` : ''}
        <ul class="queue-list">${rows}</ul>
      </section>`;
    }).join('');
  }

  function renderBreakdown() {
    const el = $('breakdown-section');
    const toggle = $('toggle-breakdown');
    if (toggle) toggle.setAttribute('aria-expanded', String(state.showBreakdown));
    if (!state.showBreakdown || !state.stats) {
      el.hidden = true;
      return;
    }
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
      root.innerHTML = `<p class="empty-state">Loading library…</p>`;
    } else if (state.error) {
      root.innerHTML = `<p class="empty-state">${esc(state.error)}</p>`;
    } else {
      const list = filteredItems();
      if (state.shelf === 'favourite') root.innerHTML = renderFavourites(list);
      else if (state.shelf === 'queue') root.innerHTML = renderQueue(list);
      else root.innerHTML = renderTable(list);
    }

    renderBreakdown();
    renderSummary();
  }

  /* ------------------------------------------------------------------------
     URL Hash Sync
     ------------------------------------------------------------------------ */
  function readHash() {
    const h = (location.hash || '').replace(/^#/, '').toLowerCase();
    if (h === 'favourites' || h === 'favorites' || h === 'favourite' || h === 'canon') state.shelf = 'favourite';
    else if (h === 'queue' || h === 'to-read') state.shelf = 'queue';
    else if (h === 'log') state.shelf = 'log';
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
        if (!ok) {
          try { localStorage.removeItem(OWNER_KEY_STORAGE); } catch (_) {}
        }
      }
    }
    renderOwnerPanels();
    renderAll();
    if (!state.ownerAuthed) {
      $('owner-key-input')?.focus();
    } else {
      $('qa-url')?.focus();
    }
  }

  function exitEditMode() {
    state.editMode = false;
    state.editingId = null;
    if (location.search.includes('edit')) {
      const u = new URL(location.href);
      u.searchParams.delete('edit');
      history.replaceState(null, '', u.pathname + u.search + u.hash);
    }
    renderAll();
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
      toast(`Fetched: ${meta.title || meta.type}`);
    } catch (_) {
      toast('Could not auto-fill URL — enter title manually');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Fetch'; }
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
        type: $('qa-type').value,
        status: $('qa-status').value,
        finished: $('qa-finished').value.trim(),
        category: $('qa-category').value.trim(),
        times: $('qa-times').value.trim() || undefined,
        priority: $('qa-priority').value,
        via: $('qa-via').value.trim(),
        note: $('qa-note').value.trim(),
      };
      const { item } = await apiFetch('/api/items', { method: 'POST', body: JSON.stringify(payload) });
      $('quick-add-form').reset();
      await loadItems();
      toast(`Added “${item.title}”`);
    } catch (err) {
      toast(err.message || 'Failed to add item');
    } finally {
      submit.disabled = false;
    }
  }

  async function handleRowAction(act, id) {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;

    try {
      if (act === 'edit') {
        state.editingId = state.editingId === id ? null : id;
        renderAll();
        return;
      }
      if (act === 'finish') {
        await apiFetch(`/api/items/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'log', finished: item.finished || todayIso(), priority: '' }),
        });
        await loadItems();
        toast(`Logged “${item.title}”`);
        return;
      }
      if (act === 'reread') {
        const nextTimes = (item.times || 1) + 1;
        const today = todayIso();
        const nextFinished = item.finished ? `${item.finished}, ${today}` : today;
        await apiFetch(`/api/items/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ times: nextTimes, finished: nextFinished }),
        });
        await loadItems();
        toast(`${item.title} → ${nextTimes}×`);
        return;
      }
      if (act === 'fav') {
        const nextStatus = item.status === 'favourite' ? 'log' : 'favourite';
        await apiFetch(`/api/items/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: nextStatus }),
        });
        await loadItems();
        toast(nextStatus === 'favourite' ? `Added “${item.title}” to Favourites` : `Moved “${item.title}” to Log`);
        return;
      }
      if (act === 'delete') {
        if (!confirm(`Delete “${item.title}” from your library?`)) return;
        await apiFetch(`/api/items/${id}`, { method: 'DELETE' });
        state.editingId = null;
        await loadItems();
        toast(`Deleted “${item.title}”`);
      }
    } catch (err) {
      toast(err.message || 'Update failed');
    }
  }

  async function handleInlineEditSubmit(form) {
    const id = form.dataset.editId;
    const fd = new FormData(form);
    const payload = {
      title: String(fd.get('title') || '').trim(),
      creator: String(fd.get('creator') || '').trim(),
      url: String(fd.get('url') || '').trim(),
      type: String(fd.get('type') || 'book'),
      status: String(fd.get('status') || 'log'),
      finished: String(fd.get('finished') || '').trim(),
      times: Number.parseInt(String(fd.get('times') || '1'), 10) || 1,
      category: String(fd.get('category') || '').trim(),
      priority: String(fd.get('priority') || ''),
      via: String(fd.get('via') || '').trim(),
      note: String(fd.get('note') || '').trim(),
    };
    try {
      await apiFetch(`/api/items/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
      state.editingId = null;
      await loadItems();
      toast(`Saved “${payload.title}”`);
    } catch (err) {
      toast(err.message || 'Could not save');
    }
  }

  /* ------------------------------------------------------------------------
     Events & Initialization
     ------------------------------------------------------------------------ */
  function bindEvents() {
    $('theme-toggle')?.addEventListener('click', toggleTheme);

    // Shelf tabs
    document.querySelectorAll('.tab').forEach((btn) => {
      btn.addEventListener('click', () => setShelf(btn.dataset.shelf));
    });

    // Type facet clicks
    $('type-bar')?.addEventListener('click', (e) => {
      const chip = e.target.closest('.type-chip');
      if (!chip) return;
      state.type = chip.dataset.type;
      renderAll();
    });

    // Dynamic inline selects
    $('view-controls')?.addEventListener('change', (e) => {
      const t = e.target;
      if (t.id === 'ctrl-year') state.year = t.value;
      else if (t.id === 'ctrl-category') state.category = t.value;
      else if (t.id === 'ctrl-priority') state.priority = t.value;
      else if (t.id === 'ctrl-fav-sort') state.favSort = t.value;
      renderAll();
    });

    // Search
    $('search-input')?.addEventListener('input', (e) => {
      state.search = e.target.value;
      renderAll();
    });

    // Clear filters
    $('active-filters')?.addEventListener('click', (e) => {
      if (!e.target.closest('#btn-clear-filters')) return;
      state.type = 'all';
      state.year = 'all';
      state.category = 'all';
      state.priority = 'all';
      state.search = '';
      if ($('search-input')) $('search-input').value = '';
      renderAll();
    });

    // Table sorting, row expand, category filter, and owner actions
    $('view-root')?.addEventListener('click', (e) => {
      const sortBtn = e.target.closest('.sort-btn');
      if (sortBtn) {
        const col = sortBtn.dataset.sort;
        if (state.sortCol === col) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        else { state.sortCol = col; state.sortDir = col === 'date' || col === 'times' ? 'desc' : 'asc'; }
        renderAll();
        return;
      }

      const actBtn = e.target.closest('[data-act]');
      if (actBtn) {
        e.stopPropagation();
        if (actBtn.dataset.act === 'cancel-edit') {
          state.editingId = null;
          renderAll();
          return;
        }
        handleRowAction(actBtn.dataset.act, actBtn.dataset.id);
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

      if (e.target.closest('a, button, input, select, form')) return;

      const row = e.target.closest('.data-row.has-note');
      if (row) {
        const id = row.dataset.rowId;
        if (state.expandedIds.has(id)) state.expandedIds.delete(id);
        else state.expandedIds.add(id);
        renderAll();
      }
    });

    $('view-root')?.addEventListener('submit', (e) => {
      const form = e.target.closest('.inline-edit-form');
      if (!form) return;
      e.preventDefault();
      handleInlineEditSubmit(form);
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
        $('qa-url')?.focus();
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
      if (/^https?:\/\//i.test(pasted.trim())) {
        setTimeout(() => doUnfurl($('qa-url').value), 30);
      }
    });

    $('qa-more-btn')?.addEventListener('click', () => {
      const more = $('qa-more');
      const open = more.hidden;
      more.hidden = !open;
      $('qa-more-btn').setAttribute('aria-expanded', String(open));
    });

    $('qa-today-btn')?.addEventListener('click', () => {
      $('qa-finished').value = todayIso();
    });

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
      const a = document.activeElement;
      const inField = a && (a.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(a.tagName));

      if (e.key === 'Escape') {
        if (state.editingId) { state.editingId = null; renderAll(); return; }
        if (state.search) { state.search = ''; if ($('search-input')) $('search-input').value = ''; renderAll(); return; }
        if (inField) a.blur();
        return;
      }
      if (inField || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '/') { e.preventDefault(); $('search-input')?.focus(); }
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

    addEventListener('hashchange', () => { readHash(); renderAll(); });
  }

  readHash();
  bindEvents();
  if (new URLSearchParams(location.search).has('edit')) {
    enterEditMode();
  }
  loadItems();
})();
