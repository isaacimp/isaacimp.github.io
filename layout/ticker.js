/**
 * Opposing-Direction Dual Ticker — Isolated Retina Canvas Renderer (60/120fps)
 *
 * Renders pre-baked Retina offscreen text bitmaps onto a single flat hardware-composited
 * <canvas>, completely decoupling motion from DOM layout, CSS writing-mode, and page scroll.
 *   - Strip A (Up / Top):    Live Space & Celestial Telemetry (ISS live HTTPS, NASA JPL Voyager 1,
 *                            Meeus Moon distance, Keplerian Sun & LEO spacecraft)
 *   - Strip B (Down / Bot):  Positive Human Progress & Reach (Launch Library 2 orbital launches &
 *                            humans in space + World Bank Open Data API v2 indicators)
 *
 * Modes (TICKER_CONFIG.mode, data-mode, or ?tickerMode=):
 *   - "edge-left"  (default): Fixed vertical twin ribbon along left edge; in-flow top bar on <= 44rem.
 *   - "edge-right":           Fixed vertical twin ribbon along right edge; in-flow top bar on <= 44rem.
 *   - "spine":                Embedded vertical twin ribbon inside a container element.
 *
 * Query overrides: ?tickerSpeed=48, ?tickerMode=edge-right, ?tickerDebug=1
 */
