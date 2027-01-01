/* Shared Day/Night theme switch, glossary tooltips, and homepage cenotaph orbit */
function isDark() {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
}
function syncPlates() {
  const d = isDark();
  const l = document.querySelector('.plate-light');
  const n = document.querySelector('.plate-dark');
  if (l && n) {
    l.setAttribute('aria-hidden', String(d));
    n.setAttribute('aria-hidden', String(!d));
  }
}
function applyTheme() {
  let t = null;
  try { t = localStorage.getItem('theme'); } catch {}
  if (t) document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  syncPlates();
}
function toggleTheme() {
  const r = document.documentElement;
  const d = isDark();
  const flip = () => {
    r.classList.add('switching');
    r.dataset.theme = d ? 'light' : 'dark';
    try { localStorage.setItem('theme', r.dataset.theme); } catch {}
    syncPlates();
  };
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const vt = document.startViewTransition(flip);
    vt.finished.finally(() => r.classList.remove('switching'));
  } else {
    flip();
    requestAnimationFrame(() => r.classList.remove('switching'));
  }
}

applyTheme();
document.documentElement.classList.add('js');
addEventListener('DOMContentLoaded', syncPlates);
addEventListener('pageshow', applyTheme);
document.addEventListener('prerenderingchange', applyTheme);

document.addEventListener('click', e => {
  if (e.target.closest('.plate-toggle,.plate-caption,[data-dome-toggle]')) toggleTheme();
});
document.addEventListener('keydown', e => {
  const a = document.activeElement;
  if (e.key === 'd' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !a?.isContentEditable && !/INPUT|TEXTAREA|SELECT/.test(a?.tagName || '')) {
    toggleTheme();
  }
});

/* Homepage Cenotaph orbital hover */
addEventListener('DOMContentLoaded', () => {
  const st = document.querySelector('.cenotaph-stage');
  const pw = document.querySelector('.plate-wrap');
  if (!st || !pw) return;
  let timer = 0;
  const cancel = () => { if (timer) { clearTimeout(timer); timer = 0; } };
  const open = () => { cancel(); st.classList.add('orbit-open'); };
  const close = () => { if (!timer) timer = setTimeout(() => { timer = 0; st.classList.remove('orbit-open'); }, 220); };
  pw.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') open(); });
  document.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch' || !st.classList.contains('orbit-open')) return;
    const r = st.getBoundingClientRect(), pad = 48;
    const inside = e.clientX >= r.left - pad && e.clientX <= r.right + pad && e.clientY >= r.top - pad && e.clientY <= r.bottom + pad;
    if (inside) cancel(); else close();
  }, { passive: true });
  document.addEventListener('pointerleave', close);
  st.addEventListener('focusin', open);
  st.addEventListener('focusout', e => { if (!st.contains(e.relatedTarget)) close(); });
});

/* Optional glossary tooltips (.term > .tip) */
addEventListener('DOMContentLoaded', () => {
  if (!document.querySelector('.term')) return;
  let openTerm = null;
  const hideTip = () => { if (openTerm) openTerm.classList.remove('show'); openTerm = null; };
  const showTip = term => {
    if (term === openTerm) return;
    hideTip();
    term.classList.add('show');
    openTerm = term;
    const tip = term.querySelector('.tip');
    const word = term.getClientRects()[0];
    if (!tip || !word) return;
    const gap = 8;
    const left = Math.min(Math.max(gap, word.left + word.width / 2 - tip.offsetWidth / 2), innerWidth - tip.offsetWidth - gap);
    const above = word.top - tip.offsetHeight - gap;
    tip.style.left = left + 'px';
    tip.style.top = (above >= gap ? above : word.bottom + gap) + 'px';
  };
  document.addEventListener('pointerover', e => { if (e.pointerType === 'touch') return; const t = e.target.closest('.term'); if (t) showTip(t); });
  document.addEventListener('pointerout', e => { const t = e.target.closest('.term'); if (t && e.pointerType !== 'touch' && !t.contains(e.relatedTarget) && document.activeElement !== t) hideTip(); });
  document.addEventListener('pointerdown', e => {
    const t = e.target.closest('.term');
    if (t && e.pointerType === 'touch') { e.preventDefault(); if (t === openTerm) hideTip(); else showTip(t); return; }
    if (openTerm && !openTerm.contains(e.target)) hideTip();
  });
  document.addEventListener('focusin', e => { const t = e.target.closest('.term'); if (t) showTip(t); });
  document.addEventListener('focusout', e => { if (e.target.closest('.term')) hideTip(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hideTip(); });
  addEventListener('scroll', hideTip, { passive: true });
  addEventListener('resize', hideTip);
});
