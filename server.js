import express from 'express';
import axios from 'axios';
import fs from 'fs';
import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { HttpProxyAgent } from 'http-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

// Dead proxies can emit late socket errors; log them instead of crashing the whole server.
process.on('uncaughtException', (e) => console.error('[uncaught]', e?.code || e?.message || e));
process.on('unhandledRejection', (e) => console.error('[unhandled]', e?.code || e?.message || e));

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

let proxyCursor = 0;
let autoSyncPromise = null;
const cooldowns = new Map();        // per proxy (ip:port)
const hostCooldowns = new Map();    // per IP: a 429 burns every port of that host
const badProxies = new Set();

const PROXY_PROVIDERS = {
  proxyscrape_http: {
    name: 'ProxyScrape HTTP',
    url: 'https://api.proxyscrape.com/v4/free-proxy-list/get?request=displayproxies&protocol=http&proxy_format=ipport&format=text&timeout=5000'
  },
  proxyscrape_socks4: {
    name: 'ProxyScrape SOCKS4',
    url: 'https://api.proxyscrape.com/v4/free-proxy-list/get?request=displayproxies&protocol=socks4&proxy_format=ipport&format=text&timeout=5000'
  },
  proxyscrape_socks5: {
    name: 'ProxyScrape SOCKS5',
    url: 'https://api.proxyscrape.com/v4/free-proxy-list/get?request=displayproxies&protocol=socks5&proxy_format=ipport&format=text&timeout=5000'
  },
  proxyscrape_cdn_all: {
    name: 'ProxyScrape CDN All',
    url: 'https://cdn.jsdelivr.net/gh/proxyscrape/free-proxy-list@main/proxies/all/data.txt'
  },
  proxifly_all: {
    name: 'Proxifly All',
    url: 'https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/all/data.txt'
  },
  proxifly_http: {
    name: 'Proxifly HTTP',
    url: 'https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/protocols/http/data.txt'
  },
  proxifly_socks4: {
    name: 'Proxifly SOCKS4',
    url: 'https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/protocols/socks4/data.txt'
  },
  proxifly_socks5: {
    name: 'Proxifly SOCKS5',
    url: 'https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/protocols/socks5/data.txt'
  },
  geonode_json: {
    name: 'Geonode API',
    url: 'https://proxylist.geonode.com/api/proxy-list?limit=500&page=1&sort_by=lastChecked&sort_type=desc'
  },
  komutan_http: {
    name: 'Komutan234 HTTP',
    url: 'https://raw.githubusercontent.com/komutan234/Proxy-List-Free/main/proxies/http.txt'
  },
  komutan_socks4: {
    name: 'Komutan234 SOCKS4',
    url: 'https://raw.githubusercontent.com/komutan234/Proxy-List-Free/main/proxies/socks4.txt'
  },
  komutan_socks5: {
    name: 'Komutan234 SOCKS5',
    url: 'https://raw.githubusercontent.com/komutan234/Proxy-List-Free/main/proxies/socks5.txt'
  },
  monosans_http: {
    name: 'Monosans HTTP',
    url: 'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt'
  },
  monosans_socks4: {
    name: 'Monosans SOCKS4',
    url: 'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks4.txt'
  },
  monosans_socks5: {
    name: 'Monosans SOCKS5',
    url: 'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt'
  },
  thespeedx_http: {
    name: 'TheSpeedX HTTP',
    url: 'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt'
  },
  thespeedx_socks4: {
    name: 'TheSpeedX SOCKS4',
    url: 'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks4.txt'
  },
  thespeedx_socks5: {
    name: 'TheSpeedX SOCKS5',
    url: 'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks5.txt'
  },
  jetkai_http: {
    name: 'JetKai HTTP',
    url: 'https://raw.githubusercontent.com/jetkai/proxy-list/main/online-proxies/txt/proxies-http.txt'
  },
  jetkai_socks4: {
    name: 'JetKai SOCKS4',
    url: 'https://raw.githubusercontent.com/jetkai/proxy-list/main/online-proxies/txt/proxies-socks4.txt'
  },
  jetkai_socks5: {
    name: 'JetKai SOCKS5',
    url: 'https://raw.githubusercontent.com/jetkai/proxy-list/main/online-proxies/txt/proxies-socks5.txt'
  },
  hookzof_socks5: {
    name: 'HookzOF SOCKS5',
    url: 'https://raw.githubusercontent.com/hookzof/socks5_list/master/proxy.txt'
  },
  roosterkid_http: {
    name: 'RoosterKid HTTP',
    url: 'https://raw.githubusercontent.com/roosterkid/openproxylist/main/HTTPS_RAW.txt'
  },
  roosterkid_socks4: {
    name: 'RoosterKid SOCKS4',
    url: 'https://raw.githubusercontent.com/roosterkid/openproxylist/main/SOCKS4_RAW.txt'
  },
  roosterkid_socks5: {
    name: 'RoosterKid SOCKS5',
    url: 'https://raw.githubusercontent.com/roosterkid/openproxylist/main/SOCKS5_RAW.txt'
  },
  sunny9577_all: {
    name: 'Sunny9577 All',
    url: 'https://raw.githubusercontent.com/sunny9577/proxy-scraper/master/proxies.txt'
  },
  clarketm_all: {
    name: 'Clarketm All',
    url: 'https://raw.githubusercontent.com/clarketm/proxy-list/master/proxy-list-raw.txt'
  },
  mmpx12_http: {
    name: 'MMPX12 HTTP',
    url: 'https://raw.githubusercontent.com/mmpx12/proxy-list/master/http.txt'
  }
};