(() => {
  'use strict';

  const CURRENT_YEAR = new Date().getUTCFullYear();

  /* =========================================================================
     CONFIG — Edit speed, opacity, layout mode, or items here
     ========================================================================= */
  const TICKER_CONFIG = {
    mode: 'edge-left',          // 'edge-left' | 'edge-right' | 'spine'
    leftInward: true,           // Strip A reads bottom-to-top (matches upward motion)
    speedPxPerSec: 46,          // Smooth sub-pixel velocity (px/sec)
    stripWidth: 26,             // Width of each vertical lane (or height of each mobile row) in px
    fontSize: 10.7,             // Monospace font size in px
    itemGap: 18,                // Spacing around separator between items in px
    pauseOnHover: true,         // Hovering a lane pauses only that lane on desktop
    opacity: 0.68,              // Base opacity
    hoverOpacity: 0.96,         // Opacity of paused hovered lane
    issPollIntervalMs: 10000,   // Live ISS HTTPS poll cadence (~10s)
    ll2CacheMs: 21600000,       // Launch Library 2 localStorage cache (6h)
    wbCacheMs: 86400000,        // World Bank API v2 localStorage cache (24h)
    fetchTimeoutMs: 6000,       // Abort stalled fetches cleanly
    tickIntervalMs: 10000,      // Re-bake offscreen telemetry bitmap every 10s
    debugSeam: false,           // Tints alternating tile copies (?tickerDebug=1)
    separator: '·',

    endpoints: {
      iss: 'https://api.wheretheiss.at/v1/satellites/25544',
      launchesYtd: () => {
        const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
        return `https://ll.thespacedevs.com/2.2.0/launch/?window_start__gte=${CURRENT_YEAR}-01-01T00:00:00Z&window_start__lte=${nowIso}&limit=1`;
      },
      humansInSpace: 'https://ll.thespacedevs.com/2.2.0/astronaut/?in_space=true&limit=1',
      worldBank: code => `https://api.worldbank.org/v2/country/WLD/indicator/${code}?format=json&per_page=10`
    },

    /**
     * Strip A (Up / Top): Space & Celestial Mechanics
     */
    spaceItems: [
      {
        id: 'iss',
        kind: 'satellite',
        label: 'ISS',
        liveSource: 'wheretheiss',
        inclinationDeg: 51.64,
        altitudeKm: 419,
        periodMin: 92.9,
        epochISO: '2026-01-01T00:00:00Z',
        raan0Deg: 42.0,
        argLat0Deg: 115.0,
        sourceNote: 'ISS live position & altitude (wheretheiss.at HTTPS, Keplerian fallback if offline)'
      },
      {
        id: 'voyager-1',
        kind: 'voyager1',
        label: 'VOYAGER 1',
        epochISO: '2026-11-15T00:00:00Z',
        baseKm: 25902068371,
        speedKmPerSec: 16.999,
        sourceNote: 'Voyager 1 distance from Sun — NASA JPL ephemeris (> 1 light-day, receding at 17 km/s)'
      },
      {
        id: 'moon-distance',
        kind: 'moonDistance',
        label: 'MOON',
        sourceNote: 'Earth–Moon center distance (Meeus lunar ephemeris)'
      },
      {
        id: 'tiangong',
        kind: 'satellite',
        label: 'TIANGONG',
        liveSource: null,
        inclinationDeg: 41.47,
        altitudeKm: 391,
        periodMin: 92.3,
        epochISO: '2026-01-01T00:00:00Z',
        raan0Deg: 188.0,
        argLat0Deg: 240.0,
        sourceNote: 'Tiangong space station — Keplerian orbital model'
      },
      {
        id: 'hubble',
        kind: 'satellite',
        label: 'HUBBLE',
        liveSource: null,
        inclinationDeg: 28.47,
        altitudeKm: 525,
        periodMin: 95.1,
        epochISO: '2026-01-01T00:00:00Z',
        raan0Deg: 305.0,
        argLat0Deg: 18.0,
        sourceNote: 'Hubble Space Telescope — Keplerian orbital model'
      },
      {
        id: 'earth-sun',
        kind: 'earthSun',
        label: 'SUN',
        sourceNote: 'Earth–Sun heliocentric distance (Keplerian ephemeris)'
      }
    ],

    /**
     * Strip B (Down / Bottom): Positive Human Progress & Reach — Live APIs + Instant Seeds
     */
    worldItems: [
      {
        id: 'rockets-launched',
        kind: 'liveMetric',
        feedKey: 'launchesYtd',
        label: `${CURRENT_YEAR} LAUNCHES`,
        seed: 317,
        format: v => padInt(v, 3),
        sourceNote: `Orbital rocket launches in ${CURRENT_YEAR} — Launch Library 2 API`
      },
      {
        id: 'humans-in-space',
        kind: 'liveMetric',
        feedKey: 'humansInSpace',
        label: 'HUMANS IN SPACE',
        seed: 12,
        format: v => padInt(v, 2),
        sourceNote: 'Astronauts currently in orbit — Launch Library 2 API'
      },
      {
        id: 'wb-life-exp',
        kind: 'worldBank',
        indicator: 'SP.DYN.LE00.IN',
        label: 'AVG LIFESPAN',
        seed: 73.5,
        format: v => `${padFixed(v, 2, 1)}YR`,
        sourceNote: 'Global average life expectancy at birth — World Bank Open Data API v2'
      },
      {
        id: 'wb-child-survival',
        kind: 'worldBank',
        indicator: 'SH.DYN.MORT',
        label: 'CHILD SURVIVAL',
        seed: 37.0,
        format: v => `${padFixed(100 - v / 10, 2, 1)}%`,
        sourceNote: 'Share of newborns surviving past age 5 (UN IGME) — World Bank API v2'
      },
      {
        id: 'wb-electricity',
        kind: 'worldBank',
        indicator: 'EG.ELC.ACCS.ZS',
        label: 'WORLD ELECTRIFIED',
        seed: 91.9,
        format: v => `${padFixed(v, 2, 1)}%`,
        sourceNote: 'Share of world population with electricity access — World Bank API v2'
      },
      {
        id: 'wb-internet',
        kind: 'worldBank',
        indicator: 'IT.NET.USER.ZS',
        label: 'WORLD ONLINE',
        seed: 74.1,
        format: v => `${padFixed(v, 2, 1)}%`,
        sourceNote: 'Share of world population using the internet (ITU) — World Bank API v2'
      }
    ]
  };

  /* =========================================================================
     FORMATTERS & ASTRONOMICAL EPHEMERIS
     ========================================================================= */
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;
  const EARTH_ROT_DEG_PER_SEC = 360 / 86164.0905;

  function padFixed(val, intDigits, decimals) {
    const fixed = Math.abs(val).toFixed(decimals);
    const [intPart, decPart] = fixed.split('.');
    return decimals > 0 ? `${intPart.padStart(intDigits, '0')}.${decPart}` : intPart.padStart(intDigits, '0');
  }

  function padSignedFixed(val, intDigits, decimals) {
    return `${val < 0 ? '-' : '+'}${padFixed(val, intDigits, decimals)}`;
  }

  function padInt(val, digits) {
    return String(Math.max(0, Math.round(val))).padStart(digits, '0');
  }

  function formatGroupedInt(val, minDigits) {
    return String(Math.max(0, Math.round(val))).padStart(minDigits || 1, '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function normalizeLon(deg) {
    let x = ((deg + 180) % 360 + 360) % 360 - 180;
    return x === -180 ? 180 : x;
  }

  function gmstDeg(nowMs) {
    const jd = nowMs / 86400000 + 2440587.5;
    return ((280.46061837 + 360.98564736629 * (jd - 2451545.0)) % 360 + 360) % 360;
  }

  function propagateCircularOrbit(sat, nowMs) {
    const dtSec = (nowMs - Date.parse(sat.epochISO)) / 1000;
    const meanMotionDegSec = 360 / (sat.periodMin * 60);
    const j2DegSec = (-9.964 * Math.cos(sat.inclinationDeg * DEG2RAD)) / 86400;
    const u = (sat.argLat0Deg + meanMotionDegSec * dtSec) * DEG2RAD;
    const inc = sat.inclinationDeg * DEG2RAD;
    const raan = (sat.raan0Deg + j2DegSec * dtSec) * DEG2RAD;
    const sinU = Math.sin(u), cosU = Math.cos(u);
    const lat = Math.asin(Math.max(-1, Math.min(1, Math.sin(inc) * sinU))) * RAD2DEG;
    const lon = normalizeLon((raan + Math.atan2(Math.cos(inc) * sinU, cosU)) * RAD2DEG - gmstDeg(nowMs));
    return { lat, lon, altKm: sat.altitudeKm + 2.2 * Math.sin(2 * u) };
  }

  function advanceLiveIss(fix, sat, nowMs) {
    const dtSec = Math.max(0, (nowMs - fix.tsMs) / 1000);
    if (dtSec < 0.05) return { lat: fix.lat, lon: fix.lon, altKm: fix.altKm };
    const inc = sat.inclinationDeg * DEG2RAD;
    const meanMotion = (2 * Math.PI) / (sat.periodMin * 60);
    const ratio = Math.max(-1, Math.min(1, Math.sin(fix.lat * DEG2RAD) / Math.sin(inc)));
    let u0 = Math.asin(ratio);
    if (fix.ascending === false) u0 = Math.PI - u0;
    const u1 = u0 + meanMotion * dtSec;
    const lat1 = Math.asin(Math.max(-1, Math.min(1, Math.sin(inc) * Math.sin(u1)))) * RAD2DEG;
    const lonNode0 = Math.atan2(Math.cos(inc) * Math.sin(u0), Math.cos(u0)) * RAD2DEG;
    const lonNode1 = Math.atan2(Math.cos(inc) * Math.sin(u1), Math.cos(u1)) * RAD2DEG;
    const lon1 = normalizeLon(fix.lon + normalizeLon(lonNode1 - lonNode0) - EARTH_ROT_DEG_PER_SEC * dtSec);
    return { lat: lat1, lon: lon1, altKm: fix.altKm };
  }

  function formatOrbitalToken(state) {
    return `${padSignedFixed(state.lat, 2, 1)}° ${padSignedFixed(state.lon, 3, 1)}° ${padInt(state.altKm, 3)}KM`;
  }

  function computeVoyager1Km(item, nowMs) {
    const km = item.baseKm + ((nowMs - Date.parse(item.epochISO)) / 1000) * item.speedKmPerSec;
    return `${formatGroupedInt(km, 11)}KM`;
  }

  function computeMoonDistanceKm(nowMs) {
    const T = (nowMs / 86400000 + 2440587.5 - 2451545.0) / 36525;
    const D = (297.8501921 + 445267.1114034 * T) * DEG2RAD;
    const Mp = (134.9633964 + 477198.8675055 * T) * DEG2RAD;
    const km = 385000.56 - 20905.355 * Math.cos(Mp) - 3699.111 * Math.cos(2 * D - Mp) - 2955.968 * Math.cos(2 * D) - 569.925 * Math.cos(2 * Mp);
    return `${formatGroupedInt(km, 6)}KM`;
  }

  function computeEarthSunKm(nowMs) {
    const n = nowMs / 86400000 + 2440587.5 - 2451545.0;
    const g = (357.528 + 0.9856003 * n) * DEG2RAD;
    const au = 1.00014 - 0.01671 * Math.cos(g) - 0.00014 * Math.cos(2 * g);
    return `${formatGroupedInt(au * 149597870.7, 9)}KM`;
  }

  /* =========================================================================
     STALE-WHILE-REVALIDATE LOCALSTORAGE CACHE
     ========================================================================= */
  function readCacheEntry(key, maxAgeMs) {
    try {
      const raw = localStorage.getItem(`ticker_v2_${key}`);
      if (!raw) return { val: null, fresh: false };
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.ts === 'number') {
        return { val: parsed.val, fresh: (Date.now() - parsed.ts) < maxAgeMs };
      }
    } catch { /* ignore */ }
    return { val: null, fresh: false };
  }

  function writeCache(key, val) {
    try {
      localStorage.setItem(`ticker_v2_${key}`, JSON.stringify({ ts: Date.now(), val }));
    } catch { /* ignore */ }
  }

  function readQueryOverrides() {
    const out = {};
    try {
      const p = new URLSearchParams(location.search);
      if (p.has('tickerDebug')) out.debugSeam = p.get('tickerDebug') !== '0' && p.get('tickerDebug') !== 'false';
      const m = p.get('tickerMode');
      if (m === 'edge-left' || m === 'edge-right' || m === 'spine') out.mode = m;
      const s = Number(p.get('tickerSpeed'));
      if (Number.isFinite(s) && s >= 10 && s <= 400) out.speedPxPerSec = s;
    } catch { /* ignore */ }
    return out;
  }

  /* =========================================================================
     RETINA CANVAS RENDERER & CONTROLLER
     ========================================================================= */
  function mountDualTicker(mountTarget, userOptions = {}) {
    const cfg = Object.assign({}, TICKER_CONFIG, userOptions, readQueryOverrides());

    const rootEl = document.createElement('aside');
    rootEl.className = 'dual-ticker';
    rootEl.setAttribute('aria-label', 'Live space telemetry and global human progress');
    rootEl.dataset.mode = cfg.mode;

    const canvas = document.createElement('canvas');
    canvas.className = 'ticker-canvas';
    canvas.setAttribute('aria-hidden', 'true');

    const srSummary = document.createElement('span');
    srSummary.className = 'sr-only';
    rootEl.append(canvas, srSummary);

    if (mountTarget && mountTarget !== document.body) {
      mountTarget.innerHTML = '';
      mountTarget.append(rootEl);
    } else {
      const skip = document.body.querySelector(':scope > .skip');
      if (skip) skip.after(rootEl);
      else document.body.prepend(rootEl);
    }

    const syncBodyClasses = () => {
      document.body.classList.remove('has-ticker-left', 'has-ticker-right', 'has-ticker-spine');
      if (cfg.mode === 'edge-left') document.body.classList.add('has-ticker-left');
      else if (cfg.mode === 'edge-right') document.body.classList.add('has-ticker-right');
      else if (cfg.mode === 'spine') document.body.classList.add('has-ticker-spine');
    };
    syncBodyClasses();

    const mobileMq = window.matchMedia('(max-width: 44rem)');
    const reducedMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const darkMq = window.matchMedia('(prefers-color-scheme: dark)');
    const finePointerMq = window.matchMedia('(hover: hover) and (pointer: fine)');
    const isHorizontalMode = () => cfg.mode !== 'spine' && mobileMq.matches;

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return { el: rootEl, destroy() { rootEl.remove(); }, updateConfig() {}, getState() { return {}; } };

    // Live data state
    let destroyed = false;
    let issLiveFix = null;
    let prevLiveLat = null;

    const cLaunches = readCacheEntry(`launches_${CURRENT_YEAR}`, cfg.ll2CacheMs);
    const cHumans = readCacheEntry('humansInSpace', cfg.ll2CacheMs);
    const feeds = { launchesYtd: cLaunches.val, humansInSpace: cHumans.val };
    const feedFresh = { launchesYtd: cLaunches.fresh, humansInSpace: cHumans.fresh };
    const wbValues = new Map();
    const wbFresh = new Set();
    for (const item of cfg.worldItems) {
      if (item.kind === 'worldBank') {
        const c = readCacheEntry(`wb_${item.indicator}`, cfg.wbCacheMs);
        if (c.val) wbValues.set(item.indicator, c.val);
        if (c.fresh) wbFresh.add(item.indicator);
      }
    }

    const activeControllers = new Set();
    const timers = [];
    let tickTimer = 0;
    let rafId = 0;

    // Continuous sub-pixel scroll phase (never resets on resize or data refresh!)
    let posA = 0;
    let posB = 0;
    let lastFrameMs = 0;
    let hoverLane = -1; // -1 none, 0 Strip A, 1 Strip B
    let pointerCoord = 0;

    // Canvas backing dimensions & offscreen bitmaps
    let dpr = Math.min(window.devicePixelRatio || 1, 3);
    let viewW = 0;
    let viewH = 0;
    let offA = null, offADebug = null, lenA = 0, spansA = [];
    let offB = null, offBDebug = null, lenB = 0, spansB = [];

    const readThemePalette = () => {
      const cs = getComputedStyle(document.documentElement);
      return {
        fg: cs.getPropertyValue('--fg').trim() || '#111111',
        muted: cs.getPropertyValue('--muted').trim() || '#5c5c58',
        accent: cs.getPropertyValue('--accent').trim() || '#1d4ed8',
        fontFamily: cs.getPropertyValue('--ui').trim() || 'ui-monospace, "SF Mono", Menlo, Consolas, monospace'
      };
    };

    const getSpacePairs = nowMs => cfg.spaceItems.map(item => {
      let val = '';
      if (item.kind === 'satellite') {
        const isLive = item.liveSource === 'wheretheiss' && issLiveFix && (nowMs - issLiveFix.tsMs) < cfg.issPollIntervalMs * 3.5;
        val = formatOrbitalToken(isLive ? advanceLiveIss(issLiveFix, item, nowMs) : propagateCircularOrbit(item, nowMs));
      } else if (item.kind === 'voyager1') {
        val = computeVoyager1Km(item, nowMs);
      } else if (item.kind === 'moonDistance') {
        val = computeMoonDistanceKm(nowMs);
      } else if (item.kind === 'earthSun') {
        val = computeEarthSunKm(nowMs);
      }
      return { label: item.label, val, note: item.sourceNote || '' };
    });

    const getWorldPairs = () => cfg.worldItems.map(item => {
      let val = '';
      let note = item.sourceNote || '';
      if (item.kind === 'liveMetric') {
        const v = feeds[item.feedKey];
        val = item.format(typeof v === 'number' && Number.isFinite(v) ? v : item.seed);
      } else if (item.kind === 'worldBank') {
        const rec = wbValues.get(item.indicator);
        val = item.format(rec && Number.isFinite(rec.val) ? rec.val : item.seed);
        if (rec && rec.year) note = `${note} (${rec.year})`;
      }
      return { label: item.label, val, note };
    });

    function bakeStripBitmap(pairs, palette, tintColor) {
      const stripH = cfg.stripWidth;
      const fontLabel = `600 ${cfg.fontSize}px ${palette.fontFamily}`;
      const fontVal = `400 ${cfg.fontSize}px ${palette.fontFamily}`;
      const sepGap = cfg.itemGap / 2;

      const tmp = document.createElement('canvas');
      const tctx = tmp.getContext('2d');
      tctx.textBaseline = 'middle';

      // Measure exact pass length & item hit spans
      const spans = [];
      let cursor = 0;
      tctx.font = fontVal;
      const spaceW = tctx.measureText(' ').width;
      const sepW = tctx.measureText(cfg.separator).width;

      for (const p of pairs) {
        const start = cursor;
        tctx.font = fontLabel;
        const lw = tctx.measureText(p.label).width;
        tctx.font = fontVal;
        const vw = tctx.measureText(p.val).width;
        const itemW = lw + spaceW + vw + sepGap + sepW + sepGap;
        spans.push({ start, end: start + itemW, lw, vw, label: p.label, val: p.val, note: p.note });
        cursor += itemW;
      }

      const exactLen = Math.max(1, Math.ceil(cursor));
      const bmp = document.createElement('canvas');
      bmp.width = Math.ceil(exactLen * dpr);
      bmp.height = Math.ceil(stripH * dpr);
      const bctx = bmp.getContext('2d');
      bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bctx.textBaseline = 'middle';
      bctx.textAlign = 'left';

      const midY = stripH / 2 + 0.5;
      for (const s of spans) {
        let x = s.start;
        bctx.font = fontLabel;
        bctx.fillStyle = tintColor || palette.fg;
        bctx.fillText(s.label, x, midY);
        x += s.lw + spaceW;

        bctx.font = fontVal;
        bctx.fillStyle = tintColor || palette.muted;
        bctx.fillText(s.val, x, midY);
        x += s.vw + sepGap;

        bctx.globalAlpha = 0.5;
        bctx.fillStyle = tintColor || palette.muted;
        bctx.fillText(cfg.separator, x, midY);
        bctx.globalAlpha = 1;
      }

      return { bmp, len: exactLen, spans };
    }

    function rebakeBitmaps() {
      if (destroyed) return;
      dpr = Math.min(window.devicePixelRatio || 1, 3);
      const palette = readThemePalette();
      const nowMs = Date.now();
      const spacePairs = getSpacePairs(nowMs);
      const worldPairs = getWorldPairs();

      const resA = bakeStripBitmap(spacePairs, palette, null);
      offA = resA.bmp; lenA = resA.len; spansA = resA.spans;
      offADebug = cfg.debugSeam ? bakeStripBitmap(spacePairs, palette, palette.accent).bmp : null;

      const resB = bakeStripBitmap(worldPairs, palette, null);
      offB = resB.bmp; lenB = resB.len; spansB = resB.spans;
      offBDebug = cfg.debugSeam ? bakeStripBitmap(worldPairs, palette, palette.accent).bmp : null;

      srSummary.textContent = [...spacePairs, ...worldPairs].map(p => `${p.label} ${p.val}`).join(' · ');

      if (reducedMq.matches) drawFrame();
    }

    function syncCanvasSize() {
      if (destroyed) return;
      const horiz = isHorizontalMode();
      dpr = Math.min(window.devicePixelRatio || 1, 3);

      let nextW, nextH;
      if (horiz) {
        nextW = Math.max(1, Math.round(rootEl.getBoundingClientRect().width || window.innerWidth));
        nextH = cfg.stripWidth * 2;
      } else if (cfg.mode === 'spine') {
        nextW = cfg.stripWidth * 2;
        nextH = Math.max(1, Math.round(rootEl.getBoundingClientRect().height || 416));
      } else {
        nextW = cfg.stripWidth * 2;
        nextH = Math.max(1, Math.round(window.innerHeight));
      }

      if (Math.abs(nextW - viewW) < 1 && Math.abs(nextH - viewH) < 1) return;
      viewW = nextW;
      viewH = nextH;
      canvas.style.width = `${viewW}px`;
      canvas.style.height = `${viewH}px`;
      canvas.width = Math.round(viewW * dpr);
      canvas.height = Math.round(viewH * dpr);
      drawFrame();
    }

    function drawFrame() {
      if (destroyed || !offA || !offB || viewW < 1 || viewH < 1) return;
      const horiz = isHorizontalMode();
      const sw = cfg.stripWidth;
      const baseOp = cfg.debugSeam ? 0.95 : cfg.opacity;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, viewW, viewH);

      if (horiz) {
        // Row 0 (Top): Strip A scrolling LEFT (←)
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, viewW, sw);
        ctx.clip();
        ctx.globalAlpha = baseOp;
        const startA = -((posA % lenA) + lenA) % lenA;
        let idxA = Math.floor(posA / lenA);
        for (let x = startA; x < viewW; x += lenA, idxA += 1) {
          const src = (cfg.debugSeam && (idxA & 1)) ? offADebug : offA;
          ctx.drawImage(src, x, 0, lenA, sw);
        }
        ctx.restore();

        // Row 1 (Bottom): Strip B scrolling RIGHT (→)
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, sw, viewW, sw);
        ctx.clip();
        ctx.globalAlpha = baseOp;
        const startB = (((posB % lenB) + lenB) % lenB) - lenB;
        let idxB = -Math.floor(posB / lenB);
        for (let x = startB; x < viewW; x += lenB, idxB += 1) {
          const src = (cfg.debugSeam && (idxB & 1)) ? offBDebug : offB;
          ctx.drawImage(src, x, sw, lenB, sw);
        }
        ctx.restore();
      } else {
        // Lane 0 (Left): Strip A scrolling UP (↑)
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, sw, viewH);
        ctx.clip();
        ctx.globalAlpha = (hoverLane === 0 && cfg.pauseOnHover) ? cfg.hoverOpacity : baseOp;
        if (cfg.leftInward) {
          // Rotate -90° so text reads bottom-to-top (matching upward motion ↑)
          ctx.translate(0, viewH);
          ctx.rotate(-Math.PI / 2);
          // After -90° rotation: local +X goes UP from bottom to top of viewport!
          // Moving upward means increasing local X → start at (posA % lenA) - lenA
          const startA = (((posA % lenA) + lenA) % lenA) - lenA;
          let idxA = -Math.floor(posA / lenA);
          for (let x = startA; x < viewH; x += lenA, idxA += 1) {
            const src = (cfg.debugSeam && (idxA & 1)) ? offADebug : offA;
            ctx.drawImage(src, x, 0, lenA, sw);
          }
        } else {
          ctx.translate(sw, 0);
          ctx.rotate(Math.PI / 2);
          const startA = -((posA % lenA) + lenA) % lenA;
          let idxA = Math.floor(posA / lenA);
          for (let x = startA; x < viewH; x += lenA, idxA += 1) {
            const src = (cfg.debugSeam && (idxA & 1)) ? offADebug : offA;
            ctx.drawImage(src, x, 0, lenA, sw);
          }
        }
        ctx.restore();

        // Lane 1 (Right): Strip B scrolling DOWN (↓)
        ctx.save();
        ctx.beginPath();
        ctx.rect(sw, 0, sw, viewH);
        ctx.clip();
        ctx.globalAlpha = (hoverLane === 1 && cfg.pauseOnHover) ? cfg.hoverOpacity : baseOp;
        // Rotate +90° so text reads top-to-bottom (matching downward motion ↓)
        ctx.translate(sw * 2, 0);
        ctx.rotate(Math.PI / 2);
        // After +90° rotation: local +X goes DOWN from top to bottom of viewport!
        const startB = (((posB % lenB) + lenB) % lenB) - lenB;
        let idxB = -Math.floor(posB / lenB);
        for (let x = startB; x < viewH; x += lenB, idxB += 1) {
          const src = (cfg.debugSeam && (idxB & 1)) ? offBDebug : offB;
          ctx.drawImage(src, x, 0, lenB, sw);
        }
        ctx.restore();
      }
    }

    function loop(nowMs) {
      if (destroyed) return;
      if (lastFrameMs > 0) {
        const dt = Math.min(0.05, Math.max(0, (nowMs - lastFrameMs) / 1000));
        const step = dt * cfg.speedPxPerSec;
        if (!(hoverLane === 0 && cfg.pauseOnHover)) posA += step;
        if (!(hoverLane === 1 && cfg.pauseOnHover)) posB += step;
      }
      lastFrameMs = nowMs;
      drawFrame();
      rafId = requestAnimationFrame(loop);
    }

    const startAnim = () => {
      if (destroyed || rafId || reducedMq.matches || document.visibilityState === 'hidden') return;
      lastFrameMs = 0;
      rafId = requestAnimationFrame(loop);
    };

    const stopAnim = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastFrameMs = 0;
    };

    // Desktop hover pause & live item tooltip lookup
    const updateTooltip = () => {
      if (hoverLane < 0 || isHorizontalMode()) {
        if (canvas.title) canvas.title = '';
        return;
      }
      let localX, spans, len;
      if (hoverLane === 0) {
        spans = spansA; len = lenA;
        localX = cfg.leftInward
          ? (((viewH - pointerCoord - posA) % len) + len) % len
          : (((pointerCoord + posA) % len) + len) % len;
      } else {
        spans = spansB; len = lenB;
        localX = (((pointerCoord - posB) % len) + len) % len;
      }
      const hit = spans.find(s => localX >= s.start && localX < s.end);
      const nextTitle = hit ? hit.note : '';
      if (canvas.title !== nextTitle) canvas.title = nextTitle;
    };

    const onPointerMove = e => {
      if (!finePointerMq.matches || isHorizontalMode() || !cfg.pauseOnHover) return;
      const r = canvas.getBoundingClientRect();
      hoverLane = (e.clientX - r.left) < cfg.stripWidth ? 0 : 1;
      pointerCoord = e.clientY - r.top;
      updateTooltip();
      if (reducedMq.matches) drawFrame();
    };
    const onPointerLeave = () => {
      hoverLane = -1;
      canvas.title = '';
      if (reducedMq.matches) drawFrame();
    };
    canvas.addEventListener('pointermove', onPointerMove, { passive: true });
    canvas.addEventListener('pointerleave', onPointerLeave, { passive: true });

    // Live HTTPS fetchers
    async function safeFetch(url) {
      const ctrl = new AbortController();
      activeControllers.add(ctrl);
      const tid = setTimeout(() => ctrl.abort(), cfg.fetchTimeoutMs);
      try {
        const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store', mode: 'cors' });
        return res.ok ? await res.json() : null;
      } catch {
        return null;
      } finally {
        clearTimeout(tid);
        activeControllers.delete(ctrl);
      }
    }

    async function pollIssLive() {
      if (destroyed || document.visibilityState === 'hidden') return;
      const data = await safeFetch(cfg.endpoints.iss);
      if (!data || destroyed) return;
      const lat = Number(data.latitude), lon = Number(data.longitude), altKm = Number(data.altitude);
      if (![lat, lon, altKm].every(Number.isFinite)) return;
      const ascending = prevLiveLat === null ? true : lat >= prevLiveLat;
      prevLiveLat = lat;
      issLiveFix = { lat, lon, altKm, tsMs: Date.now(), ascending };
      rebakeBitmaps();
    }

    async function pollLaunchLibrary() {
      if (destroyed) return;
      const jobs = [];
      if (!feedFresh.launchesYtd) {
        jobs.push(safeFetch(cfg.endpoints.launchesYtd()).then(data => {
          if (data && typeof data.count === 'number' && data.count > 0 && !destroyed) {
            feeds.launchesYtd = data.count;
            feedFresh.launchesYtd = true;
            writeCache(`launches_${CURRENT_YEAR}`, data.count);
          }
        }));
      }
      if (!feedFresh.humansInSpace) {
        jobs.push(safeFetch(cfg.endpoints.humansInSpace).then(data => {
          if (data && typeof data.count === 'number' && data.count > 0 && !destroyed) {
            feeds.humansInSpace = data.count;
            feedFresh.humansInSpace = true;
            writeCache('humansInSpace', data.count);
          }
        }));
      }
      if (jobs.length) {
        await Promise.all(jobs);
        if (!destroyed) rebakeBitmaps();
      }
    }

    async function pollWorldBank() {
      if (destroyed) return;
      const stale = cfg.worldItems.filter(it => it.kind === 'worldBank' && !wbFresh.has(it.indicator));
      if (!stale.length) return;
      for (const item of stale) {
        if (destroyed) return;
        const data = await safeFetch(cfg.endpoints.worldBank(item.indicator));
        const obs = Array.isArray(data) && Array.isArray(data[1]) ? data[1].find(r => r && r.value !== null) : null;
        if (obs && Number.isFinite(Number(obs.value)) && !destroyed) {
          const rec = { val: Number(obs.value), year: String(obs.date || '') };
          wbValues.set(item.indicator, rec);
          wbFresh.add(item.indicator);
          writeCache(`wb_${item.indicator}`, rec);
          rebakeBitmaps();
        }
      }
    }

    // Boot: bake bitmaps once, size canvas, start 60/120fps canvas rAF loop
    rebakeBitmaps();
    syncCanvasSize();
    startAnim();

    const startTick = () => {
      if (!tickTimer && !destroyed) tickTimer = setInterval(rebakeBitmaps, cfg.tickIntervalMs);
    };
    const stopTick = () => {
      if (tickTimer) { clearInterval(tickTimer); tickTimer = 0; }
    };
    if (document.visibilityState !== 'hidden') startTick();

    pollIssLive();
    timers.push(setInterval(pollIssLive, cfg.issPollIntervalMs));
    pollLaunchLibrary();
    pollWorldBank();

    // Theme & viewport listeners (never reset scroll phase!)
    const themeObs = new MutationObserver(() => rebakeBitmaps());
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    const onThemeMq = () => rebakeBitmaps();
    const onResize = () => syncCanvasSize();
    const onReducedMq = () => {
      if (reducedMq.matches) { stopAnim(); drawFrame(); }
      else startAnim();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        rebakeBitmaps();
        startTick();
        startAnim();
        if (!issLiveFix || Date.now() - issLiveFix.tsMs >= cfg.issPollIntervalMs) pollIssLive();
      } else {
        stopTick();
        stopAnim();
      }
    };

    window.addEventListener('resize', onResize, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    if (mobileMq.addEventListener) mobileMq.addEventListener('change', onResize);
    if (darkMq.addEventListener) darkMq.addEventListener('change', onThemeMq);
    if (reducedMq.addEventListener) reducedMq.addEventListener('change', onReducedMq);

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      stopAnim();
      stopTick();
      for (const id of timers) clearInterval(id);
      timers.length = 0;
      for (const ctrl of activeControllers) {
        try { ctrl.abort(); } catch { /* ignore */ }
      }
      activeControllers.clear();
      themeObs.disconnect();
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      if (mobileMq.removeEventListener) mobileMq.removeEventListener('change', onResize);
      if (darkMq.removeEventListener) darkMq.removeEventListener('change', onThemeMq);
      if (reducedMq.removeEventListener) reducedMq.removeEventListener('change', onReducedMq);
      document.body.classList.remove('has-ticker-left', 'has-ticker-right', 'has-ticker-spine');
      rootEl.remove();
    }

    function updateConfig(patch = {}) {
      Object.assign(cfg, patch);
      rootEl.dataset.mode = cfg.mode;
      syncBodyClasses();
      rebakeBitmaps();
      syncCanvasSize();
      drawFrame();
    }

    function getState() {
      return {
        renderer: 'canvas-2d-retina',
        mode: cfg.mode,
        axis: isHorizontalMode() ? 'horizontal' : 'vertical',
        speedPxPerSec: cfg.speedPxPerSec,
        dpr,
        viewW,
        viewH,
        lenA,
        lenB,
        posA: Math.round(posA),
        posB: Math.round(posB),
        issStatus: issLiveFix && (Date.now() - issLiveFix.tsMs) < cfg.issPollIntervalMs * 3.5 ? 'LIVE' : 'EST.',
        feeds: Object.assign({}, feeds),
        worldBank: Object.fromEntries(wbValues)
      };
    }

    return { el: rootEl, destroy, updateConfig, getState };
  }

  let activeInstance = null;

  function boot() {
    if (activeInstance) activeInstance.destroy();
    const customMount = document.querySelector('[data-dual-ticker]');
    if (customMount) {
      const opts = {};
      if (customMount.dataset.mode) opts.mode = customMount.dataset.mode;
      if (customMount.dataset.speed) opts.speedPxPerSec = Number(customMount.dataset.speed);
      if (customMount.dataset.opacity) opts.opacity = Number(customMount.dataset.opacity);
      if (customMount.dataset.leftInward) opts.leftInward = customMount.dataset.leftInward !== 'false';
      if (customMount.dataset.pauseOnHover) opts.pauseOnHover = customMount.dataset.pauseOnHover !== 'false';
      if (customMount.dataset.debugSeam) opts.debugSeam = customMount.dataset.debugSeam === 'true';
      activeInstance = mountDualTicker(customMount, opts);
    } else {
      activeInstance = mountDualTicker(document.body);
    }
  }

  window.DualTicker = {
    config: TICKER_CONFIG,
    mount: mountDualTicker,
    get instance() { return activeInstance; },
    destroy() {
      if (activeInstance) {
        activeInstance.destroy();
        activeInstance = null;
      }
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  window.addEventListener('pagehide', () => {
    if (activeInstance) {
      activeInstance.destroy();
      activeInstance = null;
    }
  });

  window.addEventListener('pageshow', e => {
    if (e.persisted && !activeInstance) boot();
  });
})();
