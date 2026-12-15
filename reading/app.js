(() => {
  'use strict';

  const PAGE_SIZE = 200;
  const PRIORITY_ORDER = ['up-next', 'queued', 'someday', ''];
  const PRIORITY_LABELS = {
    'up-next': 'Up Next',
    'queued': 'Queued',
    'someday': 'Someday',
    '': 'Other'
  };

  const VALID_VIEWS = ['favourites', 'to-read', 'log'];

  const state = {
    view: 'favourites',
    query: '',
    editMode: new URLSearchParams(location.search).has('edit'),
    dirty: false,
    editingId: null,
    fileHandle: null,
    data: {
      favourites: [],
      current: [],
      'to-read': [],
      log: []
    },
    favSort: 'curated', // curated | reads | neglected
    toReadPriority: 'all',
    toReadCategory: 'all',
    logYear: 'all',
    logCategory: 'all',
    logLimit: PAGE_SIZE,
    expandedNotes: new Set(),
    nextId: 1
  };

  // =========================================================================
  // Utilities & Forgiving Parsers
  // =========================================================================

  const NAMED_ENTITIES = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“',
    mdash: '—', ndash: '–', hellip: '…', eacute: 'é', egrave: 'è',
    aacute: 'á', ouml: 'ö', uuml: 'ü', auml: 'ä', ntilde: 'ñ', ccedil: 'ç'
  };

  function decodeEntities(str) {
    if (!str || !str.includes('&')) return str || '';
    return str.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, code) => {
      if (code[0] === '#') {
        const num = code[1] === 'x' || code[1] === 'X'
          ? parseInt(code.slice(2), 16)
          : parseInt(code.slice(1), 10);
        if (Number.isFinite(num) && num > 0 && num <= 0x10FFFF) {
          try { return String.fromCodePoint(num); } catch { return m; }
        }
        return m;
      }
      return NAMED_ENTITIES[code.toLowerCase()] ?? m;
    });
  }

  function normalizeKey(title, author) {
    const clean = s => (s || '')
      .toLowerCase()
      .replace(/[’'`]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    return `${clean(title)}||${clean(author)}`;
  }

  function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function parseSingleDateToken(token) {
    const raw = (token || '').trim();
    if (!raw) return null;

    let m = raw.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    if (m) {
      const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        return { raw, sortKey: y * 10000 + mo * 100 + d, year: String(y) };
      }
    }

    m = raw.match(/\b(\d{4})-(\d{2})\b/);
    if (m) {
      const y = Number(m[1]), mo = Number(m[2]);
      if (mo >= 1 && mo <= 12) {
        return { raw, sortKey: y * 10000 + mo * 100, year: String(y) };
      }
    }

    m = raw.match(/\b(1\d{3}|2\d{3})\b/);
    if (m) {
      const y = Number(m[1]);
      return { raw, sortKey: y * 10000, year: String(y) };
    }

    return { raw, sortKey: null, year: null };
  }

  function analyzeDates(finishedStr) {
    const raw = (finishedStr || '').trim();
    if (!raw) {
      return {
        raw: '',
        tokens: [],
        latestSortKey: null,
        earliestSortKey: null,
        latestDisplay: '',
        earliestDisplay: '',
        years: []
      };
    }

    const tokens = raw.split(',').map(parseSingleDateToken).filter(Boolean);
    const numeric = tokens.filter(t => t.sortKey !== null);
    const years = [...new Set(numeric.map(t => t.year))];

    if (numeric.length) {
      let latest = numeric[0];
      let earliest = numeric[0];
      for (const t of numeric) {
        if (t.sortKey > latest.sortKey) latest = t;
        if (t.sortKey < earliest.sortKey) earliest = t;
      }
      return {
        raw,
        tokens,
        latestSortKey: latest.sortKey,
        earliestSortKey: earliest.sortKey,
        latestDisplay: latest.raw,
        earliestDisplay: earliest.raw,
        years
      };
    }

    return {
      raw,
      tokens,
      latestSortKey: null,
      earliestSortKey: null,
      latestDisplay: tokens[0]?.raw || '',
      earliestDisplay: tokens[0]?.raw || '',
      years: []
    };
  }

  function computeReadCount(book) {
    if (Number.isInteger(book.explicitReads) && book.explicitReads > 0) {
      return book.explicitReads;
    }
    const dates = analyzeDates(book.finished);
    return dates.tokens.length > 1 ? dates.tokens.length : 1;
  }

  function stripTitleFormatting(text) {
    let s = text.trim();
    if ((s.startsWith('**') && s.endsWith('**')) || (s.startsWith('__') && s.endsWith('__'))) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith('*') && s.endsWith('*') && s.length > 2) {
      s = s.slice(1, -1).trim();
    }
    return s;
  }

  function splitTitleAuthor(head) {
    const patterns = [/\s+—\s+/, /—/, /\s+--\s+/, /\s+-\s+/];
    for (const re of patterns) {
      const m = re.exec(head);
      if (m) {
        const title = stripTitleFormatting(head.slice(0, m.index));
        const author = head.slice(m.index + m[0].length).trim();
        return { title, author };
      }
    }
    return { title: stripTitleFormatting(head), author: '' };
  }

  function parseBooksMarkdown(markdown) {
    const sections = { favourites: [], current: [], 'to-read': [], log: [] };
    const clean = (markdown || '').replace(/<!--[\s\S]*?-->/g, '');
    const lines = clean.split(/\r?\n/);

    let currentShelf = null;
    let currentBook = null;
    let orderCounter = 0;

    const shelfMap = {
      'favourites': 'favourites',
      'favorites': 'favourites',
      'canon': 'favourites',
      'currently reading': 'current',
      'reading now': 'current',
      'to read': 'to-read',
      'log': 'log',
      'reading log': 'log',
      'finished': 'log',
      'read': 'log'
    };

    const flush = () => {
      if (currentBook && currentShelf && currentBook.title) {
        sections[currentShelf].push(currentBook);
      }
      currentBook = null;
    };

    for (const rawLine of lines) {
      const heading = rawLine.match(/^##\s+(.+?)\s*$/);
      if (heading) {
        flush();
        const key = heading[1].trim().toLowerCase();
        currentShelf = shelfMap[key] || null;
        continue;
      }

      if (!currentShelf) continue;

      const itemMatch = rawLine.match(/^\s*[-*]\s+(.+?)\s*$/);
      if (itemMatch && !rawLine.startsWith('  ') && !rawLine.startsWith('\t')) {
        flush();
        const body = itemMatch[1];
        const segments = body.split('|').map(s => s.trim());
        const { title, author } = splitTitleAuthor(segments[0] || '');
        if (!title) continue;

        currentBook = {
          id: `b-${state.nextId++}`,
          shelf: currentShelf,
          order: orderCounter++,
          title: decodeEntities(title),
          author: decodeEntities(author),
          finished: segments[1] ? decodeEntities(segments[1]) : '',
          category: segments[2] ? decodeEntities(segments[2]) : '',
          note: segments.length > 3 ? decodeEntities(segments.slice(3).join(' | ')) : '',
          explicitReads: null,
          priority: '',
          via: ''
        };
        continue;
      }

      if (currentBook && /^\s+/.test(rawLine) && rawLine.trim()) {
        const field = rawLine.trim().match(/^([a-zA-Z_-]+)\s*:\s*(.*)$/);
        if (field) {
          const k = field[1].toLowerCase();
          const v = decodeEntities(field[2].trim());
          if (k === 'finished' || k === 'date' || k === 'read') currentBook.finished = v;
          else if (k === 'reads' || k === 'count') {
            const n = parseInt(v, 10);
            currentBook.explicitReads = Number.isFinite(n) && n > 0 ? n : null;
          } else if (k === 'category' || k === 'genre' || k === 'subject') currentBook.category = v;
          else if (k === 'priority') currentBook.priority = v.toLowerCase();
          else if (k === 'via' || k === 'source' || k === 'from') currentBook.via = v;
          else if (k === 'note' || k === 'notes') currentBook.note = v;
          else if (k === 'author' && !currentBook.author) currentBook.author = v;
        } else if (currentBook.note) {
          currentBook.note += ' ' + decodeEntities(rawLine.trim());
        } else {
          currentBook.note = decodeEntities(rawLine.trim());
        }
      }
    }

    flush();
    return sections;
  }

  function serializeBook(book, shelf) {
    const titlePart = `**${book.title}**`;
    const head = book.author ? `${titlePart} — ${book.author}` : titlePart;

    if (
      shelf === 'log' &&
      !book.explicitReads &&
      !book.priority &&
      !book.via &&
      !book.note
    ) {
      if (book.finished && book.category) return `- ${head} | ${book.finished} | ${book.category}`;
      if (book.finished) return `- ${head} | ${book.finished}`;
      if (book.category) return `- ${head} | | ${book.category}`;
      return `- ${head}`;
    }

    const lines = [`- ${head}`];
    if (book.finished) lines.push(`  finished: ${book.finished}`);
    if (book.explicitReads) lines.push(`  reads: ${book.explicitReads}`);
    if (book.priority) lines.push(`  priority: ${book.priority}`);
    if (book.category) lines.push(`  category: ${book.category}`);
    if (book.via) lines.push(`  via: ${book.via}`);
    if (book.note) lines.push(`  note: ${book.note.replace(/\r?\n/g, ' ').trim()}`);
    return lines.join('\n');
  }

  function serializeBooksMarkdown(data) {
    const blocks = ['# Reading'];

    const writeSection = (heading, comment, items, shelf, compactList) => {
      const lines = [`\n## ${heading}`];
      if (comment) lines.push(`<!-- ${comment} -->`);
      if (items.length) {
        lines.push('');
        const sep = compactList ? '\n' : '\n\n';
        lines.push(items.map(b => serializeBook(b, shelf)).join(sep));
      }
      blocks.push(lines.join('\n'));
    };

    writeSection('Favourites', 'Lifelong favourites meant to be read over and over', data.favourites, 'favourites', false);
    writeSection('Currently Reading', 'Section hides automatically on the page if empty', data.current, 'current', false);
    writeSection('To Read', '', data['to-read'], 'to-read', false);
    writeSection('Log', 'Supports either multi-line fields or compact pipe-separated one-liners', data.log, 'log', true);

    return blocks.join('\n') + '\n';
  }

  function getEnrichedFavourites() {
    const logByKey = new Map();
    for (const b of state.data.log) {
      const k = normalizeKey(b.title, b.author);
      const list = logByKey.get(k) || [];
      list.push(b);
      logByKey.set(k, list);
    }

    return state.data.favourites.map(book => {
      const ownDates = analyzeDates(book.finished);
      const linkedLogs = logByKey.get(normalizeKey(book.title, book.author)) || [];
      const combinedDateStrings = [];
      if (book.finished) combinedDateStrings.push(book.finished);
      for (const l of linkedLogs) {
        if (l.finished) combinedDateStrings.push(l.finished);
      }

      const uniqueRawDates = [...new Set(
        combinedDateStrings
          .join(',')
          .split(',')
          .map(s => s.trim())
          .filter(Boolean)
      )];
      const mergedDates = analyzeDates(uniqueRawDates.join(', '));

      let readCount = computeReadCount(book);
      if (!book.explicitReads && linkedLogs.length > 0) {
        const logTotal = linkedLogs.reduce((sum, l) => sum + computeReadCount(l), 0);
        readCount = Math.max(readCount, uniqueRawDates.length, logTotal, ownDates.tokens.length);
      }

      return { ...book, _dates: mergedDates, _readCount: readCount };
    });
  }

  function matchesQuery(book, q) {
    if (!q) return true;
    const hay = `${book.title} ${book.author} ${book.category || ''} ${book.note || ''} ${book.via || ''} ${book.finished || ''}`.toLowerCase();
    return q.split(/\s+/).every(term => hay.includes(term));
  }

  function sortLogChrono(a, b) {
    const da = analyzeDates(a.finished).latestSortKey;
    const db = analyzeDates(b.finished).latestSortKey;
    if (da !== null && db !== null && da !== db) return db - da;
    if (da !== null && db === null) return -1;
    if (da === null && db !== null) return 1;
    return a.order - b.order;
  }

  // =========================================================================
  // DOM Helpers
  // =========================================================================

  const $ = id => document.getElementById(id);

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const child of Array.isArray(children) ? children : [children]) {
      if (child === null || child === undefined || child === false) continue;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  let toastTimer = null;
  function showToast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
  }

  async function copyText(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg);
    } catch {
      const ta = el('textarea', { text });
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(successMsg);
    }
  }

  // =========================================================================
  // Rendering
  // =========================================================================

  function renderHeader() {
    const favCount = state.data.favourites.length;
    const toReadCount = state.data['to-read'].length;
    const logCount = state.data.log.length;

    $('summary-line').textContent = `${favCount} favourites · ${toReadCount} to read · ${logCount} logged`;

    const sub = $('folio-sub');
    sub.innerHTML = '';
    if (state.data.current.length === 0) {
      sub.textContent = 'Books I return to, books I want to read, and what I’ve finished.';
    } else {
      sub.appendChild(document.createTextNode('Currently reading '));
      state.data.current.forEach((book, idx) => {
        if (idx > 0) sub.appendChild(document.createTextNode(' and '));
        sub.appendChild(el('em', { text: book.title }));
        if (book.author) sub.appendChild(document.createTextNode(` — ${book.author}`));
        if (state.editMode) {
          sub.appendChild(el('span', { class: 'cr-actions' }, [
            el('button', { type: 'button', class: 'action-link', text: 'finish', onclick: () => finishBook(book, 'current') }),
            ' ',
            el('button', { type: 'button', class: 'action-link', text: '×', title: 'Remove', onclick: () => removeBook(book.id, 'current') })
          ]));
        }
      });
      sub.appendChild(document.createTextNode('.'));
    }

    for (const v of VALID_VIEWS) {
      const tab = $(`tab-${v}`);
      if (tab) tab.setAttribute('aria-selected', String(state.view === v));
    }

    document.body.classList.toggle('edit-mode', state.editMode);
    $('owner-quick-add').hidden = !state.editMode;
    $('owner-sync-bar').hidden = !state.editMode;
    $('btn-save-file').hidden = !('showSaveFilePicker' in window);
    $('owner-status').textContent = state.dirty ? 'Unsaved changes to books.md' : 'Edit mode (books.md)';
  }

  function renderInlineEditor(book, shelf) {
    const fTitle = el('input', { type: 'text', value: book.title, placeholder: 'Title (required)', required: true });
    const fAuthor = el('input', { type: 'text', value: book.author, placeholder: 'Author' });
    const fFinished = el('input', { type: 'text', value: book.finished, placeholder: 'Finished (e.g. 2026-12, 2021, or blank)' });
    const fReads = el('input', { type: 'number', min: '1', step: '1', value: book.explicitReads || '', placeholder: 'Reads (optional)' });
    const fCategory = el('input', { type: 'text', value: book.category, placeholder: 'Category' });
    const fVia = el('input', { type: 'text', value: book.via, placeholder: 'Via (optional)' });
    const fPriority = el('select', {}, [
      el('option', { value: '', text: 'Priority (none)' }),
      el('option', { value: 'up-next', text: 'up-next' }),
      el('option', { value: 'queued', text: 'queued' }),
      el('option', { value: 'someday', text: 'someday' })
    ]);
    fPriority.value = book.priority || '';
    const fNote = el('input', { type: 'text', class: 'span-2', value: book.note, placeholder: 'Personal note' });

    return el('form', {
      class: 'inline-edit-form',
      onsubmit: e => {
        e.preventDefault();
        const title = fTitle.value.trim();
        if (!title) { fTitle.focus(); return; }
        book.title = title;
        book.author = fAuthor.value.trim();
        book.finished = fFinished.value.trim();
        const r = parseInt(fReads.value, 10);
        book.explicitReads = Number.isFinite(r) && r > 0 ? r : null;
        book.category = fCategory.value.trim();
        book.via = fVia.value.trim();
        book.priority = fPriority.value;
        book.note = fNote.value.trim();
        state.editingId = null;
        markDirty();
        render();
        showToast('Updated entry');
      }
    }, [
      fTitle, fAuthor, fFinished, fReads, fCategory,
      shelf === 'to-read' ? fPriority : fVia,
      shelf === 'to-read' ? fVia : null,
      fNote,
      el('div', { class: 'inline-edit-actions' }, [
        el('button', { type: 'button', class: 'btn-ghost', text: 'Cancel', onclick: () => { state.editingId = null; render(); } }),
        el('button', { type: 'submit', class: 'btn-primary', text: 'Save' })
      ])
    ]);
  }

  function renderFavourites() {
    const controls = $('view-controls');
    controls.innerHTML = '';

    const sortSel = el('select', {
      class: 'control-select',
      'aria-label': 'Sort Favourites',
      onchange: e => { state.favSort = e.target.value; render(); }
    }, [
      el('option', { value: 'curated', text: 'curated ▾' }),
      el('option', { value: 'reads', text: 'most re-read ▾' }),
      el('option', { value: 'neglected', text: 'longest unread ▾' })
    ]);
    sortSel.value = state.favSort;
    controls.appendChild(sortSel);

    const q = state.query.trim().toLowerCase();
    const items = getEnrichedFavourites().filter(b => matchesQuery(b, q));

    if (state.favSort === 'reads') {
      items.sort((a, b) => (b._readCount - a._readCount) || (a.order - b.order));
    } else if (state.favSort === 'neglected') {
      items.sort((a, b) => {
        const da = a._dates.latestSortKey;
        const db = b._dates.latestSortKey;
        if (da !== null && db !== null && da !== db) return da - db;
        if (da !== null && db === null) return -1;
        if (da === null && db !== null) return 1;
        return a.order - b.order;
      });
    } else {
      items.sort((a, b) => a.order - b.order);
    }

    const root = $('view-root');
    root.innerHTML = '';

    if (items.length === 0) {
      root.appendChild(el('p', {
        class: 'empty-state',
        text: q ? 'No favourites match that filter.' : 'No favourites yet.'
      }));
      return;
    }

    const list = el('ul', { class: 'canon-list' });
    const frag = document.createDocumentFragment();

    for (const book of items) {
      const rawBook = state.data.favourites.find(b => b.id === book.id);
      const li = el('li', { class: 'canon-item' });

      const meta = el('div', { class: 'canon-meta' }, [
        book._readCount > 1 ? el('span', { class: 'badge-reads', text: `${book._readCount}×`, title: `Read ${book._readCount} times` }) : null,
        book._dates.latestDisplay ? el('span', { class: 'meta-mono', text: book._dates.latestDisplay, title: book._dates.raw }) : null
      ]);

      li.appendChild(el('div', { class: 'canon-head' }, [
        el('div', {}, [
          el('span', { class: 'canon-title', text: book.title }),
          book.author ? el('span', { class: 'canon-author', text: book.author }) : null
        ]),
        meta
      ]));

      if (book.note) {
        li.appendChild(el('p', { class: 'canon-note', text: book.note }));
      }

      if (state.editMode && rawBook) {
        li.appendChild(el('div', { class: 'item-actions' }, [
          el('button', { type: 'button', class: 'action-link', text: '+re-read', onclick: () => addReread(rawBook) }),
          el('button', { type: 'button', class: 'action-link', text: 'edit', onclick: () => { state.editingId = state.editingId === rawBook.id ? null : rawBook.id; render(); } }),
          el('button', { type: 'button', class: 'action-link', text: 'remove', onclick: () => removeBook(rawBook.id, 'favourites') })
        ]));
        if (state.editingId === rawBook.id) {
          li.appendChild(renderInlineEditor(rawBook, 'favourites'));
        }
      }

      frag.appendChild(li);
    }

    list.appendChild(frag);
    root.appendChild(list);
  }

  function renderToRead() {
    const all = state.data['to-read'];
    const priorities = [...new Set(all.map(b => b.priority).filter(Boolean))];
    const categories = [...new Set(all.map(b => b.category).filter(Boolean))].sort();

    const controls = $('view-controls');
    controls.innerHTML = '';

    if (priorities.length) {
      const pSel = el('select', {
        class: 'control-select',
        'aria-label': 'Filter by priority',
        onchange: e => { state.toReadPriority = e.target.value; render(); }
      }, [
        el('option', { value: 'all', text: 'all priorities ▾' }),
        ...PRIORITY_ORDER.filter(p => p && priorities.includes(p)).map(p => el('option', { value: p, text: PRIORITY_LABELS[p].toLowerCase() }))
      ]);
      pSel.value = state.toReadPriority;
      controls.appendChild(pSel);
    }

    if (categories.length) {
      const cSel = el('select', {
        class: 'control-select',
        'aria-label': 'Filter by category',
        onchange: e => { state.toReadCategory = e.target.value; render(); }
      }, [
        el('option', { value: 'all', text: 'all topics ▾' }),
        ...categories.map(c => el('option', { value: c, text: c }))
      ]);
      cSel.value = state.toReadCategory;
      controls.appendChild(cSel);
    }

    const q = state.query.trim().toLowerCase();
    const filtered = all.filter(b => {
      if (state.toReadPriority !== 'all' && b.priority !== state.toReadPriority) return false;
      if (state.toReadCategory !== 'all' && b.category !== state.toReadCategory) return false;
      return matchesQuery(b, q);
    });

    const root = $('view-root');
    root.innerHTML = '';

    if (filtered.length === 0) {
      root.appendChild(el('p', {
        class: 'empty-state',
        text: q || state.toReadPriority !== 'all' || state.toReadCategory !== 'all'
          ? 'No books in To Read match those filters.'
          : 'Your reading queue is empty.'
      }));
      return;
    }

    const hasAnyPriority = filtered.some(b => b.priority);
    const groups = hasAnyPriority
      ? PRIORITY_ORDER.map(p => ({ key: p, label: PRIORITY_LABELS[p], items: filtered.filter(b => (b.priority || '') === p) })).filter(g => g.items.length)
      : [{ key: '', label: '', items: filtered }];

    const frag = document.createDocumentFragment();
    for (const g of groups) {
      const section = el('section', { class: 'priority-group' });
      if (g.label) section.appendChild(el('h2', { class: 'priority-heading', text: g.label }));

      const ul = el('ul', { class: 'queue-list' });
      for (const book of g.items) {
        const li = el('li', { class: 'queue-item' });
        li.appendChild(el('div', { class: 'queue-row' }, [
          el('div', {}, [
            el('span', { class: 'queue-title', text: book.title }),
            book.author ? el('span', { class: 'queue-author', text: book.author }) : null
          ]),
          el('div', { class: 'queue-right' }, [
            book.category ? el('span', { class: 'category-tag', text: book.category }) : null,
            book.via ? el('span', { class: 'via-tag', text: `via ${book.via}` }) : null
          ])
        ]));

        if (book.note) {
          li.appendChild(el('p', { class: 'queue-note', text: book.note }));
        }

        if (state.editMode) {
          li.appendChild(el('div', { class: 'item-actions' }, [
            el('button', { type: 'button', class: 'action-link', text: 'finish', onclick: () => finishBook(book, 'to-read') }),
            el('button', { type: 'button', class: 'action-link', text: 'start', onclick: () => moveBook(book.id, 'to-read', 'current') }),
            el('button', { type: 'button', class: 'action-link', text: 'edit', onclick: () => { state.editingId = state.editingId === book.id ? null : book.id; render(); } }),
            el('button', { type: 'button', class: 'action-link', text: 'remove', onclick: () => removeBook(book.id, 'to-read') })
          ]));
          if (state.editingId === book.id) {
            li.appendChild(renderInlineEditor(book, 'to-read'));
          }
        }

        ul.appendChild(li);
      }
      section.appendChild(ul);
      frag.appendChild(section);
    }

    root.appendChild(frag);
  }

  function renderLog() {
    const all = [...state.data.log].sort(sortLogChrono);
    const yearSet = new Set();
    let hasUndated = false;
    const catSet = new Set();

    for (const b of all) {
      const d = analyzeDates(b.finished);
      if (d.years.length) d.years.forEach(y => yearSet.add(y));
      else hasUndated = true;
      if (b.category) catSet.add(b.category);
    }

    const years = [...yearSet].sort((a, b) => b.localeCompare(a));
    const categories = [...catSet].sort();

    const controls = $('view-controls');
    controls.innerHTML = '';

    if (years.length || hasUndated) {
      const ySel = el('select', {
        class: 'control-select',
        'aria-label': 'Filter by year',
        onchange: e => { state.logYear = e.target.value; state.logLimit = PAGE_SIZE; render(); }
      }, [
        el('option', { value: 'all', text: 'all years ▾' }),
        ...years.map(y => el('option', { value: y, text: y })),
        hasUndated ? el('option', { value: 'undated', text: 'undated' }) : null
      ]);
      ySel.value = state.logYear;
      controls.appendChild(ySel);
    }

    if (categories.length) {
      const cSel = el('select', {
        class: 'control-select',
        'aria-label': 'Filter by category',
        onchange: e => { state.logCategory = e.target.value; state.logLimit = PAGE_SIZE; render(); }
      }, [
        el('option', { value: 'all', text: 'all topics ▾' }),
        ...categories.map(c => el('option', { value: c, text: c }))
      ]);
      cSel.value = state.logCategory;
      controls.appendChild(cSel);
    }

    const q = state.query.trim().toLowerCase();
    const filtered = all.filter(b => {
      if (state.logYear !== 'all') {
        const d = analyzeDates(b.finished);
        if (state.logYear === 'undated' && d.years.length > 0) return false;
        if (state.logYear !== 'undated' && !d.years.includes(state.logYear)) return false;
      }
      if (state.logCategory !== 'all' && b.category !== state.logCategory) return false;
      return matchesQuery(b, q);
    });

    const root = $('view-root');
    root.innerHTML = '';

    if (filtered.length === 0) {
      root.appendChild(el('p', {
        class: 'empty-state',
        text: q || state.logYear !== 'all' || state.logCategory !== 'all'
          ? 'No logged books match those filters.'
          : 'No books logged yet.'
      }));
      return;
    }

    const ul = el('ul', { class: 'book-rows' });
    const frag = document.createDocumentFragment();
    const visible = filtered.slice(0, state.logLimit);

    for (const book of visible) {
      const reads = computeReadCount(book);
      const dateInfo = analyzeDates(book.finished);
      const hasNote = Boolean(book.note);
      const expanded = state.expandedNotes.has(book.id);

      const li = el('li', { class: `book-row${hasNote ? ' has-note' : ''}` });
      li.appendChild(el('div', {
        class: 'book-row-main',
        onclick: hasNote ? e => {
          if (e.target.closest('button, a, input, select')) return;
          if (state.expandedNotes.has(book.id)) state.expandedNotes.delete(book.id);
          else state.expandedNotes.add(book.id);
          render();
        } : undefined
      }, [
        el('span', { class: 'book-date', text: dateInfo.latestDisplay || '—', title: dateInfo.raw || 'Date unknown' }),
        el('span', {}, [
          el('span', { class: 'book-title', text: book.title }),
          book.author ? el('span', { class: 'book-author', text: book.author }) : null,
          hasNote ? el('span', { class: 'note-dot', text: expanded ? '−' : '¶', title: 'Toggle note' }) : null
        ]),
        el('span', { class: 'book-side' }, [
          reads > 1 ? el('span', { class: 'badge-reads', text: `${reads}×` }) : null,
          book.category ? el('span', { class: 'category-tag', text: book.category }) : null,
          state.editMode ? el('span', { class: 'item-actions-inline' }, [
            el('button', { type: 'button', class: 'action-link', text: '+re-read', onclick: () => addReread(book) }),
            el('button', { type: 'button', class: 'action-link', text: 'edit', onclick: () => { state.editingId = state.editingId === book.id ? null : book.id; render(); } }),
            el('button', { type: 'button', class: 'action-link', text: '×', title: 'Remove', onclick: () => removeBook(book.id, 'log') })
          ]) : null
        ])
      ]));

      if (hasNote) {
        li.appendChild(el('p', { class: 'book-note', hidden: !expanded, text: book.note }));
      }
      if (state.editMode && state.editingId === book.id) {
        li.appendChild(renderInlineEditor(book, 'log'));
      }
      frag.appendChild(li);
    }

    ul.appendChild(frag);
    root.appendChild(ul);

    if (filtered.length > visible.length) {
      root.appendChild(el('div', { class: 'load-more-wrap' }, [
        el('span', { text: `Showing ${visible.length} of ${filtered.length}` }),
        el('button', {
          type: 'button',
          class: 'btn-subtle',
          text: `Show more (${Math.min(PAGE_SIZE, filtered.length - visible.length)})`,
          onclick: () => { state.logLimit += PAGE_SIZE; render(); }
        })
      ]));
    }
  }

  // =========================================================================
  // Owner Mode Mutations & Sync
  // =========================================================================

  function markDirty() {
    state.dirty = true;
  }

  function addReread(book) {
    const today = todayISO();
    if (book.finished) {
      const existing = book.finished.split(',').map(s => s.trim()).filter(Boolean);
      if (!existing.includes(today)) existing.push(today);
      book.finished = existing.join(', ');
      if (book.explicitReads) book.explicitReads = Math.max(book.explicitReads + 1, existing.length);
    } else {
      book.explicitReads = computeReadCount(book) + 1;
    }
    markDirty();
    render();
    showToast(`Recorded re-read of "${book.title}"`);
  }

  function finishBook(book, fromShelf) {
    const dateInput = window.prompt(`Finished date for "${book.title}" (blank for undated):`, todayISO());
    if (dateInput === null) return;
    state.data[fromShelf] = state.data[fromShelf].filter(b => b.id !== book.id);
    book.shelf = 'log';
    book.priority = '';
    book.finished = dateInput.trim();
    book.order = -state.nextId++;
    state.data.log.unshift(book);
    markDirty();
    render();
    showToast(`Moved "${book.title}" to Log`);
  }

  function moveBook(id, fromShelf, toShelf) {
    const idx = state.data[fromShelf].findIndex(b => b.id === id);
    if (idx === -1) return;
    const [book] = state.data[fromShelf].splice(idx, 1);
    book.shelf = toShelf;
    state.data[toShelf].unshift(book);
    markDirty();
    render();
    showToast(`Moved "${book.title}"`);
  }

  function removeBook(id, shelf) {
    const book = state.data[shelf].find(b => b.id === id);
    if (!book) return;
    state.data[shelf] = state.data[shelf].filter(b => b.id !== id);
    if (state.editingId === id) state.editingId = null;
    markDirty();
    render();
    showToast(`Removed "${book.title}"`);
  }

  function downloadBooksMd() {
    const md = serializeBooksMarkdown(state.data);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: 'books.md' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    state.dirty = false;
    renderHeader();
    showToast('Downloaded books.md');
  }

  async function saveToLocalFile() {
    if (!('showSaveFilePicker' in window)) {
      downloadBooksMd();
      return;
    }
    try {
      if (!state.fileHandle) {
        state.fileHandle = await window.showSaveFilePicker({
          suggestedName: 'books.md',
          types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }]
        });
      }
      const writable = await state.fileHandle.createWritable();
      await writable.write(serializeBooksMarkdown(state.data));
      await writable.close();
      state.dirty = false;
      renderHeader();
      showToast('Saved directly to local books.md');
    } catch (err) {
      if (err && err.name !== 'AbortError') showToast(`Save failed: ${err.message}`);
    }
  }

  // =========================================================================
  // Master Render & Navigation
  // =========================================================================

  function render() {
    renderHeader();
    if (state.view === 'favourites') renderFavourites();
    else if (state.view === 'to-read') renderToRead();
    else if (state.view === 'log') renderLog();
  }

  function setView(view, updateHash = true) {
    if (!VALID_VIEWS.includes(view)) view = 'favourites';
    state.view = view;
    if (updateHash && location.hash !== `#${view}`) {
      history.pushState(null, '', `${location.pathname}${location.search}#${view}`);
    }
    render();
  }

  function readViewFromHash() {
    const h = location.hash.replace(/^#/, '').toLowerCase();
    if (h === 'canon' || h === 'favorites') return 'favourites';
    return VALID_VIEWS.includes(h) ? h : 'favourites';
  }

  function toggleTheme() {
    const root = document.documentElement;
    const isDark = root.dataset.theme
      ? root.dataset.theme === 'dark'
      : matchMedia('(prefers-color-scheme: dark)').matches;
    const flip = () => {
      const next = isDark ? 'light' : 'dark';
      root.dataset.theme = next;
      try { localStorage.setItem('theme', next); } catch {}
    };
    if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.startViewTransition(flip);
    } else {
      flip();
    }
  }

  function wireEvents() {
    for (const v of VALID_VIEWS) {
      $(`tab-${v}`).addEventListener('click', () => setView(v));
    }

    const syncFromLocation = () => {
      state.view = readViewFromHash();
      render();
    };
    window.addEventListener('hashchange', syncFromLocation);
    window.addEventListener('popstate', syncFromLocation);

    const searchInput = $('search-input');
    searchInput.addEventListener('input', e => {
      state.query = e.target.value;
      state.logLimit = PAGE_SIZE;
      render();
    });

    $('theme-toggle').addEventListener('click', toggleTheme);

    $('qa-more-btn').addEventListener('click', () => {
      const more = $('qa-more');
      const open = more.hidden;
      more.hidden = !open;
      $('qa-more-btn').setAttribute('aria-expanded', String(open));
      $('qa-more-btn').textContent = open ? 'Less' : 'More';
    });

    $('quick-add-form').addEventListener('submit', e => {
      e.preventDefault();
      const title = $('qa-title').value.trim();
      if (!title) { $('qa-title').focus(); return; }
      const shelf = $('qa-shelf').value;
      const readsVal = parseInt($('qa-reads').value, 10);

      const book = {
        id: `b-${state.nextId++}`,
        shelf,
        order: shelf === 'log' ? -state.nextId : state.data[shelf].length,
        title,
        author: $('qa-author').value.trim(),
        finished: $('qa-finished').value.trim(),
        category: $('qa-category').value.trim(),
        explicitReads: Number.isFinite(readsVal) && readsVal > 0 ? readsVal : null,
        priority: $('qa-priority').value,
        via: $('qa-via').value.trim(),
        note: $('qa-note').value.trim()
      };

      if (shelf === 'log' || shelf === 'to-read') state.data[shelf].unshift(book);
      else state.data[shelf].push(book);

      $('quick-add-form').reset();
      $('qa-shelf').value = shelf;
      $('qa-title').focus();
      markDirty();
      render();
      showToast(`Added "${book.title}"`);
    });

    $('btn-copy-md').addEventListener('click', () => {
      copyText(serializeBooksMarkdown(state.data), 'Copied books.md to clipboard');
      state.dirty = false;
      renderHeader();
    });
    $('btn-download-md').addEventListener('click', downloadBooksMd);
    $('btn-save-file').addEventListener('click', saveToLocalFile);
    $('btn-exit-edit').addEventListener('click', () => {
      state.editMode = false;
      state.editingId = null;
      render();
    });

    document.addEventListener('keydown', e => {
      const tag = document.activeElement?.tagName || '';
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'Escape') {
        if (state.editingId) {
          state.editingId = null;
          render();
          return;
        }
        if (state.query) {
          state.query = '';
          searchInput.value = '';
          render();
        }
        if (typing) document.activeElement.blur();
        return;
      }

      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInput.focus();
        searchInput.select();
      } else if (e.key === '1') {
        setView('favourites');
      } else if (e.key === '2') {
        setView('to-read');
      } else if (e.key === '3') {
        setView('log');
      } else if (e.key === 't' || e.key === 'T' || e.key === 'd' || e.key === 'D') {
        toggleTheme();
      } else if (e.key === 'E' && e.shiftKey) {
        state.editMode = !state.editMode;
        if (!state.editMode) state.editingId = null;
        render();
        showToast(state.editMode ? 'Owner edit mode enabled' : 'Owner edit mode closed');
      }
    });
  }

  async function boot() {
    wireEvents();
    state.view = readViewFromHash();

    try {
      const res = await fetch('./books.md', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const md = await res.text();
      state.data = parseBooksMarkdown(md);
    } catch (err) {
      $('folio-sub').textContent = 'Could not load books.md';
      $('summary-line').textContent = '';
      $('view-root').appendChild(el('p', {
        class: 'empty-state',
        text: `Unable to fetch ./books.md (${err.message}).`
      }));
      return;
    }

    render();
  }

  boot();
})();
