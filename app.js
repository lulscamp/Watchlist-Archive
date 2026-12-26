/* ==========================================================================
   WATCHLIST // MEDIA ARCHIVE — APPLICATION LOGIC
   - Works offline via file:// or http:// (data.js + localStorage)
   - 4 Views: grid, cards (musicweb style), editorial (with summary), list
   - Dynamic Categories & Sub-Categories / Moods
   - Rich Detail Modal with IMDb/Letterboxd/AniList/TVmaze/Metacritic/Steam
   - Add/Edit Modal with live auto-fetch (Cinemeta, TVmaze, AniList)
   - BIG Edit Mode with Shift+Click range select + Waybar Floating Action Dock
   - Dedicated Watched Dashboard + Undo Toast + Export/Import JSON
   ========================================================================== */

(() => {
  const STORAGE_KEY = 'watchlist_archive_state_v1';

  const SUBCATEGORIES = {
    movie: [
      'Mind-Bending & Sci-Fi',
      'Horror & Disturbing',
      'Psychological Thriller',
      'Drama & Coming-of-Age',
      'Comedy & Chaos',
      'Romance & Bittersweet',
      'Crime & Neo-Noir',
      'Indian Cinema',
      'Action & Adventure',
      'Animated & Anime Films',
      'Docs & Shorts',
    ],
    tv: [
      'Prestige Crime & Drama',
      'Sci-Fi, Mystery & Thriller',
      'Comedy & Sitcom',
      'Horror & Supernatural',
      'Adult Animation',
      'Indian Series',
      'K-Drama & Web Series',
    ],
    anime: [
      'Cyberpunk & Psychological',
      'Dark Fantasy & Action',
      'Slice of Life & Comedy',
      'Drama & Emotional',
      'Sci-Fi & Mystery',
    ],
    game: [
      'Action & Open World',
      'Narrative & Choice-Driven',
      'Horror & Psychological',
      'Sci-Fi & RPG',
    ],
  };

  // --- Load raw data ---
  const RAW = window.WATCHLIST_DATA || { items: [], broadNotes: [] };

  // --- State ---
  const defaultState = {
    watched: {},
    watchedAt: {},
    watching: {},
    progress: {},
    collections: [],
    lastExportAt: null,
    removed: {},
    personalRating: {},
    notes: {},
    overrides: {},
    custom: [],
    prefs: { view: 'grid', sort: 'rating_primary' },
  };

  let state = loadState();
  // One-time merge of defaultWatched items from data.js (preserves all existing user state!)
  const SEED_VERSION = 'seed_v7_2026_12_26';
  if (state.seedVersion !== SEED_VERSION) {
    let added = 0;
    for (const base of RAW.items) {
      if (base.defaultWatched && !state.watched[base.id] && !state.removed[base.id]) {
        state.watched[base.id] = true;
        added++;
      }
    }
    state.seedVersion = SEED_VERSION;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {}
    if (added) console.log(`[Watchlist] Merged ${added} newly marked watched entries.`);
  }
  let activeCat = 'all';
  let activeSubcats = new Set();
  let activeCollectionId = null;
  let mpSearchQuery = '';
  let searchQuery = '';
  let statusFilter = 'all';
  let sortBy = state.prefs.sort || 'rating_primary';
  let viewMode = state.prefs.view || 'grid';
  let editMode = false;
  let selectedIds = new Set();
  let lastClickedId = null;
  let visibleIds = [];
  let currentFilteredList = [];
  let renderedCount = 0;
  const BATCH_SIZE = 96;
  let undoStack = null;
  let toastTimer = null;
  let cachedAllItems = null;
  let cachedSearchHay = new Map();
  let cachedFranchiseMap = null;
  let lastDockSubcatKey = null;
  let lastLookupResults = [];
  let searchDebounce = null;
  let mpSearchDebounce = null;
  let loadMoreObserver = null;

  // --- Persistence ---
  function loadState() {
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (!s) return structuredClone(defaultState);
      return {
        ...structuredClone(defaultState),
        ...s,
        prefs: { ...defaultState.prefs, ...(s.prefs || {}) },
      };
    } catch {
      return structuredClone(defaultState);
    }
  }

  function saveState() {
    try {
      state.prefs = { view: viewMode, sort: sortBy };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      el('footer-status').textContent = window.WATCHLIST_SYNC?.isConfigured()
        ? '[ CLOUD SYNC ACTIVE ]'
        : '[ LOCAL STORAGE SYNCED ]';
      window.WATCHLIST_SYNC?.schedulePush();
    } catch {
      el('footer-status').textContent = '[ STORAGE WARNING ]';
    }
  }

  const el = (id) => document.getElementById(id);

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function normalizeSearch(str) {
    return String(str ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  function extractImdbId(str) {
    const m = String(str ?? '').match(/(?:imdb\.com\/title\/)?(tt\d{7,10})\b/i);
    return m ? m[1].toLowerCase() : null;
  }

  function invalidateCache() {
    cachedAllItems = null;
    cachedSearchHay.clear();
    cachedFranchiseMap = null;
  }

  function getAllItems() {
    if (cachedAllItems) return cachedAllItems;
    const merged = [];
    const seen = new Set();
    for (const base of RAW.items) {
      if (state.removed[base.id] || seen.has(base.id)) continue;
      seen.add(base.id);
      const ov = state.overrides[base.id];
      merged.push(ov ? { ...base, ...ov } : base);
    }
    for (const c of state.custom) {
      if (state.removed[c.id] || seen.has(c.id)) continue;
      seen.add(c.id);
      const ov = state.overrides[c.id];
      merged.push(ov ? { ...c, ...ov } : c);
    }
    cachedAllItems = merged;
    return merged;
  }

  function getSearchHay(it) {
    let hay = cachedSearchHay.get(it.id);
    if (hay !== undefined) return hay;
    hay = normalizeSearch([
      it.title, it.year, it.imdbId || '', it.franchise || '',
      it.subcategory, it.mood, it.country || '', it.awards || '',
      (it.genres || []).join(' '),
      (it.director || []).join(' '),
      (it.cast || []).join(' '),
      it.summary || '',
      state.notes[it.id] || '',
    ].join(' '));
    cachedSearchHay.set(it.id, hay);
    return hay;
  }

  function isWatched(id) {
    return !!state.watched[id];
  }
  function isWatching(id) {
    return !state.watched[id] && !!state.watching[id];
  }
  function doneVerb(cat, tense = 'past') {
    if (cat === 'game') return tense === 'past' ? 'PLAYED' : 'PLAYING';
    return tense === 'past' ? 'WATCHED' : 'WATCHING';
  }
  function fmtDate(ts) {
    if (!ts) return '';
    return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function updateExportReminder() {
    const btn = el('btn-export');
    const dot = el('export-warn-dot');
    if (!btn || !dot) return;
    if (!state.lastExportAt) {
      btn.title = 'Export backup JSON (not backed up yet)';
      dot.hidden = false;
      return;
    }
    const days = Math.floor((Date.now() - state.lastExportAt) / 86400000);
    btn.title = `Export backup JSON — last exported ${days === 0 ? 'today' : `${days}d ago`}`;
    dot.hidden = days < 14;
  }
  function getUpNextIds(all) {
    const fmap = new Map();
    for (const it of all) {
      if (!it.franchise) continue;
      let arr = fmap.get(it.franchise);
      if (!arr) { arr = []; fmap.set(it.franchise, arr); }
      arr.push(it);
    }
    const nextIds = new Set();
    for (const arr of fmap.values()) {
      if (arr.length < 2) continue;
      arr.sort((a, b) => (a.franchiseOrder || 999) - (b.franchiseOrder || 999));
      const started = arr.some((x) => isWatched(x.id) || isWatching(x.id));
      if (!started) continue;
      const next = arr.find((x) => !isWatched(x.id));
      if (next) nextIds.add(next.id);
    }
    return nextIds;
  }

  // --- Rating Helpers ---
  function getRatings(item) {
    if (item.category === 'movie') {
      return [
        { label: 'IMDb', val: item.imdbRating != null ? `${Number(item.imdbRating).toFixed(1)}` : null, max: '/10', cls: 'r-imdb', url: item.imdbId ? `https://www.imdb.com/title/${item.imdbId}/` : `https://www.imdb.com/find/?q=${encodeURIComponent(item.title)}` },
        { label: 'LB', fullLabel: 'Letterboxd', val: item.letterboxdRating != null ? `${Number(item.letterboxdRating).toFixed(2)}` : null, max: '/5', cls: 'r-lb', url: item.letterboxdUrl || `https://letterboxd.com/search/${encodeURIComponent(item.title)}/` },
      ];
    }
    if (item.category === 'tv') {
      return [
        { label: 'IMDb', val: item.imdbRating != null ? `${Number(item.imdbRating).toFixed(1)}` : null, max: '/10', cls: 'r-imdb', url: item.imdbId ? `https://www.imdb.com/title/${item.imdbId}/` : `https://www.imdb.com/find/?q=${encodeURIComponent(item.title)}` },
        { label: 'TVm', fullLabel: 'TVmaze', val: item.secondaryRating != null ? `${Number(item.secondaryRating).toFixed(1)}` : null, max: '/10', cls: 'r-tvmaze', url: `https://www.tvmaze.com/search?q=${encodeURIComponent(item.title)}` },
      ];
    }
    if (item.category === 'anime') {
      return [
        { label: 'IMDb', val: item.imdbRating != null ? `${Number(item.imdbRating).toFixed(1)}` : null, max: '/10', cls: 'r-imdb', url: item.imdbId ? `https://www.imdb.com/title/${item.imdbId}/` : `https://www.imdb.com/find/?q=${encodeURIComponent(item.title)}` },
        { label: 'AL', fullLabel: 'AniList', val: item.secondaryRating != null ? `${Number(item.secondaryRating).toFixed(1)}` : null, max: '/5', cls: 'r-anilist', url: item.anilistUrl || `https://anilist.co/search/anime?search=${encodeURIComponent(item.title)}` },
      ];
    }
    // Video game
    return [
      { label: 'MC', fullLabel: 'Metacritic', val: item.imdbRating != null ? `${Math.round(Number(item.imdbRating))}` : null, max: '/100', cls: 'r-meta', url: item.metacriticUrl || `https://www.metacritic.com/search/${encodeURIComponent(item.title)}/` },
      { label: 'STM', fullLabel: 'Steam', val: item.steamPct != null ? `${item.steamPct}%` : (item.secondaryRating != null ? `${item.secondaryRating}` : null), max: '', cls: 'r-steam', url: item.steamUrl || `https://store.steampowered.com/search/?term=${encodeURIComponent(item.title)}` },
    ];
  }

  function renderRatingBadges(item) {
    return getRatings(item).map((r) => {
      if (r.val == null) return `<span class="r-badge r-na">${r.label} —</span>`;
      return `<span class="r-badge ${r.cls}">${r.label} ${esc(r.val)}</span>`;
    }).join('');
  }

  function primaryScore(item) {
    if (item.imdbRating == null) return -1;
    // Normalize Metacritic 0-100 to 0-10 for cross-category sorting
    return item.category === 'game' ? Number(item.imdbRating) / 10 : Number(item.imdbRating);
  }

  function secondaryScore(item) {
    if (item.category === 'game') {
      return item.steamPct != null ? Number(item.steamPct) : -1;
    }
    if (item.secondaryRating != null) return Number(item.secondaryRating);
    if (item.letterboxdRating != null) return Number(item.letterboxdRating);
    return -1;
  }

  function posterHtml(item, lazy = true) {
    if (item.poster) {
      const l = lazy ? 'loading="lazy" decoding="async"' : '';
      return `<img src="${esc(item.poster)}" alt="${esc(item.title)} poster" ${l} onerror="this.style.display='none';this.nextElementSibling.style.display='flex';">
              <div class="poster-fallback" style="display:none"><div class="poster-fallback-title">${esc(item.title)}</div><span>${esc(item.year || item.category.toUpperCase())}</span></div>`;
    }
    return `<div class="poster-fallback"><div class="poster-fallback-title">${esc(item.title)}</div><span>${esc(item.year || item.category.toUpperCase())}</span></div>`;
  }

  function franchiseBadge(item) {
    if (!item.franchise || !item.franchiseTotal) return '';
    const shortRole = (item.franchiseRole || 'PART').split('/')[0].replace('Upcoming ', 'TBA ').trim();
    return `<span class="franchise-pill" title="${esc(item.franchise)} — ${esc(item.franchiseRole || 'Part ' + item.franchiseOrder)}">${esc(item.franchiseOrder)}/${esc(item.franchiseTotal)} ${esc(shortRole)}</span>`;
  }

  function getFranchiseMembers(item, all) {
    if (!item.franchise) return [];
    if (!cachedFranchiseMap) {
      cachedFranchiseMap = new Map();
      for (const x of all) {
        if (!x.franchise) continue;
        let arr = cachedFranchiseMap.get(x.franchise);
        if (!arr) { arr = []; cachedFranchiseMap.set(x.franchise, arr); }
        arr.push(x);
      }
      for (const arr of cachedFranchiseMap.values()) {
        arr.sort((a, b) => (a.franchiseOrder || 999) - (b.franchiseOrder || 999));
      }
    }
    return cachedFranchiseMap.get(item.franchise) || [];
  }

  function catLabel(cat) {
    return { movie: 'MOVIE', tv: 'TV SHOW', anime: 'ANIME', game: 'GAME' }[cat] || cat.toUpperCase();
  }

  // --- Filtering & Sorting ---
  function getFilteredItems(items) {
    const rawQ = searchQuery.trim();
    const imdbQ = extractImdbId(rawQ);
    const tokens = rawQ && !imdbQ
      ? normalizeSearch(rawQ).split(/\s+/).filter(Boolean)
      : [];
    const activeColl = activeCollectionId
      ? (state.collections || []).find((c) => c.id === activeCollectionId)
      : null;
    const collSet = activeColl ? new Set(activeColl.ids || []) : null;
    const upNextSet = statusFilter === 'up_next' ? getUpNextIds(items) : null;
    const list = items.filter((it) => {
      if (activeCat === 'watched') {
        if (!isWatched(it.id)) return false;
      } else if (activeCat !== 'all') {
        if (it.category !== activeCat) return false;
      }
      if (collSet && !collSet.has(it.id)) return false;
      if (activeSubcats.size > 0) {
        if (!activeSubcats.has(it.subcategory || '')) return false;
      }
      if (statusFilter === 'watched' && !isWatched(it.id)) return false;
      if (statusFilter === 'watching' && !isWatching(it.id)) return false;
      if (statusFilter === 'unwatched' && isWatched(it.id)) return false;
      if (upNextSet && !upNextSet.has(it.id)) return false;
      if (imdbQ) {
        if ((it.imdbId || '').toLowerCase() !== imdbQ) return false;
      } else if (tokens.length > 0) {
        const hay = getSearchHay(it);
        for (let i = 0; i < tokens.length; i++) {
          if (!hay.includes(tokens[i])) return false;
        }
      }
      return true;
    });

    list.sort((a, b) => {
      switch (sortBy) {
        case 'rating_primary': {
          const d = primaryScore(b) - primaryScore(a);
          return d !== 0 ? d : a.title.localeCompare(b.title);
        }
        case 'rating_secondary': {
          const d = secondaryScore(b) - secondaryScore(a);
          return d !== 0 ? d : a.title.localeCompare(b.title);
        }
        case 'franchise': {
          const fa = a.franchise || '';
          const fb = b.franchise || '';
          if (fa && !fb) return -1;
          if (!fa && fb) return 1;
          if (fa && fb) {
            const cmp = fa.localeCompare(fb);
            if (cmp !== 0) return cmp;
            return (a.franchiseOrder || 999) - (b.franchiseOrder || 999);
          }
          return a.title.localeCompare(b.title);
        }
        case 'title_asc': {
          const cmp = a.title.localeCompare(b.title);
          if (a.franchise && b.franchise && a.franchise === b.franchise) {
            return (a.franchiseOrder || 999) - (b.franchiseOrder || 999);
          }
          return cmp;
        }
        case 'title_desc': return b.title.localeCompare(a.title);
        case 'year_desc': return (parseInt(b.year) || 0) - (parseInt(a.year) || 0);
        case 'year_asc': return (parseInt(a.year) || 9999) - (parseInt(b.year) || 9999);
        case 'added': return (b.addedAt || 0) - (a.addedAt || 0);
        default: return 0;
      }
    });
    return list;
  }

  // --- Rendering ---
  function updateCounts(all) {
    const counts = { all: all.length, movie: 0, tv: 0, anime: 0, game: 0, watched: 0 };
    const doneByCat = { movie: 0, tv: 0, anime: 0, game: 0 };
    for (const it of all) {
      counts[it.category] = (counts[it.category] || 0) + 1;
      if (isWatched(it.id)) {
        counts.watched++;
        doneByCat[it.category] = (doneByCat[it.category] || 0) + 1;
      }
    }
    el('cnt-all').textContent = counts.all;
    el('cnt-movie').textContent = counts.movie;
    el('cnt-tv').textContent = counts.tv;
    el('cnt-anime').textContent = counts.anime;
    el('cnt-game').textContent = counts.game;
    el('cnt-watched').textContent = counts.watched;
    el('stat-total').textContent = counts.all;
    el('stat-watched').textContent = counts.watched;
    el('stat-pending').textContent = Math.max(0, counts.all - counts.watched);
    el('window-status').textContent = `[ ${counts.all} ]`;

    // Ring progress (r=23 -> circumference=144.51)
    const pct = counts.all ? (counts.watched / counts.all) * 100 : 0;
    const circ = 2 * Math.PI * 23;
    el('progress-pct').textContent = `${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%`;
    el('hud-ring-fill').style.strokeDasharray = circ.toFixed(2);
    el('hud-ring-fill').style.strokeDashoffset = (circ * (1 - pct / 100)).toFixed(2);

    // Segmented progress bar (share of total catalog watched per category)
    const denom = Math.max(1, counts.all);
    el('seg-movie').style.width = `${(doneByCat.movie / denom) * 100}%`;
    el('seg-tv').style.width = `${(doneByCat.tv / denom) * 100}%`;
    el('seg-anime').style.width = `${(doneByCat.anime / denom) * 100}%`;
    el('seg-game').style.width = `${(doneByCat.game / denom) * 100}%`;

    // Inline legend counts
    el('leg-movie').textContent = `${doneByCat.movie}/${counts.movie}`;
    el('leg-tv').textContent = `${doneByCat.tv}/${counts.tv}`;
    el('leg-anime').textContent = `${doneByCat.anime}/${counts.anime}`;
    el('leg-game').textContent = `${doneByCat.game}/${counts.game}`;
    return { counts, doneByCat };
  }

  function renderMoodPicker(all) {
    const body = el('mp-body');
    const trigger = el('mood-trigger');
    const triggerLbl = el('mood-trigger-label');
    const chipsWrap = el('active-chips');
    const dockMove = el('dock-move-subcat');

    // Pool for counts
    const pool = activeCat === 'watched'
      ? all.filter((i) => isWatched(i.id))
      : activeCat === 'all'
        ? all
        : all.filter((i) => i.category === activeCat);

    // Update trigger label
    const activeCollObj = activeCollectionId ? (state.collections || []).find((c) => c.id === activeCollectionId) : null;
    if (activeSubcats.size === 0 && !activeCollObj) {
      triggerLbl.textContent = 'GENRE / MOOD: ALL';
      trigger.classList.remove('has-active');
    } else if (activeCollObj && activeSubcats.size === 0) {
      triggerLbl.textContent = `LIST: ${activeCollObj.name.toUpperCase()}`;
      trigger.classList.add('has-active');
    } else if (activeSubcats.size === 1 && !activeCollObj) {
      const only = [...activeSubcats][0];
      triggerLbl.textContent = only.toUpperCase();
      trigger.classList.add('has-active');
    } else {
      const cnt = activeSubcats.size + (activeCollObj ? 1 : 0);
      triggerLbl.textContent = `FILTERS (${cnt})`;
      trigger.classList.add('has-active');
    }

    // Active removable chips below toolbar
    if (activeSubcats.size > 0 || activeCollObj) {
      chipsWrap.hidden = false;
      const collChip = activeCollObj
        ? `<button type="button" class="a-chip" data-remove-coll="1" style="background:#c4b5fd">${esc(activeCollObj.name)} <span>&times;</span></button>`
        : '';
      chipsWrap.innerHTML = collChip + [...activeSubcats]
        .map((sc) => `<button type="button" class="a-chip" data-remove-mood="${esc(sc)}">${esc(sc)} <span>&times;</span></button>`)
        .join('') + `<button type="button" class="a-chip-clear" id="chips-clear-all">CLEAR ALL</button>`;
    } else {
      chipsWrap.hidden = true;
      chipsWrap.innerHTML = '';
    }

    // Grouped options inside popover
    const q = mpSearchQuery.trim().toLowerCase();
    const groups = activeCat === 'all' || activeCat === 'watched'
      ? [
          { key: 'movie', title: 'MOVIES' },
          { key: 'tv', title: 'TV SHOWS' },
          { key: 'anime', title: 'ANIME' },
          { key: 'game', title: 'VIDEO GAMES' },
        ]
      : [{ key: activeCat, title: catLabel(activeCat) }];

    let html = '';
    let shownCount = 0;
    // Custom Collections group inside popover
    const colls = state.collections || [];
    if (colls.length || !q) {
      const filtColls = colls.filter((c) => !q || c.name.toLowerCase().includes(q));
      html += `<div class="mp-group">
        <div class="mp-group-title">MY COLLECTIONS</div>
        <div class="mp-grid">
          ${filtColls.map((c) => {
            const sel = activeCollectionId === c.id;
            return `<div style="display:flex;align-items:center;gap:0.2rem">
              <button type="button" class="mp-option ${sel ? 'selected' : ''}" data-mp-coll="${esc(c.id)}" style="flex:1">
                <span class="mp-opt-name">${sel ? '✓ ' : '▤ '}${esc(c.name)}</span>
                <span class="mp-opt-cnt">${(c.ids || []).length}</span>
              </button>
              <button type="button" class="mp-coll-del" data-del-coll="${esc(c.id)}" title="Delete collection">&times;</button>
            </div>`;
          }).join('')}
          <button type="button" class="mp-option" id="mp-new-coll" style="border-style:dashed;color:#c4b5fd">
            <span class="mp-opt-name">+ New collection...</span>
          </button>
        </div>
      </div>`;
    }
    for (const grp of groups) {
      const grpItems = pool.filter((it) => it.category === grp.key);
      const freq = {};
      for (const it of grpItems) {
        const sc = it.subcategory || 'Uncategorized';
        freq[sc] = (freq[sc] || 0) + 1;
      }
      const opts = Object.entries(freq)
        .filter(([name]) => !q || name.toLowerCase().includes(q))
        .sort((a, b) => b[1] - a[1]);
      if (!opts.length) continue;
      shownCount += opts.length;
      html += `<div class="mp-group">
        <div class="mp-group-title">${grp.title}</div>
        <div class="mp-grid">
          ${opts.map(([name, cnt]) => {
            const sel = activeSubcats.has(name);
            return `<button type="button" class="mp-option ${sel ? 'selected' : ''}" data-mp-val="${esc(name)}">
              <span class="mp-opt-name">${sel ? '✓ ' : ''}${esc(name)}</span>
              <span class="mp-opt-cnt">${cnt}</span>
            </button>`;
          }).join('')}
        </div>
      </div>`;
    }
    body.innerHTML = html || `<div class="mp-status" style="padding:1rem;text-align:center">No genres or moods match "${esc(q)}"</div>`;
    el('mp-status').textContent = activeSubcats.size
      ? `${activeSubcats.size} selected · click again to remove`
      : `${shownCount} options · multi-select supported`;

    // Populate Edit Mode "Move Mood" select only when category scope changes
    const subcatKey = activeCat !== 'all' && activeCat !== 'watched' ? activeCat : 'all';
    if (lastDockSubcatKey !== subcatKey) {
      lastDockSubcatKey = subcatKey;
      const allSubs = subcatKey !== 'all'
        ? (SUBCATEGORIES[subcatKey] || [])
        : [...new Set(Object.values(SUBCATEGORIES).flat())];
      dockMove.innerHTML = `<option value="">MOVE MOOD...</option>` +
        allSubs.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
    }
  }

  function renderWatchedDashboard(stats) {
    const dash = el('watched-dashboard');
    if (activeCat !== 'watched') {
      dash.hidden = true;
      return;
    }
    dash.hidden = false;
    const { counts, doneByCat } = stats;
    const cats = [
      { key: 'movie', lbl: 'MOVIES' },
      { key: 'tv', lbl: 'TV SHOWS' },
      { key: 'anime', lbl: 'ANIME' },
      { key: 'game', lbl: 'VIDEO GAMES' },
    ];
    dash.innerHTML = cats.map((c) => {
      const total = counts[c.key] || 0;
      const done = doneByCat[c.key] || 0;
      const pct = total ? Math.round((done / total) * 100) : 0;
      return `<div class="w-dash-card">
                <div class="w-dash-top"><span>${c.lbl}</span><span>${pct}%</span></div>
                <div class="w-dash-num">${done} / ${total}</div>
                <div class="w-dash-bar"><div style="width:${pct}%"></div></div>
              </div>`;
    }).join('');
  }

  function statusPillHtml(it) {
    if (isWatched(it.id)) return `<span class="watched-pill">${doneVerb(it.category, 'past')}</span>`;
    if (isWatching(it.id)) {
      const pr = state.progress?.[it.id];
      const epTxt = (it.category === 'tv' || it.category === 'anime') && pr ? ` S${pr.season || 1}E${pr.episode || 1}` : '';
      return `<span class="watching-pill">${doneVerb(it.category, 'ing')}${epTxt}</span>`;
    }
    return '';
  }

  function itemClasses(it) {
    const cls = ['media-item'];
    if (isWatched(it.id)) cls.push('is-watched');
    else if (isWatching(it.id)) cls.push('is-watching');
    if (selectedIds.has(it.id)) cls.push('is-selected');
    return cls.join(' ');
  }

  function renderGridItem(it) {
    const amb = it.poster ? `background-image:url('${esc(it.poster)}')` : '';
    const check = selectedIds.has(it.id) ? '✓' : '';
    const w = isWatched(it.id);
    const vPast = doneVerb(it.category, 'past').toLowerCase();
    return `<article class="${itemClasses(it)}" data-id="${esc(it.id)}">
      <div class="ambient-bg" style="${amb}"></div>
      <div class="select-check" aria-hidden="true">${check}</div>
      <button class="quick-watch-btn" data-watch="${esc(it.id)}" title="${w ? `Mark un${vPast}` : `Mark ${vPast}`}">${w ? '✓' : '○'}</button>
      <div class="grid-poster-box">${posterHtml(it)}</div>
      <div class="grid-body">
        <div class="grid-title" title="${esc(it.title)}">${esc(it.title)}</div>
        <div class="grid-sub">
          <span>${esc(it.year || '—')} · ${catLabel(it.category)}</span>
        </div>
        <div class="rating-row">${renderRatingBadges(it)}</div>
        <div class="grid-mood-row">
          <span class="meta-pill">${esc(it.mood || it.subcategory || 'Curated')}</span>
          ${franchiseBadge(it)}
          ${statusPillHtml(it)}
        </div>
      </div>
    </article>`;
  }

  function renderCardItem(it) {
    const amb = it.poster ? `background-image:url('${esc(it.poster)}')` : '';
    const check = selectedIds.has(it.id) ? '✓' : '';
    const w = isWatched(it.id);
    const vPast = doneVerb(it.category, 'past').toLowerCase();
    return `<article class="${itemClasses(it)}" data-id="${esc(it.id)}">
      <div class="ambient-bg" style="${amb}"></div>
      <div class="select-check" aria-hidden="true">${check}</div>
      <button class="quick-watch-btn" data-watch="${esc(it.id)}" title="${w ? `Mark un${vPast}` : `Mark ${vPast}`}">${w ? '✓' : '○'}</button>
      <div class="card-inner">
        <div class="card-cover">${posterHtml(it)}</div>
        <div class="card-content">
          <div class="card-title-row">
            <div class="card-title" title="${esc(it.title)}">${esc(it.title)}</div>
            <div class="card-year">${esc(it.year || '')}</div>
          </div>
          <div class="rating-row">${renderRatingBadges(it)}</div>
          <div class="card-tags">
            <span class="meta-pill">${esc(it.mood || it.subcategory || catLabel(it.category))}</span>
            ${it.franchise ? franchiseBadge(it) : `<span class="meta-pill">${esc(catLabel(it.category))}</span>`}
            ${statusPillHtml(it)}
          </div>
        </div>
      </div>
    </article>`;
  }

  function renderEditorialItem(it) {
    const amb = it.poster ? `background-image:url('${esc(it.poster)}')` : '';
    const check = selectedIds.has(it.id) ? '✓' : '';
    const w = isWatched(it.id);
    const vPast = doneVerb(it.category, 'past').toLowerCase();
    const sum = it.summary || 'No spoiler-free summary available yet — click to add one.';
    const metaParts = [it.year || null, it.runtime || null, (it.director || []).slice(0, 2).join(', ') || null].filter(Boolean);
    return `<article class="${itemClasses(it)}" data-id="${esc(it.id)}">
      <div class="ambient-bg" style="${amb}"></div>
      <div class="select-check" aria-hidden="true">${check}</div>
      <button class="quick-watch-btn" data-watch="${esc(it.id)}" title="${w ? `Mark un${vPast}` : `Mark ${vPast}`}">${w ? '✓' : '○'}</button>
      <div class="ed-poster">${posterHtml(it)}</div>
      <div class="ed-body">
        <div class="ed-title">${esc(it.title)}</div>
        <div class="ed-meta">${esc(metaParts.join(' · ') || catLabel(it.category))}</div>
        <div class="rating-row">${renderRatingBadges(it)}</div>
        <p class="ed-summary">${esc(sum)}</p>
        <div class="ed-footer">
          <span class="meta-pill">${esc(it.subcategory || catLabel(it.category))}</span>
          ${franchiseBadge(it)}
          ${statusPillHtml(it)}
        </div>
      </div>
    </article>`;
  }

  function renderListItem(it) {
    const amb = it.poster ? `background-image:url('${esc(it.poster)}')` : '';
    const check = selectedIds.has(it.id) ? '✓' : '';
    const w = isWatched(it.id);
    return `<article class="${itemClasses(it)}" data-id="${esc(it.id)}">
      <div class="ambient-bg" style="${amb}"></div>
      <div class="select-check" aria-hidden="true">${check}</div>
      <div class="list-thumb">${posterHtml(it)}</div>
      <div class="list-title-cell">
        <div class="list-title">${esc(it.title)}</div>
        <div class="list-sub">${esc(it.year || '—')} · ${catLabel(it.category)}</div>
      </div>
      <div class="list-mood"><span class="meta-pill">${esc(it.mood || it.subcategory || '—')}</span></div>
      <div class="list-ratings rating-row">${renderRatingBadges(it)}</div>
      <div class="list-summary" title="${esc(it.summary || '')}">${esc(it.summary || '—')}</div>
      <div class="list-status">
        <button class="list-watch-toggle ${w ? 'on' : ''}" data-watch="${esc(it.id)}">${w ? doneVerb(it.category, 'past') : (it.category === 'game' ? 'PLAY' : 'WATCH')}</button>
      </div>
    </article>`;
  }

  function getViewRenderer() {
    return {
      grid: renderGridItem,
      cards: renderCardItem,
      editorial: renderEditorialItem,
      list: renderListItem,
    }[viewMode] || renderGridItem;
  }

  function appendNextBatch() {
    if (renderedCount >= currentFilteredList.length) {
      el('load-more-sentinel').hidden = true;
      return;
    }
    const container = el('media-container');
    const slice = currentFilteredList.slice(renderedCount, renderedCount + BATCH_SIZE);
    container.insertAdjacentHTML('beforeend', slice.map(getViewRenderer()).join(''));
    renderedCount += slice.length;
    el('load-more-sentinel').hidden = renderedCount >= currentFilteredList.length;
  }

  function ensureLoadMoreObserver() {
    if (loadMoreObserver || !('IntersectionObserver' in window)) return;
    loadMoreObserver = new IntersectionObserver((entries) => {
      if (entries.some((en) => en.isIntersecting)) {
        appendNextBatch();
      }
    }, { rootMargin: '900px 0px' });
    loadMoreObserver.observe(el('load-more-sentinel'));
  }

  function render(opts = {}) {
    const all = getAllItems();
    let stats = null;
    if (!opts.skipCounts) {
      stats = updateCounts(all);
      renderWatchedDashboard(stats);
    }
    if (!opts.skipMood) {
      renderMoodPicker(all);
    }

    const list = getFilteredItems(all);
    currentFilteredList = list;
    visibleIds = list.map((x) => x.id);

    const labelMap = {
      all: 'ALL ENTRIES',
      movie: 'MOVIES & SHORT FILMS',
      tv: 'TV SHOWS & SERIES',
      anime: 'ANIME ARCHIVE',
      game: 'VIDEO GAMES',
      watched: 'WATCHED ARCHIVE',
    };
    const sub = activeSubcats.size ? ` // ${[...activeSubcats].join(' + ').toUpperCase()}` : '';
    el('section-label').textContent = `${labelMap[activeCat] || 'ARCHIVE'}${sub} — ${list.length} SHOWN`;

    const container = el('media-container');
    container.className = `media-${viewMode}${editMode ? ' is-editing' : ''}`;
    renderedCount = 0;

    if (list.length === 0) {
      container.innerHTML = '';
      el('load-more-sentinel').hidden = true;
      el('empty-state').hidden = false;
      el('empty-sub').textContent = activeCat === 'watched'
        ? "You haven't marked any entries as watched yet. Click any card or use Edit Mode to mark what you've seen!"
        : 'Try clearing your search or switching sub-category filters.';
    } else {
      el('empty-state').hidden = true;
      const useChunking = 'IntersectionObserver' in window && list.length > BATCH_SIZE;
      const initial = useChunking ? list.slice(0, BATCH_SIZE) : list;
      container.innerHTML = initial.map(getViewRenderer()).join('');
      renderedCount = initial.length;
      el('load-more-sentinel').hidden = renderedCount >= list.length;
      if (useChunking) ensureLoadMoreObserver();
    }

    updateEditDock();
    updateExportReminder();
  }

  function syncEditSelectionDOM(changedIds = null) {
    const container = el('media-container');
    if (changedIds) {
      for (const id of changedIds) {
        const card = container.querySelector(`.media-item[data-id="${CSS.escape(id)}"]`);
        if (!card) continue;
        const sel = selectedIds.has(id);
        card.classList.toggle('is-selected', sel);
        const chk = card.querySelector('.select-check');
        if (chk) chk.textContent = sel ? '✓' : '';
      }
    } else {
      container.querySelectorAll('.media-item').forEach((card) => {
        const sel = selectedIds.has(card.dataset.id);
        card.classList.toggle('is-selected', sel);
        const chk = card.querySelector('.select-check');
        if (chk) chk.textContent = sel ? '✓' : '';
      });
    }
    updateEditDock();
    updateExportReminder();
  }

  function updateEditDock() {
    const dock = el('edit-dock');
    const win = el('hypr-window');
    const banner = el('edit-mode-banner');
    const btn = el('btn-edit-mode');
    win.classList.toggle('edit-mode-active', editMode);
    banner.hidden = !editMode;
    btn.classList.toggle('active', editMode);
    btn.setAttribute('aria-pressed', String(editMode));
    el('edit-mode-label').textContent = editMode ? `EDITING (${selectedIds.size})` : 'EDIT MODE';
    dock.classList.toggle('open', editMode);
    dock.setAttribute('aria-hidden', String(!editMode));
    el('dock-selected-count').textContent = `${selectedIds.size} SELECTED`;
    el('dock-mark-watched').textContent = activeCat === 'game' ? '✓ MARK PLAYED' : '✓ MARK WATCHED';
    el('dock-mark-unwatched').textContent = activeCat === 'game' ? '○ UNPLAYED' : '○ UNWATCHED';
  }

  // --- Toast + Undo ---
  function showToast(msg, onUndo = null) {
    clearTimeout(toastTimer);
    el('toast-msg').textContent = msg;
    const undoBtn = el('toast-undo');
    if (onUndo) {
      undoStack = onUndo;
      undoBtn.hidden = false;
    } else {
      undoStack = null;
      undoBtn.hidden = true;
    }
    el('toast').hidden = false;
    toastTimer = setTimeout(() => {
      el('toast').hidden = true;
    }, 4500);
  }

  el('toast-undo').addEventListener('click', () => {
    if (undoStack) {
      undoStack();
      undoStack = null;
      el('toast').hidden = true;
      invalidateCache();
      saveState();
      render();
    }
  });

  // --- Toggle Watch Single (records watchedAt timestamp going forward + in-place update!) ---
  function toggleWatch(id) {
    const nowWatched = !state.watched[id];
    if (nowWatched) {
      state.watched[id] = true;
      state.watchedAt[id] = Date.now();
      delete state.watching[id];
    } else {
      delete state.watched[id];
      delete state.watchedAt[id];
    }
    saveState();

    if (activeCat === 'watched' || statusFilter !== 'all') {
      render();
      return;
    }

    const all = getAllItems();
    const item = all.find((x) => x.id === id);
    const vPast = item ? doneVerb(item.category, 'past') : 'WATCHED';
    const stats = updateCounts(all);
    renderWatchedDashboard(stats);
    const card = el('media-container').querySelector(`.media-item[data-id="${CSS.escape(id)}"]`);
    if (card) {
      card.classList.toggle('is-watched', nowWatched);
      card.classList.remove('is-watching');
      const qBtn = card.querySelector('.quick-watch-btn');
      if (qBtn) {
        qBtn.textContent = nowWatched ? '✓' : '○';
        qBtn.title = nowWatched ? `Mark un${vPast.toLowerCase()}` : `Mark ${vPast.toLowerCase()}`;
      }
      const listBtn = card.querySelector('.list-watch-toggle');
      if (listBtn) {
        listBtn.classList.toggle('on', nowWatched);
        listBtn.textContent = nowWatched ? vPast : (item?.category === 'game' ? 'PLAY' : 'WATCH');
      }
      const row = card.querySelector('.grid-mood-row, .card-tags, .ed-footer');
      if (row) {
        row.querySelector('.watching-pill')?.remove();
        const pill = row.querySelector('.watched-pill');
        if (nowWatched && !pill) row.insertAdjacentHTML('beforeend', `<span class="watched-pill">${vPast}</span>`);
        else if (!nowWatched && pill) pill.remove();
      }
    }
  }

  // --- Detail Modal ---
  function openDetail(id) {
    const allItems = getAllItems();
    const item = allItems.find((x) => x.id === id);
    if (!item) return;

    const frMembers = getFranchiseMembers(item, allItems);
    const frWatchedCount = frMembers.filter((m) => isWatched(m.id)).length;
    const franchiseHtml = frMembers.length >= 2 ? `
      <div class="dm-franchise">
        <div class="dm-fr-header">
          <span class="dm-fr-title">FRANCHISE // ${esc(item.franchise.toUpperCase())}</span>
          <span class="dm-fr-progress">${frWatchedCount} / ${frMembers.length} WATCHED</span>
        </div>
        <div class="fr-strip">
          ${frMembers.map((m, idx) => {
            const cur = m.id === item.id;
            const mw = isWatched(m.id);
            return `<button type="button" class="fr-card ${cur ? 'is-current' : ''} ${mw ? 'is-watched' : ''}" data-fr-id="${esc(m.id)}" title="Open ${esc(m.title)}">
              <div class="fr-thumb">
                ${posterHtml(m, false)}
                <span class="fr-order">${String(idx + 1).padStart(2, '0')}</span>
                ${mw ? '<span class="fr-watch-dot">✓</span>' : ''}
              </div>
              <div class="fr-meta">
                <span class="fr-role">${cur ? '● CURRENT' : esc(m.franchiseRole || catLabel(m.category))}</span>
                <span class="fr-name">${esc(m.title)}</span>
                <span class="fr-year">${esc(m.year || 'TBA')}${m.category !== item.category ? ' · ' + catLabel(m.category) : ''}</span>
              </div>
            </button>`;
          }).join('')}
        </div>
      </div>
    ` : '';

    const amb = el('dm-ambient');
    amb.style.backgroundImage = item.poster || item.background ? `url('${item.background || item.poster}')` : 'none';

    const ratings = getRatings(item);
    const w = isWatched(item.id);
    const ing = isWatching(item.id);
    const vPast = doneVerb(item.category, 'past');
    const vIng = doneVerb(item.category, 'ing');
    const wDate = state.watchedAt?.[item.id] ? fmtDate(state.watchedAt[item.id]) : '';
    const ep = state.progress?.[item.id] || { season: 1, episode: 1 };
    const isEpisodic = item.category === 'tv' || item.category === 'anime';
    const colls = state.collections || [];
    const pr = state.personalRating[item.id] || 0;
    const userNote = state.notes[item.id] || '';

    const metaBits = [
      catLabel(item.category),
      item.year || null,
      item.runtime || null,
      item.country || null,
      item.status || null,
      item.network || null,
    ].filter(Boolean);

    const ratingsHtml = ratings.map((r) => `
      <a class="dm-rating-card" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">
        <span class="dm-rating-src">${esc(r.fullLabel || r.label)} ↗</span>
        <span class="dm-rating-val ${r.cls}">${r.val != null ? esc(r.val) : '—'}${r.val != null && r.max ? `<small style="font-size:0.78rem;opacity:0.6">${r.max}</small>` : ''}</span>
        <span class="dm-rating-sub">${r.val != null ? 'Open on ' + esc(r.fullLabel || r.label) : 'Search on ' + esc(r.fullLabel || r.label)}</span>
      </a>
    `).join('');

    const details = [
      { lbl: item.category === 'game' ? 'DEVELOPER / STUDIO' : (item.category === 'anime' ? 'STUDIO' : 'DIRECTOR / CREATOR'), val: (item.director || []).join(', ') },
      { lbl: 'CAST / STARS', val: (item.cast || []).join(', ') },
      { lbl: 'GENRES', val: (item.genres || []).join(', ') },
      { lbl: 'SUB-CATEGORY / MOOD', val: item.subcategory || '' },
      { lbl: 'AWARDS / HONORS', val: item.awards || '' },
    ].filter((d) => d.val);

    el('dm-body').innerHTML = `
      <div class="dm-hero">
        <div class="dm-poster">${posterHtml(item, false)}</div>
        <div class="dm-info">
          <div style="display:flex;gap:0.4rem;flex-wrap:wrap;align-items:center">
            <span class="meta-pill">${esc(item.subcategory || catLabel(item.category))}</span>
            ${w ? `<span class="watched-pill">${vPast}</span>` : (ing ? `<span class="watching-pill">${vIng}${isEpisodic ? ` S${ep.season}E${ep.episode}` : ''}</span>` : '')}
            ${w && wDate ? `<span class="dm-watched-date">on ${esc(wDate)}</span>` : ''}
            ${item.kind && item.kind !== 'movie' && item.kind !== 'tv show' ? `<span class="meta-pill">${esc(item.kind.toUpperCase())}</span>` : ''}
          </div>
          <h2 class="dm-title" id="dm-title">${esc(item.title)}</h2>
          <div class="dm-meta-line">${metaBits.map((b) => `<span>${esc(b)}</span>`).join('<span>·</span>')}</div>
          <div class="dm-ratings-grid">${ratingsHtml}</div>
          <p class="dm-summary">${esc(item.summary || 'No spoiler-free summary available yet. Click EDIT to add one.')}</p>
        </div>
      </div>

      ${franchiseHtml}

      ${details.length ? `<div class="dm-details-grid">${details.map((d) => `<div><div class="dm-detail-lbl">${esc(d.lbl)}</div><div class="dm-detail-val">${esc(d.val)}</div></div>`).join('')}</div>` : ''}

      ${isEpisodic ? `<div class="dm-progress-row">
        <span class="dm-prog-lbl">EPISODE PROGRESS</span>
        <div class="ep-stepper">
          <button type="button" data-ep="s-">-</button>
          <span>S${ep.season}</span>
          <button type="button" data-ep="s+">+</button>
        </div>
        <div class="ep-stepper">
          <button type="button" data-ep="e-">-</button>
          <span>E${ep.episode}</span>
          <button type="button" data-ep="e+">+</button>
        </div>
      </div>` : ''}

      <div class="dm-collections">
        <span class="dm-detail-lbl" style="margin:0 0.25rem 0 0">LISTS:</span>
        ${colls.map((c) => {
          const inC = (c.ids || []).includes(item.id);
          return `<button type="button" class="dm-coll-chip ${inC ? 'on' : ''}" data-toggle-coll="${esc(c.id)}">${inC ? '✓ ' : ''}${esc(c.name)}</button>`;
        }).join('')}
        <button type="button" class="dm-coll-chip dm-coll-add" id="dm-new-coll">+ NEW LIST</button>
      </div>

      <div class="dm-personal">
        <div class="dm-detail-lbl">YOUR RATING &amp; NOTES</div>
        <div class="star-row" id="dm-stars">
          ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star-btn ${n <= pr ? 'on' : ''}" data-star="${n}" aria-label="${n} stars">★</button>`).join('')}
          ${pr ? `<button type="button" class="tb-btn" id="dm-star-clear" style="margin-left:0.5rem">CLEAR</button>` : ''}
        </div>
        <textarea id="dm-note" class="form-input form-textarea" rows="2" placeholder="Personal note, favorite scene, who recommended it...">${esc(userNote)}</textarea>
      </div>

      <div class="dm-actions">
        <button class="dm-watch-btn ${w ? 'on' : ''}" id="dm-toggle-watch">${w ? `✓ MARKED AS ${vPast}` : `○ MARK AS ${vPast}`}</button>
        <button class="dm-watching-btn ${ing ? 'on' : ''}" id="dm-toggle-watching">${ing ? `● ${vIng}` : `◐ ${vIng}`}</button>
        <button class="tb-btn" id="dm-edit-btn">EDIT DETAILS</button>
        <button class="tb-btn tb-btn-danger" id="dm-remove-btn" style="margin-left:auto">REMOVE FROM LIST</button>
      </div>
    `;

    el('detail-modal').hidden = false;

    el('dm-body').querySelectorAll('[data-fr-id]').forEach((btn) => {
      btn.onclick = () => {
        if (btn.dataset.frId !== item.id) {
          openDetail(btn.dataset.frId);
          el('detail-modal').querySelector('.modal-card').scrollTop = 0;
        }
      };
    });

    el('dm-toggle-watch').onclick = () => {
      toggleWatch(item.id);
      openDetail(item.id);
    };
    el('dm-toggle-watching').onclick = () => {
      if (isWatching(item.id)) {
        delete state.watching[item.id];
      } else {
        state.watching[item.id] = true;
        delete state.watched[item.id];
        delete state.watchedAt[item.id];
      }
      saveState();
      render();
      openDetail(item.id);
    };
    el('dm-body').querySelectorAll('[data-ep]').forEach((btn) => {
      btn.onclick = () => {
        const cur = state.progress[item.id] || { season: 1, episode: 1 };
        const act = btn.dataset.ep;
        if (act === 's+') cur.season = (cur.season || 1) + 1;
        if (act === 's-') cur.season = Math.max(1, (cur.season || 1) - 1);
        if (act === 'e+') cur.episode = (cur.episode || 1) + 1;
        if (act === 'e-') cur.episode = Math.max(1, (cur.episode || 1) - 1);
        state.progress[item.id] = cur;
        if (!state.watched[item.id]) state.watching[item.id] = true;
        saveState();
        render();
        openDetail(item.id);
      };
    });
    el('dm-body').querySelectorAll('[data-toggle-coll]').forEach((btn) => {
      btn.onclick = () => {
        const c = (state.collections || []).find((x) => x.id === btn.dataset.toggleColl);
        if (!c) return;
        c.ids = c.ids || [];
        const idx = c.ids.indexOf(item.id);
        if (idx >= 0) c.ids.splice(idx, 1);
        else c.ids.push(item.id);
        saveState();
        render({ skipCounts: true });
        openDetail(item.id);
      };
    });
    el('dm-new-coll').onclick = () => {
      const name = prompt('New collection / playlist name (e.g. Rainy Night Thrillers):')?.trim();
      if (!name) return;
      state.collections = state.collections || [];
      state.collections.push({ id: `coll-${Date.now()}`, name, ids: [item.id] });
      saveState();
      render({ skipCounts: true });
      openDetail(item.id);
      showToast(`Added to "${name}"`);
    };
    el('dm-stars').querySelectorAll('[data-star]').forEach((b) => {
      b.onclick = () => {
        state.personalRating[item.id] = Number(b.dataset.star);
        saveState();
        openDetail(item.id);
      };
    });
    const clr = el('dm-star-clear');
    if (clr) {
      clr.onclick = () => {
        delete state.personalRating[item.id];
        saveState();
        openDetail(item.id);
      };
    }
    el('dm-note').addEventListener('change', (e) => {
      const val = e.target.value.trim();
      if (val) state.notes[item.id] = val;
      else delete state.notes[item.id];
      cachedSearchHay.delete(item.id);
      saveState();
    });
    el('dm-edit-btn').onclick = () => {
      el('detail-modal').hidden = true;
      openFormModal(item);
    };
    el('dm-remove-btn').onclick = () => {
      state.removed[item.id] = true;
      el('detail-modal').hidden = true;
      invalidateCache();
      saveState();
      render();
      showToast(`Removed "${item.title}"`, () => {
        delete state.removed[item.id];
      });
    };
  }

  // --- Add / Edit Form Modal ---
  function syncFormCategoryUI(cat, chosenSub = '') {
    const subSel = el('fm-subcat');
    const subs = SUBCATEGORIES[cat] || SUBCATEGORIES.movie;
    subSel.innerHTML = subs.map((s) => `<option value="${esc(s)}" ${s === chosenSub ? 'selected' : ''}>${esc(s)}</option>`).join('');
    if (cat === 'movie') {
      el('fm-r1-label').textContent = 'IMDB /10';
      el('fm-r2-label').textContent = 'LETTERBOXD /5';
    } else if (cat === 'tv') {
      el('fm-r1-label').textContent = 'IMDB /10';
      el('fm-r2-label').textContent = 'TVMAZE /10';
    } else if (cat === 'anime') {
      el('fm-r1-label').textContent = 'IMDB /10';
      el('fm-r2-label').textContent = 'ANILIST /5';
    } else {
      el('fm-r1-label').textContent = 'METACRITIC /100';
      el('fm-r2-label').textContent = 'STEAM %';
    }
  }

  function clearLookupUI() {
    lastLookupResults = [];
    const wrap = el('fm-lookup-results');
    if (wrap) {
      wrap.hidden = true;
      wrap.innerHTML = '';
    }
  }

  function openFormModal(item = null) {
    const isEdit = !!item;
    el('fm-heading').textContent = isEdit ? `EDIT ENTRY // ${item.title.toUpperCase()}` : 'ADD ENTRY // NEW RECORD';
    el('fm-id').value = isEdit ? item.id : '';
    el('fm-imdb-id').value = isEdit ? (item.imdbId || '') : '';
    el('fm-background').value = isEdit ? (item.background || '') : '';
    el('fm-country').value = isEdit ? (item.country || '') : '';
    const cat = isEdit ? item.category : (activeCat !== 'all' && activeCat !== 'watched' ? activeCat : 'movie');
    el('fm-category').value = cat;
    el('fm-category').disabled = isEdit;
    syncFormCategoryUI(cat, isEdit ? item.subcategory : '');
    el('fm-title').value = isEdit ? item.title : '';
    el('fm-year').value = isEdit ? (item.year || '') : '';
    el('fm-r1').value = isEdit && item.imdbRating != null ? item.imdbRating : '';
    el('fm-r2').value = isEdit
      ? (cat === 'movie' ? (item.letterboxdRating ?? '') : cat === 'game' ? (item.steamPct ?? '') : (item.secondaryRating ?? ''))
      : '';
    el('fm-runtime').value = isEdit ? (item.runtime || '') : '';
    el('fm-creator').value = isEdit ? (item.director || []).join(', ') : '';
    el('fm-genres').value = isEdit ? (item.genres || []).join(', ') : '';
    el('fm-poster').value = isEdit ? (item.poster || '') : '';
    el('fm-summary').value = isEdit ? (item.summary || '') : '';
    el('fm-cast').value = isEdit ? (item.cast || []).join(', ') : '';
    el('fm-watched').checked = isEdit ? isWatched(item.id) : false;
    el('fm-lookup-status').textContent = isEdit ? '' : 'Type a title or paste an IMDb URL/ID (e.g. tt34207924) and hit AUTO-FETCH.';
    clearLookupUI();
    el('form-modal').hidden = false;
    el('fm-title').focus();
  }

  el('fm-category').addEventListener('change', (e) => syncFormCategoryUI(e.target.value));

  function applyCinemetaMeta(mj, cat, fallbackTitle = '') {
    if (!el('fm-category').disabled && el('fm-category').value !== cat) {
      el('fm-category').value = cat;
      syncFormCategoryUI(cat);
    }
    el('fm-imdb-id').value = mj.imdb_id || mj.id || '';
    el('fm-background').value = mj.background || '';
    el('fm-country').value = mj.country || '';
    el('fm-title').value = mj.name || fallbackTitle;
    el('fm-year').value = String(mj.year || mj.releaseInfo || '').slice(0, 4);
    el('fm-r1').value = mj.imdbRating || '';
    el('fm-runtime').value = mj.runtime || '';
    el('fm-genres').value = (mj.genres || mj.genre || []).join(', ');
    el('fm-creator').value = (mj.director || mj.writer || []).join(', ');
    el('fm-cast').value = (mj.cast || []).slice(0, 6).join(', ');
    el('fm-poster').value = (mj.poster || '').replace('/small/', '/medium/');
    el('fm-summary').value = mj.description || '';
  }

  function applyAnilistMeta(m, fallbackTitle = '') {
    el('fm-title').value = m.title?.english || m.title?.romaji || fallbackTitle;
    el('fm-year').value = m.seasonYear || '';
    el('fm-r2').value = m.averageScore ? (m.averageScore / 20).toFixed(1) : '';
    el('fm-runtime').value = m.episodes ? `${m.episodes} eps` : '';
    el('fm-genres').value = (m.genres || []).join(', ');
    el('fm-creator').value = (m.studios?.nodes || []).map((n) => n.name).join(', ');
    el('fm-poster').value = m.coverImage?.extraLarge || m.coverImage?.large || '';
    el('fm-summary').value = (m.description || '').replace(/<[^>]+>/g, '').trim();
  }

  function applyTvmazeMeta(s, fallbackTitle = '') {
    if (!el('fm-category').disabled && el('fm-category').value !== 'tv') {
      el('fm-category').value = 'tv';
      syncFormCategoryUI('tv');
    }
    el('fm-imdb-id').value = s.externals?.imdb || '';
    el('fm-title').value = s.name || fallbackTitle;
    el('fm-year').value = (s.premiered || '').slice(0, 4);
    el('fm-r2').value = s.rating?.average || '';
    el('fm-runtime').value = s.averageRuntime ? `${s.averageRuntime} min/ep` : '';
    el('fm-genres').value = (s.genres || []).join(', ');
    el('fm-poster').value = s.image?.original || s.image?.medium || '';
    el('fm-summary').value = (s.summary || '').replace(/<[^>]+>/g, '').trim();
  }

  function renderLookupResults(results, activeIndex = 0) {
    lastLookupResults = results;
    const wrap = el('fm-lookup-results');
    if (results.length <= 1) {
      wrap.hidden = true;
      wrap.innerHTML = '';
      return;
    }
    wrap.hidden = false;
    wrap.innerHTML = results.map((r, idx) => {
      const thumb = r.poster
        ? `<img src="${esc(r.poster)}" alt="" loading="lazy" decoding="async">`
        : `<div class="lookup-opt-ph">N/A</div>`;
      const meta = [r.year || '—', r.badge || r.cat.toUpperCase(), r.rating ? `★ ${r.rating}` : null].filter(Boolean).join(' · ');
      return `<button type="button" class="lookup-opt ${idx === activeIndex ? 'active' : ''}" data-lookup-idx="${idx}">
        ${thumb}
        <span class="lookup-opt-info">
          <span class="lookup-opt-title">${esc(r.title)}</span>
          <span class="lookup-opt-meta">${esc(meta)}</span>
        </span>
      </button>`;
    }).join('');
  }

  async function selectLookupResult(idx) {
    const pick = lastLookupResults[idx];
    if (!pick) return;
    const status = el('fm-lookup-status');
    el('fm-lookup-results').querySelectorAll('.lookup-opt').forEach((b, i) => b.classList.toggle('active', i === idx));
    status.textContent = `Loading "${pick.title}"...`;
    try {
      if (pick.source === 'cinemeta') {
        const cKind = pick.cat === 'tv' ? 'series' : 'movie';
        const mr = await fetch(`https://v3-cinemeta.strem.io/meta/${cKind}/${pick.id}.json`);
        const mj = (await mr.json()).meta || {};
        applyCinemetaMeta(mj, pick.cat, pick.title);
        if (pick.cat === 'tv') {
          try {
            const tr = await fetch(`https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(pick.id)}`);
            if (tr.ok) {
              const tj = await tr.json();
              if (tj?.rating?.average) el('fm-r2').value = tj.rating.average;
            }
          } catch {}
        }
        status.textContent = `Loaded "${mj.name || pick.title}" from Cinemeta${pick.cat === 'tv' ? ' + TVmaze' : ''}!`;
      } else if (pick.source === 'anilist') {
        applyAnilistMeta(pick.raw, pick.title);
        status.textContent = `Loaded "${pick.title}" from AniList!`;
      } else if (pick.source === 'tvmaze') {
        applyTvmazeMeta(pick.raw, pick.title);
        status.textContent = `Loaded "${pick.title}" from TVmaze!`;
      }
    } catch (err) {
      status.textContent = `Failed to load details (${err.message}).`;
    }
  }

  el('fm-lookup-results').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-lookup-idx]');
    if (btn) selectLookupResult(Number(btn.dataset.lookupIdx));
  });

  async function runAutoFetch() {
    const rawInput = el('fm-title').value.trim();
    let cat = el('fm-category').value;
    const status = el('fm-lookup-status');
    clearLookupUI();
    if (!rawInput) {
      status.textContent = 'Enter a title or paste an IMDb URL / ID first.';
      return;
    }

    const imdbId = extractImdbId(rawInput);
    status.textContent = imdbId ? `Fetching IMDb ${imdbId}...` : 'Searching metadata...';
    try {
      // 1) Direct IMDb URL or ID lookup (works for movies & TV series regardless of selected tab!)
      if (imdbId) {
        const order = cat === 'tv' ? ['series', 'movie'] : ['movie', 'series'];
        const checks = await Promise.allSettled(
          order.map(async (cKind) => {
            const r = await fetch(`https://v3-cinemeta.strem.io/meta/${cKind}/${imdbId}.json`);
            if (!r.ok) return null;
            const j = await r.json();
            return j?.meta?.name ? { cKind, meta: j.meta } : null;
          })
        );
        const found = checks.map((c) => c.status === 'fulfilled' ? c.value : null).find(Boolean);
        if (found) {
          const targetCat = found.cKind === 'series' ? 'tv' : 'movie';
          applyCinemetaMeta(found.meta, targetCat, imdbId);
          if (targetCat === 'tv') {
            try {
              const tr = await fetch(`https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(imdbId)}`);
              if (tr.ok) {
                const tj = await tr.json();
                if (tj?.rating?.average) el('fm-r2').value = tj.rating.average;
              }
            } catch {}
          }
          status.textContent = `Loaded "${found.meta.name}" (${found.meta.year || '—'}) via IMDb ID ${imdbId}!`;
          return;
        }
        // Fallback: TVmaze IMDb lookup
        try {
          const tr = await fetch(`https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(imdbId)}`);
          if (tr.ok) {
            const tj = await tr.json();
            if (tj?.name) {
              applyTvmazeMeta(tj, imdbId);
              status.textContent = `Loaded "${tj.name}" from TVmaze via IMDb ID ${imdbId}!`;
              return;
            }
          }
        } catch {}
        throw new Error(`Could not find ${imdbId} on Cinemeta or TVmaze`);
      }

      // 2) Anime search via AniList (returns up to 6 picks)
      if (cat === 'anime') {
        const res = await fetch('https://graphql.anilist.co', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: `query($s:String){Page(perPage:6){media(search:$s,type:ANIME){title{english romaji} seasonYear averageScore episodes genres description(asHtml:false) coverImage{extraLarge large} studios(isMain:true){nodes{name}}}}}`,
            variables: { s: rawInput },
          }),
        });
        const j = await res.json();
        const list = j?.data?.Page?.media || [];
        if (!list.length) throw new Error('Not found on AniList');
        const results = list.map((m) => ({
          source: 'anilist',
          cat: 'anime',
          title: m.title?.english || m.title?.romaji || rawInput,
          year: m.seasonYear || '',
          poster: m.coverImage?.large || '',
          rating: m.averageScore ? (m.averageScore / 20).toFixed(1) : '',
          badge: m.episodes ? `${m.episodes} eps` : 'ANIME',
          raw: m,
        }));
        renderLookupResults(results, 0);
        await selectLookupResult(0);
        if (results.length > 1) status.textContent += ` (${results.length} matches — click another below if needed)`;
        return;
      }

      if (cat === 'game') {
        status.textContent = 'Browser CORS blocks direct Steam lookup — paste cover URL & ratings manually, or check Steam/Metacritic.';
        return;
      }

      // 3) Movie / TV search with parenthesized year hint (or fallback strip if no hits) + cross-category fallback + picker
      const parenYear = rawInput.match(/^(.*?)\s*\(((?:19|20)\d{2})\)$/);
      const queryTitle = parenYear && parenYear[1].trim() ? parenYear[1].trim() : rawInput;
      const yearHint = parenYear ? parenYear[2] : '';

      const primaryKind = cat === 'tv' ? 'series' : 'movie';
      const altKind = primaryKind === 'movie' ? 'series' : 'movie';
      const searchCinemeta = async (cKind, q = queryTitle) => {
        const sr = await fetch(`https://v3-cinemeta.strem.io/catalog/${cKind}/top/search=${encodeURIComponent(q)}.json`);
        if (!sr.ok) return [];
        const sj = await sr.json();
        return (sj.metas || []).slice(0, 6).map((m) => ({
          source: 'cinemeta',
          cat: cKind === 'series' ? 'tv' : 'movie',
          id: m.id,
          title: m.name || q,
          year: String(m.releaseInfo || m.year || '').slice(0, 4),
          poster: (m.poster || '').replace('/small/', '/medium/'),
          rating: m.imdbRating || '',
          badge: cKind === 'series' ? 'TV' : 'MOVIE',
        }));
      };

      let results = await searchCinemeta(primaryKind);
      let effectiveHint = yearHint;
      // If empty and input ends with an unparenthesized year (e.g. "Other 2025"), retry stripped
      if (!results.length && !yearHint) {
        const trailingYear = rawInput.match(/^(.*?)\s+((?:19|20)\d{2})$/);
        if (trailingYear && trailingYear[1].trim()) {
          results = await searchCinemeta(primaryKind, trailingYear[1].trim());
          if (results.length) effectiveHint = trailingYear[2];
        }
      }
      if (!results.length && !el('fm-category').disabled) {
        results = await searchCinemeta(altKind);
      }
      if (!results.length && primaryKind === 'series') {
        const tr = await fetch(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(queryTitle)}`);
        if (tr.ok) {
          const tj = await tr.json();
          results = (tj || []).slice(0, 6).map((x) => ({
            source: 'tvmaze',
            cat: 'tv',
            title: x.show?.name || queryTitle,
            year: (x.show?.premiered || '').slice(0, 4),
            poster: x.show?.image?.medium || '',
            rating: x.show?.rating?.average || '',
            badge: 'TV',
            raw: x.show,
          }));
        }
      }
      if (!results.length) {
        throw new Error('Not found — try pasting the IMDb URL/ID directly (e.g. tt34207924)');
      }

      if (effectiveHint) {
        results.sort((a, b) => (b.year === effectiveHint ? 1 : 0) - (a.year === effectiveHint ? 1 : 0));
      }
      renderLookupResults(results, 0);
      await selectLookupResult(0);
      if (results.length > 1) status.textContent += ` (${results.length} matches — click another below if needed)`;
    } catch (err) {
      status.textContent = `Lookup failed (${err.message}). You can fill fields manually.`;
    }
  }

  el('fm-lookup').addEventListener('click', runAutoFetch);
  el('fm-title').addEventListener('paste', () => {
    setTimeout(() => {
      if (extractImdbId(el('fm-title').value)) runAutoFetch();
    }, 0);
  });

  el('entry-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = el('fm-id').value;
    const cat = el('fm-category').value;
    const title = el('fm-title').value.trim();
    if (!title) return;

    const r1 = el('fm-r1').value !== '' ? Number(el('fm-r1').value) : null;
    const r2 = el('fm-r2').value !== '' ? Number(el('fm-r2').value) : null;
    const payload = {
      title,
      category: cat,
      year: el('fm-year').value.trim() || null,
      imdbId: el('fm-imdb-id').value.trim() || null,
      background: el('fm-background').value.trim() || '',
      country: el('fm-country').value.trim() || '',
      subcategory: el('fm-subcat').value,
      mood: el('fm-subcat').value,
      imdbRating: r1,
      letterboxdRating: cat === 'movie' ? r2 : null,
      secondaryRating: (cat === 'tv' || cat === 'anime') ? r2 : null,
      steamPct: cat === 'game' ? r2 : null,
      runtime: el('fm-runtime').value.trim(),
      director: el('fm-creator').value.split(',').map((s) => s.trim()).filter(Boolean),
      genres: el('fm-genres').value.split(',').map((s) => s.trim()).filter(Boolean),
      cast: el('fm-cast').value.split(',').map((s) => s.trim()).filter(Boolean),
      poster: el('fm-poster').value.trim(),
      summary: el('fm-summary').value.trim(),
    };

    if (id) {
      state.overrides[id] = { ...(state.overrides[id] || {}), ...payload };
      if (el('fm-watched').checked) {
        if (!state.watched[id]) state.watchedAt[id] = Date.now();
        state.watched[id] = true;
        delete state.watching[id];
      } else {
        delete state.watched[id];
        delete state.watchedAt[id];
      }
      showToast(`Updated "${title}"`);
    } else {
      const newId = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      state.custom.unshift({ id: newId, addedAt: Date.now(), ...payload });
      if (el('fm-watched').checked) {
        state.watched[newId] = true;
        state.watchedAt[newId] = Date.now();
      }
      showToast(`Added "${title}"`);
    }

    clearLookupUI();
    el('form-modal').hidden = true;
    invalidateCache();
    saveState();
    render();
  });

  // --- Event Wiring ---
  el('category-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.cat-tab');
    if (!btn) return;
    activeCat = btn.dataset.cat;
    activeSubcats.clear();
    document.querySelectorAll('.cat-tab').forEach((b) => b.classList.toggle('active', b === btn));
    render();
  });

  // Genre / Mood Popover Controls
  const closeMoodPopover = () => {
    el('mood-popover').hidden = true;
    el('mood-trigger').setAttribute('aria-expanded', 'false');
  };

  el('mood-trigger').addEventListener('click', (e) => {
    e.stopPropagation();
    const pop = el('mood-popover');
    const willOpen = pop.hidden;
    pop.hidden = !willOpen;
    el('mood-trigger').setAttribute('aria-expanded', String(willOpen));
    if (willOpen) el('mp-search').focus();
  });

  el('mp-done').addEventListener('click', closeMoodPopover);
  el('mp-clear').addEventListener('click', () => {
    activeSubcats.clear();
    activeCollectionId = null;
    mpSearchQuery = '';
    el('mp-search').value = '';
    render();
  });
  el('mp-search').addEventListener('input', (e) => {
    mpSearchQuery = e.target.value;
    clearTimeout(mpSearchDebounce);
    mpSearchDebounce = setTimeout(() => renderMoodPicker(getAllItems()), 60);
  });
  el('mp-body').addEventListener('click', (e) => {
    if (e.target.closest('#mp-new-coll')) {
      const name = prompt('New collection / playlist name:')?.trim();
      if (!name) return;
      state.collections = state.collections || [];
      const id = `coll-${Date.now()}`;
      state.collections.push({ id, name, ids: [] });
      saveState();
      renderMoodPicker(getAllItems());
      showToast(`Created "${name}"`);
      return;
    }
    const delBtn = e.target.closest('[data-del-coll]');
    if (delBtn) {
      e.stopPropagation();
      const cid = delBtn.dataset.delColl;
      state.collections = (state.collections || []).filter((c) => c.id !== cid);
      if (activeCollectionId === cid) activeCollectionId = null;
      saveState();
      render();
      return;
    }
    const cOpt = e.target.closest('[data-mp-coll]');
    if (cOpt) {
      const cid = cOpt.dataset.mpColl;
      activeCollectionId = activeCollectionId === cid ? null : cid;
      render();
      return;
    }
    const opt = e.target.closest('[data-mp-val]');
    if (!opt) return;
    const val = opt.dataset.mpVal;
    if (activeSubcats.has(val)) activeSubcats.delete(val);
    else activeSubcats.add(val);
    render();
  });
  el('active-chips').addEventListener('click', (e) => {
    if (e.target.closest('[data-remove-coll]')) {
      activeCollectionId = null;
      render();
      return;
    }
    const rm = e.target.closest('[data-remove-mood]');
    if (rm) {
      activeSubcats.delete(rm.dataset.removeMood);
      render();
      return;
    }
    if (e.target.id === 'chips-clear-all') {
      activeSubcats.clear();
      activeCollectionId = null;
      render();
    }
  });
  document.addEventListener('click', (e) => {
    if (!el('mood-popover').hidden && !el('mood-picker-anchor').contains(e.target)) {
      closeMoodPopover();
    }
  });

  el('search-input').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    el('search-clear').hidden = !searchQuery;
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => render({ skipCounts: true, skipMood: true }), 90);
  });

  el('search-clear').addEventListener('click', () => {
    clearTimeout(searchDebounce);
    searchQuery = '';
    el('search-input').value = '';
    el('search-clear').hidden = true;
    render({ skipCounts: true, skipMood: true });
  });

  el('filter-status').addEventListener('change', (e) => { statusFilter = e.target.value; render({ skipCounts: true, skipMood: true }); });
  el('sort-by').addEventListener('change', (e) => { sortBy = e.target.value; saveState(); render({ skipCounts: true, skipMood: true }); });

  document.querySelectorAll('.view-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewMode);
    btn.addEventListener('click', () => {
      viewMode = btn.dataset.view;
      document.querySelectorAll('.view-btn').forEach((b) => b.classList.toggle('active', b === btn));
      saveState();
      render({ skipCounts: true, skipMood: true });
    });
  });

  el('btn-reset-filters').addEventListener('click', () => {
    activeCat = 'all';
    activeSubcats.clear();
    activeCollectionId = null;
    mpSearchQuery = '';
    el('mp-search').value = '';
    searchQuery = '';
    statusFilter = 'all';
    el('search-input').value = '';
    el('search-clear').hidden = true;
    el('filter-status').value = 'all';
    document.querySelectorAll('.cat-tab').forEach((b) => b.classList.toggle('active', b.dataset.cat === 'all'));
    render();
  });

  // Media item click (normal open vs Edit Mode mass select vs quick watch toggle)
  el('media-container').addEventListener('click', (e) => {
    const watchBtn = e.target.closest('[data-watch]');
    if (watchBtn && !editMode) {
      e.stopPropagation();
      toggleWatch(watchBtn.dataset.watch);
      return;
    }
    const card = e.target.closest('.media-item');
    if (!card) return;
    const id = card.dataset.id;
    if (editMode) {
      const changed = [];
      if (e.shiftKey && lastClickedId && visibleIds.includes(lastClickedId)) {
        const a = visibleIds.indexOf(lastClickedId);
        const b = visibleIds.indexOf(id);
        const [lo, hi] = a < b ? [a, b] : [b, a];
        for (let i = lo; i <= hi; i++) {
          selectedIds.add(visibleIds[i]);
          changed.push(visibleIds[i]);
        }
      } else {
        if (selectedIds.has(id)) selectedIds.delete(id);
        else selectedIds.add(id);
        changed.push(id);
      }
      lastClickedId = id;
      syncEditSelectionDOM(changed);
    } else {
      openDetail(id);
    }
  });

  // Edit Mode controls
  function setEditMode(on) {
    editMode = on;
    if (!on) {
      selectedIds.clear();
      lastClickedId = null;
    }
    el('media-container').className = `media-${viewMode}${editMode ? ' is-editing' : ''}`;
    syncEditSelectionDOM();
  }

  el('btn-edit-mode').addEventListener('click', () => setEditMode(!editMode));
  el('banner-exit').addEventListener('click', () => setEditMode(false));

  const selectAllVisible = () => {
    visibleIds.forEach((id) => selectedIds.add(id));
    syncEditSelectionDOM();
  };
  const clearSelection = () => {
    selectedIds.clear();
    lastClickedId = null;
    syncEditSelectionDOM();
  };

  el('banner-select-all').addEventListener('click', selectAllVisible);
  el('dock-select-all').addEventListener('click', selectAllVisible);
  el('banner-clear').addEventListener('click', clearSelection);
  el('dock-clear').addEventListener('click', clearSelection);

  el('dock-mark-watched').addEventListener('click', () => {
    if (!selectedIds.size) return;
    const ids = [...selectedIds];
    const now = Date.now();
    const prev = {};
    ids.forEach((id) => {
      prev[id] = { w: !!state.watched[id], at: state.watchedAt[id] || null, ing: !!state.watching[id] };
      if (!state.watched[id]) state.watchedAt[id] = now;
      state.watched[id] = true;
      delete state.watching[id];
    });
    selectedIds.clear();
    saveState();
    render();
    showToast(`Marked ${ids.length} as ${activeCat === 'game' ? 'played' : 'watched'}`, () => {
      ids.forEach((id) => {
        if (prev[id].w) state.watched[id] = true; else delete state.watched[id];
        if (prev[id].at) state.watchedAt[id] = prev[id].at; else delete state.watchedAt[id];
        if (prev[id].ing) state.watching[id] = true;
      });
    });
  });

  el('dock-mark-unwatched').addEventListener('click', () => {
    if (!selectedIds.size) return;
    const ids = [...selectedIds];
    const prev = {};
    ids.forEach((id) => {
      prev[id] = { w: !!state.watched[id], at: state.watchedAt[id] || null };
      delete state.watched[id];
      delete state.watchedAt[id];
    });
    selectedIds.clear();
    saveState();
    render();
    showToast(`Marked ${ids.length} as ${activeCat === 'game' ? 'unplayed' : 'unwatched'}`, () => {
      ids.forEach((id) => {
        if (prev[id].w) state.watched[id] = true;
        if (prev[id].at) state.watchedAt[id] = prev[id].at;
      });
    });
  });

  el('dock-move-subcat').addEventListener('change', (e) => {
    const val = e.target.value;
    if (!val || !selectedIds.size) { e.target.value = ''; return; }
    const ids = [...selectedIds];
    const prevOv = {};
    ids.forEach((id) => {
      prevOv[id] = state.overrides[id] ? { ...state.overrides[id] } : null;
      state.overrides[id] = { ...(state.overrides[id] || {}), subcategory: val, mood: val };
    });
    e.target.value = '';
    selectedIds.clear();
    invalidateCache();
    saveState();
    render();
    showToast(`Moved ${ids.length} to "${val}"`, () => {
      ids.forEach((id) => { if (prevOv[id]) state.overrides[id] = prevOv[id]; else delete state.overrides[id]; });
    });
  });

  el('dock-remove').addEventListener('click', () => {
    if (!selectedIds.size) return;
    const ids = [...selectedIds];
    ids.forEach((id) => { state.removed[id] = true; });
    selectedIds.clear();
    invalidateCache();
    saveState();
    render();
    showToast(`Removed ${ids.length} entries`, () => {
      ids.forEach((id) => { delete state.removed[id]; });
    });
  });

  // Add / Export / Import / Close modals
  el('btn-add').addEventListener('click', () => openFormModal(null));
  el('dm-close').addEventListener('click', () => el('detail-modal').hidden = true);
  el('fm-close').addEventListener('click', () => { clearLookupUI(); el('form-modal').hidden = true; });
  el('fm-cancel').addEventListener('click', () => { clearLookupUI(); el('form-modal').hidden = true; });
  el('detail-modal').addEventListener('click', (e) => { if (e.target.id === 'detail-modal') el('detail-modal').hidden = true; });
  el('form-modal').addEventListener('click', (e) => { if (e.target.id === 'form-modal') { clearLookupUI(); el('form-modal').hidden = true; } });

  el('btn-export').addEventListener('click', () => {
    state.lastExportAt = Date.now();
    saveState();
    updateExportReminder();
    const fullBackup = {
      app: 'watchlist-archive',
      backupType: 'full',
      exportedAt: new Date().toISOString(),
      catalog: {
        generatedAt: RAW.generatedAt || null,
        items: RAW.items || [],
        broadNotes: RAW.broadNotes || [],
      },
      state,
    };
    const blob = new Blob([JSON.stringify(fullBackup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `watchlist-full-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Exported full backup (${(RAW.items || []).length} catalog + state)`);
  });

  el('btn-import').addEventListener('click', () => el('import-file').click());
  el('import-file').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        state = { ...structuredClone(defaultState), ...(parsed.state || parsed) };
        // If importing a full backup containing catalog items not in current data.js, preserve them in custom!
        const backupItems = parsed?.catalog?.items;
        let restoredExtra = 0;
        if (Array.isArray(backupItems) && backupItems.length) {
          const baseIds = new Set((RAW.items || []).map((x) => x.id));
          const customIds = new Set((state.custom || []).map((x) => x.id));
          for (const it of backupItems) {
            if (it?.id && !baseIds.has(it.id) && !customIds.has(it.id) && !state.removed?.[it.id]) {
              state.custom.push(it);
              customIds.add(it.id);
              restoredExtra++;
            }
          }
        }
        invalidateCache();
        saveState();
        render();
        showToast(restoredExtra ? `Full backup imported (+${restoredExtra} extra items)!` : 'Backup imported!');
      } catch {
        showToast('Invalid JSON backup file');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (inTelemetry) return;
    if (e.key === 'Escape') {
      if (!el('mood-popover').hidden) closeMoodPopover();
      else if (!el('detail-modal').hidden) el('detail-modal').hidden = true;
      else if (!el('form-modal').hidden) { clearLookupUI(); el('form-modal').hidden = true; }
      else if (editMode) setEditMode(false);
    } else if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
      e.preventDefault();
      el('search-input').focus();
    }
  });

  // Populate broad notes drawer
  const notesBody = el('extra-notes-body');
  if ((RAW.broadNotes || []).length) {
    notesBody.innerHTML = `<ul>${RAW.broadNotes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`;
  } else {
    el('extra-notes-drawer').hidden = true;
  }

  // Collection Progress HUD -> open embedded Telemetry view (same origin/localStorage in Firefox/Zen!)
  const archiveCss = el('archive-css');
  const telemetryCss = el('telemetry-css');
  const telemetryRoot = el('telemetry-root');
  const hyprWindow = el('hypr-window');
  let inTelemetry = false;

  function setTelemetryMode(on) {
    if (!telemetryRoot) return;
    inTelemetry = !!on;
    if (inTelemetry) {
      el('detail-modal').hidden = true;
      el('form-modal').hidden = true;
      el('toast').hidden = true;
      el('edit-dock').style.display = 'none';
      hyprWindow.hidden = true;
      telemetryRoot.hidden = false;
      if (telemetryCss) telemetryCss.disabled = false;
      if (archiveCss) archiveCss.disabled = true;
      document.title = 'Collection Telemetry // Watchlist Archive';
      window.WATCHLIST_TELEMETRY?.render();
      window.scrollTo({ top: 0, behavior: 'instant' });
    } else {
      telemetryRoot.hidden = true;
      hyprWindow.hidden = false;
      el('edit-dock').style.display = '';
      if (archiveCss) archiveCss.disabled = false;
      if (telemetryCss) telemetryCss.disabled = true;
      document.title = 'Watchlist // Media Archive';
      // Pull any watch changes made inside Telemetry
      state = loadState();
      invalidateCache();
      render();
    }
  }

  if (window.WATCHLIST_TELEMETRY) {
    window.WATCHLIST_TELEMETRY.onClose = () => setTelemetryMode(false);
  }

  const progressHud = el('progress-hud');
  if (progressHud) {
    const openStats = () => {
      if (location.hash !== '#telemetry') location.hash = '#telemetry';
      else setTelemetryMode(true);
    };
    progressHud.addEventListener('click', openStats);
    progressHud.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openStats();
      }
    });
  }

  window.addEventListener('hashchange', () => {
    setTelemetryMode(location.hash === '#telemetry');
  });

  // Guard main keyboard shortcuts while inside Telemetry view
  // (existing listener checks input focus; Escape closes modals only when visible)
  window.addEventListener('watchlist-state-updated', () => {
    if (!inTelemetry) return;
    state = loadState();
    invalidateCache();
  });

  // Initialize GitHub Gist Cloud Sync
  window.WATCHLIST_SYNC?.init({
    getState: () => state,
    applyState: (remoteState) => {
      state = {
        ...structuredClone(defaultState),
        ...(remoteState || {}),
        prefs: { ...defaultState.prefs, ...(remoteState?.prefs || {}) },
      };
      // Preserve seedVersion so local defaults don't re-overwrite remote unmarks
      state.seedVersion = SEED_VERSION;
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {}
      invalidateCache();
      render();
      if (inTelemetry) window.WATCHLIST_TELEMETRY?.render();
    },
    onToast: (msg) => showToast(msg),
  });

  // Initial sync of sort dropdown & render
  el('sort-by').value = sortBy;
  render();
  if (location.hash === '#telemetry') setTelemetryMode(true);
})();
