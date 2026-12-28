/**
 * Opposing-Direction Vertical Dual Ticker — 100% Live / Zero Manual Maintenance
 *   - Strip A (Left ↑):  Live Space & Celestial Telemetry (ISS live HTTPS, NASA JPL Voyager 1,
 *                        Meeus Moon distance, Keplerian Earth–Sun & LEO spacecraft)
 *   - Strip B (Right ↓): 100% Live Auto-Updating World & Civilization Feeds (Launch Library 2
 *                        orbital launches, live next-launch T-minus countdown & humans in space,
 *                        USGS live 24h earthquakes, Wikimedia live English Wikipedia articles,
 *                        Mempool live Bitcoin block height, World Bank API v2 latest official
 *                        indicators, and Open-Meteo live Melbourne temperature)
 *
 * Zero hardcoded annual stats to maintain: every external value comes from a keyless HTTPS CORS
 * API cached cleanly in localStorage, with exact fixed-width placeholders to guarantee 0px jitter.
 *
 * Modes (via TICKER_CONFIG.mode, data-mode, or ?tickerMode=):
 *   - "edge-left"  (default): Both opposing strips tucked side-by-side along the left viewport edge.
 *   - "edge-right":           Both opposing strips tucked side-by-side along the right viewport edge.
 *   - "edge":                 Strip A pinned to left viewport edge, Strip B pinned to right.
 *   - "spine":                Both strips tucked side-by-side inside a container element.
 *
 * Orientations (via TICKER_CONFIG.orientation, data-orientation, or ?tickerOrientation=):
 *   - "rotated" (default): writing-mode: vertical-rl on .ticker-group (optional 180deg inward on left).
 *   - "stacked":           stacked horizontal rows scrolling vertically.
 *
 * Debug seam check:
 *   Append ?tickerDebug=1 to any URL (or set TICKER_CONFIG.debugSeam = true) to tint Copy 2.
 */
