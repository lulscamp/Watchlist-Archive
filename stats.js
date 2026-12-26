/* ==========================================================================
   WATCHLIST // COLLECTION TELEMETRY ENGINE
   - Live-synced with index.html via localStorage ('watchlist_archive_state_v1')
   - 100% custom SVG + Canvas visuals (zero external chart dependencies)
   - Interactive tooltips, spotlight drawers, roulette, pace simulator, PNG card
   ========================================================================== */

(() => {
  const STORAGE_KEY = 'watchlist_archive_state_v1';
  const SEED_VERSION = 'seed_v7_2026_12_26';
  const RAW = window.WATCHLIST_DATA || { items: [] };

  const CAT_META = {
    movie: { label: 'Movies', short: 'MOV', color: '#e4e4e7' },
    tv: { label: 'TV Shows', short: 'TV', color: '#4ade80' },
    anime: { label: 'Anime', short: 'ANI', color: '#a78bfa' },
    game: { label: 'Games', short: 'GME', color: '#38bdf8' },
  };

  const RANKS = [
    { min: 0, lvl: 1, title: 'Pilot Viewer', desc: 'Just opening the archive — the best stories are ahead.' },
    { min: 15, lvl: 2, title: 'Reel Scout', desc: 'Building momentum across genres and eras.' },
    { min: 40, lvl: 3, title: 'Night Owl', desc: 'Late-night screenings are officially a habit.' },
    { min: 75, lvl: 4, title: 'Film Archivist', desc: 'Deep into directors, sagas, and cult staples.' },
    { min: 120, lvl: 5, title: 'Auteur Hunter', desc: 'Curated taste across international and indie cinema.' },
    { min: 180, lvl: 6, title: 'Festival Judge', desc: 'Serious mileage across modern & classic landmarks.' },
    { min: 280, lvl: 7, title: 'Grand Curator', desc: 'Living encyclopedia of mind-bending storytelling.' },
    { min: 450, lvl: 8, title: 'Cinephile Myth', desc: 'Few dare attempt this level of archive mastery.' },
  ];

  const COUNTRY_ALIAS = {
    'USA': 'United States', 'U.S.A.': 'United States', 'US': 'United States',
    'UK': 'United Kingdom', 'U.K.': 'United Kingdom',
    'West Germany': 'Germany', 'East Germany': 'Germany',
    'Soviet Union': 'Russia', 'Hong Kong SAR China': 'Hong Kong',
    'Republic of Korea': 'South Korea',
  };

  const FLAGS = {
    'United States': '🇺🇸', 'United Kingdom': '🇬🇧', 'India': '🇮🇳', 'Japan': '🇯🇵',
    'South Korea': '🇰🇷', 'France': '🇫🇷', 'Canada': '🇨🇦', 'Germany': '🇩🇪',
    'Denmark': '🇩🇰', 'Spain': '🇪🇸', 'Italy': '🇮🇹', 'Australia': '🇦🇺',
    'Sweden': '🇸🇪', 'Ireland': '🇮🇪', 'New Zealand': '🇳🇿', 'China': '🇨🇳',
    'Hong Kong': '🇭🇰', 'Mexico': '🇲🇽', 'Brazil': '🇧🇷', 'Belgium': '🇧🇪',
    'Netherlands': '🇳🇱', 'Poland': '🇵🇱', 'Norway': '🇳🇴', 'Finland': '🇫🇮',
    'Switzerland': '🇨🇭', 'Austria': '🇦🇹', 'Russia': '🇷🇺', 'Hungary': '🇭🇺',
    'Taiwan': '🇹🇼', 'Czech Republic': '🇨🇿', 'Thailand': '🇹🇭', 'Argentina': '🇦🇷',
    'Israel': '🇮🇱', 'Greece': '🇬🇷', 'Turkey': '🇹🇷', 'South Africa': '🇿🇦',
  };

  // --- State ---
  function loadState() {
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (!s) return { watched: {}, removed: {}, personalRating: {}, notes: {}, overrides: {}, custom: [], prefs: {} };
      return {
        watched: s.watched || {},
        watchedAt: s.watchedAt || {},
        watching: s.watching || {},
        progress: s.progress || {},
        collections: s.collections || [],
        lastExportAt: s.lastExportAt || null,
        removed: s.removed || {},
        personalRating: s.personalRating || {},
        notes: s.notes || {},
        overrides: s.overrides || {},
        custom: s.custom || [],
        prefs: s.prefs || {},
        seedVersion: s.seedVersion,
      };
    } catch {
      return { watched: {}, watchedAt: {}, watching: {}, progress: {}, collections: [], lastExportAt: null, removed: {}, personalRating: {}, notes: {}, overrides: {}, custom: [], prefs: {} };
    }
  }

  let state = loadState();
  if (state.seedVersion !== SEED_VERSION) {
    for (const base of RAW.items) {
      if (base.defaultWatched && !state.watched[base.id] && !state.removed[base.id]) {
        state.watched[base.id] = true;
      }
    }
    state.seedVersion = SEED_VERSION;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {}
  }

  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {}
    window.dispatchEvent(new CustomEvent('watchlist-state-updated'));
    window.WATCHLIST_SYNC?.schedulePush();
  }

  let scope = 'all'; // 'all' | 'watched' | 'remaining'
  let sagaFilter = 'all';
  let rouletteFilter = 'any';
  let bracketFilter = 'any';
  let bracketState = null; // { round, queue, next, winner, label }
  let currentRoulettePick = null;
  let toastTimer = null;

  const el = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const isWatched = (id) => !!state.watched[id];

  function getAllItems() {
    const out = [];
    const seen = new Set();
    for (const b of RAW.items) {
      if (state.removed[b.id] || seen.has(b.id)) continue;
      seen.add(b.id);
      out.push(state.overrides[b.id] ? { ...b, ...state.overrides[b.id] } : b);
    }
    for (const c of state.custom) {
      if (state.removed[c.id] || seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(state.overrides[c.id] ? { ...c, ...state.overrides[c.id] } : c);
    }
    return out;
  }

  function parseYear(it) {
    const m = String(it.year || '').match(/(19|20)\d{2}/);
    return m ? Number(m[0]) : null;
  }

  // Honest runtime estimation in minutes (never parses game dates as minutes!)
  function estimateMinutes(it) {
    const rt = String(it.runtime || '');
    if (it.category === 'game') return { mins: 900, est: true }; // ~15h avg indie/narrative game
    if (it.category === 'anime') {
      const eps = rt.match(/(\d+)\s*ep/i);
      if (eps) return { mins: Number(eps[1]) * 24, est: true };
      const mins = rt.match(/(\d+)\s*min/i);
      if (mins) return { mins: Number(mins[1]), est: false };
      return { mins: 12 * 24, est: true };
    }
    if (it.category === 'tv') {
      const mins = rt.match(/(\d+)\s*min/i);
      if (mins) return { mins: Number(mins[1]) * 10, est: true }; // ~10 ep season est.
      return { mins: 450, est: true };
    }
    // movie
    const hm = rt.match(/(\d+)\s*h(?:r|ours?)?\s*(\d+)?/i);
    if (hm) return { mins: Number(hm[1]) * 60 + Number(hm[2] || 0), est: false };
    const m = rt.match(/(\d+)\s*min/i);
    if (m) return { mins: Number(m[1]), est: false };
    return { mins: 105, est: true };
  }

  function exactMovieMinutes(it) {
    if (it.category !== 'movie') return null;
    const rt = String(it.runtime || '');
    const m = rt.match(/(\d+)\s*min/i);
    if (m) {
      const v = Number(m[1]);
      return v >= 15 && v <= 420 ? v : null;
    }
    return null;
  }

  function parseCountries(it) {
    if (!it.country) return [];
    return String(it.country).split(',')
      .map((c) => COUNTRY_ALIAS[c.trim()] || c.trim())
      .filter((c) => c && c.length > 1 && c !== 'N/A');
  }

  function getScopedItems(all) {
    if (scope === 'watched') return all.filter((x) => isWatched(x.id));
    if (scope === 'remaining') return all.filter((x) => !isWatched(x.id));
    return all;
  }

  function avg(arr) {
    return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
  }

  function fmtHours(mins) {
    const hrs = Math.round(mins / 60);
    if (hrs >= 1000) return `${(hrs / 1000).toFixed(1)}k hrs`;
    return `${hrs.toLocaleString()} hrs`;
  }

  function showToast(msg) {
    clearTimeout(toastTimer);
    const t = el('stats-toast');
    t.textContent = msg;
    t.hidden = false;
    toastTimer = setTimeout(() => { t.hidden = true; }, 2800);
  }

  // --- Tooltip ---
  const tooltip = el('chart-tooltip');
  function attachTooltips(root) {
    root.querySelectorAll('[data-tip]').forEach((node) => {
      node.addEventListener('mouseenter', (e) => {
        tooltip.innerHTML = node.dataset.tip;
        tooltip.hidden = false;
        positionTooltip(e);
      });
      node.addEventListener('mousemove', positionTooltip);
      node.addEventListener('mouseleave', () => { tooltip.hidden = true; });
    });
  }
  function positionTooltip(e) {
    const pad = 14;
    let x = e.clientX + pad;
    let y = e.clientY + pad;
    const rect = tooltip.getBoundingClientRect();
    if (x + rect.width > window.innerWidth - 10) x = e.clientX - rect.width - pad;
    if (y + rect.height > window.innerHeight - 10) y = e.clientY - rect.height - pad;
    tooltip.style.left = `${x}px`;
    tooltip.style.top = `${y}px`;
  }

  // --- Toggle Watch + Refresh ---
  function toggleWatch(id) {
    if (state.watched[id]) {
      delete state.watched[id];
      delete state.watchedAt[id];
    } else {
      state.watched[id] = true;
      state.watchedAt[id] = Date.now();
      delete state.watching[id];
    }
    saveState();
    renderAll();
  }

  // --- Concentric Multi-Ring Radial Gauge ---
  function renderHero(all) {
    const total = all.length;
    const watched = all.filter((x) => isWatched(x.id));
    const rem = all.filter((x) => !isWatched(x.id));
    const pct = total ? (watched.length / total) * 100 : 0;

    el('cc-pct').textContent = `${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%`;
    el('cc-sub').textContent = `${watched.length} / ${total}`;

    const rings = [
      { key: 'all', lbl: 'Overall', r: 112, stroke: 11, color: '#4ade80', done: watched.length, tot: total },
      { key: 'movie', lbl: 'Movies', r: 96, stroke: 8.5, color: '#e4e4e7' },
      { key: 'tv', lbl: 'TV Shows', r: 82, stroke: 8.5, color: '#22c55e' },
      { key: 'anime', lbl: 'Anime', r: 68, stroke: 8.5, color: '#a78bfa' },
      { key: 'game', lbl: 'Games', r: 54, stroke: 8.5, color: '#38bdf8' },
    ];
    for (const rg of rings) {
      if (rg.key === 'all') continue;
      rg.tot = all.filter((x) => x.category === rg.key).length;
      rg.done = all.filter((x) => x.category === rg.key && isWatched(x.id)).length;
    }

    const svg = el('concentric-svg');
    svg.innerHTML = rings.map((rg) => {
      const c = 2 * Math.PI * rg.r;
      const frac = rg.tot ? rg.done / rg.tot : 0;
      const off = c * (1 - frac);
      const tip = esc(`<strong>${rg.lbl}</strong><span class="tt-sub">${rg.done} / ${rg.tot} (${(frac * 100).toFixed(1)}%)</span>`);
      return `
        <circle cx="130" cy="130" r="${rg.r}" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="${rg.stroke}"/>
        <circle class="ring-fill" data-tip="${tip}" cx="130" cy="130" r="${rg.r}" fill="none"
          stroke="${rg.color}" stroke-width="${rg.stroke}" stroke-linecap="round"
          stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}"
          transform="rotate(-90 130 130)" style="color:${rg.color}"/>
      `;
    }).join('');
    attachTooltips(svg);

    el('gauge-legend').innerHTML = rings.slice(1).map((rg) => `
      <div class="gl-item">
        <span class="gl-name"><i class="gl-dot" style="background:${rg.color}"></i>${rg.lbl}</span>
        <span>${rg.done}/${rg.tot}</span>
      </div>
    `).join('');

    // Rank & XP
    let rank = RANKS[0];
    let next = RANKS[1];
    for (let i = 0; i < RANKS.length; i++) {
      if (watched.length >= RANKS[i].min) {
        rank = RANKS[i];
        next = RANKS[i + 1] || null;
      }
    }
    el('rank-title').textContent = rank.title;
    el('rank-desc').textContent = rank.desc;
    el('rank-emblem').textContent = `LVL ${String(rank.lvl).padStart(2, '0')}`;
    if (next) {
      const span = next.min - rank.min;
      const cur = watched.length - rank.min;
      el('xp-label').textContent = `NEXT: ${next.title.toUpperCase()}`;
      el('xp-val').textContent = `${watched.length} / ${next.min}`;
      el('xp-fill').style.width = `${Math.min(100, (cur / span) * 100)}%`;
    } else {
      el('xp-label').textContent = 'MAX RANK ACHIEVED';
      el('xp-val').textContent = `${watched.length} WATCHED`;
      el('xp-fill').style.width = '100%';
    }

    // KPIs
    const watchedMins = watched.reduce((s, x) => s + estimateMinutes(x).mins, 0);
    const remMins = rem.reduce((s, x) => s + estimateMinutes(x).mins, 0);
    const wImdb = avg(watched.filter((x) => x.category !== 'game' && x.imdbRating != null).map((x) => Number(x.imdbRating)));
    const aImdb = avg(all.filter((x) => x.category !== 'game' && x.imdbRating != null).map((x) => Number(x.imdbRating)));
    const wLb = avg(watched.filter((x) => x.letterboxdRating != null).map((x) => Number(x.letterboxdRating)));
    const delta = wImdb != null && aImdb != null ? wImdb - aImdb : null;

    el('kpi-grid').innerHTML = `
      <div class="kpi-card">
        <div class="kpi-lbl">WATCHED TIME*</div>
        <div class="kpi-val">${fmtHours(watchedMins)}</div>
        <div class="kpi-sub">≈ ${(watchedMins / 1440).toFixed(1)} days straight</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-lbl">BACKLOG LEFT*</div>
        <div class="kpi-val">${fmtHours(remMins)}</div>
        <div class="kpi-sub">${rem.length} titles waiting</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-lbl">WATCHED IMDB</div>
        <div class="kpi-val" style="color:var(--accent-imdb)">${wImdb != null ? wImdb.toFixed(2) : '—'}</div>
        <div class="kpi-sub">${delta != null ? `${delta >= 0 ? '+' : ''}${delta.toFixed(2)} vs archive` : '—'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-lbl">WATCHED LB</div>
        <div class="kpi-val" style="color:var(--accent-lb)">${wLb != null ? wLb.toFixed(2) : '—'}</div>
        <div class="kpi-sub">avg / 5.0 stars</div>
      </div>
    `;

    updatePace(rem);
  }

  function updatePace(rem) {
    const perWeek = Number(el('pace-slider').value);
    const label = perWeek === 7 ? '7 / week (1 a day)' : perWeek === 14 ? '14 / week (2 a day)' : `${perWeek} / week`;
    el('pace-readout').textContent = label;
    const count = rem.length;
    if (count === 0) {
      el('pace-date').textContent = 'DONE! 🎉';
      el('pace-sub').textContent = 'You conquered the entire archive!';
      el('pace-breakdown').innerHTML = '';
      return;
    }
    const weeks = count / perWeek;
    const days = Math.ceil(weeks * 7);
    const target = new Date(Date.now() + days * 86400000);
    el('pace-date').textContent = target.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    const yrs = Math.floor(days / 365);
    const mos = Math.round((days % 365) / 30.4);
    el('pace-sub').textContent = `${yrs > 0 ? `${yrs}y ` : ''}${mos}m · ${days.toLocaleString()} days for ${count} left`;

    const byCat = { movie: 0, tv: 0, anime: 0, game: 0 };
    rem.forEach((x) => { byCat[x.category] = (byCat[x.category] || 0) + 1; });
    el('pace-breakdown').innerHTML = `
      <div class="pace-row"><span>Movies left</span><b>${byCat.movie}</b></div>
      <div class="pace-row"><span>TV shows left</span><b>${byCat.tv}</b></div>
      <div class="pace-row"><span>Anime left</span><b>${byCat.anime}</b></div>
      <div class="pace-row"><span>Games left</span><b>${byCat.game}</b></div>
    `;
  }

  // --- Row 1: Decade Timeline + Category Donut ---
  function renderDecades(scoped, all) {
    const buckets = [
      { lbl: '<1980', test: (y) => y < 1980 },
      { lbl: '1980s', test: (y) => y >= 1980 && y < 1990 },
      { lbl: '1990s', test: (y) => y >= 1990 && y < 2000 },
      { lbl: '2000s', test: (y) => y >= 2000 && y < 2010 },
      { lbl: '2010s', test: (y) => y >= 2010 && y < 2020 },
      { lbl: '2020s', test: (y) => y >= 2020 },
    ].map((b) => ({ ...b, total: 0, watched: 0, best: null }));

    const pool = scope === 'all' ? all : scoped;
    for (const it of pool) {
      const y = parseYear(it);
      if (!y) continue;
      const b = buckets.find((bk) => bk.test(y));
      if (!b) continue;
      b.total++;
      if (isWatched(it.id)) b.watched++;
      if (it.category !== 'game' && it.imdbRating != null) {
        if (!b.best || Number(it.imdbRating) > Number(b.best.imdbRating)) b.best = it;
      }
    }

    const max = Math.max(1, ...buckets.map((b) => b.total));
    const W = 640, H = 225, padL = 36, padR = 16, padT = 18, padB = 34;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const colW = plotW / buckets.length;
    const barW = Math.min(58, colW * 0.62);

    const grid = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const y = padT + plotH * (1 - t);
      return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(255,255,255,0.06)"/>
              <text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="#71717a" font-family="Courier Prime, monospace" font-size="10">${Math.round(max * t)}</text>`;
    }).join('');

    const bars = buckets.map((b, i) => {
      const x = padL + i * colW + (colW - barW) / 2;
      const hTot = (b.total / max) * plotH;
      const hW = (b.watched / max) * plotH;
      const yTot = padT + plotH - hTot;
      const yW = padT + plotH - hW;
      const tip = esc(`<strong>${b.lbl}</strong><span class="tt-sub">${b.total} titles · ${b.watched} watched</span>${b.best ? `<span class="tt-sub">Top: ${b.best.title} (${b.best.imdbRating})</span>` : ''}`);
      return `
        <g data-tip="${tip}" style="cursor:pointer">
          <rect x="${x}" y="${yTot}" width="${barW}" height="${Math.max(2, hTot)}" rx="5" fill="${scope === 'remaining' ? 'rgba(56,189,248,0.45)' : 'rgba(255,255,255,0.14)'}"/>
          ${scope !== 'remaining' ? `<rect x="${x}" y="${yW}" width="${barW}" height="${Math.max(0, hW)}" rx="5" fill="#4ade80"/>` : ''}
          <text x="${x + barW / 2}" y="${yTot - 5}" text-anchor="middle" fill="#a1a1aa" font-family="Courier Prime, monospace" font-size="10">${b.total}</text>
          <text x="${x + barW / 2}" y="${H - 12}" text-anchor="middle" fill="#d4d4d8" font-family="Courier Prime, monospace" font-size="11">${b.lbl}</text>
        </g>
      `;
    }).join('');

    const peak = [...buckets].sort((a, b) => b.total - a.total)[0];
    el('decade-meta').textContent = peak ? `PEAK: ${peak.lbl} (${peak.total})` : '';
    const box = el('decade-chart');
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${grid}${bars}</svg>`;
    attachTooltips(box);
  }

  function renderCategoryMix(all) {
    const order = ['movie', 'tv', 'anime', 'game'];
    const total = Math.max(1, all.length);
    const rows = order.map((k) => {
      const tot = all.filter((x) => x.category === k).length;
      const done = all.filter((x) => x.category === k && isWatched(x.id)).length;
      return { k, ...CAT_META[k], tot, done, share: (tot / total) * 100, pct: tot ? (done / tot) * 100 : 0 };
    });

    // Donut SVG
    const r = 60, c = 2 * Math.PI * r;
    let offset = 0;
    const arcs = rows.map((rw) => {
      const len = (rw.tot / total) * c;
      const tip = esc(`<strong>${rw.label}</strong><span class="tt-sub">${rw.tot} titles (${rw.share.toFixed(1)}%) · ${rw.done} watched</span>`);
      const html = `<circle data-tip="${tip}" cx="84" cy="84" r="${r}" fill="none" stroke="${rw.color}" stroke-width="20"
        stroke-dasharray="${Math.max(0, len - 2).toFixed(2)} ${c.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}"
        transform="rotate(-90 84 84)" style="cursor:pointer"/>`;
      offset += len;
      return html;
    }).join('');
    el('cat-donut-wrap').innerHTML = `<svg viewBox="0 0 168 168">${arcs}
      <text x="84" y="81" text-anchor="middle" fill="#fff" font-family="Bricolage Grotesque, Inter, sans-serif" font-weight="700" letter-spacing="-0.5" font-size="26">${all.length}</text>
      <text x="84" y="98" text-anchor="middle" fill="#71717a" font-family="Courier Prime, monospace" font-size="9">TOTAL</text>
    </svg>`;
    attachTooltips(el('cat-donut-wrap'));

    el('cat-bars').innerHTML = rows.map((rw) => `
      <div class="cb-row">
        <div class="cb-top"><span><strong style="color:${rw.color}">●</strong> ${rw.label}</span><span><strong>${rw.done}</strong>/${rw.tot} (${rw.pct.toFixed(0)}%)</span></div>
        <div class="cb-track"><div class="cb-fill" style="width:${rw.pct}%;background:${rw.color}"></div></div>
      </div>
    `).join('');
  }

  // --- Row 2: IMDb Distribution + Mood Radar ---
  function renderRatingCurve(all) {
    const bins = [];
    for (let v = 4.0; v <= 9.5; v += 0.5) bins.push({ lo: v, hi: v + 0.5, lbl: v.toFixed(1), tot: 0, w: 0 });
    for (const it of all) {
      if (it.category === 'game' || it.imdbRating == null) continue;
      const r = Number(it.imdbRating);
      const idx = Math.min(bins.length - 1, Math.max(0, Math.floor((r - 4.0) / 0.5)));
      bins[idx].tot++;
      if (isWatched(it.id)) bins[idx].w++;
    }
    const maxTot = Math.max(1, ...bins.map((b) => b.tot));
    const W = 540, H = 220, padL = 32, padR = 12, padT = 16, padB = 30;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const bw = plotW / bins.length;

    const bars = bins.map((b, i) => {
      const x = padL + i * bw + 3;
      const w = Math.max(8, bw - 6);
      const hT = (b.tot / maxTot) * plotH;
      const hW = (b.w / maxTot) * plotH;
      const tip = esc(`<strong>IMDb ${b.lo.toFixed(1)}–${(b.hi - 0.1).toFixed(1)}</strong><span class="tt-sub">Archive: ${b.tot} · Watched: ${b.w}</span>`);
      return `
        <g data-tip="${tip}" style="cursor:pointer">
          <rect x="${x}" y="${padT + plotH - hT}" width="${w}" height="${hT}" rx="3" fill="rgba(255,255,255,0.16)"/>
          <rect x="${x}" y="${padT + plotH - hW}" width="${w}" height="${hW}" rx="3" fill="#f5c518"/>
          <text x="${x + w / 2}" y="${H - 10}" text-anchor="middle" fill="#a1a1aa" font-family="Courier Prime, monospace" font-size="9">${b.lbl}</text>
        </g>
      `;
    }).join('');
    const box = el('rating-chart');
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${bars}</svg>`;
    attachTooltips(box);

    const rated = all.filter((x) => x.category !== 'game' && x.imdbRating != null);
    const elite = rated.filter((x) => Number(x.imdbRating) >= 8.0);
    const eliteW = elite.filter((x) => isWatched(x.id)).length;
    el('rating-insight').innerHTML = `
      <span>Archive Avg: <b>${avg(rated.map((x) => Number(x.imdbRating)))?.toFixed(2) || '—'}</b></span>
      <span>8.0+ Classics: <b>${eliteW} / ${elite.length}</b> watched</span>
      <span>Rated Titles: <b>${rated.length}</b></span>
    `;
  }

  function renderMoodRadar(all) {
    const freq = {};
    const wfreq = {};
    for (const it of all) {
      const m = it.subcategory || 'Other';
      freq[m] = (freq[m] || 0) + 1;
      if (isWatched(it.id)) wfreq[m] = (wfreq[m] || 0) + 1;
    }
    const top = Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 8);
    if (top.length < 3) { el('mood-radar').innerHTML = ''; return; }

    const cx = 195, cy = 158, R = 104, N = top.length;
    const maxA = Math.max(1, ...top.map((t) => t[1]));
    const maxW = Math.max(1, ...top.map((t) => wfreq[t[0]] || 0));

    const pt = (i, frac) => {
      const ang = (Math.PI * 2 * i) / N - Math.PI / 2;
      return [cx + Math.cos(ang) * R * frac, cy + Math.sin(ang) * R * frac];
    };

    const gridPolys = [0.25, 0.5, 0.75, 1].map((lv) =>
      `<polygon points="${top.map((_, i) => pt(i, lv).join(',')).join(' ')}" fill="none" stroke="rgba(255,255,255,0.08)"/>`
    ).join('');
    const axes = top.map((_, i) => {
      const [x, y] = pt(i, 1);
      return `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="rgba(255,255,255,0.08)"/>`;
    }).join('');

    const archPts = top.map(([m, c], i) => pt(i, c / maxA).join(',')).join(' ');
    const watPts = top.map(([m], i) => pt(i, (wfreq[m] || 0) / maxW).join(',')).join(' ');

    const labels = top.map(([m, c], i) => {
      const [lx, ly] = pt(i, 1.24);
      const short = m.split('&')[0].trim();
      const anchor = Math.abs(lx - cx) < 12 ? 'middle' : lx > cx ? 'start' : 'end';
      const tip = esc(`<strong>${m}</strong><span class="tt-sub">${wfreq[m] || 0} / ${c} watched</span>`);
      return `<text data-tip="${tip}" x="${lx}" y="${ly + 4}" text-anchor="${anchor}" fill="#d4d4d8" font-family="Courier Prime, monospace" font-size="9.5" style="cursor:pointer">${esc(short)}</text>`;
    }).join('');

    const dots = top.map(([m, c], i) => {
      const [wx, wy] = pt(i, (wfreq[m] || 0) / maxW);
      const tip = esc(`<strong>${m}</strong><span class="tt-sub">Watched: ${wfreq[m] || 0} of ${c}</span>`);
      return `<circle data-tip="${tip}" cx="${wx}" cy="${wy}" r="4" fill="#4ade80" stroke="#09090b" stroke-width="1.5" style="cursor:pointer"/>`;
    }).join('');

    el('mood-radar').innerHTML = `<svg viewBox="0 0 390 316">${gridPolys}${axes}
      <polygon points="${archPts}" fill="rgba(167,139,250,0.18)" stroke="rgba(167,139,250,0.75)" stroke-width="1.8"/>
      <polygon points="${watPts}" fill="rgba(74,222,128,0.22)" stroke="#4ade80" stroke-width="2"/>
      ${dots}${labels}
    </svg>`;
    attachTooltips(el('mood-radar'));
  }

  // --- Row 3: Year-by-Year Pulse (1990–2026) ---
  function renderYearPulse(scoped, all) {
    const startY = 1990, endY = 2026;
    const years = [];
    for (let y = startY; y <= endY; y++) years.push({ y, tot: 0, w: 0 });
    const pool = scope === 'all' ? all : scoped;
    for (const it of pool) {
      const y = parseYear(it);
      if (y && y >= startY && y <= endY) {
        years[y - startY].tot++;
        if (isWatched(it.id)) years[y - startY].w++;
      }
    }
    const max = Math.max(1, ...years.map((a) => a.tot));
    const peak = [...years].sort((a, b) => b.tot - a.tot)[0];
    el('pulse-meta').textContent = peak ? `PEAK YEAR: ${peak.y} (${peak.tot} titles)` : '';

    const W = 1120, H = 190, padL = 28, padR = 14, padT = 18, padB = 28;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const bw = plotW / years.length;

    const bars = years.map((yr, i) => {
      const x = padL + i * bw + 2;
      const w = Math.max(4, bw - 4);
      const hT = (yr.tot / max) * plotH;
      const hW = (yr.w / max) * plotH;
      const isPeak = yr.y === peak?.y;
      const tip = esc(`<strong>${yr.y}</strong><span class="tt-sub">${yr.tot} titles · ${yr.w} watched</span>`);
      return `
        <g data-tip="${tip}" style="cursor:pointer">
          <rect x="${x}" y="${padT + plotH - hT}" width="${w}" height="${Math.max(1, hT)}" rx="2.5" fill="${isPeak ? 'rgba(251,191,36,0.55)' : 'rgba(255,255,255,0.16)'}"/>
          ${scope !== 'remaining' ? `<rect x="${x}" y="${padT + plotH - hW}" width="${w}" height="${hW}" rx="2.5" fill="#4ade80"/>` : ''}
          ${yr.y % 5 === 0 || yr.y === endY ? `<text x="${x + w / 2}" y="${H - 8}" text-anchor="middle" fill="#a1a1aa" font-family="Courier Prime, monospace" font-size="10">${yr.y}</text>` : ''}
        </g>
      `;
    }).join('');
    const box = el('year-pulse-chart');
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${bars}</svg>`;
    attachTooltips(box);
  }

  // --- Row 4: Mood Mastery + Runtime Buckets ---
  function renderMoodsAndRuntimes(all) {
    const map = {};
    for (const it of all) {
      const m = it.subcategory || 'Uncategorized';
      if (!map[m]) map[m] = { name: m, tot: 0, w: 0 };
      map[m].tot++;
      if (isWatched(it.id)) map[m].w++;
    }
    const moods = Object.values(map).sort((a, b) => (b.w / b.tot) - (a.w / a.tot) || b.tot - a.tot);
    const topMood = [...moods].sort((a, b) => b.w - a.w)[0];
    el('mood-meta').textContent = topMood && topMood.w ? `TOP: ${topMood.name.toUpperCase()} (${topMood.w})` : '';
    el('mood-matrix').innerHTML = moods.map((m) => {
      const pct = m.tot ? (m.w / m.tot) * 100 : 0;
      return `<div class="mm-card">
        <div class="mm-top"><span class="mm-name" title="${esc(m.name)}">${esc(m.name)}</span><span class="mm-cnt">${m.w}/${m.tot}</span></div>
        <div class="mm-bar"><div class="mm-fill" style="width:${pct}%"></div></div>
      </div>`;
    }).join('');

    // Runtime buckets (movies only with exact minutes)
    const buckets = [
      { lbl: 'Sprint', tag: '< 90 min', test: (m) => m < 90, tot: 0, w: 0 },
      { lbl: 'Sweet Spot', tag: '90 – 120 min', test: (m) => m >= 90 && m < 120, tot: 0, w: 0 },
      { lbl: 'Feature', tag: '120 – 150 min', test: (m) => m >= 120 && m < 150, tot: 0, w: 0 },
      { lbl: 'Epic', tag: '150+ min', test: (m) => m >= 150, tot: 0, w: 0 },
    ];
    const movieMins = [];
    for (const it of all) {
      const m = exactMovieMinutes(it);
      if (m == null) continue;
      movieMins.push(m);
      const b = buckets.find((bk) => bk.test(m));
      if (b) { b.tot++; if (isWatched(it.id)) b.w++; }
    }
    const maxB = Math.max(1, ...buckets.map((b) => b.tot));
    el('runtime-buckets').innerHTML = buckets.map((b) => `
      <div class="rt-row">
        <div class="rt-top"><span><span class="rt-lbl">${b.lbl}</span><span class="rt-tag">${b.tag}</span></span><span class="rt-num">${b.w}/${b.tot} watched</span></div>
        <div class="rt-track">
          <div class="rt-fill-total" style="width:${(b.tot / maxB) * 100}%">
            <div class="rt-fill-watched" style="width:${b.tot ? (b.w / b.tot) * 100 : 0}%"></div>
          </div>
        </div>
      </div>
    `).join('');
    const avgMin = avg(movieMins);
    el('runtime-insight').innerHTML = `
      <span>Avg Movie: <b>${avgMin ? Math.round(avgMin) : '—'} min</b></span>
      <span>Measured: <b>${movieMins.length}</b> movies</span>
    `;
  }

  // --- Row 5: Superlatives & Records ---
  function renderRecords(all) {
    const watched = all.filter((x) => isWatched(x.id));
    const rem = all.filter((x) => !isWatched(x.id));
    const pick = (arr, cmp) => arr.length ? [...arr].sort(cmp)[0] : null;

    const recs = [
      { tag: 'Highest Watched', it: pick(watched.filter((x) => x.category !== 'game' && x.imdbRating != null), (a, b) => b.imdbRating - a.imdbRating), fmt: (x) => `IMDb ${x.imdbRating}` },
      { tag: 'Guilty Pleasure', it: pick(watched.filter((x) => x.category !== 'game' && x.imdbRating != null), (a, b) => a.imdbRating - b.imdbRating), fmt: (x) => `IMDb ${x.imdbRating} (still watched!)` },
      { tag: 'Best Unwatched Gem', it: pick(rem.filter((x) => x.category !== 'game' && x.imdbRating != null), (a, b) => b.imdbRating - a.imdbRating), fmt: (x) => `IMDb ${x.imdbRating} · next up?` },
      { tag: 'Oldest Watched', it: pick(watched.filter((x) => parseYear(x)), (a, b) => parseYear(a) - parseYear(b)), fmt: (x) => `${parseYear(x)}` },
      { tag: 'Newest Watched', it: pick(watched.filter((x) => parseYear(x)), (a, b) => parseYear(b) - parseYear(a)), fmt: (x) => `${parseYear(x)}` },
      { tag: 'Longest Movie Watched', it: pick(watched.filter((x) => exactMovieMinutes(x) != null), (a, b) => exactMovieMinutes(b) - exactMovieMinutes(a)), fmt: (x) => `${exactMovieMinutes(x)} min` },
      { tag: 'Shortest Movie Watched', it: pick(watched.filter((x) => exactMovieMinutes(x) != null), (a, b) => exactMovieMinutes(a) - exactMovieMinutes(b)), fmt: (x) => `${exactMovieMinutes(x)} min` },
      { tag: 'Longest in Archive', it: pick(all.filter((x) => exactMovieMinutes(x) != null), (a, b) => exactMovieMinutes(b) - exactMovieMinutes(a)), fmt: (x) => `${exactMovieMinutes(x)} min` },
    ].filter((r) => r.it);

    el('records-grid').innerHTML = recs.map((r) => `
      <div class="rec-card" data-spotlight-item="${esc(r.it.id)}">
        <div class="rec-poster">${r.it.poster ? `<img src="${esc(r.it.poster)}" alt="" loading="lazy">` : ''}</div>
        <div class="rec-info">
          <div class="rec-tag">${r.tag}</div>
          <div class="rec-title" title="${esc(r.it.title)}">${esc(r.it.title)}</div>
          <div class="rec-val">${esc(r.fmt(r.it))}</div>
        </div>
      </div>
    `).join('');

    el('records-grid').querySelectorAll('[data-spotlight-item]').forEach((card) => {
      card.onclick = () => {
        const it = all.find((x) => x.id === card.dataset.spotlightItem);
        if (it) openSpotlight(it.title, [it], `${it.year || ''} · ${it.subcategory || ''}`);
      };
    });
  }

  // --- Row 6: Directors & Actors Leaderboards ---
  function renderLeaderboard(containerId, field, all, exclude = new Set()) {
    const map = {};
    for (const it of all) {
      if (it.category === 'game') continue;
      for (const name of (it[field] || [])) {
        const clean = String(name || '').trim();
        if (!clean || exclude.has(clean.toLowerCase())) continue;
        if (!map[clean]) map[clean] = { name: clean, items: [], w: 0 };
        map[clean].items.push(it);
        if (isWatched(it.id)) map[clean].w++;
      }
    }
    const list = Object.values(map).sort((a, b) => b.items.length - a.items.length || b.w - a.w).slice(0, 12);
    const max = Math.max(1, ...list.map((x) => x.items.length));
    const box = el(containerId);
    box.innerHTML = list.map((p, i) => `
      <button type="button" class="lb-row" data-person="${esc(p.name)}">
        <span class="lb-rank">${String(i + 1).padStart(2, '0')}</span>
        <span class="lb-name">${esc(p.name)}</span>
        <span class="lb-bar"><div class="lb-bar-total" style="width:${(p.items.length / max) * 100}%"><div class="lb-bar-watched" style="width:${(p.w / p.items.length) * 100}%"></div></div></span>
        <span class="lb-cnt">${p.w}/${p.items.length}</span>
      </button>
    `).join('');
    box.querySelectorAll('[data-person]').forEach((btn) => {
      btn.onclick = () => {
        const p = map[btn.dataset.person];
        if (p) openSpotlight(p.name, p.items.sort((a, b) => (parseYear(b) || 0) - (parseYear(a) || 0)), `${p.w} of ${p.items.length} watched`);
      };
    });
  }

  // --- Row 7: World Cinema Atlas + IMDb vs Letterboxd Scatter ---
  function renderWorldAndScatter(all) {
    const cmap = {};
    for (const it of all) {
      for (const c of parseCountries(it)) {
        if (!cmap[c]) cmap[c] = { name: c, tot: 0, w: 0 };
        cmap[c].tot++;
        if (isWatched(it.id)) cmap[c].w++;
      }
    }
    const list = Object.values(cmap).sort((a, b) => b.tot - a.tot).slice(0, 10);
    const maxC = Math.max(1, ...list.map((c) => c.tot));
    const watchedCountries = Object.values(cmap).filter((c) => c.w > 0).length;
    el('country-meta').textContent = `${watchedCountries} / ${Object.keys(cmap).length} COUNTRIES WATCHED`;
    el('country-grid').innerHTML = list.map((c) => `
      <div class="co-row">
        <span class="co-name">${FLAGS[c.name] || '🌍'} ${esc(c.name)}</span>
        <div class="co-track"><div class="co-total" style="width:${(c.tot / maxC) * 100}%"><div class="co-watched" style="width:${(c.w / c.tot) * 100}%"></div></div></div>
        <span class="co-cnt">${c.w}/${c.tot}</span>
      </div>
    `).join('');

    // Scatter plot: IMDb (x: 4.5–9.5) vs Letterboxd (y: 2.0–4.8)
    const pts = all.filter((x) => x.category === 'movie' && x.imdbRating != null && x.letterboxdRating != null);
    el('scatter-meta').textContent = `${pts.length} FILMS PLOTTED`;
    const W = 540, H = 260, padL = 38, padR = 16, padT = 16, padB = 30;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const sx = (v) => padL + Math.min(1, Math.max(0, (v - 4.5) / 5.0)) * plotW;
    const sy = (v) => padT + (1 - Math.min(1, Math.max(0, (v - 2.0) / 2.8))) * plotH;

    const axes = [
      `<line x1="${padL}" y1="${sy(2.0)}" x2="${W - padR}" y2="${sy(2.0)}" stroke="rgba(255,255,255,0.12)"/>`,
      `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="rgba(255,255,255,0.12)"/>`,
      `<line x1="${sx(5.0)}" y1="${sy(2.5)}" x2="${sx(9.2)}" y2="${sy(4.6)}" stroke="rgba(255,255,255,0.1)" stroke-dasharray="4 4"/>`,
      ...[5, 6, 7, 8, 9].map((v) => `<text x="${sx(v)}" y="${H - 10}" text-anchor="middle" fill="#71717a" font-family="Courier Prime, monospace" font-size="9">${v}</text>`),
      ...[2.5, 3.0, 3.5, 4.0, 4.5].map((v) => `<text x="${padL - 6}" y="${sy(v) + 3}" text-anchor="end" fill="#71717a" font-family="Courier Prime, monospace" font-size="9">${v.toFixed(1)}</text>`),
    ].join('');

    const dots = pts.map((p) => {
      const w = isWatched(p.id);
      const tip = esc(`<strong>${p.title} (${p.year || '—'})</strong><span class="tt-sub">IMDb ${p.imdbRating} · LB ${Number(p.letterboxdRating).toFixed(2)}${w ? ' · WATCHED' : ''}</span>`);
      return `<circle data-tip="${tip}" cx="${sx(Number(p.imdbRating)).toFixed(1)}" cy="${sy(Number(p.letterboxdRating)).toFixed(1)}" r="${w ? 4 : 2.6}"
        fill="${w ? '#4ade80' : 'rgba(167,139,250,0.45)'}" stroke="${w ? '#09090b' : 'none'}" stroke-width="1" style="cursor:pointer"/>`;
    }).join('');
    const box = el('scatter-chart');
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${axes}${dots}</svg>`;
    attachTooltips(box);

    // Biggest gap: Letterboxd darling vs IMDb higher
    const gap = (p) => Number(p.letterboxdRating) - Number(p.imdbRating) / 2;
    const lbDarling = [...pts].sort((a, b) => gap(b) - gap(a))[0];
    const imdbFav = [...pts].sort((a, b) => gap(a) - gap(b))[0];
    el('scatter-insight').innerHTML = `
      ${lbDarling ? `<span>LB Darling: <b>${esc(lbDarling.title)}</b> (${lbDarling.imdbRating} / ${lbDarling.letterboxdRating})</span>` : ''}
      ${imdbFav ? `<span>IMDb Fav: <b>${esc(imdbFav.title)}</b> (${imdbFav.imdbRating} / ${imdbFav.letterboxdRating})</span>` : ''}
    `;
  }

  // --- Row 8: Franchise Sagas ---
  function renderSagas(all) {
    const fMap = {};
    for (const it of all) {
      if (!it.franchise) continue;
      if (!fMap[it.franchise]) fMap[it.franchise] = { name: it.franchise, items: [] };
      fMap[it.franchise].items.push(it);
    }
    const sagas = Object.values(fMap).filter((s) => s.items.length >= 2).map((s) => {
      s.items.sort((a, b) => (a.franchiseOrder || 999) - (b.franchiseOrder || 999));
      s.w = s.items.filter((x) => isWatched(x.id)).length;
      s.status = s.w === s.items.length ? 'done' : s.w > 0 ? 'wip' : 'todo';
      return s;
    });

    const filtered = sagas.filter((s) => sagaFilter === 'all' || s.status === sagaFilter)
      .sort((a, b) => {
        const rank = { done: 0, wip: 1, todo: 2 };
        return rank[a.status] - rank[b.status] || b.items.length - a.items.length || a.name.localeCompare(b.name);
      });

    el('saga-grid').innerHTML = filtered.length ? filtered.map((s) => `
      <button type="button" class="saga-card ${s.status === 'done' ? 'is-complete' : s.status === 'wip' ? 'is-wip' : ''}" data-saga-name="${esc(s.name)}">
        <div class="saga-top">
          <span class="saga-name" title="${esc(s.name)}">${esc(s.name)}</span>
          <span class="saga-cnt">${s.w}/${s.items.length}</span>
        </div>
        <div class="saga-pips">${s.items.map((m) => `<span class="saga-pip ${isWatched(m.id) ? 'on' : ''}"></span>`).join('')}</div>
        <div class="saga-status">${s.status === 'done' ? '✓ COMPLETED SAGA' : s.status === 'wip' ? 'IN PROGRESS' : 'NOT STARTED'}</div>
      </button>
    `).join('') : `<div style="color:var(--text-muted);font-family:var(--font-mono);font-size:0.75rem">No sagas match this filter yet.</div>`;

    el('saga-grid').querySelectorAll('[data-saga-name]').forEach((btn) => {
      btn.onclick = () => {
        const s = fMap[btn.dataset.sagaName];
        if (s) openSpotlight(`${s.name} Saga`, s.items, `${s.w} of ${s.items.length} watched`);
      };
    });
  }

  // --- Row 9: Trophies ---
  function renderTrophies(all) {
    const watched = all.filter((x) => isWatched(x.id));
    const wCount = watched.length;
    const decades = new Set(watched.map((x) => { const y = parseYear(x); return y ? Math.floor(y / 10) * 10 : null; }).filter(Boolean)).size;
    const countries = new Set(watched.flatMap(parseCountries)).size;
    const cats = new Set(watched.map((x) => x.category)).size;
    const mind = watched.filter((x) => (x.subcategory || '').includes('Mind-Bending')).length;
    const horror = watched.filter((x) => (x.subcategory || '').includes('Horror')).length;
    const classics = watched.filter((x) => x.category !== 'game' && x.imdbRating != null && Number(x.imdbRating) >= 8.0).length;
    const cult = watched.filter((x) => x.category !== 'game' && x.imdbRating != null && Number(x.imdbRating) < 6.0).length;

    const fMap = {};
    for (const it of all) {
      if (!it.franchise) continue;
      if (!fMap[it.franchise]) fMap[it.franchise] = [];
      fMap[it.franchise].push(it);
    }
    const doneSagas = Object.values(fMap).filter((arr) => arr.length >= 2 && arr.every((x) => isWatched(x.id))).length;

    const icon = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9">${d}</svg>`;
    const trophies = [
      { name: 'First Frame', desc: 'Watch your first title.', cur: wCount, req: 1, color: '#4ade80', ic: icon('<polygon points="5 3 19 12 5 21 5 3"/>') },
      { name: 'Half Century', desc: 'Mark 50 entries as watched.', cur: wCount, req: 50, color: '#38bdf8', ic: icon('<circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/>') },
      { name: 'Centurion', desc: 'Reach 100 watched entries.', cur: wCount, req: 100, color: '#f5c518', ic: icon('<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M6 4h12v6a6 6 0 0 1-12 0V4z"/>') },
      { name: 'Mind-Bender', desc: 'Watch 5 Sci-Fi / Mind-Bending titles.', cur: mind, req: 5, color: '#a78bfa', ic: icon('<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4"/>') },
      { name: 'Scream Survivor', desc: 'Survive 5 Horror titles.', cur: horror, req: 5, color: '#fb7185', ic: icon('<path d="M12 2a7 7 0 0 0-7 7v5l2 2v3h10v-3l2-2V9a7 7 0 0 0-7-7z"/><circle cx="9.5" cy="10" r="1"/><circle cx="14.5" cy="10" r="1"/>') },
      { name: 'Saga Finisher', desc: 'Complete any full franchise.', cur: doneSagas, req: 1, color: '#4ade80', ic: icon('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/>') },
      { name: 'Saga Collector', desc: 'Complete 3 full franchises.', cur: doneSagas, req: 3, color: '#fbbf24', ic: icon('<path d="m12 2 3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 6.91-1.01z"/>') },
      { name: 'World Traveler', desc: 'Watch from 6+ countries.', cur: countries, req: 6, color: '#38bdf8', ic: icon('<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>') },
      { name: 'Time Traveler', desc: 'Span 4 different decades.', cur: decades, req: 4, color: '#c084fc', ic: icon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>') },
      { name: 'Critic’s Choice', desc: 'Watch 10 titles rated IMDb 8.0+.', cur: classics, req: 10, color: '#f5c518', ic: icon('<path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/>') },
      { name: 'Bold Taste', desc: 'Watch 3 films rated under IMDb 6.0.', cur: cult, req: 3, color: '#fb923c', ic: icon('<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>') },
      { name: 'Multi-Medium', desc: 'Watch across 3+ media categories.', cur: cats, req: 3, color: '#2dd4bf', ic: icon('<rect x="2" y="7" width="20" height="15" rx="2"/><path d="m17 2-5 5-5-5"/>') },
    ];

    const unlockedCount = trophies.filter((t) => t.cur >= t.req).length;
    el('trophy-meta').textContent = `${unlockedCount} / ${trophies.length} UNLOCKED`;
    el('trophy-grid').innerHTML = trophies.map((t) => {
      const done = t.cur >= t.req;
      const pct = Math.min(100, (t.cur / t.req) * 100);
      return `<div class="trophy-card ${done ? 'unlocked' : ''}" style="--trophy-color:${t.color}">
        <div class="trophy-icon">${t.ic}</div>
        <div class="trophy-body">
          <div class="trophy-name">${t.name}</div>
          <div class="trophy-desc">${t.desc}</div>
          <div class="trophy-prog"><div style="width:${pct}%"></div></div>
          <div class="trophy-meta">${done ? 'UNLOCKED' : `${t.cur} / ${t.req}`}</div>
        </div>
      </div>`;
    }).join('');
  }

  // --- Row 10: Watch Activity Log & Streak (newly logged from now on) ---
  function renderActivity(all) {
    const body = el('activity-body');
    const meta = el('activity-meta');
    if (!body || !meta) return;
    const byId = new Map(all.map((x) => [x.id, x]));
    const logged = Object.entries(state.watchedAt || {})
      .filter(([id, ts]) => state.watched[id] && ts && byId.has(id))
      .map(([id, ts]) => ({ item: byId.get(id), ts: Number(ts) }))
      .sort((a, b) => b.ts - a.ts);

    // Streak calculation (consecutive local calendar days ending today or yesterday)
    const dayKey = (ts) => {
      const d = new Date(ts);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const days = new Set(logged.map((x) => dayKey(x.ts)));
    let streak = 0;
    const cursor = new Date();
    if (!days.has(dayKey(cursor.getTime()))) cursor.setDate(cursor.getDate() - 1);
    while (days.has(dayKey(cursor.getTime()))) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    }

    const watchingNow = all.filter((x) => !state.watched[x.id] && state.watching?.[x.id]);
    meta.textContent = logged.length
      ? `${logged.length} LOGGED · ${streak ? `${streak}-DAY STREAK` : 'START A STREAK TODAY'}`
      : 'TRACKING STARTS NOW';

    let html = '';
    if (watchingNow.length) {
      html += `<div class="act-section-lbl">CURRENTLY WATCHING / PLAYING (${watchingNow.length})</div>
        <div class="act-strip">
          ${watchingNow.slice(0, 8).map((it) => {
            const pr = state.progress?.[it.id];
            const ep = (it.category === 'tv' || it.category === 'anime') && pr ? ` · S${pr.season || 1}E${pr.episode || 1}` : '';
            return `<div class="act-chip" data-act-id="${esc(it.id)}">
              <span class="act-dot"></span>
              <span class="act-name">${esc(it.title)}</span>
              <span class="act-date">${it.category === 'game' ? 'PLAYING' : 'WATCHING'}${ep}</span>
            </div>`;
          }).join('')}
        </div>`;
    }
    if (!logged.length) {
      html += `<div class="act-empty">Items marked watched/played <strong>from now on</strong> are automatically timestamped here with your daily streak. Earlier marks stay undated (no fake history!).</div>`;
    } else {
      html += `<div class="act-section-lbl">RECENTLY LOGGED</div>
        <div class="act-list">
          ${logged.slice(0, 10).map(({ item, ts }) => {
            const dStr = new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
            return `<div class="act-row" data-act-id="${esc(item.id)}">
              <div class="act-thumb">${item.poster ? `<img src="${esc(item.poster)}" alt="" loading="lazy">` : ''}</div>
              <div class="act-info">
                <div class="act-title">${esc(item.title)}</div>
                <div class="act-sub">${esc(item.year || '—')} · ${esc(item.subcategory || item.category.toUpperCase())}</div>
              </div>
              <div class="act-stamp">${esc(dStr)}</div>
            </div>`;
          }).join('')}
        </div>`;
    }
    body.innerHTML = html;
    body.querySelectorAll('[data-act-id]').forEach((node) => {
      node.onclick = () => {
        const it = byId.get(node.dataset.actId);
        if (it) openSpotlight(it.title, [it], `${it.year || ''} · ${it.subcategory || ''}`);
      };
    });
  }

  // --- Row 11: Movie Night 1v1 Bracket Picker ---
  function getBracketPool(all) {
    const rem = all.filter((x) => !isWatched(x.id));
    if (bracketFilter === 'up_next') {
      const fmap = new Map();
      for (const it of all) {
        if (!it.franchise) continue;
        if (!fmap.has(it.franchise)) fmap.set(it.franchise, []);
        fmap.get(it.franchise).push(it);
      }
      const ids = new Set();
      for (const arr of fmap.values()) {
        if (arr.length < 2) continue;
        arr.sort((a, b) => (a.franchiseOrder || 999) - (b.franchiseOrder || 999));
        if (arr.some((x) => isWatched(x.id) || state.watching?.[x.id])) {
          const nxt = arr.find((x) => !isWatched(x.id));
          if (nxt) ids.add(nxt.id);
        }
      }
      return rem.filter((x) => ids.has(x.id));
    }
    return rem.filter((x) => {
      if (bracketFilter === 'gem') return x.category !== 'game' && Number(x.imdbRating || 0) >= 8.0;
      if (bracketFilter === 'short') { const m = exactMovieMinutes(x); return m != null && m <= 105; }
      if (bracketFilter === 'horror') return (x.subcategory || '').includes('Horror');
      if (bracketFilter === 'scifi') return (x.subcategory || '').includes('Sci-Fi');
      return true;
    });
  }

  function startBracket(all) {
    const pool = [...getBracketPool(all)];
    if (pool.length < 2) {
      bracketState = { empty: true, count: pool.length };
      renderBracket(all);
      return;
    }
    // Fisher-Yates shuffle
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    // Pick up to 8 (or 4 / 2 depending on pool size)
    const size = pool.length >= 8 ? 8 : pool.length >= 4 ? 4 : 2;
    bracketState = {
      roundSize: size,
      queue: pool.slice(0, size),
      next: [],
      matchIdx: 0,
      winner: null,
    };
    renderBracket(all);
  }

  function renderBracketCard(it, side) {
    const ratingLbl = it.category === 'game'
      ? (it.imdbRating != null ? `MC ${it.imdbRating}` : (it.steamPct != null ? `Steam ${it.steamPct}%` : 'GAME'))
      : (it.imdbRating != null ? `IMDb ${it.imdbRating}` : '—');
    const secLbl = it.letterboxdRating != null ? `LB ${Number(it.letterboxdRating).toFixed(2)}` : (it.runtime || '');
    return `<button type="button" class="brk-card" data-brk-pick="${side}">
      <div class="brk-poster">${it.poster ? `<img src="${esc(it.poster)}" alt="${esc(it.title)}">` : ''}</div>
      <div class="brk-info">
        <div class="brk-title">${esc(it.title)}</div>
        <div class="brk-meta">
          <span>${esc(it.year || '—')}</span>
          <span class="rl-badge">${esc(ratingLbl)}</span>
          ${secLbl ? `<span>${esc(secLbl)}</span>` : ''}
        </div>
        <p class="brk-sum">${esc(it.summary || it.subcategory || '')}</p>
        <span class="brk-cta">PICK THIS →</span>
      </div>
    </button>`;
  }

  function renderBracket(all) {
    const stage = el('bracket-stage');
    if (!stage) return;
    if (!bracketState) { startBracket(all); return; }
    if (bracketState.empty) {
      stage.innerHTML = `<div class="act-empty">Need at least 2 unwatched titles in this filter to run a bracket. Try switching to <strong>ANY</strong> or another mood chip.</div>`;
      return;
    }
    if (bracketState.winner) {
      const w = bracketState.winner;
      const isGame = w.category === 'game';
      stage.innerHTML = `
        <div class="brk-winner">
          <div class="brk-poster">${w.poster ? `<img src="${esc(w.poster)}" alt="${esc(w.title)}">` : ''}</div>
          <div class="rl-info">
            <div class="panel-tag" style="color:var(--accent-watched)">🏆 TONIGHT'S CHAMPION</div>
            <div class="rl-title">${esc(w.title)}</div>
            <div class="rl-meta">
              <span>${esc(w.year || '—')}</span>
              ${w.runtime ? `<span>· ${esc(w.runtime)}</span>` : ''}
              <span>· ${esc(w.subcategory || w.category.toUpperCase())}</span>
              ${w.imdbRating != null ? `<span class="rl-badge">${isGame ? `MC ${w.imdbRating}` : `IMDb ${w.imdbRating}`}</span>` : ''}
            </div>
            <p class="rl-sum">${esc(w.summary || '')}</p>
            <div class="rl-actions">
              <button type="button" class="tb-btn rl-watch-btn" id="brk-mark-done">✓ MARK AS ${isGame ? 'PLAYED' : 'WATCHED'}</button>
              <button type="button" class="tb-btn tb-btn-accent" id="brk-again">↻ RUN NEW BRACKET</button>
            </div>
          </div>
        </div>`;
      el('brk-mark-done').onclick = () => {
        toggleWatch(w.id);
        showToast(`Marked "${w.title}" as ${isGame ? 'played' : 'watched'}!`);
        bracketState = null;
        startBracket(getAllItems());
      };
      el('brk-again').onclick = () => startBracket(getAllItems());
      return;
    }

    const rName = bracketState.roundSize === 2 ? 'FINAL' : bracketState.roundSize === 4 ? 'SEMIFINALS' : 'QUARTERFINALS';
    const totalMatches = bracketState.roundSize / 2;
    const matchNum = bracketState.matchIdx + 1;
    const a = bracketState.queue[bracketState.matchIdx * 2];
    const b = bracketState.queue[bracketState.matchIdx * 2 + 1];

    stage.innerHTML = `
      <div class="brk-header">
        <span class="brk-round">${rName}</span>
        <span class="brk-match-num">MATCH ${matchNum} OF ${totalMatches}</span>
      </div>
      <div class="brk-arena">
        ${renderBracketCard(a, 'a')}
        <div class="brk-vs">VS</div>
        ${renderBracketCard(b, 'b')}
      </div>
    `;
    stage.querySelectorAll('[data-brk-pick]').forEach((btn) => {
      btn.onclick = () => {
        const chosen = btn.dataset.brkPick === 'a' ? a : b;
        bracketState.next.push(chosen);
        bracketState.matchIdx++;
        if (bracketState.matchIdx >= totalMatches) {
          if (bracketState.next.length === 1) {
            bracketState.winner = bracketState.next[0];
          } else {
            bracketState.queue = bracketState.next;
            bracketState.next = [];
            bracketState.roundSize = bracketState.queue.length;
            bracketState.matchIdx = 0;
          }
        }
        renderBracket(all);
      };
    });
  }

  // --- Row 12: Tonight's Pick Roulette ---
  function getRoulettePool(all) {
    const rem = all.filter((x) => !isWatched(x.id));
    return rem.filter((x) => {
      if (rouletteFilter === 'gem') return x.category !== 'game' && Number(x.imdbRating || 0) >= 8.0;
      if (rouletteFilter === 'short') { const m = exactMovieMinutes(x); return m != null && m <= 100; }
      if (rouletteFilter === 'horror') return (x.subcategory || '').includes('Horror');
      if (rouletteFilter === 'scifi') return (x.subcategory || '').includes('Sci-Fi');
      if (rouletteFilter === 'mads') return (x.cast || []).some((c) => c.toLowerCase().includes('mikkelsen'));
      if (rouletteFilter === 'sophie') return (x.cast || []).some((c) => c.toLowerCase().includes('thatcher'));
      return true;
    });
  }

  function renderRoulettePick(pick, all) {
    const stage = el('roulette-stage');
    if (!pick) {
      stage.innerHTML = `<div class="rl-info"><div class="rl-title">Nothing left in this filter!</div><p class="rl-sum">Try switching the roulette chip above or enjoy the fact that you've already watched everything here.</p></div>`;
      return;
    }
    stage.innerHTML = `
      <div class="rl-poster">${pick.poster ? `<img src="${esc(pick.poster)}" alt="${esc(pick.title)}">` : ''}</div>
      <div class="rl-info">
        <div class="rl-title">${esc(pick.title)}</div>
        <div class="rl-meta">
          <span>${esc(pick.year || '—')}</span>
          ${pick.runtime ? `<span>· ${esc(pick.runtime)}</span>` : ''}
          <span>· ${esc(pick.subcategory || pick.category.toUpperCase())}</span>
          ${pick.imdbRating != null ? `<span class="rl-badge">${pick.category === 'game' ? `MC ${pick.imdbRating}` : `IMDb ${pick.imdbRating}`}</span>` : ''}
          ${pick.category === 'game' && pick.steamPct != null ? `<span class="rl-badge rl-badge-lb">Steam ${pick.steamPct}%</span>` : (pick.letterboxdRating != null ? `<span class="rl-badge rl-badge-lb">LB ${Number(pick.letterboxdRating).toFixed(2)}</span>` : '')}
        </div>
        <p class="rl-sum">${esc(pick.summary || 'Ready for tonight’s screening!')}</p>
        <div class="rl-actions">
          <button type="button" class="tb-btn tb-btn-accent" id="rl-spin">↻ SPIN AGAIN</button>
          <button type="button" class="tb-btn rl-watch-btn" id="rl-mark-watched">✓ MARK AS ${pick.category === 'game' ? 'PLAYED' : 'WATCHED'}</button>
          ${pick.category === 'game' && pick.steamUrl ? `<a class="tb-btn" href="${esc(pick.steamUrl)}" target="_blank" rel="noopener noreferrer">Steam ↗</a>` : (pick.imdbId ? `<a class="tb-btn" href="https://www.imdb.com/title/${esc(pick.imdbId)}/" target="_blank" rel="noopener noreferrer">IMDb ↗</a>` : '')}
        </div>
      </div>
    `;
    el('rl-spin').onclick = () => spinRoulette(all, true);
    el('rl-mark-watched').onclick = () => {
      toggleWatch(pick.id);
      showToast(`Marked "${pick.title}" as watched!`);
      currentRoulettePick = null;
      spinRoulette(getAllItems(), false);
    };
  }

  function spinRoulette(all, animate = true) {
    const pool = getRoulettePool(all);
    if (!pool.length) { currentRoulettePick = null; renderRoulettePick(null, all); return; }
    const stage = el('roulette-stage');
    if (!animate || pool.length === 1) {
      currentRoulettePick = pool[Math.floor(Math.random() * pool.length)];
      renderRoulettePick(currentRoulettePick, all);
      return;
    }
    stage.classList.add('rl-spinning');
    let ticks = 0;
    const iv = setInterval(() => {
      const p = pool[Math.floor(Math.random() * pool.length)];
      renderRoulettePick(p, all);
      if (++ticks >= 7) {
        clearInterval(iv);
        currentRoulettePick = p;
        stage.classList.remove('rl-spinning');
      }
    }, 55);
  }

  // --- Spotlight Modal ---
  function openSpotlight(title, list, subtitle = '') {
    const body = el('sp-body');
    const renderSp = () => {
      const done = list.filter((x) => isWatched(x.id)).length;
      body.innerHTML = `
        <div class="panel-tag">ARCHIVE SPOTLIGHT</div>
        <h2 style="font-family:var(--font-raw);font-size:1.55rem;color:#fff">${esc(title)}</h2>
        <div style="font-family:var(--font-mono);font-size:0.7rem;color:var(--text-secondary);margin-top:0.2rem">${esc(subtitle || `${done} of ${list.length} watched`)}</div>
        <div class="sp-list">
          ${list.map((it) => {
            const w = isWatched(it.id);
            return `<div class="sp-card ${w ? 'watched' : ''}">
              <div class="sp-poster">${it.poster ? `<img src="${esc(it.poster)}" alt="" loading="lazy">` : ''}</div>
              <div class="sp-info">
                <div class="sp-title">${esc(it.title)}</div>
                <div class="sp-meta">${esc(it.year || '—')}${it.imdbRating != null ? ` · ${it.category === 'game' ? 'MC' : 'IMDb'} ${it.imdbRating}` : (it.category === 'game' && it.steamPct != null ? ` · Steam ${it.steamPct}%` : '')}</div>
                <button type="button" class="sp-toggle ${w ? 'on' : ''}" data-sp-watch="${esc(it.id)}">${w ? (it.category === 'game' ? '✓ PLAYED' : '✓ WATCHED') : (it.category === 'game' ? '○ PLAY' : '○ WATCH')}</button>
              </div>
            </div>`;
          }).join('')}
        </div>
      `;
      body.querySelectorAll('[data-sp-watch]').forEach((b) => {
        b.onclick = () => {
          toggleWatch(b.dataset.spWatch);
          renderSp();
        };
      });
    };
    renderSp();
    el('spotlight-modal').hidden = false;
  }

  // --- Downloadable 1080x1350 Telemetry Poster PNG ---
  function exportPosterPNG() {
    const all = getAllItems();
    const watched = all.filter((x) => isWatched(x.id));
    const pct = all.length ? (watched.length / all.length) * 100 : 0;
    const wMins = watched.reduce((s, x) => s + estimateMinutes(x).mins, 0);
    const wImdb = avg(watched.filter((x) => x.category !== 'game' && x.imdbRating != null).map((x) => Number(x.imdbRating)));

    const c = document.createElement('canvas');
    c.width = 1080; c.height = 1350;
    const ctx = c.getContext('2d');

    // Bg
    ctx.fillStyle = '#08080a';
    ctx.fillRect(0, 0, c.width, c.height);
    const g = ctx.createRadialGradient(540, 260, 40, 540, 260, 620);
    g.addColorStop(0, 'rgba(74, 222, 128, 0.16)');
    g.addColorStop(0.55, 'rgba(167, 139, 250, 0.08)');
    g.addColorStop(1, 'transparent');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1080, 1350);

    // Outer Hyprland glass frame
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(48, 48, 984, 1254, 28); ctx.stroke();

    ctx.fillStyle = '#71717a';
    ctx.font = '700 22px "Courier New", monospace';
    ctx.fillText('WATCHLIST // COLLECTION TELEMETRY', 96, 118);

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 72px "Bricolage Grotesque", "Inter", sans-serif';
    ctx.fillText('Archive Snapshot', 96, 198);

    // Ring
    const rx = 540, ry = 460, rr = 155;
    ctx.lineWidth = 22;
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath(); ctx.arc(rx, ry, rr, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#4ade80';
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(rx, ry, rr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (pct / 100)); ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 88px "Bricolage Grotesque", "Inter", sans-serif';
    ctx.fillText(`${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%`, rx, ry + 20);
    ctx.fillStyle = '#4ade80';
    ctx.font = '700 26px "Courier New", monospace';
    ctx.fillText(`${watched.length} / ${all.length} COMPLETED`, rx, ry + 62);
    ctx.textAlign = 'left';

    // KPI boxes
    const kpis = [
      ['TIME WATCHED', fmtHours(wMins)],
      ['AVG IMDB', wImdb != null ? wImdb.toFixed(2) : '—'],
      ['RANK', el('rank-title').textContent],
    ];
    kpis.forEach(([k, v], i) => {
      const bx = 96 + i * 300, by = 690;
      ctx.fillStyle = 'rgba(255,255,255,0.04)';
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(bx, by, 280, 130, 16); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#71717a'; ctx.font = '700 18px "Courier New", monospace'; ctx.fillText(k, bx + 22, by + 44);
      ctx.fillStyle = '#ffffff'; ctx.font = '700 32px "Inter", sans-serif'; ctx.fillText(v, bx + 22, by + 92);
    });

    // Top Moods
    const mMap = {};
    watched.forEach((x) => { const m = x.subcategory || 'Other'; mMap[m] = (mMap[m] || 0) + 1; });
    const topMoods = Object.entries(mMap).sort((a, b) => b[1] - a[1]).slice(0, 4);
    ctx.fillStyle = '#71717a'; ctx.font = '700 20px "Courier New", monospace'; ctx.fillText('TOP WATCHED MOODS', 96, 895);
    topMoods.forEach(([m, cnt], i) => {
      const y = 945 + i * 56;
      ctx.fillStyle = '#e4e4e7'; ctx.font = '600 28px "Inter", sans-serif'; ctx.fillText(m, 96, y);
      ctx.fillStyle = '#4ade80'; ctx.font = '700 24px "Courier New", monospace'; ctx.textAlign = 'right';
      ctx.fillText(`${cnt}`, 984, y); ctx.textAlign = 'left';
    });

    // Footer
    ctx.fillStyle = '#71717a'; ctx.font = '700 20px "Courier New", monospace';
    ctx.fillText(`GENERATED ${new Date().toISOString().slice(0, 10)}`, 96, 1246);
    ctx.textAlign = 'right';
    ctx.fillText('HYPRLAND NOIR ARCHIVE', 984, 1246);

    c.toBlob((blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `watchlist-telemetry-${new Date().toISOString().slice(0, 10)}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Downloaded telemetry poster PNG!');
    }, 'image/png');
  }

  // --- Full Render ---
  function renderAll() {
    const all = getAllItems();
    const scoped = getScopedItems(all);
    renderHero(all);
    renderDecades(scoped, all);
    renderCategoryMix(all);
    renderRatingCurve(all);
    renderMoodRadar(all);
    renderYearPulse(scoped, all);
    renderMoodsAndRuntimes(all);
    renderRecords(all);
    renderLeaderboard('director-board', 'director', all);
    renderLeaderboard('actor-board', 'cast', all);
    renderWorldAndScatter(all);
    renderSagas(all);
    renderTrophies(all);
    renderActivity(all);
    if (!currentRoulettePick || isWatched(currentRoulettePick.id)) {
      spinRoulette(all, false);
    } else {
      renderRoulettePick(currentRoulettePick, all);
    }
    renderBracket(all);
  }

  // --- Events ---
  document.querySelectorAll('.scope-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      scope = btn.dataset.scope;
      document.querySelectorAll('.scope-btn').forEach((b) => b.classList.toggle('active', b === btn));
      const all = getAllItems();
      const scoped = getScopedItems(all);
      renderDecades(scoped, all);
      renderYearPulse(scoped, all);
    });
  });

  el('pace-slider').addEventListener('input', () => {
    updatePace(getAllItems().filter((x) => !isWatched(x.id)));
  });

  el('saga-filters').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-saga]');
    if (!btn) return;
    sagaFilter = btn.dataset.saga;
    el('saga-filters').querySelectorAll('.mini-pill').forEach((b) => b.classList.toggle('active', b === btn));
    renderSagas(getAllItems());
  });

  el('roulette-chips').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rf]');
    if (!btn) return;
    rouletteFilter = btn.dataset.rf;
    el('roulette-chips').querySelectorAll('.mini-pill').forEach((b) => b.classList.toggle('active', b === btn));
    spinRoulette(getAllItems(), true);
  });

  el('bracket-chips')?.addEventListener('click', (e) => {
    if (e.target.id === 'bracket-new') {
      startBracket(getAllItems());
      return;
    }
    const btn = e.target.closest('[data-bf]');
    if (!btn) return;
    bracketFilter = btn.dataset.bf;
    el('bracket-chips').querySelectorAll('[data-bf]').forEach((b) => b.classList.toggle('active', b === btn));
    startBracket(getAllItems());
  });

  el('btn-share-card').addEventListener('click', exportPosterPNG);
  el('sp-close').addEventListener('click', () => { el('spotlight-modal').hidden = true; });
  el('spotlight-modal').addEventListener('click', (e) => {
    if (e.target.id === 'spotlight-modal') el('spotlight-modal').hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    const tRoot = el('telemetry-root');
    if (tRoot && tRoot.hidden) return;
    if (e.key === 'Escape' && !el('spotlight-modal').hidden) el('spotlight-modal').hidden = true;
  });

  // Back buttons navigate cleanly back to Archive hash without reload
  const goBackToArchive = (e) => {
    if (e) e.preventDefault();
    if (location.hash === '#telemetry') location.hash = '';
    else if (window.WATCHLIST_TELEMETRY?.onClose) window.WATCHLIST_TELEMETRY.onClose();
  };
  el('btn-back')?.addEventListener('click', goBackToArchive);
  el('telemetry-footer-back')?.addEventListener('click', goBackToArchive);

  // Intercept jump-nav clicks so they smooth-scroll without changing location.hash (#telemetry)
  document.querySelectorAll('.jump-nav a[href^="#"]').forEach((a) => {
    a.addEventListener('click', (e) => {
      const target = document.querySelector(a.getAttribute('href'));
      if (target) {
        e.preventDefault();
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });

  // Live sync if another tab updates localStorage
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) {
      state = loadState();
      const tRoot = el('telemetry-root');
      if (!tRoot || !tRoot.hidden) renderAll();
    }
  });

  window.WATCHLIST_TELEMETRY = {
    render() {
      state = loadState();
      renderAll();
    },
    onClose: null,
  };

  // Only auto-render immediately if standalone (no #telemetry-root wrapper)
  if (!el('telemetry-root')) renderAll();
})();