function ensureFile(file, fallback = '') {
  const full = path.join(__dirname, file);
  if (!fs.existsSync(full)) {
    fs.writeFileSync(full, fallback, 'utf8');
  }
  return full;
}

function isValidProxy(line) {
  const clean = String(line || '').trim();
  if (!clean || clean.startsWith('#') || clean.startsWith('<') || clean.startsWith('{')) return false;
  return /^(https?:\/\/|socks[45]:\/\/)?([^\s:@]+:[^\s:@]+@)?(\d{1,3}\.){3}\d{1,3}:\d{2,5}(:[^\s:]+:[^\s:]+)?$/i.test(clean);
}

const protoFor = (id) =>
  /socks5/.test(id) ? 'socks5' : /socks4/.test(id) ? 'socks4' : (/http/.test(id) || /^(sunny9577|clarketm)/.test(id)) ? 'http' : '';
const withProto = (p, def) => (/^[a-z0-9]+:\/\//i.test(p) || !def ? p : `${def}://${p}`);

function extractProxiesFromPayload(data, defProto = '') {
  const found = [];
  if (data && typeof data === 'object' && Array.isArray(data.data)) {
    for (const item of data.data) {
      if (item?.ip && item?.port) {
        const proto = Array.isArray(item.protocols) && item.protocols[0] ? item.protocols[0] : defProto;
        found.push(withProto(`${item.ip}:${item.port}`, proto));
      }
    }
    return found.filter(isValidProxy);
  }
  const rawText = typeof data === 'string' ? data : JSON.stringify(data || '');
  for (const l of rawText.split(/\r?\n/)) {
    const clean = l.trim().replace(/^["',]+|["',]+$/g, '');
    if (isValidProxy(clean)) found.push(withProto(clean, defProto));
  }
  return found;
}

function getProxies() {
  const full = ensureFile('proxies.txt');
  return fs.readFileSync(full, 'utf8')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(isValidProxy);
}

function saveProxies(list) {
  const unique = [...new Set(list.map(x => x.trim()).filter(isValidProxy))];
  const full = ensureFile('proxies.txt');
  fs.writeFileSync(full, unique.join('\n') + (unique.length ? '\n' : ''), 'utf8');
  cooldowns.clear();
  hostCooldowns.clear();
  badProxies.clear();
  proxyCursor = 0;
  return unique.length;
}

const hashKey = (k) => crypto.createHash('sha256').update(String(k)).digest('hex');

function getKeys() {
  const full = path.join(__dirname, 'keys.json');
  if (!fs.existsSync(full)) {
    const adminKey = 'noir-' + crypto.randomBytes(16).toString('hex');
    const db = { [hashKey(adminKey)]: { label: 'admin', role: 'admin', active: true } };
    fs.writeFileSync(full, JSON.stringify(db, null, 2), 'utf8');
    console.log('\n=== FIRST RUN: admin access key (shown only once) ===\n' + adminKey + '\n====================================================\n');
    return db;
  }
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

function parseProxyTarget(raw) {
  let target = String(raw || '').trim();
  if (!/^(https?|socks[45]):\/\//i.test(target)) {
    const parts = target.split(':');
    if (parts.length === 4) {
      target = `http://${encodeURIComponent(parts[2])}:${encodeURIComponent(parts[3])}@${parts[0]}:${parts[1]}`;
    } else if (parts.length === 2) {
      target = `http://${parts[0]}:${parts[1]}`;
    }
  }
  return target;
}

function buildAgents(raw, timeoutMs = 4000) {
  if (!raw) return { httpAgent: null, httpsAgent: null };
  const target = parseProxyTarget(raw);
  if (/^socks/i.test(target)) {
    const sock = new SocksProxyAgent(target, { timeout: timeoutMs });
    return { httpAgent: sock, httpsAgent: sock };
  }
  return {
    httpAgent: new HttpProxyAgent(target),
    httpsAgent: new HttpsProxyAgent(target)
  };
}

// Discord rate-limits by IP, not by ip:port. Several "proxies" in a list are often the same host
// (or the same /24 block), so cool-downs and rotation must work on hosts / subnets.
const hostOf = (p) => String(p).replace(/^[a-z0-9]+:\/\//i, '').replace(/^.*@/, '').split(':')[0].toLowerCase();
const subnetOf = (h) => (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) ? h.split('.').slice(0, 3).join('.') : h);
const readyAt = (p) => Math.max(cooldowns.get(p) || 0, hostCooldowns.get(hostOf(p)) || 0);

function pickProxy(list, avoidSubnets = new Set()) {
  if (!list.length) return null;
  const now = Date.now();
  const ready = (p) => readyAt(p) <= now;
  let pool = list.filter((p) => !badProxies.has(p) && ready(p));
  if (!pool.length) pool = list.filter(ready);   // second chance for "bad" ones, but never cooling ones
  if (!pool.length) return null;
  // prefer a different /24 than the ones already tried for this request, and pick at random
  // (the pool file is sorted by speed, so round-robin would hit neighbours from the same datacenter)
  const fresh = pool.filter((p) => !avoidSubnets.has(subnetOf(hostOf(p))));
  const from = fresh.length ? fresh : pool;
  return from[(Math.random() * from.length) | 0];
}

// seconds until the first proxy in the list is usable again
function nextReadyIn(list) {
  const now = Date.now();
  let min = Infinity;
  for (const p of list) min = Math.min(min, Math.max(0, readyAt(p) - now));
  return Number.isFinite(min) ? Math.ceil(min / 1000) : 0;
}

function poolShape(list) {
  const hosts = new Set(list.map(hostOf));
  return { proxies: list.length, uniqueHosts: hosts.size, uniqueSubnets: new Set([...hosts].map(subnetOf)).size };
}

const outcomes = { http: { ok: 0, r429: 0, fail: 0 }, socks4: { ok: 0, r429: 0, fail: 0 }, socks5: { ok: 0, r429: 0, fail: 0 }, direct: { ok: 0, r429: 0, fail: 0 } };
const protoOf = (p) => (!p ? 'direct' : p.startsWith('socks5') ? 'socks5' : p.startsWith('socks4') ? 'socks4' : 'http');
const tally = (p, kind) => { outcomes[protoOf(p)][kind]++; };

const failCount = new Map();
function markFail(p) {
  const n = (failCount.get(p) || 0) + 1;
  failCount.set(p, n);
  cooldowns.set(p, Date.now() + 60000);
  if (n >= 2) badProxies.add(p);
}
function markOk(p) {
  failCount.delete(p);
  badProxies.delete(p);
  cooldowns.delete(p);
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TRACE_URL = 'https://www.cloudflare.com/cdn-cgi/trace';   // neutral connectivity check
const DISCORD_URL = 'https://discord.com/api/v9/experiments';

async function probe(raw, timeoutMs, url, isOk) {
  const start = Date.now();
  const { httpAgent, httpsAgent } = buildAgents(raw, timeoutMs);
  try {
    const r = await axios.get(url, {
      proxy: false, httpAgent, httpsAgent, timeout: timeoutMs, maxRedirects: 0,
      validateStatus: () => true, headers: { 'User-Agent': UA }
    });
    return { raw, ok: isOk(r), status: r.status, ms: Date.now() - start };
  } catch {
    return { raw, ok: false, status: 0, ms: timeoutMs };
  } finally {
    httpAgent?.destroy?.();
    httpsAgent?.destroy?.();
  }
}
const probeReachable = (raw, t) => probe(raw, t, TRACE_URL, (r) => r.status === 200);
const probeDiscord = (raw, t) => probe(raw, t, DISCORD_URL, (r) => r.status === 200 && r.data && typeof r.data === 'object');

let pruneJob = null;
function startPrune({ concurrency = 200, timeoutMs = 4000 } = {}) {
  if (pruneJob?.running) return pruneJob;
  const list = getProxies();
  const job = { running: true, cancel: false, total: list.length, tested: 0, reachable: 0, blocked: 0, alive: 0, fastestMs: null, startedAt: Date.now(), elapsedMs: 0, removed: 0 };
  pruneJob = job;
  (async () => {
    const alive = [];
    const finished = new Set();
    let idx = 0;

    const checkpoint = () => {
      const keep = new Set(alive.map((x) => x.raw));
      const rest = list.filter((p) => !finished.has(p));
      const sorted = [...alive].sort((x, y) => x.ms - y.ms).map((x) => x.raw);
      fs.writeFileSync(path.join(__dirname, 'proxies.txt'), [...new Set([...sorted, ...rest])].join('\n') + '\n', 'utf8');
    };
    const cpTimer = setInterval(() => { try { checkpoint(); } catch (e) { console.error(e); } }, 20000);
    async function worker() {
      while (idx < list.length && !job.cancel) {
        const cur = list[idx++];
        // stage 1: does the proxy work at all? (neutral host, nothing sent to Discord)
        const r1 = await probeReachable(cur, timeoutMs);
        job.tested++;
        if (r1.ok) {
          job.reachable++;
          // stage 2: only working proxies are tried against Discord
          const r = await probeDiscord(cur, timeoutMs);
          if (r.ok) {
            alive.push({ raw: cur, ms: r1.ms + r.ms });
            job.alive = alive.length;
            if (job.fastestMs === null || r.ms < job.fastestMs) job.fastestMs = r.ms;
          } else {
            job.blocked++;
          }
        }
        finished.add(cur);
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
    clearInterval(cpTimer);
    alive.sort((x, y) => x.ms - y.ms);
    const untested = list.slice(idx); // if cancelled, keep what we did not test
    const kept = saveProxies([...alive.map((x) => x.raw), ...untested]);
    job.removed = Math.max(0, list.length - kept);
    job.elapsedMs = Date.now() - job.startedAt;
    job.running = false;
  })().catch((e) => { console.error(e); job.running = false; });
  return job;
}
const jobView = (j) => j && ({ running: j.running, total: j.total, tested: j.tested, reachable: j.reachable, blocked: j.blocked, alive: j.alive, removed: j.removed, fastestMs: j.fastestMs, elapsedMs: j.running ? Date.now() - j.startedAt : j.elapsedMs });

async function syncFromApis({ providerId = 'all', replace = false, customUrls = [] } = {}) {
  const envUrls = String(process.env.PROXY_API_URLS || '')
    .split(/\r?\n|,/)
    .map(u => u.trim())
    .filter(u => /^https?:\/\//i.test(u));

  const cleanCustomUrls = (Array.isArray(customUrls) ? customUrls : String(customUrls || '').split(/\r?\n|,/))
    .map(u => String(u || '').trim())
    .filter(u => /^https?:\/\//i.test(u));

  let selectedTargets = [];
  if (providerId === 'all') {
    selectedTargets = Object.entries(PROXY_PROVIDERS).map(([id, p]) => ({ id, name: p.name, url: p.url, proto: protoFor(id) }));
  } else if (PROXY_PROVIDERS[providerId]) {
    const p = PROXY_PROVIDERS[providerId];
    selectedTargets = [{ id: providerId, name: p.name, url: p.url, proto: protoFor(providerId) }];
  }

  for (const u of cleanCustomUrls) {
    if (await isSafePublicUrl(u)) selectedTargets.push({ id: 'custom', name: 'Custom URL', url: u });
  }
  for (const u of envUrls) selectedTargets.push({ id: 'env', name: 'ENV URL', url: u });
  if (!selectedTargets.length) {
    selectedTargets = Object.entries(PROXY_PROVIDERS).map(([id, p]) => ({ id, name: p.name, url: p.url, proto: protoFor(id) }));
  }

  const pool = new Set(replace ? [] : getProxies());
  const report = [];

  await Promise.all(
    selectedTargets.map(async (target) => {
      try {
        const r = await axios.get(target.url, {
          timeout: 10000,
          maxRedirects: 2,
          maxContentLength: 5 * 1024 * 1024,
          headers: { 'User-Agent': 'Mozilla/5.0' }
        });
        const extracted = extractProxiesFromPayload(r.data, target.proto || '');
        for (const px of extracted) pool.add(px);
        report.push({ name: target.name, ok: true, count: extracted.length });
      } catch (err) {
        report.push({ name: target.name, ok: false, error: err.code || err.message });
      }
    })
  );

  const totalCount = saveProxies([...pool]);
  return {
    ok: true,
    provider: providerId,
    sourcesTried: selectedTargets.length,
    totalCount,
    report
  };
}

function requireAuth(req, res, next) {
  const key = String(req.headers['x-access-key'] || req.body?.key || '').trim();
  const meta = key ? getKeys()[hashKey(key)] : null;
  if (!meta || !meta.active) {
    return res.status(401).json({ error: 'Invalid or inactive key.' });
  }
  req.keyMeta = meta;
  next();
}

function requireAdmin(req, res, next) {
  if (req.keyMeta?.role !== 'admin') return res.status(403).json({ error: 'Admin key required.' });
  next();
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((err) => {
  console.error(err);
  res.status(500).json({ error: 'Server error.' });
});

// SSRF guard for user-supplied proxy list URLs
function isPrivateIp(ip) {
  if (net.isIPv6(ip)) return ip === '::1' || /^(fc|fd|fe80)/i.test(ip) || ip.startsWith('::ffff:');
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224;
}
async function isSafePublicUrl(u) {
  try {
    const url = new URL(u);
    if (url.protocol !== 'https:') return false;
    const addrs = await dns.lookup(url.hostname, { all: true });
    return addrs.length > 0 && addrs.every((a) => !isPrivateIp(a.address));
  } catch { return false; }
}

app.get('/api/providers', requireAuth, (req, res) => {
  res.json({
    providers: Object.entries(PROXY_PROVIDERS).map(([id, p]) => ({
      id,
      name: p.name,
      url: p.url
    }))
  });
});

app.post('/api/auth', requireAuth, (req, res) => {
  res.json({
    ok: true,
    label: req.keyMeta.label,
    role: req.keyMeta.role || 'user',
    proxyCount: getProxies().length,
    providerCount: Object.keys(PROXY_PROVIDERS).length
  });
});

app.get('/api/proxies', requireAuth, requireAdmin, (req, res) => {
  res.json({
    raw: fs.readFileSync(ensureFile('proxies.txt'), 'utf8'),
    count: getProxies().length
  });
});

app.post('/api/proxies', requireAuth, requireAdmin, (req, res) => {
  const raw = String(req.body?.raw || '');
  const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  const count = saveProxies(lines);
  res.json({ ok: true, count });
});

app.post('/api/proxies/sync', requireAuth, requireAdmin, wrap(async (req, res) => {
  const result = await syncFromApis({
    providerId: String(req.body?.provider || 'all').trim(),
    replace: Boolean(req.body?.replace),
    customUrls: req.body?.apiUrls || ''
  });
  res.json(result);
}));

app.post('/api/proxies/test', requireAuth, requireAdmin, (req, res) => {
  if (req.body?.cancel && pruneJob?.running) { pruneJob.cancel = true; return res.json({ ok: true, job: jobView(pruneJob) }); }
  const concurrency = Math.min(300, Math.max(20, Number(req.body?.concurrency) || 200));
  const timeoutMs = Math.min(8000, Math.max(1500, Number(req.body?.timeoutMs) || 4000));
  res.json({ ok: true, job: jobView(startPrune({ concurrency, timeoutMs })) });
});

app.get('/api/proxies/test', requireAuth, requireAdmin, (req, res) => {
  res.json({ ok: true, job: jobView(pruneJob) || null });
});

app.post('/api/check', requireAuth, wrap(async (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const routing = String(req.body?.routing || (req.body?.useProxy === false ? 'direct' : 'proxy')).toLowerCase();
  const useProxy = routing !== 'direct';

  if (!/^[a-z0-9_.]{2,32}$/.test(username) || username.includes('..')) {
    return res.json({ username, status: 'invalid', lane: 'local' });
  }

  let proxies = getProxies();
  if (useProxy && routing === 'api' && proxies.length === 0) {
    if (!autoSyncPromise) {
      autoSyncPromise = syncFromApis({
        providerId: String(req.body?.provider || 'all').trim(),
        replace: false,
        customUrls: req.body?.apiUrls || ''
      }).finally(() => {
        autoSyncPromise = null;
      });
    }
    await autoSyncPromise;
    proxies = getProxies();
  }

  if (useProxy && proxies.length === 0) {
    // never silently fall back to the server's own IP
    return res.json({ username, status: 'proxy_error', code: 'NO_PROXIES', lane: '-' });
  }

  const MAX_FAILOVER = 6;
  const tried = new Set();
  const triedSubnets = new Set();
  const attempts = useProxy && proxies.length > 0 ? MAX_FAILOVER : 1;
  let lastCode = 'NET_ERR';
  let lastLane = 'direct';
  let sawRate = false;
  let lastRetry = 3;

  for (let i = 0; i < attempts; i++) {
    let chosen = null;
    let agents = { httpAgent: null, httpsAgent: null };
    let lane = 'direct';

    if (useProxy && proxies.length > 0) {
      chosen = pickProxy(proxies.filter((p) => !tried.has(p)), triedSubnets);
      if (!chosen) {
        if (i === 0) {
          return res.json({ username, status: 'ratelimit', retryAfter: Math.min(60, Math.max(3, nextReadyIn(proxies))), lane: 'pool cooling' });
        }
        break;
      }
      tried.add(chosen);
      triedSubnets.add(subnetOf(hostOf(chosen)));
      agents = buildAgents(chosen, 5000);
      lane = chosen.includes('@') ? chosen.split('@')[1] : chosen;
    }
    lastLane = lane;

    try {
      const r = await axios.post(
        `${process.env.DISCORD_BASE || 'https://discord.com'}/api/v9/unique-username/username-attempt-unauthed`,
        { username },
        {
          proxy: false,
          headers: {
            'Content-Type': 'application/json',
            'Accept': '*/*',
            'Accept-Language': 'en-US,en;q=0.9',
            'X-Discord-Locale': 'en-US',
            'Origin': 'https://discord.com',
            'Referer': 'https://discord.com/',
            'User-Agent': UA
          },
          httpAgent: agents.httpAgent,
          httpsAgent: agents.httpsAgent,
          timeout: 5000,
          validateStatus: () => true
        }
      );

      if (r.status === 429) {
        const retryAfter = Number(r.data?.retry_after) || 3;
        tally(chosen, 'r429');
        if (chosen) {
          const until = Date.now() + Math.max(5000, Math.min(2 * 3600 * 1000, retryAfter * 1000));
          cooldowns.set(chosen, until);
          hostCooldowns.set(hostOf(chosen), until);
          sawRate = true; lastRetry = retryAfter;
          continue;                      // same behaviour as the python tool: try the next proxy right away
        }
        return res.json({ username, status: 'ratelimit', retryAfter, lane });
      }

      if (r.status === 200 && typeof r.data?.taken === 'boolean') {
        if (chosen) markOk(chosen);
        tally(chosen, 'ok');
        if (!r.data.taken) {
          const isNew = recordHit(username, req.keyMeta.label);
          if (isNew) notifyHit(username, req.keyMeta.label);
        }
        return res.json({ username, status: r.data.taken ? 'taken' : 'available', lane });
      }

      // anything else through a proxy (403 block page, 407, 5xx, garbage) = bad proxy -> fail over
      lastCode = r.status;
      tally(chosen, 'fail');
      if (chosen) { markFail(chosen); continue; }
      return res.json({ username, status: 'error', code: r.status, lane });
    } catch (err) {
      lastCode = err?.code || 'NET_ERR';
      tally(chosen, 'fail');
      if (chosen) { markFail(chosen); continue; }
      return res.json({ username, status: 'proxy_error', code: lastCode, lane });
    } finally {
      agents.httpAgent?.destroy?.();
      agents.httpsAgent?.destroy?.();
    }
  }
  if (sawRate) return res.json({ username, status: 'ratelimit', retryAfter: Math.min(10, Math.max(2, lastRetry)), lane: 'all tried: 429' });
  return res.json({ username, status: 'proxy_error', code: lastCode, lane: lastLane });
}));


// ---------- persistent data: hits + settings ----------
const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

function readJson(name, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8')); } catch { return fallback; }
}
function writeJson(name, obj) {
  const f = path.join(DATA_DIR, name);
  fs.writeFileSync(f + '.tmp', JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(f + '.tmp', f);
}

let hitsDb = readJson('hits.json', []);
let settings = { webhookUrl: '', notify: true, telegramToken: '', telegramChatId: '', ...readJson('settings.json', {}) };
const saveSettings = () => writeJson('settings.json', settings);

function recordHit(username, by) {
  if (hitsDb.some((h) => h.username === username)) return false;
  hitsDb.unshift({ username, at: new Date().toISOString(), by });
  if (hitsDb.length > 5000) hitsDb.length = 5000;
  writeJson('hits.json', hitsDb);
  return true;
}

// ---------- discord webhook ----------
const WEBHOOK_HOSTS = new Set(['discord.com', 'discordapp.com', 'canary.discord.com', 'ptb.discord.com']);
function parseWebhook(u) {
  try {
    const url = new URL(String(u).trim());
    const m = url.pathname.match(/^\/api(?:\/v\d+)?\/webhooks\/(\d+)\/[\w-]+$/);
    if (url.protocol !== 'https:' || !WEBHOOK_HOSTS.has(url.hostname) || !m) return null;
    return { href: url.origin + url.pathname, id: m[1] };
  } catch { return null; }
}
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

let hookChain = Promise.resolve();   // serialise sends: discord allows ~5 webhook posts / 2s
async function postWebhook(embed) {
  const hook = parseWebhook(settings.webhookUrl);
  if (!hook) return { ok: false, error: 'No valid webhook set.' };
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await axios.post(hook.href, { username: 'Noir Checker', embeds: [embed] }, { timeout: 8000, validateStatus: () => true });
    if (r.status === 429) { await sleepMs(Math.min(5000, (Number(r.data?.retry_after) || 1) * 1000)); continue; }
    return r.status >= 200 && r.status < 300 ? { ok: true } : { ok: false, error: `Discord answered HTTP ${r.status}` };
  }
  return { ok: false, error: 'Rate limited by Discord webhook.' };
}
// ---------- telegram ----------
const TG_BASE = process.env.TELEGRAM_BASE || 'https://api.telegram.org';
const TG_TOKEN_RE = /^\d{6,12}:[A-Za-z0-9_-]{30,50}$/;
const TG_CHAT_RE = /^(-?\d{5,20}|@[A-Za-z]\w{4,31})$/;
const tgReady = () => TG_TOKEN_RE.test(settings.telegramToken) && TG_CHAT_RE.test(settings.telegramChatId);
const escHtml = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

async function postTelegram(text) {
  if (!tgReady()) return { ok: false, error: 'Telegram is not configured.' };
  const r = await axios.post(`${TG_BASE}/bot${settings.telegramToken}/sendMessage`,
    { chat_id: settings.telegramChatId, text, parse_mode: 'HTML', disable_web_page_preview: true },
    { timeout: 8000, validateStatus: () => true });
  return r.status === 200 && r.data?.ok ? { ok: true } : { ok: false, error: `Telegram: ${r.data?.description || 'HTTP ' + r.status}` };
}
let tgChain = Promise.resolve();
function notifyTelegram(username, by) {
  if (!settings.notify || !tgReady()) return;
  tgChain = tgChain
    .then(() => postTelegram(`🟢 <b>Username available</b>\n<code>@${escHtml(username)}</code>\n<i>${escHtml(by)}</i>`))
    .then((r) => { if (!r.ok) console.error('[telegram]', r.error); })
    .then(() => sleepMs(400))
    .catch((e) => console.error('[telegram]', e?.code || e?.message));
}

function notifyHit(username, by) {
  notifyTelegram(username, by);
  if (!settings.notify || !settings.webhookUrl) return;
  hookChain = hookChain
    .then(() => postWebhook({
      title: 'Username available',
      description: `**@${username}**`,
      color: 0x7ef2a6,
      footer: { text: `Noir Checker · ${by}` },
      timestamp: new Date().toISOString()
    }))
    .then((r) => { if (!r.ok) console.error('[webhook]', r.error); })
    .then(() => sleepMs(500))
    .catch((e) => console.error('[webhook]', e?.code || e?.message));
}

function saveKeys(db) { fs.writeFileSync(path.join(__dirname, 'keys.json'), JSON.stringify(db, null, 2), 'utf8'); }

app.get('/api/hits', requireAuth, (req, res) => res.json({ hits: hitsDb }));
app.delete('/api/hits', requireAuth, requireAdmin, (req, res) => { hitsDb = []; writeJson('hits.json', hitsDb); res.json({ ok: true }); });

app.get('/api/settings', requireAuth, requireAdmin, (req, res) => {
  const hook = parseWebhook(settings.webhookUrl);
  res.json({
    webhookSet: !!hook, webhookPreview: hook ? `discord.com/api/webhooks/${hook.id}/••••••••` : '', notify: !!settings.notify,
    telegramSet: tgReady(), telegramPreview: tgReady() ? `bot ${settings.telegramToken.split(':')[0]}:•••• → chat ${settings.telegramChatId}` : ''
  });
});
app.post('/api/settings', requireAuth, requireAdmin, (req, res) => {
  const { webhookUrl, notify, telegramToken, telegramChatId } = req.body || {};
  if (telegramToken !== undefined || telegramChatId !== undefined) {
    const t = String(telegramToken ?? '').trim(), c = String(telegramChatId ?? '').trim();
    if (!t && !c) { settings.telegramToken = ''; settings.telegramChatId = ''; }
    else {
      if (!TG_TOKEN_RE.test(t)) return res.status(400).json({ error: 'Bot token format is wrong (123456789:AA...).' });
      if (!TG_CHAT_RE.test(c)) return res.status(400).json({ error: 'Chat ID must be a number (e.g. 123456789 or -100123...) or @channelname.' });
      settings.telegramToken = t; settings.telegramChatId = c;
    }
  }
  if (webhookUrl !== undefined) {
    if (String(webhookUrl).trim() === '') settings.webhookUrl = '';
    else {
      const hook = parseWebhook(webhookUrl);
      if (!hook) return res.status(400).json({ error: 'Not a valid Discord webhook URL (https://discord.com/api/webhooks/ID/TOKEN).' });
      settings.webhookUrl = String(webhookUrl).trim();
    }
  }
  if (typeof notify === 'boolean') settings.notify = notify;
  saveSettings();
  res.json({ ok: true, webhookSet: !!parseWebhook(settings.webhookUrl), telegramSet: tgReady(), notify: settings.notify });
});
app.post('/api/webhook/test', requireAuth, requireAdmin, wrap(async (req, res) => {
  const r = await postWebhook({ title: 'Webhook connected', description: 'Noir Checker can reach this channel. Hits will appear here.', color: 0xf4f3f7, timestamp: new Date().toISOString() });
  res.status(r.ok ? 200 : 502).json(r);
}));

app.post('/api/telegram/test', requireAuth, requireAdmin, wrap(async (req, res) => {
  const r = await postTelegram('✅ <b>Noir Checker</b> connected. Hits will appear here.');
  res.status(r.ok ? 200 : 502).json(r);
}));

// key management (admin)
app.get('/api/keys', requireAuth, requireAdmin, (req, res) => {
  const db = getKeys();
  res.json({ keys: Object.entries(db).map(([h, m]) => ({ id: h.slice(0, 12), label: m.label, role: m.role || 'user', active: !!m.active, createdAt: m.createdAt || null })) });
});
app.post('/api/keys', requireAuth, requireAdmin, (req, res) => {
  const label = String(req.body?.label || '').replace(/[^\w .-]/g, '').slice(0, 40) || 'key';
  const role = req.body?.role === 'admin' ? 'admin' : 'user';
  const key = 'noir-' + crypto.randomBytes(16).toString('hex');
  const db = getKeys();
  db[hashKey(key)] = { label, role, active: true, createdAt: new Date().toISOString() };
  saveKeys(db);
  res.json({ ok: true, key, label, role });   // the only time the plain key is ever shown
});
function lastActiveAdminGuard(db, hash) {
  const target = db[hash];
  if (!(target?.role === 'admin' && target.active)) return false;
  return !Object.entries(db).some(([h, m]) => h !== hash && m.role === 'admin' && m.active);
}
app.post('/api/keys/:id/toggle', requireAuth, requireAdmin, (req, res) => {
  const db = getKeys();
  const hash = Object.keys(db).find((h) => h.startsWith(req.params.id));
  if (!hash) return res.status(404).json({ error: 'Key not found.' });
  if (lastActiveAdminGuard(db, hash)) return res.status(400).json({ error: 'Cannot disable the last active admin key.' });
  db[hash].active = !db[hash].active;
  saveKeys(db);
  res.json({ ok: true, active: db[hash].active });
});
app.delete('/api/keys/:id', requireAuth, requireAdmin, (req, res) => {
  const db = getKeys();
  const hash = Object.keys(db).find((h) => h.startsWith(req.params.id));
  if (!hash) return res.status(404).json({ error: 'Key not found.' });
  if (lastActiveAdminGuard(db, hash)) return res.status(400).json({ error: 'Cannot delete the last active admin key.' });
  delete db[hash];
  saveKeys(db);
  res.json({ ok: true });
});
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

app.get('/api/status', requireAuth, (req, res) => {
  res.json({
    uptimeSec: Math.round(process.uptime()),
    ...poolShape(getProxies()),
    badProxies: badProxies.size,
    coolingDown: getProxies().filter((p) => readyAt(p) > Date.now()).length,
    hits: hitsDb.length,
    outcomes,
    webhook: !!parseWebhook(settings.webhookUrl) && !!settings.notify,
    telegram: tgReady() && !!settings.notify
  });
});

app.get('/status', (req, res) => res.sendFile(path.join(__dirname, 'public', 'status.html')));

getKeys(); // generate admin key on first boot
const PORT = Number(process.env.PORT) || 8080;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`keys file: ${path.join(__dirname, 'keys.json')} (${Object.keys(getKeys()).length} keys)`);
  console.log(`Noir Checker live on port ${PORT} (providers: ${Object.keys(PROXY_PROVIDERS).length}, proxies: ${getProxies().length})`);
});