(() => {
  'use strict';

  const CURRENT_YEAR = new Date().getUTCFullYear();

  /* =========================================================================
     CONFIG — Edit speed, opacity, layout mode, or toggle individual feeds
     ========================================================================= */
  const TICKER_CONFIG = {
    mode: 'edge-left',          // 'edge-left' | 'edge-right' | 'edge' | 'spine'
    orientation: 'rotated',     // 'rotated' | 'stacked'
    leftInward: true,           // rotate(180deg) on left strip groups in rotated mode
    speedPxPerSec: 38,          // Visual tape velocity in px/sec (calm ambient pace)
    pauseOnHover: true,         // Pause individual strip when hovered
    opacity: 0.42,              // Base ambient opacity (hover raises to 0.85)
    issPollIntervalMs: 10000,   // Live ISS HTTPS poll cadence (~10s)
    fastPollIntervalMs: 120000, // Mempool BTC block height poll (2m)
    medPollIntervalMs: 300000,  // USGS quakes poll (5m)
    slowPollIntervalMs: 900000, // Wikipedia & Open-Meteo Melbourne poll (15m)
    ll2CacheMs: 21600000,       // Launch Library 2 localStorage cache (6h)
    wbCacheMs: 86400000,        // World Bank API v2 localStorage cache (24h)
    fetchTimeoutMs: 6000,       // Abort stalled fetches cleanly
    tickIntervalMs: 1000,       // Display update cadence (~1 Hz)
    debugSeam: false,           // Tints Copy 2 when true (also via ?tickerDebug=1)
    separator: '·',             // Thin separator between items

    // Live keyless HTTPS CORS endpoints
    endpoints: {
      iss: 'https://api.wheretheiss.at/v1/satellites/25544',
      launchesYtd: () => {
        const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
        return `https://ll.thespacedevs.com/2.2.0/launch/?window_start__gte=${CURRENT_YEAR}-01-01T00:00:00Z&window_start__lte=${nowIso}&limit=1`;
      },
      nextLaunch: () => {
        const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
        return `https://ll.thespacedevs.com/2.2.0/launch/upcoming/?net__gte=${nowIso}&limit=5`;
      },
      humansInSpace: 'https://ll.thespacedevs.com/2.2.0/astronaut/?in_space=true&limit=1',
      usgsQuakes24h: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson',
      wikiStats: 'https://en.wikipedia.org/w/api.php?action=query&meta=siteinfo&siprop=statistics&format=json&origin=*',
      btcBlockHeight: 'https://mempool.space/api/blocks/tip/height',
      melbourneWeather: 'https://api.open-meteo.com/v1/forecast?latitude=-37.8136&longitude=144.9631&current=temperature_2m',
      worldBank: code => `https://api.worldbank.org/v2/country/WLD/indicator/${code}?format=json&per_page=10`
    },

    /**
     * Strip A (Left ↑): Live Space & Celestial Mechanics
     */
    spaceItems: [
      {
        id: 'iss',
        kind: 'satellite',
        label: 'ISS',
        liveSource: 'wheretheiss',
        inclinationDeg: 51.64,
        altitudeKm: 419,
        velocityKmh: 27580,
        periodMin: 92.9,
        epochISO: '2026-01-01T00:00:00Z',
        raan0Deg: 42.0,
        argLat0Deg: 115.0,
        sourceNote: 'ISS live HTTPS telemetry (wheretheiss.at) with smooth 1 Hz propagation & Keplerian EST. fallback'
      },
      {
        id: 'voyager-1',
        kind: 'voyager1',
        label: 'VOYAGER 1',
        epochISO: '2026-11-15T00:00:00Z',
        baseKm: 25902068371,
        speedKmPerSec: 16.999,
        sourceNote: 'Voyager 1 distance from Sun — NASA JPL ephemeris (crossed 1 light-day Nov 2026, receding at 16.999 km/s)'
      },
      {
        id: 'moon-distance',
        kind: 'moonDistance',
        label: 'MOON DISTANCE',
        sourceNote: 'Real-time Earth–Moon center distance (Meeus lunar ephemeris)'
      },
      {
        id: 'tiangong',
        kind: 'satellite',
        label: 'TIANGONG',
        liveSource: null,
        inclinationDeg: 41.47,
        altitudeKm: 391,
        velocityKmh: 27645,
        periodMin: 92.3,
        epochISO: '2026-01-01T00:00:00Z',
        raan0Deg: 188.0,
        argLat0Deg: 240.0,
        sourceNote: 'Tiangong space station — local Keplerian orbital model (EST.)'
      },
      {
        id: 'hubble',
        kind: 'satellite',
        label: 'HUBBLE',
        liveSource: null,
        inclinationDeg: 28.47,
        altitudeKm: 525,
        velocityKmh: 27330,
        periodMin: 95.1,
        epochISO: '2026-01-01T00:00:00Z',
        raan0Deg: 305.0,
        argLat0Deg: 18.0,
        sourceNote: 'Hubble Space Telescope — local Keplerian orbital model (EST.)'
      },
      {
        id: 'earth-sun',
        kind: 'earthSun',
        label: 'EARTH TO SUN',
        sourceNote: 'Real-time Keplerian Earth–Sun heliocentric distance'
      }
    ],

    /**
     * Strip B (Right ↓): 100% Live Auto-Updating World & Civilization Feeds
     * Delete or reorder any entry freely — zero hardcoded numbers to update manually.
     */
    worldItems: [
      {
        id: 'rockets-launched',
        kind: 'liveMetric',
        feedKey: 'launchesYtd',
        label: `ROCKETS LAUNCHED ${CURRENT_YEAR}`,
        placeholder: '---',
        format: v => padInt(v, 3),
        sourceNote: `Live orbital launch count in ${CURRENT_YEAR} — The Space Devs Launch Library 2 API`
      },
      {
        id: 'next-launch',
        kind: 'countdown',
        feedKey: 'nextLaunch',
        label: 'NEXT LAUNCH',
        placeholder: 'T---D --H --M --S',
        sourceNote: 'Live countdown to next scheduled orbital rocket launch — Launch Library 2 API'
      },
      {
        id: 'humans-in-space',
        kind: 'liveMetric',
        feedKey: 'humansInSpace',
        label: 'HUMANS IN SPACE',
        placeholder: '--',
        format: v => padInt(v, 2),
        sourceNote: 'Live astronauts currently in orbit — Launch Library 2 API'
      },
      {
        id: 'usgs-quakes',
        kind: 'liveMetric',
        feedKey: 'usgsQuakes24h',
        label: 'QUAKES 24H M4.5+',
        placeholder: '---',
        format: v => padInt(v, 3),
        sourceNote: 'Live M4.5+ global earthquakes in the past 24 hours — USGS Earthquake Hazards Program'
      },
      {
        id: 'wiki-articles',
        kind: 'liveMetric',
        feedKey: 'wikiArticles',
        label: 'WIKIPEDIA ARTICLES',
        placeholder: '-,---,---',
        format: v => formatGroupedInt(v, 7),
        sourceNote: 'Live English Wikipedia article count — Wikimedia Action API'
      },
      {
        id: 'btc-block',
        kind: 'liveMetric',
        feedKey: 'btcBlock',
        label: 'BTC BLOCK',
        placeholder: '---,---',
        format: v => formatGroupedInt(v, 6),
        sourceNote: 'Live Bitcoin mainchain block height — mempool.space API'
      },
      {
        id: 'wb-electricity',
        kind: 'worldBank',
        indicator: 'EG.ELC.ACCS.ZS',
        label: 'HUMANS WITH ELECTRICITY',
        placeholder: '--.-%',
        format: v => `${padFixed(v, 2, 1)}%`,
        sourceNote: 'Latest official global share with electricity access — World Bank Open Data API v2'
      },
      {
        id: 'wb-life-exp',
        kind: 'worldBank',
        indicator: 'SP.DYN.LE00.IN',
        label: 'GLOBAL LIFE EXPECTANCY',
        placeholder: '--.-YR',
        format: v => `${padFixed(v, 2, 1)}YR`,
        sourceNote: 'Latest official global life expectancy at birth — World Bank Open Data API v2'
      },
      {
        id: 'wb-internet',
        kind: 'worldBank',
        indicator: 'IT.NET.USER.ZS',
        label: 'GLOBAL INTERNET ACCESS',
        placeholder: '--.-%',
        format: v => `${padFixed(v, 2, 1)}%`,
        sourceNote: 'Latest official global internet users (% of population) — World Bank Open Data API v2'
      },
      {
        id: 'melbourne-temp',
        kind: 'liveMetric',
        feedKey: 'melbourneTemp',
        label: 'MELBOURNE',
        placeholder: '+--.-°C',
        format: v => `${padSignedFixed(v, 2, 1)}°C`,
        sourceNote: 'Live current temperature in Melbourne — Open-Meteo API'
      }
    ]
  };

  /* =========================================================================
     FIXED-WIDTH FORMATTERS (Anti-Jitter: constant character length per field)
     ========================================================================= */
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;
  const EARTH_ROT_DEG_PER_SEC = 360 / 86164.0905;

  function padFixed(val, intDigits, decimals) {
    const fixed = Math.abs(val).toFixed(decimals);
    const [intPart, decPart] = fixed.split('.');
    const paddedInt = intPart.padStart(intDigits, '0');
    return decimals > 0 ? `${paddedInt}.${decPart}` : paddedInt;
  }

  function padSignedFixed(val, intDigits, decimals) {
    const sign = val < 0 ? '-' : '+';
    return `${sign}${padFixed(val, intDigits, decimals)}`;
  }

  function padInt(val, digits) {
    return String(Math.max(0, Math.round(val))).padStart(digits, '0');
  }

  function formatGroupedInt(val, minDigits) {
    const raw = String(Math.max(0, Math.round(val))).padStart(minDigits || 1, '0');
    return raw.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function formatCountdown(targetMs, nowMs) {
    const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
    const days = Math.min(99, Math.floor(diffSec / 86400));
    const hrs = Math.floor((diffSec % 86400) / 3600);
    const mins = Math.floor((diffSec % 3600) / 60);
    const secs = diffSec % 60;
    return `T-${padInt(days, 2)}D ${padInt(hrs, 2)}H ${padInt(mins, 2)}M ${padInt(secs, 2)}S`;
  }

  function normalizeLon(deg) {
    let x = ((deg + 180) % 360 + 360) % 360 - 180;
    if (x === -180) x = 180;
    return x;
  }

  function gmstDeg(nowMs) {
    const jd = nowMs / 86400000 + 2440587.5;
    const d = jd - 2451545.0;
    return ((280.46061837 + 360.98564736629 * d) % 360 + 360) % 360;
  }

  /* =========================================================================
     ORBITAL & CELESTIAL MECHANICS ENGINE (Strip A ↑)
     ========================================================================= */
  function propagateCircularOrbit(sat, nowMs) {
    const epochMs = Date.parse(sat.epochISO);
    const dtSec = (nowMs - epochMs) / 1000;
    const periodSec = sat.periodMin * 60;
    const meanMotionDegSec = 360 / periodSec;

    const j2PrecessionDegSec = (-9.964 * Math.cos(sat.inclinationDeg * DEG2RAD)) / 86400;
    const u = (sat.argLat0Deg + meanMotionDegSec * dtSec) * DEG2RAD;
    const inc = sat.inclinationDeg * DEG2RAD;
    const raan = (sat.raan0Deg + j2PrecessionDegSec * dtSec) * DEG2RAD;

    const sinU = Math.sin(u);
    const cosU = Math.cos(u);
    const latRad = Math.asin(Math.max(-1, Math.min(1, Math.sin(inc) * sinU)));
    const lonInertialDeg = (raan + Math.atan2(Math.cos(inc) * sinU, cosU)) * RAD2DEG;
    const lonDeg = normalizeLon(lonInertialDeg - gmstDeg(nowMs));

    const altKm = sat.altitudeKm + 2.2 * Math.sin(2 * u);
    const velKmh = sat.velocityKmh - 8 * Math.sin(2 * u);

    return { lat: latRad * RAD2DEG, lon: lonDeg, altKm, velKmh, status: 'EST.' };
  }

  function advanceLiveIss(fix, sat, nowMs) {
    const dtSec = Math.max(0, (nowMs - fix.tsMs) / 1000);
    if (dtSec < 0.05) {
      return { lat: fix.lat, lon: fix.lon, altKm: fix.altKm, velKmh: fix.velKmh, status: 'LIVE' };
    }
    const inc = sat.inclinationDeg * DEG2RAD;
    const meanMotionRadSec = (2 * Math.PI) / (sat.periodMin * 60);

    const ratio = Math.max(-1, Math.min(1, Math.sin(fix.lat * DEG2RAD) / Math.sin(inc)));
    let u0 = Math.asin(ratio);
    if (fix.ascending === false) u0 = Math.PI - u0;

    const u1 = u0 + meanMotionRadSec * dtSec;
    const lat1 = Math.asin(Math.max(-1, Math.min(1, Math.sin(inc) * Math.sin(u1)))) * RAD2DEG;

    const lonNode0 = Math.atan2(Math.cos(inc) * Math.sin(u0), Math.cos(u0)) * RAD2DEG;
    const lonNode1 = Math.atan2(Math.cos(inc) * Math.sin(u1), Math.cos(u1)) * RAD2DEG;
    const dLonOrb = normalizeLon(lonNode1 - lonNode0);
    const dLonEarth = EARTH_ROT_DEG_PER_SEC * dtSec;
    const lon1 = normalizeLon(fix.lon + dLonOrb - dLonEarth);

    return { lat: lat1, lon: lon1, altKm: fix.altKm, velKmh: fix.velKmh, status: 'LIVE' };
  }

  function formatOrbitalToken(state) {
    return `${padSignedFixed(state.lat, 2, 2)} ${padSignedFixed(state.lon, 3, 2)} ${padInt(state.altKm, 3)}KM ${padInt(state.velKmh, 5)}KMH ${state.status}`;
  }

  function computeVoyager1Km(item, nowMs) {
    const dtSec = (nowMs - Date.parse(item.epochISO)) / 1000;
    const km = item.baseKm + dtSec * item.speedKmPerSec;
    return `${formatGroupedInt(km, 11)}KM`;
  }

  function computeMoonDistanceKm(nowMs) {
    const jd = nowMs / 86400000 + 2440587.5;
    const T = (jd - 2451545.0) / 36525;
    const D = (297.8501921 + 445267.1114034 * T) * DEG2RAD;
    const Mp = (134.9633964 + 477198.8675055 * T) * DEG2RAD;
    const km = 385000.56
      - 20905.355 * Math.cos(Mp)
      - 3699.111 * Math.cos(2 * D - Mp)
      - 2955.968 * Math.cos(2 * D)
      - 569.925 * Math.cos(2 * Mp);
    return `${formatGroupedInt(km, 6)}KM`;
  }

  function computeEarthSunKm(nowMs) {
    const jd = nowMs / 86400000 + 2440587.5;
    const n = jd - 2451545.0;
    const g = (357.528 + 0.9856003 * n) * DEG2RAD;
    const au = 1.00014 - 0.01671 * Math.cos(g) - 0.00014 * Math.cos(2 * g);
    const km = au * 149597870.7;
    return `${formatGroupedInt(km, 9)}KM`;
  }

  /* =========================================================================
     LOCALSTORAGE CACHE (Instant loads & respectful rate limiting)
     ========================================================================= */
  function readCache(key, maxAgeMs) {
    try {
      const raw = localStorage.getItem(`ticker_v2_${key}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.ts === 'number' && (Date.now() - parsed.ts) < maxAgeMs) {
        return parsed.val;
      }
    } catch { /* ignore */ }
    return null;
  }

  function writeCache(key, val) {
    try {
      localStorage.setItem(`ticker_v2_${key}`, JSON.stringify({ ts: Date.now(), val }));
    } catch { /* ignore */ }
  }

  /* =========================================================================
     COMPONENT CONTROLLER (Mount, Seamless Loop Calibration, Cleanup)
     ========================================================================= */
  function readQueryOverrides() {
    const out = {};
    try {
      const p = new URLSearchParams(location.search);
      if (p.has('tickerDebug')) out.debugSeam = p.get('tickerDebug') !== '0' && p.get('tickerDebug') !== 'false';
      const m = p.get('tickerMode');
      if (m === 'edge-left' || m === 'edge-right' || m === 'edge' || m === 'spine') out.mode = m;
      const o = p.get('tickerOrientation');
      if (o === 'rotated' || o === 'stacked') out.orientation = o;
      const s = Number(p.get('tickerSpeed'));
      if (Number.isFinite(s) && s >= 20 && s <= 400) out.speedPxPerSec = s;
    } catch { /* ignore */ }
    return out;
  }

  function mountDualTicker(mountTarget, userOptions = {}) {
    const cfg = Object.assign({}, TICKER_CONFIG, userOptions, readQueryOverrides());

    const rootEl = document.createElement('aside');
    rootEl.className = 'dual-ticker';
    rootEl.setAttribute('aria-label', 'Live space telemetry and global feeds');
    rootEl.dataset.mode = cfg.mode;
    rootEl.dataset.orientation = cfg.orientation;
    rootEl.dataset.leftInward = String(Boolean(cfg.leftInward));
    rootEl.dataset.pauseOnHover = String(Boolean(cfg.pauseOnHover));
    if (cfg.debugSeam) rootEl.dataset.debugSeam = 'true';
    rootEl.style.setProperty('--ticker-opacity', String(cfg.opacity));

    const makeStrip = (side, dir, label) => {
      const strip = document.createElement('div');
      strip.className = `ticker-strip ticker-strip--${side} ticker-strip--${dir}`;
      strip.setAttribute('aria-label', label);

      const track = document.createElement('div');
      track.className = 'ticker-track';

      const group1 = document.createElement('div');
      group1.className = 'ticker-group ticker-group--primary';

      const group2 = document.createElement('div');
      group2.className = 'ticker-group ticker-group--clone';
      group2.setAttribute('aria-hidden', 'true');

      track.append(group1, group2);
      strip.append(track);
      return { strip, track, group1, group2 };
    };

    const stripA = makeStrip('left', 'up', 'Live space and celestial telemetry');
    const stripB = makeStrip('right', 'down', 'Live Earth and civilization telemetry');
    rootEl.append(stripA.strip, stripB.strip);

    if (mountTarget && mountTarget !== document.body) {
      mountTarget.innerHTML = '';
      mountTarget.append(rootEl);
    } else {
      document.body.append(rootEl);
    }

    const syncBodyClasses = () => {
      document.body.classList.remove('has-ticker-left', 'has-ticker-right', 'has-ticker-edge', 'has-ticker-spine');
      if (cfg.mode === 'edge-left') document.body.classList.add('has-ticker-left');
      else if (cfg.mode === 'edge-right') document.body.classList.add('has-ticker-right');
      else if (cfg.mode === 'edge') document.body.classList.add('has-ticker-edge');
      else if (cfg.mode === 'spine') document.body.classList.add('has-ticker-spine');
    };
    syncBodyClasses();

    const mobileMq = window.matchMedia('(max-width: 44rem)');
    const isHorizontalMode = () => cfg.mode !== 'spine' && mobileMq.matches;

    // Live state hydrated immediately from localStorage cache where fresh
    let destroyed = false;
    let issLiveFix = null;
    let prevLiveLat = null;

    const feeds = {
      launchesYtd: readCache(`launches_${CURRENT_YEAR}`, cfg.ll2CacheMs),
      nextLaunch: readCache('nextLaunch', cfg.slowPollIntervalMs), // { netMs, name }
      humansInSpace: readCache('humansInSpace', cfg.ll2CacheMs),
      usgsQuakes24h: readCache('usgsQuakes24h', cfg.medPollIntervalMs),
      wikiArticles: readCache('wikiArticles', cfg.slowPollIntervalMs),
      btcBlock: readCache('btcBlock', cfg.fastPollIntervalMs),
      melbourneTemp: readCache('melbourneTemp', cfg.slowPollIntervalMs)
    };
    const wbValues = new Map(); // indicator -> { val, year }
    for (const item of cfg.worldItems) {
      if (item.kind === 'worldBank') {
        const cached = readCache(`wb_${item.indicator}`, cfg.wbCacheMs);
        if (cached) wbValues.set(item.indicator, cached);
      }
    }

    const activeControllers = new Set();
    const timers = [];
    let tickTimer = 0;

    const spaceNodes = new Map();
    const worldNodes = new Map();
    const worldItemEls = new Map();

    const getSpaceStrings = nowMs => {
      const map = new Map();
      for (const item of cfg.spaceItems) {
        if (item.kind === 'satellite') {
          const isLive = item.liveSource === 'wheretheiss' && issLiveFix && (nowMs - issLiveFix.tsMs) < cfg.issPollIntervalMs * 3.5;
          const state = isLive ? advanceLiveIss(issLiveFix, item, nowMs) : propagateCircularOrbit(item, nowMs);
          map.set(item.id, formatOrbitalToken(state));
        } else if (item.kind === 'voyager1') {
          map.set(item.id, computeVoyager1Km(item, nowMs));
        } else if (item.kind === 'moonDistance') {
          map.set(item.id, computeMoonDistanceKm(nowMs));
        } else if (item.kind === 'earthSun') {
          map.set(item.id, computeEarthSunKm(nowMs));
        }
      }
      return map;
    };

    const getWorldStrings = nowMs => {
      const map = new Map();
      for (const item of cfg.worldItems) {
        if (item.kind === 'liveMetric') {
          const v = feeds[item.feedKey];
          map.set(item.id, typeof v === 'number' && Number.isFinite(v) ? item.format(v) : item.placeholder);
        } else if (item.kind === 'countdown') {
          const nl = feeds[item.feedKey];
          map.set(item.id, nl && Number.isFinite(nl.netMs) ? formatCountdown(nl.netMs, nowMs) : item.placeholder);
        } else if (item.kind === 'worldBank') {
          const rec = wbValues.get(item.indicator);
          map.set(item.id, rec && Number.isFinite(rec.val) ? item.format(rec.val) : item.placeholder);
        }
      }
      return map;
    };

    function createItemNode(entry, initialValue, registry, itemElRegistry) {
      const item = document.createElement('span');
      item.className = 'ticker-item';
      if (entry.sourceNote) item.title = entry.sourceNote;

      const lbl = document.createElement('span');
      lbl.className = 'ticker-label';
      lbl.textContent = entry.label;

      const val = document.createElement('span');
      val.className = 'ticker-val';
      val.textContent = initialValue;

      const sep = document.createElement('span');
      sep.className = 'ticker-sep';
      sep.setAttribute('aria-hidden', 'true');
      sep.textContent = cfg.separator;

      item.append(lbl, document.createTextNode(' '), val, sep);

      if (!registry.has(entry.id)) registry.set(entry.id, []);
      registry.get(entry.id).push(val);
      if (itemElRegistry) {
        if (!itemElRegistry.has(entry.id)) itemElRegistry.set(entry.id, []);
        itemElRegistry.get(entry.id).push(item);
      }
      return item;
    }

    function populateStrip(stripObj, entries, valueMap, registry, itemElRegistry) {
      registry.clear();
      if (itemElRegistry) itemElRegistry.clear();
      const { track, group1, group2 } = stripObj;
      const horiz = isHorizontalMode();

      const buildPass = target => {
        const frag = document.createDocumentFragment();
        for (const entry of entries) {
          frag.append(createItemNode(entry, valueMap.get(entry.id) || '', registry, itemElRegistry));
        }
        target.append(frag);
      };

      // Reset explicit pixel lock before measuring natural single-pass size
      group1.style.width = '';
      group1.style.height = '';
      group2.style.width = '';
      group2.style.height = '';
      group1.innerHTML = '';
      group2.innerHTML = '';
      buildPass(group1);

      const g1Rect = group1.getBoundingClientRect();
      const singleSize = horiz ? g1Rect.width : g1Rect.height;

      // Use generous static screen budget so mobile URL bar expand/collapse or minor window resizes
      // NEVER require rebuilding the DOM or restarting the animation.
      const scr = window.screen || {};
      const budgetSize = horiz
        ? Math.max(window.innerWidth, scr.width || 0, 1024) + 160
        : Math.max(window.innerHeight, scr.height || 0, 1440) + 160;
      const repeats = singleSize > 0 ? Math.max(1, Math.ceil(budgetSize / singleSize)) : 2;

      for (let r = 1; r < repeats; r += 1) buildPass(group1);
      for (let r = 0; r < repeats; r += 1) buildPass(group2);

      // Lock Copy 1 & Copy 2 to an exact whole integer pixel so GPU transform wraps with zero sub-pixel jitter
      const halfRect = group1.getBoundingClientRect();
      const exactPx = Math.ceil(horiz ? halfRect.width : halfRect.height);
      if (exactPx > 0) {
        if (horiz) {
          group1.style.width = `${exactPx}px`;
          group2.style.width = `${exactPx}px`;
        } else {
          group1.style.height = `${exactPx}px`;
          group2.style.height = `${exactPx}px`;
        }
        track.style.setProperty('--ticker-shift', `${exactPx}px`);
        track.style.animationDuration = `${(exactPx / cfg.speedPxPerSec).toFixed(3)}s`;
      }
      return { repeats, exactPx };
    }

    let lastAxisSig = '';
    function calibrateLayout(force = false) {
      if (destroyed) return;
      const horiz = isHorizontalMode();
      const sig = `${cfg.mode}|${cfg.orientation}|${horiz ? 'h' : 'v'}`;
      if (!force && sig === lastAxisSig) return;
      lastAxisSig = sig;

      const nowMs = Date.now();
      populateStrip(stripA, cfg.spaceItems, getSpaceStrings(nowMs), spaceNodes, null);
      populateStrip(stripB, cfg.worldItems, getWorldStrings(nowMs), worldNodes, worldItemEls);
      syncTooltips();
    }

    function syncTooltips() {
      const nl = feeds.nextLaunch;
      if (nl && nl.name) {
        const els = worldItemEls.get('next-launch') || [];
        for (const el of els) el.title = `Next orbital launch: ${nl.name} (Launch Library 2 API)`;
      }
      for (const item of cfg.worldItems) {
        if (item.kind !== 'worldBank') continue;
        const rec = wbValues.get(item.indicator);
        if (!rec || !rec.year) continue;
        const els = worldItemEls.get(item.id) || [];
        for (const el of els) el.title = `${item.sourceNote} — latest published year: ${rec.year}`;
      }
    }

    function updateValuesOnly() {
      if (destroyed) return;
      const nowMs = Date.now();
      const spMap = getSpaceStrings(nowMs);
      const wdMap = getWorldStrings(nowMs);

      for (const [id, text] of spMap) {
        const nodes = spaceNodes.get(id);
        if (!nodes) continue;
        for (let i = 0; i < nodes.length; i += 1) {
          if (nodes[i].textContent !== text) nodes[i].textContent = text;
        }
      }
      for (const [id, text] of wdMap) {
        const nodes = worldNodes.get(id);
        if (!nodes) continue;
        for (let i = 0; i < nodes.length; i += 1) {
          if (nodes[i].textContent !== text) nodes[i].textContent = text;
        }
      }
    }

    async function safeFetch(url, asText = false) {
      const ctrl = new AbortController();
      activeControllers.add(ctrl);
      const timeoutId = setTimeout(() => ctrl.abort(), cfg.fetchTimeoutMs);
      try {
        const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store', mode: 'cors' });
        if (!res.ok) return null;
        return asText ? await res.text() : await res.json();
      } catch {
        return null;
      } finally {
        clearTimeout(timeoutId);
        activeControllers.delete(ctrl);
      }
    }

    async function pollIssLive() {
      if (destroyed || document.visibilityState === 'hidden') return;
      const data = await safeFetch(cfg.endpoints.iss);
      if (!data || destroyed) return;
      const lat = Number(data.latitude), lon = Number(data.longitude);
      const altKm = Number(data.altitude), velKmh = Number(data.velocity);
      if (![lat, lon, altKm, velKmh].every(Number.isFinite)) return;
      const ascending = prevLiveLat === null ? true : lat >= prevLiveLat;
      prevLiveLat = lat;
      issLiveFix = { lat, lon, altKm, velKmh, tsMs: Date.now(), ascending };
      updateValuesOnly();
    }

    async function pollBtcBlock() {
      if (destroyed || document.visibilityState === 'hidden') return;
      const txt = await safeFetch(cfg.endpoints.btcBlockHeight, true);
      const n = Number(txt && txt.trim());
      if (!Number.isFinite(n) || n <= 0 || destroyed) return;
      feeds.btcBlock = n;
      writeCache('btcBlock', n);
      updateValuesOnly();
    }

    async function pollUsgsQuakes() {
      if (destroyed || document.visibilityState === 'hidden') return;
      const data = await safeFetch(cfg.endpoints.usgsQuakes24h);
      const count = data && data.metadata && Number(data.metadata.count);
      if (!Number.isFinite(count) || destroyed) return;
      feeds.usgsQuakes24h = count;
      writeCache('usgsQuakes24h', count);
      updateValuesOnly();
    }

    async function pollWikiAndWeather() {
      if (destroyed || document.visibilityState === 'hidden') return;
      const [wiki, weather] = await Promise.all([
        safeFetch(cfg.endpoints.wikiStats),
        safeFetch(cfg.endpoints.melbourneWeather)
      ]);
      if (destroyed) return;
      const articles = wiki && wiki.query && wiki.query.statistics && Number(wiki.query.statistics.articles);
      if (Number.isFinite(articles) && articles > 0) {
        feeds.wikiArticles = articles;
        writeCache('wikiArticles', articles);
      }
      const temp = weather && weather.current && Number(weather.current.temperature_2m);
      if (Number.isFinite(temp)) {
        feeds.melbourneTemp = temp;
        writeCache('melbourneTemp', temp);
      }
      updateValuesOnly();
    }

    async function pollLaunchLibrary() {
      if (destroyed) return;
      const jobs = [];
      if (feeds.launchesYtd === null) {
        const url = cfg.endpoints.launchesYtd();
        jobs.push(safeFetch(url).then(data => {
          if (data && typeof data.count === 'number' && data.count > 0 && !destroyed) {
            feeds.launchesYtd = data.count;
            writeCache(`launches_${CURRENT_YEAR}`, data.count);
          }
        }));
      }
      if (feeds.humansInSpace === null) {
        jobs.push(safeFetch(cfg.endpoints.humansInSpace).then(data => {
          if (data && typeof data.count === 'number' && data.count > 0 && !destroyed) {
            feeds.humansInSpace = data.count;
            writeCache('humansInSpace', data.count);
          }
        }));
      }
      if (!feeds.nextLaunch || feeds.nextLaunch.netMs <= Date.now()) {
        const url = typeof cfg.endpoints.nextLaunch === 'function' ? cfg.endpoints.nextLaunch() : cfg.endpoints.nextLaunch;
        jobs.push(safeFetch(url).then(data => {
          const now = Date.now();
          const list = data && Array.isArray(data.results) ? data.results : [];
          const next = list.find(r => r && Number.isFinite(Date.parse(r.net)) && Date.parse(r.net) > now);
          if (next && !destroyed) {
            feeds.nextLaunch = { netMs: Date.parse(next.net), name: next.name || '' };
            writeCache('nextLaunch', feeds.nextLaunch);
          }
        }));
      }
      if (jobs.length) {
        await Promise.all(jobs);
        if (!destroyed) {
          syncTooltips();
          updateValuesOnly();
        }
      }
    }

    async function pollWorldBank() {
      if (destroyed) return;
      const missing = cfg.worldItems.filter(it => it.kind === 'worldBank' && !wbValues.has(it.indicator));
      if (!missing.length) return;
      for (const item of missing) {
        if (destroyed) return;
        const data = await safeFetch(cfg.endpoints.worldBank(item.indicator));
        const obs = Array.isArray(data) && Array.isArray(data[1]) ? data[1].find(r => r && r.value !== null) : null;
        if (obs && Number.isFinite(Number(obs.value)) && !destroyed) {
          const rec = { val: Number(obs.value), year: String(obs.date || '') };
          wbValues.set(item.indicator, rec);
          writeCache(`wb_${item.indicator}`, rec);
          syncTooltips();
          updateValuesOnly();
        }
      }
    }

    // Build ONCE on boot — no document.fonts.ready or window.resize rebuilds that cause visual jumps
    calibrateLayout(true);

    // Start 1 Hz tick (pauses automatically when tab is hidden for 0% background CPU)
    const startTick = () => {
      if (!tickTimer && !destroyed) tickTimer = setInterval(updateValuesOnly, cfg.tickIntervalMs);
    };
    const stopTick = () => {
      if (tickTimer) { clearInterval(tickTimer); tickTimer = 0; }
    };
    if (document.visibilityState !== 'hidden') startTick();

    pollIssLive();
    timers.push(setInterval(pollIssLive, cfg.issPollIntervalMs));

    if (feeds.btcBlock === null) pollBtcBlock();
    timers.push(setInterval(pollBtcBlock, cfg.fastPollIntervalMs));

    if (feeds.usgsQuakes24h === null) pollUsgsQuakes();
    timers.push(setInterval(pollUsgsQuakes, cfg.medPollIntervalMs));

    if (feeds.wikiArticles === null || feeds.melbourneTemp === null) pollWikiAndWeather();
    timers.push(setInterval(pollWikiAndWeather, cfg.slowPollIntervalMs));

    pollLaunchLibrary();
    pollWorldBank();

    // Only recalibrate if the viewport actually crosses the 44rem vertical <-> horizontal threshold
    const onMqChange = () => calibrateLayout(false);
    if (mobileMq.addEventListener) mobileMq.addEventListener('change', onMqChange);
    else if (mobileMq.addListener) mobileMq.addListener(onMqChange);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        updateValuesOnly();
        startTick();
        if (!issLiveFix || Date.now() - issLiveFix.tsMs >= cfg.issPollIntervalMs) pollIssLive();
      } else {
        stopTick();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      stopTick();
      for (const id of timers) clearInterval(id);
      timers.length = 0;
      for (const ctrl of activeControllers) {
        try { ctrl.abort(); } catch { /* ignore */ }
      }
      activeControllers.clear();
      if (mobileMq.removeEventListener) mobileMq.removeEventListener('change', onMqChange);
      else if (mobileMq.removeListener) mobileMq.removeListener(onMqChange);
      document.removeEventListener('visibilitychange', onVisibility);
      document.body.classList.remove('has-ticker-left', 'has-ticker-right', 'has-ticker-edge', 'has-ticker-spine');
      rootEl.remove();
    }

    function updateConfig(patch = {}) {
      Object.assign(cfg, patch);
      rootEl.dataset.mode = cfg.mode;
      rootEl.dataset.orientation = cfg.orientation;
      rootEl.dataset.leftInward = String(Boolean(cfg.leftInward));
      rootEl.dataset.pauseOnHover = String(Boolean(cfg.pauseOnHover));
      if (cfg.debugSeam) rootEl.dataset.debugSeam = 'true';
      else delete rootEl.dataset.debugSeam;
      rootEl.style.setProperty('--ticker-opacity', String(cfg.opacity));
      syncBodyClasses();
      calibrateLayout(true);
    }

    function getState() {
      const horiz = isHorizontalMode();
      const dim = r => (horiz ? r.width : r.height);
      return {
        mode: cfg.mode,
        orientation: cfg.orientation,
        axis: horiz ? 'horizontal' : 'vertical',
        speedPxPerSec: cfg.speedPxPerSec,
        issStatus: issLiveFix && (Date.now() - issLiveFix.tsMs) < cfg.issPollIntervalMs * 3.5 ? 'LIVE' : 'EST.',
        feeds: Object.assign({}, feeds),
        worldBank: Object.fromEntries(wbValues),
        stripA: {
          copy1Size: dim(stripA.group1.getBoundingClientRect()),
          copy2Size: dim(stripA.group2.getBoundingClientRect()),
          duration: stripA.track.style.animationDuration
        },
        stripB: {
          copy1Size: dim(stripB.group1.getBoundingClientRect()),
          copy2Size: dim(stripB.group2.getBoundingClientRect()),
          duration: stripB.track.style.animationDuration
        }
      };
    }

    return { el: rootEl, destroy, updateConfig, getState };
  }

  /* =========================================================================
     AUTO-BOOT & CLEANUP ON PAGE UNLOAD / BFCACHE RESTORE
     ========================================================================= */
  let activeInstance = null;

  function boot() {
    if (activeInstance) activeInstance.destroy();
    const customMount = document.querySelector('[data-dual-ticker]');
    if (customMount) {
      const opts = {};
      if (customMount.dataset.mode) opts.mode = customMount.dataset.mode;
      if (customMount.dataset.orientation) opts.orientation = customMount.dataset.orientation;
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
