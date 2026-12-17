(() => {
  const $ = (s) => document.querySelector(s);
  const { api, getKey, setKey, clearKey } = window.noirAuth;

  const al = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const tname = $('#tname');
  const tstate = $('.tick .state');
  if (tname && tstate) {
    const tick = () => {
      const target = Array.from({ length: 4 }, () => al[(Math.random() * al.length) | 0]).join('');
      let f = 0;
      const timer = setInterval(() => {
        f++;
        tname.textContent = target.split('').map((c, i) => (f > 4 + i * 3 ? c : al[(Math.random() * al.length) | 0])).join('');
        if (f > 20) clearInterval(timer);
      }, 40);
      tstate.textContent = 'checking';
      tstate.classList.remove('open', 'taken');
      setTimeout(() => {
        const free = Math.random() < 0.4;
        tstate.textContent = free ? 'open' : 'taken';
        tstate.classList.toggle('open', free);
        tstate.classList.toggle('taken', !free);
      }, 900);
    };
    tick();
    setInterval(tick, 2600);
  }

  const dlg = $('#keyDlg');
  const openDlg = () => {
    $('#keyErr').textContent = '';
    if (dlg && !dlg.open) dlg.showModal();
    setTimeout(() => $('#keyInput')?.focus(), 50);
  };

  $('#openKeyBtn')?.addEventListener('click', openDlg);
  $('#heroKeyBtn')?.addEventListener('click', openDlg);
  $('#closeDlgBtn')?.addEventListener('click', () => dlg?.close());

  let running = false;
  let hits = [];
  let stats = { done: 0, hit: 0, taken: 0, err: 0 };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function getQueue() {
    return [...new Set(
      ($('#queueList')?.value || '')
        .split(/\r?\n/)
        .map((x) => x.trim().toLowerCase().replace(/^@/, ''))
        .filter(Boolean)
    )];
  }

  const UI_IDS = ['threadSel', 'delayInput', 'proxySel', 'retrySel', 'genMode', 'genCount', 'proxyProviderSel', 'proxyReplaceSel', 'proxyApiUrls'];
  let persistTimer = null;
  function persistUi() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      try {
        const o = { queue: $('#queueList')?.value || '' };
        UI_IDS.forEach((id) => { if ($('#' + id)) o[id] = $('#' + id).value; });
        localStorage.setItem('dx_noir_ui', JSON.stringify(o));
      } catch {}
    }, 400);
  }
  function restoreUi() {
    try {
      const o = JSON.parse(localStorage.getItem('dx_noir_ui') || '{}');
      UI_IDS.forEach((id) => { if (o[id] !== undefined && $('#' + id)) $('#' + id).value = o[id]; });
      if (o.queue && $('#queueList')) $('#queueList').value = o.queue;
    } catch {}
  }
  UI_IDS.forEach((id) => $('#' + id)?.addEventListener('change', persistUi));

  function syncQueueCount() {
    if ($('#queueCount')) $('#queueCount').textContent = `${getQueue().length} names`;
    persistUi();
  }
  restoreUi();
  syncQueueCount();

  $('#queueList')?.addEventListener('input', syncQueueCount);

  async function verifySession(presetKey) {
    const key = (presetKey || $('#keyInput')?.value || '').trim();
    if (!key) return;
    try {
      setKey(key);
      const info = await api('auth', 'POST', { key });
      window.__role = info.role;
      $('#sessionBadge').textContent = `KEY: ${info.label}`;
      $('#proxyBadge').textContent = `PROXIES: ${info.proxyCount}`;
      $('#logoutBtn').hidden = false;
      if ($('#toggleProxyBox')) $('#toggleProxyBox').hidden = info.role !== 'admin';
      if (info.role !== 'admin' && $('#proxySel')) $('#proxySel').value = 'proxy';
      $('#openKeyBtn').hidden = true;
      if ($('#clearHitsBtn')) $('#clearHitsBtn').hidden = info.role !== 'admin';
      try {
        const h = await api('hits');
        hits = h.hits.map((x) => x.username);
        $('#hitsNote').textContent = hits.length ? `${hits.length} saved on server` : 'saved on server';
        renderHits();
      } catch {}
      dlg?.close();
    } catch (e) {
      // a stale saved key must not keep retrying on every page load (each retry counts as a failed attempt)
      clearKey();
      if ($('#keyErr')) $('#keyErr').textContent = e.message;
    }
  }

  $('#submitKeyBtn')?.addEventListener('click', () => verifySession());
  $('#keyInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      verifySession();
    }
  });

  $('#logoutBtn')?.addEventListener('click', () => {
    clearKey();
    location.reload();
  });

  if (getKey()) verifySession(getKey());

  $('#toggleProxyBox')?.addEventListener('click', async () => {
    const box = $('#proxyBox');
    if (!box) return;
    const next = box.hidden;
    box.hidden = !next;
    if (next && getKey()) {
      try {
        const d = await api('proxies');
        $('#proxyRaw').value = d.raw || '';
        $('#proxyBadge').textContent = `PROXIES: ${d.count}`;
      } catch {}
    }
  });

  $('#saveProxyBtn')?.addEventListener('click', async () => {
    if (!getKey()) return openDlg();
    try {
      const d = await api('proxies', 'POST', { raw: $('#proxyRaw').value });
      $('#proxyBadge').textContent = `PROXIES: ${d.count}`;
      if ($('#proxyMsg')) $('#proxyMsg').textContent = `Saved (${d.count} valid).`;
      setTimeout(() => { if ($('#proxyMsg')) $('#proxyMsg').textContent = ''; }, 2500);
    } catch (e) {
      alert(e.message);
    }
  });

  $('#syncApiBtn')?.addEventListener('click', async () => {
    if (!getKey()) return openDlg();
    $('#syncApiBtn').disabled = true;
    if ($('#proxyMsg')) $('#proxyMsg').textContent = 'Fetching from selected proxy APIs...';
    try {
      const provider = $('#proxyProviderSel')?.value || 'all';
      const replace = $('#proxyReplaceSel')?.value === 'true';
      const d = await api('proxies/sync', 'POST', {
        provider,
        replace,
        apiUrls: $('#proxyApiUrls')?.value || ''
      });
      const fresh = await api('proxies');
      if ($('#proxyRaw')) $('#proxyRaw').value = fresh.raw || '';
      $('#proxyBadge').textContent = `PROXIES: ${d.totalCount}`;
      const okCount = (d.report || []).filter((x) => x.ok).length;
      if ($('#proxyMsg')) {
        $('#proxyMsg').textContent = `Synced (${okCount}/${d.sourcesTried} APIs OK). Pool: ${d.totalCount}`;
      }
    } catch (e) {
      if ($('#proxyMsg')) $('#proxyMsg').textContent = e.message;
    } finally {
      $('#syncApiBtn').disabled = false;
      setTimeout(() => { if ($('#proxyMsg')) $('#proxyMsg').textContent = ''; }, 4000);
    }
  });

  let pollTimer = null;
  const setMsg = (t) => { if ($('#proxyMsg')) $('#proxyMsg').textContent = t; };

  async function pollPrune() {
    const btn = $('#testProxiesBtn');
    try {
      const { job } = await api('proxies/test');
      if (!job) return;
      if (job.running) {
        btn.textContent = 'stop test';
        setMsg(`Testing ${job.tested}/${job.total} · working: ${job.reachable} · blocked by discord: ${job.blocked} · usable: ${job.alive}` + (job.fastestMs !== null ? ` · fastest ${job.fastestMs}ms` : ''));
        pollTimer = setTimeout(pollPrune, 1000);
      } else {
        btn.textContent = 'test & prune (discord)';
        btn.dataset.running = '';
        const fresh = await api('proxies');
        if ($('#proxyRaw')) $('#proxyRaw').value = fresh.raw || '';
        $('#proxyBadge').textContent = `PROXIES: ${fresh.count}`;
        setMsg(`Done in ${(job.elapsedMs / 1000).toFixed(0)}s: ${job.reachable} worked, ${job.blocked} blocked by discord, ${job.alive} usable, ${job.removed} removed`);
        setTimeout(() => setMsg(''), 8000);
      }
    } catch (e) {
      // server unreachable: keep retrying instead of giving up (it may be restarting)
      setMsg('Server not reachable, retrying… (' + e.message + ')');
      pollTimer = setTimeout(pollPrune, 3000);
    }
  }

  $('#testProxiesBtn')?.addEventListener('click', async () => {
    if (!getKey()) return openDlg();
    const btn = $('#testProxiesBtn');
    try {
      if (btn.dataset.running) {
        await api('proxies/test', 'POST', { cancel: true });
        setMsg('Stopping… untested proxies are kept.');
        return;
      }
      btn.dataset.running = '1';
      setMsg('Starting test against discord.com…');
      await api('proxies/test', 'POST', { concurrency: 200, timeoutMs: 4000 });
      clearTimeout(pollTimer);
      pollPrune();
    } catch (e) {
      setMsg(e.message);
      btn.dataset.running = '';
    }
  });

  $('#genMode')?.addEventListener('change', () => {
    const w = $('#genMode').value === 'word';
    $('#wordBox').hidden = !w;
    $('#genCount').disabled = w;
  });

  $('#genBtn')?.addEventListener('click', () => {
    const mode = $('#genMode').value;
    const count = Math.min(2000, Math.max(1, parseInt($('#genCount').value, 10) || 25));
    const L = 'abcdefghijklmnopqrstuvwxyz', A = L + '0123456789', D = '0123456789';
    const vowels = 'aeiou', cons = 'bcdfghjklmnpqrstvwxyz';
    const pick = (s) => s[(Math.random() * s.length) | 0];
    const shuffle = (arr) => { for (let i = arr.length - 1; i > 0; i--) { const k = (Math.random() * (i + 1)) | 0; [arr[i], arr[k]] = [arr[k], arr[i]]; } return arr; };
    const valid = (w) => /^[a-z0-9._]{2,32}$/.test(w) && !w.includes('..');

    // charset + length modes: small spaces are enumerated fully (no random duplicates), big ones sampled
    const SPEC = { '2l': [L, 2], '3l': [L, 3], '4l': [L, 4], '5l': [L, 5], '3c': [A, 3], '4c': [A, 4], '4d': [D, 4] };
    let out = [];

    if (mode === 'word') {
      const words = ($('#genWord').value || '').toLowerCase().split(/[\s,]+/).map((w) => w.replace(/[^a-z0-9._]/g, '')).filter(Boolean);
      const set = new Set();
      for (const w of words) {
        set.add(w);
        for (const c of A) [c + w, w + c, c + '_' + w, w + '_' + c, c + '.' + w, w + '.' + c].forEach((v) => set.add(v));
      }
      out = shuffle([...set].filter(valid)).slice(0, 2000);
    } else if (SPEC[mode]) {
      const [chars, len] = SPEC[mode];
      const space = Math.pow(chars.length, len);
      if (space <= 50000) {
        const all = [];
        const rec = (p) => { if (p.length === len) { all.push(p); return; } for (const c of chars) rec(p + c); };
        rec('');
        out = shuffle(all).slice(0, count);
      } else {
        const set = new Set();
        let guard = 0;
        while (set.size < count && guard++ < count * 20) set.add(Array.from({ length: len }, () => pick(chars)).join(''));
        out = [...set];
      }
    } else {
      const set = new Set();
      let guard = 0;
      while (set.size < count && guard++ < count * 20) {
        let w = '';
        if (mode === 'cvvc') w = pick(cons) + pick(vowels) + pick(vowels) + pick(cons);
        else if (mode === 'sep') w = pick(L) + (Math.random() > 0.5 ? '.' : '_') + pick(L) + pick(L);
        if (valid(w)) set.add(w);
      }
      out = [...set];
    }

    if (!out.length) return;
    const cur = $('#queueList').value.trim();
    $('#queueList').value = (cur ? cur + '\n' : '') + out.join('\n');
    syncQueueCount();
  });

  function renderStats() {
    $('#stDone').textContent = stats.done;
    $('#stHit').textContent = stats.hit;
    $('#stTaken').textContent = stats.taken;
    $('#stErr').textContent = stats.err;
    renderProgress();
  }

  let runStart = 0, runTotal = 0;
  function renderProgress() {
    const bar = $('#barFill');
    if (!bar || !runTotal) return;
    const done = Math.min(stats.done, runTotal);
    bar.style.width = ((done / runTotal) * 100).toFixed(1) + '%';
    const mins = (Date.now() - runStart) / 60000;
    const speed = mins > 0.008 ? done / mins : 0;
    $('#speedTxt').textContent = `${done}/${runTotal} · ${speed ? speed.toFixed(0) : 0} / min`;
    const left = runTotal - done;
    $('#etaTxt').textContent = speed && left > 0 ? `eta ${Math.ceil(left / speed)} min` : (left <= 0 ? 'done' : '');
  }

  const baseTitle = document.title;
  function alertTitle(name) {
    document.title = `🟢 @${name} available`;
    setTimeout(() => { document.title = baseTitle; }, 6000);
  }

  function renderHits() {
    if ($('#hitsNote')) $('#hitsNote').textContent = hits.length ? `${hits.length} saved on server` : 'saved on server';
    const box = $('#hitsChips');
    box.replaceChildren(...hits.map((h) => {
      const c = document.createElement('span');
      c.className = 'h-chip';
      c.textContent = '@' + h;
      c.onclick = () => navigator.clipboard.writeText(h);
      return c;
    }));
  }

  function addFeed(item) {
    const feed = $('#feed');
    const row = document.createElement('div');
    row.className = 'fr';
    let stText = item.status.toUpperCase();
    let cls = 'st-warn';
    if (item.status === 'available') { stText = 'AVAILABLE'; cls = 'st-ok'; }
    else if (item.status === 'taken') { stText = 'TAKEN'; cls = 'st-bad'; }
    else if (item.status === 'ratelimit') { stText = item.lane === 'pool cooling' ? `POOL COOLING (${item.retryAfter}s)` : `429 (${item.retryAfter || 3}s)`; }
    else if (item.status === 'proxy_error') { stText = `PROXY (${item.code || 'ERR'})`; }
    const left = document.createElement('span');
    const b = document.createElement('b');
    b.textContent = '@' + item.username;
    const lane = document.createElement('small');
    lane.style.color = 'var(--dim)';
    lane.textContent = ' ' + (item.lane || '');
    left.append(b, lane);
    const right = document.createElement('span');
    right.className = cls;
    right.textContent = stText;
    row.append(left, right);
    feed.prepend(row);
    if (feed.children.length > 250) feed.lastElementChild.remove();
  }

  $('#startBtn')?.addEventListener('click', async () => {
    if (!getKey()) return openDlg();
    let queue = getQueue();
    if (!queue.length) return;

    running = true;
    runStart = Date.now();
    runTotal = queue.length;
    stats = { done: 0, hit: 0, taken: 0, err: 0 };
    renderStats();
    $('#startBtn').disabled = true;
    $('#stopBtn').disabled = false;

    const threads = parseInt($('#threadSel').value, 10) || 2;
    const delay = Math.max(50, parseInt($('#delayInput').value, 10) || 650);
    const routing = $('#proxySel')?.value || 'proxy';
    const useProxy = routing !== 'direct';
    const retryMode = $('#retrySel').value;

    if (routing === 'api' && window.__role === 'admin') {
      try {
        const provider = $('#proxyProviderSel')?.value || 'all';
        const replace = $('#proxyReplaceSel')?.value === 'true';
        const d = await api('proxies/sync', 'POST', {
          provider,
          replace,
          apiUrls: $('#proxyApiUrls')?.value || ''
        });
        $('#proxyBadge').textContent = `PROXIES: ${d.totalCount}`;
        if ($('#proxyRaw')) {
          const fresh = await api('proxies');
          $('#proxyRaw').value = fresh.raw || '';
        }
      } catch {}
    }

    const attempts = new Map();
    const MAX_ATTEMPTS = 10;

    async function worker() {
      while (running && queue.length > 0) {
        const username = queue.shift();
        $('#queueList').value = queue.join('\n');
        syncQueueCount();

        let data;
        try {
          data = await api('check', 'POST', {
            username,
            useProxy,
            routing,
            provider: $('#proxyProviderSel')?.value || 'all',
            apiUrls: $('#proxyApiUrls')?.value || ''
          });
        } catch (err) {
          data = { username, status: 'error', code: err.message, lane: '-' };
        }

        const bad = ['ratelimit', 'proxy_error', 'error'].includes(data.status);
        const isRate = data.status === 'ratelimit';
        const tries = (attempts.get(username) || 0) + (isRate ? 0 : 1);
        attempts.set(username, tries);
        if (bad && retryMode === 'retry' && tries < MAX_ATTEMPTS) {
          stats.err++;
          renderStats();
          addFeed(data);
          queue.push(username);
          $('#queueList').value = queue.join('\n');
          syncQueueCount();
          await sleep(data.status === 'ratelimit' ? Math.min(30000, (data.retryAfter || 3) * 1000) : 500);
          continue;
        }

        stats.done++;
        if (data.status === 'available') {
          stats.hit++;
          if (!hits.includes(username)) {
            hits.unshift(username);
            renderHits();
            alertTitle(username);
          }
        } else if (data.status === 'taken') {
          stats.taken++;
        } else {
          stats.err++;
        }

        renderStats();
        addFeed(data);
        if (running) await sleep(delay);
      }
    }

    await Promise.all(Array.from({ length: threads }, () => worker()));
    running = false;
    $('#startBtn').disabled = false;
    $('#stopBtn').disabled = true;
  });

  $('#stopBtn')?.addEventListener('click', () => {
    running = false;
    $('#startBtn').disabled = false;
    $('#stopBtn').disabled = true;
  });

  $('#copyHitsBtn')?.addEventListener('click', () => {
    if (hits.length) navigator.clipboard.writeText(hits.join('\n'));
  });

  $('#dlHitsBtn')?.addEventListener('click', () => {
    if (!hits.length) return;
    const blob = new Blob([hits.join('\n')], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'hits.txt';
    a.click();
  });

  $('#clearFeedBtn')?.addEventListener('click', () => {
    $('#feed').innerHTML = '';
    stats = { done: 0, hit: 0, taken: 0, err: 0 };
    runTotal = 0;
    if ($('#barFill')) $('#barFill').style.width = '0%';
    $('#speedTxt').textContent = '';
    $('#etaTxt').textContent = '';
    renderStats();
  });

  $('#clearHitsBtn')?.addEventListener('click', async () => {
    if (!confirm('Delete all saved hits from the server?')) return;
    try { await api('hits', 'DELETE'); hits = []; renderHits(); $('#hitsNote').textContent = 'saved on server'; }
    catch (e) { alert(e.message); }
  });

  $('#importBtn')?.addEventListener('click', () => $('#importFile')?.click());
  $('#importFile')?.addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const text = await f.text();
    const known = new Set(getQueue());
    const add = text.split(/\r?\n/).map((x) => x.trim().toLowerCase().replace(/^@/, '')).filter((x) => x && !known.has(x));
    const cur = $('#queueList').value.trim();
    $('#queueList').value = (cur ? cur + '\n' : '') + [...new Set(add)].join('\n');
    syncQueueCount();
    e.target.value = '';
  });

  $('#clearQueueBtn')?.addEventListener('click', () => { $('#queueList').value = ''; syncQueueCount(); });
})();
