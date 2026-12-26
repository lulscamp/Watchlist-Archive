/* ==========================================================================
   WATCHLIST // PRIVATE GITHUB GIST CLOUD SYNC
   - Source of truth: single private GitHub Gist ('watchlist-state.json')
   - localStorage remains an instant offline cache (0ms toggles, works offline)
   - Token is stored ONLY locally in 'watchlist_gist_sync_v1' (never uploaded!)
   - Auto-pulls on load & window focus; debounced auto-push on every change
   ========================================================================== */

(() => {
  const CFG_KEY = 'watchlist_gist_sync_v1';
  const GIST_FILE = 'watchlist-state.json';
  const API = 'https://api.github.com/gists';

  let cfg = loadCfg();
  let pushTimer = null;
  let busy = false;
  let hooks = null; // { getState, applyState, onToast }

  const el = (id) => document.getElementById(id);

  function loadCfg() {
    try {
      const c = JSON.parse(localStorage.getItem(CFG_KEY) || 'null');
      if (!c) return { token: '', gistId: '', autoSync: true, lastSyncAt: null, lastRemoteUpdatedAt: 0 };
      return {
        token: c.token || '',
        gistId: c.gistId || '',
        autoSync: c.autoSync !== false,
        lastSyncAt: c.lastSyncAt || null,
        lastRemoteUpdatedAt: Number(c.lastRemoteUpdatedAt || 0),
      };
    } catch {
      return { token: '', gistId: '', autoSync: true, lastSyncAt: null, lastRemoteUpdatedAt: 0 };
    }
  }

  function saveCfg() {
    try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch {}
  }

  function isConfigured() {
    return !!(cfg.token && cfg.gistId);
  }

  function setDot(mode, title = '') {
    const dot = el('sync-status-dot');
    const btn = el('btn-sync');
    if (dot) dot.className = `sync-dot sync-${mode}`;
    if (btn && title) btn.title = title;
  }

  function setModalStatus(msg, isErr = false) {
    const st = el('sync-status-msg');
    if (!st) return;
    st.textContent = msg;
    st.classList.toggle('is-err', isErr);
  }

  function fmtTime(ts) {
    if (!ts) return 'Never';
    const d = Math.floor((Date.now() - ts) / 1000);
    if (d < 10) return 'Just now';
    if (d < 60) return `${d}s ago`;
    if (d < 3600) return `${Math.floor(d / 60)}m ago`;
    if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
    return new Date(ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function ghHeaders(token = cfg.token) {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
  }

  function parseErr(res, bodyText) {
    let detail = '';
    try { detail = JSON.parse(bodyText)?.message || ''; } catch {}
    if (res.status === 401) return 'Invalid GitHub token (check token & gist scope).';
    if (res.status === 403) return detail || 'GitHub API forbidden / rate-limited.';
    if (res.status === 404) return 'Gist not found (check Gist ID and token permissions).';
    return detail || `GitHub error HTTP ${res.status}`;
  }

  // Merge two states safely (preserves additions from both on first connect!)
  function mergeStates(local, remote) {
    const out = {
      ...local,
      ...remote,
      watched: { ...(remote.watched || {}), ...(local.watched || {}) },
      watchedAt: { ...(remote.watchedAt || {}), ...(local.watchedAt || {}) },
      watching: { ...(remote.watching || {}) },
      progress: { ...(remote.progress || {}), ...(local.progress || {}) },
      removed: { ...(remote.removed || {}), ...(local.removed || {}) },
      personalRating: { ...(remote.personalRating || {}), ...(local.personalRating || {}) },
      notes: { ...(remote.notes || {}), ...(local.notes || {}) },
      overrides: { ...(remote.overrides || {}), ...(local.overrides || {}) },
      prefs: { ...(remote.prefs || {}), ...(local.prefs || {}) },
    };
    // Merge watching only for items not marked watched
    for (const [id, val] of Object.entries(local.watching || {})) {
      if (val && !out.watched[id]) out.watching[id] = true;
    }
    for (const id of Object.keys(out.watched)) delete out.watching[id];
    // Merge custom entries by id
    const cmap = new Map();
    for (const c of (remote.custom || [])) cmap.set(c.id, c);
    for (const c of (local.custom || [])) if (!cmap.has(c.id)) cmap.set(c.id, c);
    out.custom = [...cmap.values()];
    // Merge collections by id (union item ids)
    const lmap = new Map();
    for (const col of (remote.collections || [])) lmap.set(col.id, { ...col, ids: [...new Set(col.ids || [])] });
    for (const col of (local.collections || [])) {
      if (lmap.has(col.id)) {
        const cur = lmap.get(col.id);
        cur.ids = [...new Set([...(cur.ids || []), ...(col.ids || [])])];
      } else {
        lmap.set(col.id, { ...col, ids: [...new Set(col.ids || [])] });
      }
    }
    out.collections = [...lmap.values()];
    return out;
  }

  async function fetchRemoteGist(gistId = cfg.gistId, token = cfg.token) {
    const res = await fetch(`${API}/${encodeURIComponent(gistId)}`, {
      method: 'GET',
      headers: ghHeaders(token),
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(parseErr(res, await res.text()));
    const gist = await res.json();
    const file = gist.files?.[GIST_FILE];
    if (!file) return { state: null, updatedAt: 0, exists: false };
    let content = file.content || '';
    if (file.truncated && file.raw_url) {
      const rr = await fetch(file.raw_url, { cache: 'no-store' });
      if (rr.ok) content = await rr.text();
    }
    if (!content.trim()) return { state: null, updatedAt: 0, exists: true };
    const parsed = JSON.parse(content);
    const st = parsed.state || parsed;
    const updatedAt = Number(parsed.updatedAt || new Date(gist.updated_at || 0).getTime() || 0);
    return { state: st, updatedAt, exists: true };
  }

  async function pushToGist(opts = { silent: false }) {
    if (!isConfigured() || !hooks) return false;
    if (busy) return false;
    busy = true;
    setDot('busy', 'Syncing to GitHub Gist...');
    if (!opts.silent) setModalStatus('Pushing to private GitHub Gist...');
    try {
      const now = Date.now();
      const payload = {
        app: 'watchlist-archive',
        version: 1,
        updatedAt: now,
        state: hooks.getState(),
      };
      const res = await fetch(`${API}/${encodeURIComponent(cfg.gistId)}`, {
        method: 'PATCH',
        headers: ghHeaders(),
        body: JSON.stringify({
          description: 'Watchlist Archive — Synced State',
          files: {
            [GIST_FILE]: { content: JSON.stringify(payload, null, 2) },
          },
        }),
      });
      if (!res.ok) throw new Error(parseErr(res, await res.text()));
      cfg.lastSyncAt = now;
      cfg.lastRemoteUpdatedAt = now;
      saveCfg();
      setDot('ok', `Cloud synced (${fmtTime(cfg.lastSyncAt)})`);
      if (!opts.silent) setModalStatus(`Pushed cleanly! Last synced: ${fmtTime(now)}`);
      updateModalUI();
      return true;
    } catch (err) {
      setDot('err', `Sync error: ${err.message}`);
      if (!opts.silent) setModalStatus(err.message, true);
      return false;
    } finally {
      busy = false;
    }
  }

  async function pullFromGist(opts = { silent: false, mergeOnFirst: false }) {
    if (!isConfigured() || !hooks) return false;
    if (busy) return false;
    busy = true;
    setDot('busy', 'Checking GitHub Gist...');
    if (!opts.silent) setModalStatus('Pulling from private GitHub Gist...');
    try {
      const remote = await fetchRemoteGist();
      if (remote.state) {
        if (opts.mergeOnFirst) {
          const merged = mergeStates(hooks.getState(), remote.state);
          hooks.applyState(merged);
          cfg.lastRemoteUpdatedAt = remote.updatedAt;
          cfg.lastSyncAt = Date.now();
          saveCfg();
          busy = false;
          await pushToGist({ silent: opts.silent });
          if (!opts.silent) setModalStatus(`Merged & synced! Gist ID: ${cfg.gistId}`);
          return true;
        }
        if (remote.updatedAt > cfg.lastRemoteUpdatedAt || !opts.silent) {
          hooks.applyState(remote.state);
          cfg.lastRemoteUpdatedAt = remote.updatedAt;
          cfg.lastSyncAt = Date.now();
          saveCfg();
          setDot('ok', `Cloud synced (${fmtTime(cfg.lastSyncAt)})`);
          if (!opts.silent) setModalStatus(`Pulled latest state (${fmtTime(remote.updatedAt)}).`);
          else hooks.onToast?.('Synced latest state from GitHub Gist');
        } else {
          cfg.lastSyncAt = Date.now();
          saveCfg();
          setDot('ok', `Cloud synced (${fmtTime(cfg.lastSyncAt)})`);
        }
      } else {
        busy = false;
        await pushToGist({ silent: opts.silent });
      }
      updateModalUI();
      return true;
    } catch (err) {
      setDot('err', `Sync error: ${err.message}`);
      if (!opts.silent) setModalStatus(err.message, true);
      return false;
    } finally {
      busy = false;
    }
  }

  async function connectAndSync() {
    const token = (el('sync-token')?.value || '').trim();
    const gistId = (el('sync-gist-id')?.value || '').trim().replace(/^.*gist\.github\.com\/[^/]+\//i, '').replace(/[/?#].*$/, '');
    const autoSync = !!el('sync-auto')?.checked;
    if (!token) {
      setModalStatus('Paste a GitHub Personal Access Token (with "gist" permission) first.', true);
      return;
    }
    cfg.token = token;
    cfg.autoSync = autoSync;

    if (gistId) {
      cfg.gistId = gistId;
      saveCfg();
      const ok = await pullFromGist({ silent: false, mergeOnFirst: true });
      if (ok) hooks.onToast?.('Connected & merged with GitHub Gist!');
      updateModalUI();
      return;
    }

    // Create a brand-new PRIVATE Gist automatically!
    setModalStatus('Creating private GitHub Gist...');
    setDot('busy', 'Creating private Gist...');
    try {
      const now = Date.now();
      const payload = {
        app: 'watchlist-archive',
        version: 1,
        updatedAt: now,
        state: hooks.getState(),
      };
      const res = await fetch(API, {
        method: 'POST',
        headers: ghHeaders(token),
        body: JSON.stringify({
          description: 'Watchlist Archive — Synced State',
          public: false,
          files: {
            [GIST_FILE]: { content: JSON.stringify(payload, null, 2) },
          },
        }),
      });
      if (!res.ok) throw new Error(parseErr(res, await res.text()));
      const created = await res.json();
      cfg.gistId = created.id;
      cfg.lastSyncAt = now;
      cfg.lastRemoteUpdatedAt = now;
      saveCfg();
      if (el('sync-gist-id')) el('sync-gist-id').value = created.id;
      setDot('ok', `Cloud synced (${fmtTime(now)})`);
      setModalStatus(`Created private Gist! Save this Gist ID for your phone: ${created.id}`);
      hooks.onToast?.('Private GitHub Gist created & synced!');
      updateModalUI();
    } catch (err) {
      setDot('err', `Sync error: ${err.message}`);
      setModalStatus(err.message, true);
    }
  }

  function schedulePush() {
    if (!isConfigured() || !cfg.autoSync) return;
    clearTimeout(pushTimer);
    setDot('busy', 'Pending sync...');
    pushTimer = setTimeout(() => { pushToGist({ silent: true }); }, 1200);
  }

  function updateModalUI() {
    const conn = isConfigured();
    if (el('sync-token')) el('sync-token').value = cfg.token;
    if (el('sync-gist-id')) el('sync-gist-id').value = cfg.gistId;
    if (el('sync-auto')) el('sync-auto').checked = cfg.autoSync;
    if (el('sync-last-time')) el('sync-last-time').textContent = conn ? `Last synced: ${fmtTime(cfg.lastSyncAt)}` : 'Not connected yet';
    if (el('sync-connected-actions')) el('sync-connected-actions').hidden = !conn;
    if (el('sync-copy-id')) el('sync-copy-id').hidden = !cfg.gistId;
    if (el('sync-btn-connect')) el('sync-btn-connect').textContent = conn ? 'SAVE & SYNC' : 'CONNECT & SYNC';
    if (!conn) setDot('off', 'Cloud Sync (not configured — click to set up GitHub Gist)');
  }

  function openModal() {
    updateModalUI();
    setModalStatus(isConfigured() ? `Connected to private Gist: ${cfg.gistId}` : 'Paste your GitHub token below. Leave Gist ID blank to auto-create a private Gist.');
    el('sync-modal').hidden = false;
  }

  function closeModal() {
    if (el('sync-modal')) el('sync-modal').hidden = true;
  }

  function wireUI() {
    el('btn-sync')?.addEventListener('click', openModal);
    el('sync-close')?.addEventListener('click', closeModal);
    el('sync-modal')?.addEventListener('click', (e) => { if (e.target.id === 'sync-modal') closeModal(); });
    el('sync-btn-connect')?.addEventListener('click', connectAndSync);
    el('sync-btn-pull')?.addEventListener('click', () => pullFromGist({ silent: false, mergeOnFirst: false }));
    el('sync-btn-push')?.addEventListener('click', () => pushToGist({ silent: false }));
    el('sync-auto')?.addEventListener('change', (e) => {
      cfg.autoSync = e.target.checked;
      saveCfg();
    });
    el('sync-toggle-vis')?.addEventListener('click', () => {
      const inp = el('sync-token');
      if (!inp) return;
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      el('sync-toggle-vis').textContent = show ? 'HIDE' : 'SHOW';
    });
    el('sync-copy-id')?.addEventListener('click', () => {
      if (!cfg.gistId) return;
      navigator.clipboard?.writeText(cfg.gistId).then(() => hooks?.onToast?.('Copied Gist ID!'));
    });
    el('sync-btn-disconnect')?.addEventListener('click', () => {
      clearTimeout(pushTimer);
      cfg = { token: '', gistId: '', autoSync: true, lastSyncAt: null, lastRemoteUpdatedAt: 0 };
      saveCfg();
      updateModalUI();
      setModalStatus('Disconnected on this device. Your private Gist on GitHub was NOT deleted.');
      hooks?.onToast?.('Disconnected GitHub Gist sync');
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && el('sync-modal') && !el('sync-modal').hidden) closeModal();
    });
  }

  window.WATCHLIST_SYNC = {
    init(h) {
      hooks = h;
      wireUI();
      updateModalUI();
      if (isConfigured()) {
        setDot('ok', `Cloud synced (${fmtTime(cfg.lastSyncAt)})`);
        // Silent background pull on load
        pullFromGist({ silent: true, mergeOnFirst: false });
        // Refresh silently when returning to this tab
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible' && isConfigured() && !busy) {
            pullFromGist({ silent: true, mergeOnFirst: false });
          }
        });
      }
    },
    schedulePush,
    openModal,
    isConfigured,
  };
})();
