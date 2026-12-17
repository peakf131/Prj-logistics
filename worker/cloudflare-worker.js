/* PRJ Logistics Ltd - server for Cloudflare Workers. Paste this whole file into the Worker editor.
   Built from the Google Apps Script version. */
/* ===================== PRJ Logistics server on Cloudflare Workers =====================
   Runtime layer: gives the business code (ported from the Google Apps Script) the same
   building blocks it used before (sheets, cache, settings, email, web requests),
   but backed by Cloudflare D1 (database) and Resend (email).
   ======================================================================================= */

/* ---------- small helpers ---------- */
const enc = new TextEncoder();
function b64ToBytes(b64) { const s = atob(b64); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
function bytesToB64(u) { let s = ''; const CH = 0x8000; for (let i = 0; i < u.length; i += CH) s += String.fromCharCode.apply(null, u.subarray(i, i + CH)); return btoa(s); }
function toU8(x) {
  if (x instanceof Uint8Array) return x;
  if (typeof x === 'string') return enc.encode(x);
  if (Array.isArray(x)) return Uint8Array.from(x.map(b => b & 255));
  return enc.encode(String(x));
}
const signed = u => Array.from(u, b => (b > 127 ? b - 256 : b));

/* ---------- SHA-256 and HMAC (synchronous, same results as Google Apps Script) ---------- */
const K256 = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
function sha256(msg) {
  msg = toU8(msg);
  const l = msg.length, nb = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(nb);
  m.set(msg); m[l] = 0x80;
  const bits = l * 8, dv = new DataView(m.buffer);
  dv.setUint32(nb - 4, bits >>> 0); dv.setUint32(nb - 8, Math.floor(bits / 0x100000000));
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a, h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  for (let o = 0; o < nb; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K256[i] + w[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const mj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + mj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  const out = new Uint8Array(32), od = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((v, i) => od.setUint32(i * 4, v >>> 0));
  return out;
}
function hmacSha256(message, key) {
  let k = toU8(key);
  if (k.length > 64) k = sha256(k);
  const kp = new Uint8Array(64); kp.set(k);
  const ip = new Uint8Array(64), op = new Uint8Array(64);
  for (let i = 0; i < 64; i++) { ip[i] = kp[i] ^ 0x36; op[i] = kp[i] ^ 0x5c; }
  const m = toU8(message), inner = new Uint8Array(64 + m.length); inner.set(ip); inner.set(m, 64);
  const ih = sha256(inner), outer = new Uint8Array(96); outer.set(op); outer.set(ih, 64);
  return sha256(outer);
}

/* ---------- dates (Europe/London) in the formats the business code uses ---------- */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function tzParts(d, tz) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz || 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' });
  const p = {}; f.formatToParts(d).forEach(x => { p[x.type] = x.value; });
  let off = String(p.timeZoneName || 'GMT').replace('GMT', '');
  if (!off) off = 'Z';
  return { y: p.year, M: p.month, d: p.day, H: p.hour, m: p.minute, s: p.second, off: off };
}
function formatDate(date, tz, pattern) {
  const d = date instanceof Date ? date : new Date(date);
  const p = tzParts(d, tz);
  return String(pattern).replace(/'[^']*'|yyyy|EEEE|EEE|MMMM|MMM|MM|dd|d|HH|mm|ss|XXX/g, t => {
    if (t[0] === "'") return t.slice(1, -1);
    switch (t) {
      case 'yyyy': return p.y; case 'MMM': return MONTHS[+p.M - 1]; case 'MM': return p.M;
      case 'dd': return p.d; case 'd': return String(+p.d); case 'HH': return p.H; case 'mm': return p.m;
      case 'ss': return p.s; case 'XXX': return p.off;
      case 'EEEE': return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(Date.UTC(+p.y, +p.M - 1, +p.d)).getUTCDay()];
      case 'MMMM': return ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][+p.M - 1];
      case 'EEE': return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(+p.y, +p.M - 1, +p.d)).getUTCDay()];
    }
    return t;
  });
}

/* ---------- values stored in the database: dates survive the round trip ---------- */
const pack = rows => JSON.stringify(rows, function (k, v) { const raw = this[k]; return raw instanceof Date ? { $d: raw.toISOString() } : v; });
const unpack = s => JSON.parse(s, (k, v) => (v && typeof v === 'object' && typeof v.$d === 'string' && Object.keys(v).length === 1) ? new Date(v.$d) : v);
const clone = v => (v instanceof Date ? new Date(v.getTime()) : v);

/* ---------- one "sheet" (a table of rows), loaded at the start of a request, saved at the end ---------- */
class Sheet {
  constructor(rt, name, rows, ids) { this.rt = rt; this.name = name; this.rows = rows || []; this.ids = ids || []; this.dirty = new Set(); this.deleted = []; }
  getName() { return this.name; }
  getLastRow() { return this.rows.length; }
  getMaxColumns() { let m = 26; this.rows.forEach(r => { if (r.length > m) m = r.length; }); return m; }
  getDataRange() { const w = this.getMaxColumns(); return { getValues: () => this.rows.map(r => { const o = r.map(clone); while (o.length < w) o.push(''); return o; }) }; }
  _row(i) { while (this.rows.length < i) { this.rows.push([]); this.ids.push(null); } return this.rows[i - 1]; }
  _mark(i) { this.dirty.add(i - 1); }
  getRange(r, c, nr, nc) {
    nr = nr || 1; nc = nc || 1; const sh = this;
    return {
      getValue: () => { const row = sh.rows[r - 1] || []; const v = row[c - 1]; return v === undefined || v === null ? '' : clone(v); },
      getValues: () => { const out = []; for (let i = 0; i < nr; i++) { const row = sh.rows[r - 1 + i] || []; const o = []; for (let j = 0; j < nc; j++) { const v = row[c - 1 + j]; o.push(v === undefined || v === null ? '' : clone(v)); } out.push(o); } return out; },
      setValue: v => { const row = sh._row(r); while (row.length < c - 1) row.push(''); row[c - 1] = v; sh._mark(r); },
      setValues: vs => { vs.forEach((vals, i) => { const row = sh._row(r + i); while (row.length < c - 1) row.push(''); vals.forEach((v, j) => { row[c - 1 + j] = v; }); sh._mark(r + i); }); }
    };
  }
  appendRow(arr) { this.rows.push(arr.slice()); this.ids.push(null); this._mark(this.rows.length); }
  deleteRow(n) {
    const id = this.ids[n - 1]; if (id) this.deleted.push(id);
    this.rows.splice(n - 1, 1); this.ids.splice(n - 1, 1);
    const d = new Set(); this.dirty.forEach(i => { if (i < n - 1) d.add(i); else if (i > n - 1) d.add(i - 1); }); this.dirty = d;
  }
  statements(db) {
    const st = [];
    this.deleted.forEach(id => st.push(db.prepare('DELETE FROM rows WHERE id = ?').bind(id)));
    [...this.dirty].sort((a, b) => a - b).forEach(i => {
      const data = pack(this.rows[i]);
      if (this.ids[i]) st.push(db.prepare('UPDATE rows SET data = ? WHERE id = ?').bind(data, this.ids[i]));
      else st.push(db.prepare('INSERT INTO rows (sheet, data) VALUES (?, ?)').bind(this.name, data));
    });
    return st;
  }
}
/* sheets that are only ever added to (Log, Messages): not loaded, rows are just inserted */
class AppendSheet {
  constructor(rt, name) { this.rt = rt; this.name = name; this.added = []; }
  getName() { return this.name; }
  appendRow(arr) { this.added.push(arr.slice()); }
  getLastRow() { return 1; }
  statements(db) { return this.added.map(r => db.prepare('INSERT INTO rows (sheet, data) VALUES (?, ?)').bind(this.name, pack(r))); }
}
const APPEND_ONLY = ['Log'];
const LOADED = ['Deliveries', 'Reviews', 'Clients', 'Problems', 'Messages', 'Notes', 'Invoices', 'Outreach', 'Companies', 'Diary', 'Spending', 'DiaryInvoices', 'Broker', 'Agreements', 'AiOffice'];

/* ---------- the runtime for one request ---------- */
class Runtime {
  constructor(env, ctx, origin) {
    this.env = env; this.ctx = ctx; this.origin = origin; this.db = env.DB;
    this.sheets = {}; this.props = {}; this.propsDirty = {}; this.cache = {}; this.cacheDirty = {};
    this.queue = []; this.photos = []; this.photoDeletes = [];
  }
  async preload() {
    const db = this.db;
    const [rows, props, cache] = await db.batch([
      db.prepare('SELECT id, sheet, data FROM rows WHERE sheet IN (' + LOADED.map(() => '?').join(',') + ') ORDER BY id').bind(...LOADED),
      db.prepare('SELECT k, v FROM props'),
      db.prepare('SELECT k, v FROM cache WHERE exp > ?').bind(Date.now())
    ]);
    const by = {};
    (rows.results || []).forEach(r => { (by[r.sheet] = by[r.sheet] || { rows: [], ids: [] }); by[r.sheet].rows.push(unpack(r.data)); by[r.sheet].ids.push(r.id); });
    Object.keys(by).forEach(n => { this.sheets[n] = new Sheet(this, n, by[n].rows, by[n].ids); });
    APPEND_ONLY.forEach(n => { this.sheets[n] = new AppendSheet(this, n); });
    (props.results || []).forEach(r => { this.props[r.k] = r.v; });
    (cache.results || []).forEach(r => { this.cache[r.k] = r.v; });
  }
  async flush() {
    const db = this.db, st = [];
    Object.values(this.sheets).forEach(s => st.push(...s.statements(db)));
    Object.keys(this.propsDirty).forEach(k => {
      const v = this.props[k];
      st.push(v === undefined ? db.prepare('DELETE FROM props WHERE k = ?').bind(k) : db.prepare('INSERT INTO props (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, String(v)));
    });
    Object.keys(this.cacheDirty).forEach(k => {
      const c = this.cacheDirty[k];
      st.push(c === null ? db.prepare('DELETE FROM cache WHERE k = ?').bind(k) : db.prepare('INSERT INTO cache (k, v, exp) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, exp = excluded.exp').bind(k, c.v, c.exp));
    });
    this.photos.forEach(p => {
      const CH = 900000;
      for (let i = 0, part = 0; i < p.b64.length; i += CH, part++) st.push(db.prepare('INSERT INTO photos (id, part, ref, name, mime, size, created, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(p.id, part, p.ref, p.name, p.mime, p.size, new Date().toISOString(), p.b64.slice(i, i + CH)));
    });
    this.photoDeletes.forEach(id => st.push(db.prepare('DELETE FROM photos WHERE id = ?').bind(id)));
    if (Math.random() < 0.02) st.push(db.prepare('DELETE FROM cache WHERE exp < ?').bind(Date.now()));
    for (let i = 0; i < st.length; i += 50) await db.batch(st.slice(i, i + 50));
  }
}

let RT = null;   // runtime of the request being handled (requests run one at a time, see the lock in fetch)

/* ---------- Google Apps Script building blocks, rebuilt on the runtime ---------- */
const SpreadsheetApp = {
  getActive: () => ({
    getSheetByName: n => RT.sheets[n] || null,
    insertSheet: n => (RT.sheets[n] = APPEND_ONLY.indexOf(n) >= 0 ? new AppendSheet(RT, n) : new Sheet(RT, n, [], []))
  })
};
const PropertiesService = {
  getScriptProperties: () => ({
    getProperty: k => {
      if (RT.props[k] !== undefined && RT.props[k] !== null && RT.props[k] !== '') return RT.props[k];
      const envMap = { tomtom_key: 'TOMTOM_KEY', tg_token: 'TG_TOKEN', tg_chats: 'TG_CHATS' };
      return envMap[k] && RT.env[envMap[k]] ? String(RT.env[envMap[k]]) : null;
    },
    setProperty: (k, v) => { RT.props[k] = String(v); RT.propsDirty[k] = 1; },
    deleteProperty: k => { delete RT.props[k]; RT.propsDirty[k] = 1; },
    getProperties: () => Object.assign({}, RT.props)
  })
};
const CacheService = {
  getScriptCache: () => ({
    get: k => (RT.cache[k] === undefined ? null : RT.cache[k]),
    put: (k, v, ttl) => { RT.cache[k] = String(v); RT.cacheDirty[k] = { v: String(v), exp: Date.now() + (ttl || 600) * 1000 }; },
    remove: k => { delete RT.cache[k]; RT.cacheDirty[k] = null; },
    removeAll: ks => ks.forEach(k => { delete RT.cache[k]; RT.cacheDirty[k] = null; })
  })
};
const LockService = { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) };
const Logger = { log: (...a) => console.log(...a) };
function makeBlob(bytes, type, name) {
  const u = toU8(bytes);
  return { bytes: u, type: type || 'application/octet-stream', name: name || 'file', getBytes: () => signed(u), getContentType() { return this.type; }, getName() { return this.name; } };
}
const Utilities = {
  formatDate: formatDate,
  getUuid: () => crypto.randomUUID(),
  DigestAlgorithm: { SHA_256: 'SHA_256' },
  computeDigest: (alg, x) => signed(sha256(toU8(x))),
  computeHmacSha256Signature: (text, key) => signed(hmacSha256(text, key)),
  newBlob: (data, type, name) => makeBlob(data === undefined ? '' : data, type, name),
  base64Decode: s => b64ToBytes(String(s)),
  base64Encode: x => bytesToB64(toU8(x))
};
const ContentService = { MimeType: { JSON: 'application/json' }, createTextOutput: () => { const o = { c: '', setMimeType() { return o; }, setContent(x) { o.c = x; return o; } }; return o; } };

/* web requests (address lookup, routes, Telegram) */
const UrlFetchApp = {
  fetch: async (url, opts) => {
    opts = opts || {};
    const init = { method: (opts.method || 'get').toUpperCase(), headers: {} };
    if (opts.payload !== undefined) {
      if (typeof opts.payload === 'object') { init.body = new URLSearchParams(opts.payload).toString(); init.headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
      else { init.body = String(opts.payload); if (opts.contentType) init.headers['Content-Type'] = opts.contentType; }
    }
    init.headers['User-Agent'] = 'PRJ-Logistics-Server/1.0 (+https://www.prjlogistics.co.uk)';
    Object.assign(init.headers, opts.headers || {});
    try { init.signal = AbortSignal.timeout(opts.timeoutMs || 12000); } catch (e) {}   // a service that hangs (e.g. the free address search) must not hang the whole request
    try {
      const r = await fetch(url, init), text = await r.text();
      return { getResponseCode: () => r.status, getContentText: () => text };
    } catch (e) { return { getResponseCode: () => 599, getContentText: () => String(e) }; }
  }
};

/* emails go out through Resend after the reply has been sent to the browser */
function queueEmail(o) {
  const env = RT.env, fromAddr = env.MAIL_FROM_ADDRESS || 'contact@prjlogistics.co.uk';
  const attachments = [];
  (o.attachments || []).forEach((b, i) => { if (b && b.bytes) attachments.push({ filename: b.name || ('photo' + (i + 1) + '.jpg'), content: bytesToB64(b.bytes) }); });
  Object.keys(o.inlineImages || {}).forEach(cid => { const b = o.inlineImages[cid]; if (b && b.bytes) attachments.push({ filename: (b.name || cid + '.png'), content: bytesToB64(b.bytes), content_id: cid }); });
  const body = {
    from: (o.name || 'PRJ Logistics Ltd') + ' <' + fromAddr + '>',
    to: [String(o.to)], subject: String(o.subject || ''),
    text: o.body ? String(o.body) : undefined, html: o.htmlBody ? String(o.htmlBody) : undefined,
    reply_to: o.replyTo ? [String(o.replyTo)] : undefined,
    bcc: o.bcc && String(o.bcc).toLowerCase() !== String(o.to).toLowerCase() ? [String(o.bcc)] : undefined,   // e.g. a copy of an outreach email to contact@
    attachments: attachments.length ? attachments : undefined
  };
  if (env.TEST_OUTBOX) { env.TEST_OUTBOX.push(body); return; }
  RT.queue.push(async () => {
    if (!env.RESEND_API_KEY) { await logDirect(env, 'Email not sent (no RESEND_API_KEY): ' + body.subject); return; }
    let r;
    for (let k = 0; k < 4; k++) {   // Resend allows a few emails a second: wait and try again when it says "too many"
      r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (r.status !== 429) break;
      await new Promise(res => setTimeout(res, 1200 * (k + 1)));
    }
    if (!r.ok) await logDirect(env, 'Email failed (' + r.status + ') ' + body.subject + ': ' + (await r.text()).slice(0, 200));
  });
}
const MailApp = { sendEmail: o => queueEmail(o), getRemainingDailyQuota: () => 100 };
const GmailApp = { getAliases: () => [], sendEmail: (to, subject, body, opt) => queueEmail(Object.assign({ to: to, subject: subject, body: body }, opt || {})) };
async function logDirect(env, msg) {
  try { await env.DB.prepare('INSERT INTO rows (sheet, data) VALUES (?, ?)').bind('Log', pack([new Date(), 'ERROR', String(msg).slice(0, 300), '', ''])).run(); } catch (e) { console.log(msg); }
}

/* proof-of-delivery photos are kept in the database (table "photos") */
function photoFile(p) {
  return {
    id: p.id, getId: () => p.id, getName: () => p.name, getMimeType: () => p.mime, getSize: () => p.size,
    getBlob: () => makeBlob(b64ToBytes(p.b64), p.mime, p.name), setSharing() {}, setTrashed() { RT.photoDeletes.push(p.id); RT.photos = RT.photos.filter(x => x.id !== p.id); }, getUrl: () => RT.origin + '/photo/' + p.id
  };
}
const DriveApp = {
  Access: { ANYONE_WITH_LINK: 1 }, Permission: { VIEW: 1 },
  folder: {
    createFile: blob => {
      const ref = (/^((?:PRJ|BRK)-[A-Z0-9-]+?)-(Collected|Delivered|Problem|POD|BOTH)-/.exec(blob.name || '') || [])[1] || '';
      const p = { id: crypto.randomUUID().replace(/-/g, ''), ref: ref, name: blob.name, mime: blob.type || 'image/jpeg', size: blob.bytes.length, b64: bytesToB64(blob.bytes) };
      RT.photos.push(p);
      return photoFile(p);
    }
  }
};
async function photosForRef(ref) {
  const res = await RT.db.prepare('SELECT id, part, name, mime, size, data FROM photos WHERE ref = ? ORDER BY id, part').bind(ref).all();
  const by = {};
  (res.results || []).forEach(r => { (by[r.id] = by[r.id] || { id: r.id, ref: ref, name: r.name, mime: r.mime, size: r.size, b64: '' }); by[r.id].b64 += r.data; });
  RT.photos.filter(p => p.ref === ref).forEach(p => { by[p.id] = p; });
  return Object.values(by).map(photoFile);
}


/* ---------- Web Push (phone notifications for the office), RFC 8291 + VAPID (RFC 8292) ---------- */
const b64u = u => bytesToB64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => b64ToBytes(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4));
function concatBytes(...a) { const n = a.reduce((t, x) => t + x.length, 0), o = new Uint8Array(n); let i = 0; a.forEach(x => { o.set(x, i); i += x.length; }); return o; }
/* the server's own VAPID key pair: made once, kept in the settings table */
async function vapidKeys(rt) {
  let jwk = rt.props.vapid_jwk, pub = rt.props.vapid_pub;
  if (!jwk || !pub) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    jwk = JSON.stringify(await crypto.subtle.exportKey('jwk', kp.privateKey));
    pub = b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
    rt.props.vapid_jwk = jwk; rt.propsDirty.vapid_jwk = 1; rt.props.vapid_pub = pub; rt.propsDirty.vapid_pub = 1;
  }
  return { jwk: JSON.parse(jwk), pub: pub };
}
async function vapidAuth(endpoint, keys) {
  const aud = new URL(endpoint).origin;
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud: aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:contact@prjlogistics.co.uk' })));
  const key = await crypto.subtle.importKey('jwk', keys.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + body)));
  return 'vapid t=' + head + '.' + body + '.' + b64u(sig) + ', k=' + keys.pub;
}
/* encrypts the message for one phone (aes128gcm) */
async function pushEncrypt(sub, text) {
  const ua = unb64u(sub.keys.p256dh), authSecret = unb64u(sub.keys.auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const prkKey = hmacSha256(shared, authSecret);
  const ikm = hmacSha256(concatBytes(enc.encode('WebPush: info\0'), ua, asPub, new Uint8Array([1])), prkKey);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = hmacSha256(ikm, salt);
  const cek = hmacSha256(concatBytes(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])), prk).slice(0, 16);
  const nonce = hmacSha256(concatBytes(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])), prk).slice(0, 12);
  const aes = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concatBytes(enc.encode(text), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]);
  return concatBytes(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}
/* sends one notification to every phone that turned notifications on; phones that unsubscribed are removed */
async function pushAll(env, props, title, body) {
  let subs = [];
  try { subs = JSON.parse(props.push_subs || '[]'); } catch (e) {}
  const res = { devices: subs.length, sent: 0, failed: [] };
  if (!subs.length || !props.vapid_jwk || !props.vapid_pub) return res;
  const keys = { jwk: JSON.parse(props.vapid_jwk), pub: props.vapid_pub };
  const payload = JSON.stringify({ title: String(title).slice(0, 80), body: String(body).slice(0, 300), url: 'admin.html' });
  const gone = [];
  for (const s of subs) {
    try {
      const data = await pushEncrypt(s, payload);
      const r = await fetch(s.endpoint, { method: 'POST', headers: { Authorization: await vapidAuth(s.endpoint, keys), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' }, body: data });
      if (r.ok) res.sent++;
      else { const why = r.status + ' ' + (await r.text()).slice(0, 150); res.failed.push({ by: s.by || '', why: why });
        if (r.status === 404 || r.status === 410) gone.push(s.endpoint); else await logDirect(env, 'Push failed (' + why + ')'); }
    } catch (e) { res.failed.push({ by: s.by || '', why: String(e).slice(0, 150) }); await logDirect(env, 'Push failed: ' + e); }
  }
  if (gone.length) {
    const left = subs.filter(s => gone.indexOf(s.endpoint) < 0);
    await env.DB.prepare('INSERT INTO props (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind('push_subs', JSON.stringify(left)).run();
  }
  return res;
}

/* ===================== business logic (from the Google Apps Script) ===================== */
// PRJ Logistics: tracking, customer emails, contact form and the driver app
//
// Sheet "Deliveries", columns:
//  A Reference | B Status | C Updated | D Note (shown to customer) | E Customer email
//  F Proof of delivery link | G Last emailed status | H Received by (internal only)
//  I Collect from | J Deliver to   (short text for the driver app list, e.g. "RG1 1AA Reading")
//  K Driver (filled in by the driver app, or chosen in the admin panel)
//  L Name | M Phone | N Collection | O Vehicle | P Load | Q Miles | R Estimate | S Price (agreed, shown to customer in the quote and booking emails)
//  T Quote sent (date, filled in when you press "Send quote to customer" in the admin panel)
//  U-Y quote token, quoted price, customer answer, answered, customer comment
//  Z Payment link (Stripe / SumUp link you paste in the admin panel) | AA Payment (Unpaid / Paid / Invoice (7 days) / Refunded)
//  AB-AM Delivery details the customer fills in after accepting (customer type, company, invoice email and address,
//        collection contact/phone/notes, delivery contact/phone/notes, signature needed, date received)
//  AN Busy (min) | AO On the way | AP Arrived (collection) | AQ Arrived (delivery) | AR Collected at | AS Delivered at
//  (waiting time = AR - AP at the collection and AS - AQ at the delivery) | AT Last problem (from the driver app)
//  AU Remarks at delivery | AV Signed proof of delivery (PDF link)
// Sheet "Problems" is created automatically: every problem the driver reports (breakdown, delay, no one there...).
// Sheet "Log" is created automatically: every photo upload with time, driver and reference.
//
// Drive folder "PRJ Delivery Documents" is created automatically and holds all photos.

const SHEET_NAME = 'Deliveries';
const POD_FOLDER_NAME = 'PRJ Delivery Documents';
const SITE_URL = 'https://www.prjlogistics.co.uk'; // change to your website address
const ADMIN_PAGE = 'admin.html'; // address of the admin panel (change here if the panel file is renamed)
const COMPANY = 'PRJ Logistics Ltd';
const PHONE = '+44 7749 818335'; // shown in customer emails
const OWNER_EMAIL = 'contact@prjlogistics.co.uk'; // where website messages go; customers also reply to this address
const MESSAGES_SHEET = 'Messages';
// People who can log in (to the admin panel and the driver app). Login = username + password.
// Usernames are lower case; an email address works too (e.g. 'anna@gmail.com'). 'name' is what customers see as the driver. Passwords are NOT stored here:
// run setInitialPasswords() once (see below) and then change the password inside the admin panel.
const USERS = {
  'patryk.forgiel@gmail.com': { name: 'Patryk' },
  'prjlogistics.ltd@gmail.com': { name: 'Pawel', login: 'prj.logisticsltd@gmail.com' }   // the account is stored under this key; Pawel logs in with "login"
};
// Other usernames that log in to the same account (the password stays the same).
const USER_ALIASES = {
  'prj.logisticsltd@gmail.com': 'prjlogistics.ltd@gmail.com'
};
const SESSION_DAYS = 30; // how long a phone stays logged in
const STATUSES = ['Requested', 'Booked', 'Collected', 'Delivered', 'Cancelled'];
const MAIL_STATUSES = ['Booked', 'Collected', 'Delivered']; // statuses that trigger an email
// Small note at the bottom of customer emails, so our emails do not get lost in spam
const SPAM_NOTE_HTML = '<p style="font-size:13px;color:#5E6B7C;margin-top:18px">Cannot find our emails? Please check your spam or promotions folder, mark us as "Not spam" and add ' + OWNER_EMAIL + ' to your contacts.</p>';
// Price suggestion shown in the admin panel (you can always type a different price).
// Every job = route miles x the rate per mile (private or business), at least the minimum charge. The rates are changed in the admin panel
// under Settings > Prices; these are the starting values. The London rate applies when collection or delivery is in Greater London,
// which is the ULEZ area and includes the Congestion Charge zone. Postcodes are checked for the region "London";
// for an address without a postcode, LONDON_RADIUS_MILES around central London is used instead.
const RATE_PER_MILE = 1.84, RATE_LONDON = 2.4;
/* the rates saved in Settings > Prices (or the starting values above) */
function priceRates() {
  const p = props(), n = k => { const v = Number(p.getProperty(k)); return isFinite(v) && v > 0 ? v : 0; };
  const r = { business: n('rate_business') || n('rate_mile') || RATE_PER_MILE, private: n('rate_private') || 2, london: n('rate_london') || RATE_LONDON,
    min: Number(p.getProperty('min_charge')) > 0 ? Number(p.getProperty('min_charge')) : 0 };
  // separate minimum charge for private and business customers (the old single minimum is used until they are set)
  const mm = k => { const v = p.getProperty(k); return v === null || v === undefined || v === '' ? r.min : (Number(v) > 0 ? Number(v) : 0); };
  r.minPrivate = mm('min_private'); r.minBusiness = mm('min_business');
  return r;
}
const LOCAL_RADIUS_MILES = 5;
const LOCAL_CENTRES = [[51.4543, -0.9781], [51.4112, -0.8335]]; // Reading, Wokingham
const LONDON_CENTRE = [51.5074, -0.1278], LONDON_RADIUS_MILES = 15;
// Daily limit: the maximum number of confirmed jobs per day. The admin panel warns when a day is full
// (you can still confirm anyway). Change the number here.
const DAY_LIMIT = 6;
const PAY_STATUSES = ['Unpaid', 'Paid', 'Invoice (7 days)', 'Refunded'];
const MAX_ATTACH_BYTES = 20 * 1024 * 1024;

/* ---------- small helpers ---------- */
function cleanText(v, n) { return String(v || '').replace(/[\r\n]+/g, ' ').trim().slice(0, n); }
function safeCell(v) { return /^[=+\-@]/.test(v) ? "'" + v : v; } // stops spreadsheet formulas
/* UK phone numbers only (07..., 01/02/03/08..., with or without +44). Returns a tidy number, '' if empty, or null if not UK. */
function ukPhone(v) {
  var raw = String(v || '').trim();
  if (!raw) return '';
  var n = raw.replace(/\(0\)/g, '').replace(/[\s\-().]/g, '');
  if (/^\+44/.test(n)) n = '0' + n.slice(3); else if (/^0044/.test(n)) n = '0' + n.slice(4);
  if (!/^0(7\d{9}|[1238]\d{8,9})$/.test(n)) return null;
  return /^07/.test(n) ? n.slice(0, 5) + ' ' + n.slice(5) : n;
}

function validEmail(v) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v || '').trim()); }
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

/* ---------- website lookup (only towns, postcode districts and first names; no full addresses) ---------- */
async function doGet(e) {
  if (e.parameter && e.parameter.view === 'quote') return handleQuoteView(e);
  if (e.parameter && e.parameter.view === 'details') return handleDetailsView(e);
  const ref = String((e.parameter && e.parameter.ref) || '').trim().toUpperCase();
  const out = ContentService.createTextOutput().setMimeType(ContentService.MimeType.JSON);
  if (!ref) return out.setContent(JSON.stringify({ found: false }));
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
  const rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).trim().toUpperCase() === ref) {
      const u = rows[i][2];
      const updated = u instanceof Date
        ? Utilities.formatDate(u, 'Europe/London', 'd MMM yyyy, HH:mm') : String(u || '');
      return out.setContent(JSON.stringify({
        found: true, ref: ref, status: String(rows[i][1]), updated: updated,
        note: String(rows[i][3] || ''), pod: String(rows[i][5] || ''),
        onway: String(rows[i][1]).trim() === 'Booked' ? onWayText(rows[i][ONWAY_COL - 1]) : '',
        when: trackWhen(rows[i][13], rows[i][2]), fromArea: areaOf(rows[i][8]), toArea: areaOf(rows[i][9]),
        driver: firstName(rows[i][10]), collectedAt: hhmm(rows[i][DONE_C_COL - 1]), deliveredAt: hhmm(rows[i][DONE_D_COL - 1]),
        receivedBy: String(rows[i][1]).trim() === 'Delivered' ? firstName(rows[i][7]) : '',
        eta: String(rows[i][1]).trim() === 'Collected' ? await trackEta(ref, rows[i]) : ''
      }));
    }
  }
  return out.setContent(JSON.stringify({ found: false }));
}

/* ---------- tracking page extras: only towns, postcode districts and first names (no full addresses) ---------- */
function areaOf(addr) {
  const a = String(addr || '').replace(/\s+/g, ' ').trim();
  if (!a) return '';
  const pc = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*\d[A-Z]{2}\b/i.exec(a);
  const district = pc ? pc[1].toUpperCase() : '';
  const parts = a.replace(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i, '').split(',').map(x => x.trim()).filter(x => x && !/^(uk|united kingdom|england|gb)$/i.test(x));
  let town = '';
  for (let k = parts.length - 1; k >= 0; k--) { if (!/\d/.test(parts[k])) { town = parts[k]; break; } }
  if (!town && parts.length) town = parts[parts.length - 1].replace(/^\d+[a-z]?\s+/i, '');
  return (town + (district ? ' ' + district : '')).trim().slice(0, 60);
}
function firstName(v) { return String(v || '').trim().split(/\s+/)[0].slice(0, 30); }
function hhmm(v) { const d = dateOf(v); return d ? Utilities.formatDate(d, 'Europe/London', 'HH:mm') : ''; }
function trackWhen(whenText, created) {
  const t = String(whenText || '').trim();
  if (!t) return '';
  const start = whenStart(t, created);
  if (start) return Utilities.formatDate(start, 'Europe/London', "EEE, d MMM yyyy 'at' HH:mm");
  const day = jobDay(t, created);
  if (day && !/as soon as possible|asap/i.test(t)) return Utilities.formatDate(new Date(day + 'T12:00:00Z'), 'Europe/London', 'EEE, d MMM yyyy');
  return t.slice(0, 60);
}
/* estimated delivery = time marked Collected + driving time collection -> delivery (minutes cached for 6 hours) */
async function trackEta(ref, r) {
  const done = dateOf(r[DONE_C_COL - 1]);
  if (!done) return '';
  const cache = CacheService.getScriptCache(), key = 'eta_' + ref;
  let mins = Number(cache.get(key));
  if (!(mins > 0)) {
    try {
      const ga = await geocodeUK(r[8]), gb = await geocodeUK(r[9]);
      if (ga && gb) { const rt = await routeMiles(ga.p, gb.p, ''); mins = Number(rt && rt.mins) || 0; }
    } catch (e) { mins = 0; }
    if (!(mins > 0)) return '';
    cache.put(key, String(Math.round(mins)), 21600);
  }
  const eta = new Date(done.getTime() + (mins + 10) * 60000);
  if (eta.getTime() < Date.now() - 30 * 60000) return '';   // well past the estimate: hide it rather than show a stale time
  const q = new Date(Math.ceil(eta.getTime() / 300000) * 300000);   // round up to 5 minutes
  return Utilities.formatDate(q, 'Europe/London', 'HH:mm');
}

/* ---------- website + driver app POST requests ---------- */
async function doPost(e) {
  const out = ContentService.createTextOutput().setMimeType(ContentService.MimeType.JSON);
  const fail = () => out.setContent(JSON.stringify({ ok: false }));
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.action === 'login') return handleLogin(d, out);
    if (d.action === 'change_password') return handleChangePassword(d, out);
    if (d.action === 'pod') return await handlePod(d, out);
    if (d.action === 'jobs') return handleJobs(d, out);
    if (d.action === 'onway') return handleOnWay(d, out);
    if (d.action === 'arrived') return handleArrived(d, out);
    if (d.action === 'problem') return handleProblem(d, out);
    if (d.action === 'quote') return await handleQuote(d, out);
    if (d.action === 'quote_answer') return handleQuoteAnswer(d, out);
    if (d.action === 'pay_start') return out.setContent(JSON.stringify(await stripePayStart(d)));
    if (d.action === 'stripe_event') return out.setContent(JSON.stringify(stripeEventHandle()));
    if (d.action === 'details') return handleDetailsSave(d, out);
    if (d.action === 'review_submit') return handleReviewSubmit(d, out);
    if (d.action === 'reviews_list') return handleReviewsList(d, out);
    if (d.action === 'busy') return await handleBusy(d, out);
    if (d.action === 'lead_submit') return handleLeadSubmit(d, out);
    if (/^client_/.test(String(d.action))) return await handleClient(d, out);
    if (/^partner_/.test(String(d.action))) return out.setContent(JSON.stringify(handlePartner(d)));
    if (/^sign_/.test(String(d.action))) return out.setContent(JSON.stringify(handleSign(d)));
    if (/^admin_/.test(String(d.action))) return await handleAdmin(d, out);

    // contact form
    if (String(d.website || '').trim()) return out.setContent(JSON.stringify({ ok: true })); // spam bot: pretend OK
    const name = cleanText(d.name, 100), email = cleanText(d.email, 120), phone = ukPhone(d.phone);
    const message = String(d.message || '').trim().slice(0, 3000);
    if (!name || !message || !validEmail(email) || phone === null) return fail();

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const ss = SpreadsheetApp.getActive();
      let sh = ss.getSheetByName(MESSAGES_SHEET);
      if (!sh) {
        sh = ss.insertSheet(MESSAGES_SHEET);
        sh.appendRow(['Received', 'Name', 'Email', 'Phone', 'Message']);
      }
      sh.appendRow([new Date(), safeCell(name), safeCell(email), safeCell(phone), safeCell(message)]);
    } finally { lock.releaseLock(); }

    MailApp.sendEmail({
      to: OWNER_EMAIL,
      subject: 'Website message from ' + name,
      body: 'Name: ' + name + '\nEmail: ' + email + '\nPhone: ' + (phone || '-') + '\n\n' + message,
      replyTo: email,
      name: COMPANY + ' website'
    });
    return out.setContent(JSON.stringify({ ok: true }));
  } catch (err) {
    return fail();
  }
}

/* ---------- website quote request: adds a "Requested" row to Deliveries ---------- */
async function handleQuote(d, out) {
  const send = o => out.setContent(JSON.stringify(o));
  try {
    if (String(d.website || '').trim()) return send({ ok: true }); // spam bot
    const ref = String(d.ref || '').trim();
    const name = cleanText(d.name, 100), email = cleanText(d.email, 120), phone = ukPhone(d.phone);
    const from = cleanText(d.from, 200), to = cleanText(d.to, 200);
    if (!/^PRJ-\d{6}-[A-Z2-9]{5}$/.test(ref) || !name || !from || !to || !validEmail(email) || phone === null) return send({ ok: false });
    const miles = cleanText(d.miles, 10), when = cleanText(d.when, 80), van = cleanText(d.van, 60);
    const load = cleanText(d.load, 300), est = cleanText(d.est, 40);
    // private customer or business (chosen on the website form): shows in the admin panel and pre-fills the delivery details form
    const ctype = d.ctype === 'Business' ? 'Business' : d.ctype === 'Private' ? 'Private' : '';
    const company = ctype === 'Business' ? cleanText(d.company, 100) : '';
    const who = ctype ? (ctype === 'Business' ? 'Business' + (company ? ': ' + company : '') : 'Private customer') : '';

    // private customers see an estimated price straight away (Settings > Prices > "Show the estimate"); businesses get a quote from us
    let estimate = '';
    if (ctype === 'Private' && props().getProperty('price_on_web') !== 'off') {
      try { const sp = await suggestPrice(from, to, when, 'private'); if (sp && sp.ok) estimate = sp.priceText; } catch (e) {}
    }
    const estCell = estimate ? estimate + ' (shown to the customer)' : est;

    const cache = CacheService.getScriptCache();
    let already = false;
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
      const refs = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), 1).getValues();
      for (let i = 0; i < refs.length; i++) if (String(refs[i][0]).trim() === ref) already = true; // clicked again: do not add a second row
      if (already) {
        if (!cache.get('ack_' + ref)) { // the customer has not had their confirmation yet
          try { sendQuoteAck(ref, name, email, from, to, when, load); cache.put('ack_' + ref, '1', 21600); } catch (e) { logError('Customer confirmation email failed for ' + ref + ': ' + e); }
        }
        return send({ ok: true });
      }
      if (sh.getLastRow() === 0) sh.appendRow(['Reference', 'Status', 'Updated', 'Note', 'Customer email', 'Proof of delivery', 'Last emailed', 'Received by', 'Collect from', 'Deliver to', 'Driver', 'Customer name', 'Phone', 'Collection', 'Vehicle', 'Load', 'Miles', 'Estimate', 'Price']);
      const row = [safeCell(ref), 'Requested', new Date(), '', safeCell(email), '', '', '', safeCell(from), safeCell(to), '',
        safeCell(name), safeCell(phone), safeCell(when), safeCell(van), safeCell(load), safeCell(miles), safeCell(estCell)];
      if (ctype) { while (row.length < 27) row.push(''); row.push(ctype, safeCell(company)); ensureDetailHeaders(sh); }
      sh.appendRow(row);
    } finally { lock.releaseLock(); }

    MailApp.sendEmail({
      to: OWNER_EMAIL,
      subject: 'New quote request ' + ref + ' from ' + name + (ctype === 'Business' ? ' (business)' : ''),
      body: 'Reference: ' + ref + '\nName: ' + name + (who ? '\nCustomer: ' + who : '') + '\nPhone: ' + (phone || '-') + '\nEmail: ' + email +
        '\n\nCollect from: ' + from + '\nDeliver to: ' + to + '\nDistance: ' + miles + ' miles\nCollection: ' + when +
        '\nVehicle: ' + van + '\nLoad: ' + load + (estimate ? '\nEstimated price shown to the customer: ' + estimate : est ? '\nEstimate (guide): ' + est : '') +
        '\n\nIt is in your Deliveries sheet with status "Requested". Change it to "Booked" to confirm it, add the driver in column K, and the customer gets an email.',
      replyTo: email,
      name: COMPANY + ' website'
    });
    try { sendQuoteAck(ref, name, email, from, to, when, load, estimate); cache.put('ack_' + ref, '1', 21600); } catch (e) { logError('Customer confirmation email failed for ' + ref + ': ' + e); }
    notifyPhones('🆕 New quote request ' + ref + '\n' + name + (phone ? ' · ' + phone : '') + (who ? '\n' + who : '') + '\n' + from + ' → ' + to +
      '\n' + (when ? when + '\n' : '') + (load ? load + '\n' : '') + (estimate ? 'Customer saw the estimate: ' + estimate + '\n' : est ? 'Estimate: ' + est + '\n' : '') + 'Open the admin panel to send the quote.');
    return send({ ok: true, estimate: estimate });
  } catch (err) {
    return send({ ok: false });
  }
}

/* Customer emails go out from OWNER_EMAIL (it must be added in Gmail > Settings > Accounts > Send mail as).
   If that is not possible, the email is sent from the Gmail account itself so the customer still gets it. */
function sendCustomerMail(o) {
  o = withBrandFooter(o);
  // Send "from" contact@ only if that address is set up as a "Send mail as" alias in this Gmail account.
  let canUseAlias = false;
  try { canUseAlias = GmailApp.getAliases().indexOf(OWNER_EMAIL) >= 0; } catch (e) {}
  if (canUseAlias) {
    try {
      GmailApp.sendEmail(o.to, o.subject, o.body, {
        htmlBody: o.htmlBody, from: OWNER_EMAIL, name: o.name, replyTo: o.replyTo, bcc: o.bcc || '',
        attachments: o.attachments || [], inlineImages: o.inlineImages || {}
      });
      return;
    } catch (e) {
      logError('Could not send from ' + OWNER_EMAIL + ', sent from the Gmail account instead: ' + e);
    }
  }
  MailApp.sendEmail(o);
}

/* Errors that do not stop a request are written to the "Log" sheet so you can see what went wrong */
function logError(msg) {
  try {
    const ss = SpreadsheetApp.getActive();
    let log = ss.getSheetByName('Log');
    if (!log) { log = ss.insertSheet('Log'); log.appendRow(['Time', 'Reference', 'Status', 'Driver', 'Photos']); }
    log.appendRow([new Date(), 'ERROR', String(msg).slice(0, 300), '', '']);
  } catch (e) {}
}

/* TEST: in the editor choose testQuoteAck and click Run. It sends the customer email to YOU (OWNER_EMAIL), from the contact@ address.
   Shows any error in the Execution log, and asks for mail permission if needed. */

/* Confirmation email to the customer right after they send a quote request */
function sendQuoteAck(ref, name, email, from, to, when, load, estimate) {
  const first = String(name).split(' ')[0];
  const html =
    '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0E1726;max-width:560px">' +
    '<h2 style="margin:0 0 8px">Thank you for your enquiry</h2>' +
    '<p>Hello ' + esc(first) + ',</p>' +
    '<p>Thank you for your interest in ' + esc(COMPANY) + '. We have received your request and will get back to you with a price as soon as possible.</p>' +
    (estimate ? '<p style="background:#F3FAEA;border-radius:10px;padding:12px 14px"><b>Estimated price: ' + esc(estimate) + '</b><br><span style="font-size:13px;color:#5E6B7C">This estimate is based on the distance. We check every job and confirm the exact price by email before anything is booked.</span></p>' : '') +
    '<p><b>Your request</b><br>Reference: ' + esc(ref) + '<br>Collect from: ' + esc(from) + '<br>Deliver to: ' + esc(to) +
    '<br>Collection: ' + esc(when) + '<br>Load: ' + esc(load) + '</p>' +
    '<p>Nothing is booked yet. Once you accept our price, we will confirm your booking by email.</p>' +
    '<p>Need it urgently? Call us on ' + esc(PHONE) + ' or reply to this email.</p>' +
    '<p>Kind regards,<br>' + esc(COMPANY) + '</p>' + SPAM_NOTE_HTML + '</div>';
  sendCustomerMail({
    to: email,
    subject: 'We have received your request (' + ref + ')',
    htmlBody: html,
    body: 'Thank you for your interest in ' + COMPANY + '. We have received your request (' + ref + ') and will send you a price as soon as possible. Reply to this email or call ' + PHONE + ' with any questions.',
    replyTo: OWNER_EMAIL,
    name: COMPANY
  });
}

/* ---------- admin panel (admin.html): list, confirm, price, driver, new phone booking ---------- */
/* Run this from the editor (choose resetLockout, click Run) to clear the wrong-code lock right away */
function resetLockout() {
  CacheService.getScriptCache().removeAll(Object.keys(USERS).map(u => 'lf_' + u).concat(['lf_unknown']));
}

/* ---------- accounts: username + password -> signed session token ---------- */
function props() { return PropertiesService.getScriptProperties(); }
function toHex(bytes) { return bytes.map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join(''); }
function hashPassword(salt, password) {
  let h = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + password);
  for (let i = 0; i < 2000; i++) h = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h.concat(Utilities.newBlob(salt).getBytes()));
  return toHex(h);
}
function secret() {
  let k = props().getProperty('secret');
  if (!k) { k = Utilities.getUuid() + Utilities.getUuid(); props().setProperty('secret', k); }
  return k;
}
function sign(text) { return toHex(Utilities.computeHmacSha256Signature(text, secret())); }
function makeToken(user) {
  const exp = Date.now() + SESSION_DAYS * 86400000;
  const ver = props().getProperty('ver_' + user) || '1';
  const body = user + '.' + exp + '.' + ver;
  return body + '.' + sign(body);
}
function checkToken(key) {
  const parts = String(key || '').split('.');
  if (parts.length < 4) return null;
  const sig = parts.pop(), ver = parts.pop(), expText = parts.pop(), user = parts.join('.'); // the username may contain dots (an email address)
  const exp = Number(expText);
  if (!Object.prototype.hasOwnProperty.call(USERS, user) || !(exp > Date.now())) return null;
  if (ver !== (props().getProperty('ver_' + user) || '1')) return null; // password was changed: old sessions end
  if (sign(user + '.' + expText + '.' + ver) !== sig) return null;
  return user;
}
const LOGIN_AGAIN = 'Please log in again.';
function checkAuth(d) {
  const user = checkToken(d.key);
  if (user) return { ok: true, name: String(USERS[user].name), user: user };
  return { ok: false, message: LOGIN_AGAIN };
}
function checkAdmin(d) { return checkAuth(d); }
function checkKey(d) { return checkAuth(d); }

function setPassword(user, password) {
  if (!Object.prototype.hasOwnProperty.call(USERS, user)) throw new Error('Unknown user ' + user);
  if (String(password).length < 10) throw new Error('Password must be at least 10 characters.');
  const salt = Utilities.getUuid();
  props().setProperty('pw_' + user, salt + ':' + hashPassword(salt, String(password)));
  props().setProperty('ver_' + user, String(Number(props().getProperty('ver_' + user) || '1') + 1));
}
function verifyPassword(user, password) {
  const stored = props().getProperty('pw_' + user);
  if (!stored) return false;
  const salt = stored.split(':')[0];
  return hashPassword(salt, String(password)) === stored.slice(salt.length + 1);
}

function handleLogin(d, out) {
  const send = o => out.setContent(JSON.stringify(o));
  try {
    let user = String(d.username || '').trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(USER_ALIASES, user)) user = USER_ALIASES[user];
    const known = Object.prototype.hasOwnProperty.call(USERS, user);
    const cache = CacheService.getScriptCache();
    const ck = 'lf_' + (known ? user : 'unknown');
    const fails = Number(cache.get(ck) || 0);
    if (fails >= 10) return send({ ok: false, message: 'Too many wrong attempts. Try again in 10 minutes.' });
    if (known && String(d.password || '') && verifyPassword(user, d.password)) {
      cache.remove(ck);
      return send({ ok: true, token: makeToken(user), name: String(USERS[user].name) });
    }
    cache.put(ck, String(fails + 1), 600);
    return send({ ok: false, message: 'Wrong username or password.' });
  } catch (err) {
    return send({ ok: false, message: 'Could not log in.' });
  }
}

function handleChangePassword(d, out) {
  const send = o => out.setContent(JSON.stringify(o));
  try {
    const auth = checkAuth(d);
    if (!auth.ok) return send({ ok: false, message: auth.message });
    const cache = CacheService.getScriptCache(), ck = 'lf_' + auth.user;
    if (Number(cache.get(ck) || 0) >= 10) return send({ ok: false, message: 'Too many wrong attempts. Try again in 10 minutes.' });
    if (!verifyPassword(auth.user, d.oldPassword)) { cache.put(ck, String(Number(cache.get(ck) || 0) + 1), 600); return send({ ok: false, message: 'Current password is wrong.' }); }
    const np = String(d.newPassword || '');
    if (np.length < 10) return send({ ok: false, message: 'New password must be at least 10 characters.' });
    setPassword(auth.user, np);
    return send({ ok: true, token: makeToken(auth.user) });
  } catch (err) {
    return send({ ok: false, message: 'Could not change the password.' });
  }
}

/* RUN THIS ONCE from the editor to create the first passwords:
   1) type a temporary password (10+ characters) for each person below,
   2) choose setInitialPasswords in the function list and press Run,
   3) delete the passwords from the code again, and change them in the admin panel (Change password). */

function newRef() {
  const c = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const z = n => ('0' + n).slice(-2), now = new Date();
  let r = '';
  for (let i = 0; i < 5; i++) r += c.charAt(Math.floor(Math.random() * c.length));
  return 'PRJ-' + String(now.getFullYear()).slice(2) + z(now.getMonth() + 1) + z(now.getDate()) + '-' + r;
}

async function handleAdmin(d, out) {
  const send = o => out.setContent(JSON.stringify(o));
  try {
    const auth = checkAdmin(d);
    if (!auth.ok) return send({ ok: false, message: auth.message });
    const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
    const drivers = Object.keys(USERS).map(u => String(USERS[u].name));

    if (d.action === 'admin_suggest') {
      let from = cleanText(d.from, 200), to = cleanText(d.to, 200), when = cleanText(d.when, 80);
      let kind = d.kind === 'business' ? 'business' : d.kind === 'private' ? 'private' : '';
      if (d.ref) {
        const rows = sh.getDataRange().getValues();
        for (let i = 1; i < rows.length; i++) if (String(rows[i][0]).trim() === String(d.ref).trim()) {
          if (!from || !to) { from = cleanText(rows[i][8], 200); to = cleanText(rows[i][9], 200); when = cleanText(rows[i][13], 80); }
          if (!kind) kind = String(rows[i][27]) === 'Business' || /^Invoice/.test(String(rows[i][26] || '')) ? 'business' : 'private';
        }
      }
      if (!from || !to) return send({ ok: false, message: 'Add both addresses first.' });
      return send(await suggestPrice(from, to, when, kind || 'private'));
    }

    if (d.action === 'admin_quick_quote') return send(quickQuote(d, auth.name));
    if (d.action === 'admin_companies') return send({ ok: true, companies: allCompanies() });
    if (d.action === 'admin_broker') { const items = brokerList(); return send({ ok: true, items: items, statuses: BROKER_STATUS, known: brokerKnown(items), partnerOn: !!props().getProperty('pw_partner_' + PARTNER) }); }
    if (d.action === 'admin_spend') return send({ ok: true, items: spendList(), categories: SPEND_CATS, people: Object.keys(USERS).map(u => String(USERS[u].name)) });
    if (d.action === 'admin_diary') {
      const inv = dinvMap(), names = Object.keys(USERS).map(u => String(USERS[u].name)), iss = {};
      names.forEach(n => { iss[n] = issuerOf(n); });
      return send({ ok: true, items: diaryList(d.month).map(x => Object.assign(x, { invoice: inv[x.id] || '' })), drivers: names, issuers: iss, clients: diaryClients(),
        invoices: dinvRows().sort((a, b) => String(b.created).localeCompare(String(a.created))).slice(0, 60), monthStats: (() => { try { return goalStats(sh.getDataRange().getValues(), Utilities.formatDate(new Date(), 'Europe/London', 'yyyy-MM')); } catch (e) { return null; } })() });
    }
    if (d.action === 'admin_company_forget') return send(forgetCompany(d.email));

    if (d.action === 'admin_export') {
      // one-time move to the Cloudflare server: all sheets and settings (incl. password hashes) for the logged-in owner
      const ss = SpreadsheetApp.getActive(), sheets = {};
      ['Deliveries', 'Reviews', 'Clients', 'Messages', 'Problems'].forEach(n => {
        const s = ss.getSheetByName(n);
        if (s && s.getLastRow() > 0) sheets[n] = s.getDataRange().getValues().map(r => r.map(v => v instanceof Date ? { $d: v.toISOString() } : v));
      });
      return send({ ok: true, sheets: sheets, props: props().getProperties() });
    }
    if (d.action === 'admin_clients') return send({ ok: true, clients: allClients() });
    if (d.action === 'admin_customer') return send(customerData(d.q));
    if (d.action === 'admin_client_save') return send(saveClientByAdmin(d));
    if (d.action === 'admin_client_delete') return send(deleteClientByAdmin(d));
    if (d.action === 'admin_reviews') return send({ ok: true, reviews: allReviews() });
    if (d.action === 'admin_review_set') return send(setReviewStatus(cleanText(d.id, 20), cleanText(d.status, 12)));
    if (d.action === 'admin_outreach') return send({ ok: true, items: allOutreach() });
    if (d.action === 'admin_invoices') return send({ ok: true, customers: invoiceCandidates(), settings: officeSettings() });
    if (d.action === 'admin_push_test') return send(await pushTest(auth.name));
    if (d.action === 'admin_push_key') { const k = await pushPublicKey(); return send(k ? { ok: true, key: k } : { ok: false, message: 'Phone notifications work only on the new server.' }); }

    if (d.action === 'admin_list') {
      const rows = sh.getDataRange().getValues();
      const load = dayLoadMap(rows, 0);
      const jobs = [];
      let probs = {};
      try { probs = problemsByRef(); } catch (e) {}
      const maxJobs = d.all ? 100000 : 150; // d.all: the Records tab (every job, for summaries and the Excel download)
      for (let i = rows.length - 1; i >= 1 && jobs.length < maxJobs; i--) {
        const r = rows[i];
        if (!String(r[0]).trim()) continue;
        jobs.push({
          ref: String(r[0]).trim(), status: String(r[1]).trim() || 'Booked', updated: r[2] ? new Date(r[2]).toISOString() : '',
          note: cleanText(r[3], 300), email: cleanText(r[4], 120), pod: cleanText(r[5], 300), by: cleanText(r[7], 100),
          from: cleanText(r[8], 200), to: cleanText(r[9], 200), driver: cleanText(r[10], 60),
          name: cleanText(r[11], 100), phone: cleanText(r[12], 40), when: cleanText(r[13], 80), van: cleanText(r[14], 60),
          load: cleanText(r[15], 300), miles: cleanText(r[16], 10), est: cleanText(r[17], 40), price: cleanText(r[18], 40),
          quoteSent: r[19] ? new Date(r[19]).toISOString() : '',
          quotedPrice: cleanText(r[21], 40), answer: cleanText(r[22], 20),
          answered: r[23] ? new Date(r[23]).toISOString() : '', comment: cleanText(r[24], 500),
          paymentLink: cleanText(r[25], 300), payment: cleanText(r[26], 30),
          details: detailsOf(r),
          ctype: cleanText(r[27], 20), company: cleanText(r[28], 100),
          remarks: cleanText(r[REMARKS_COL - 1], 300), podPdf: cleanText(r[POD_PDF_COL - 1], 300),
          day: jobDay(r[13], r[2]),
          onway: onWayText(r[ONWAY_COL - 1]), arrivedC: onWayText(r[ARRIVED_C_COL - 1]), arrivedD: onWayText(r[ARRIVED_D_COL - 1]),
          arrCAt: isoOf(r[ARRIVED_C_COL - 1]), arrDAt: isoOf(r[ARRIVED_D_COL - 1]), doneCAt: isoOf(r[DONE_C_COL - 1]), doneDAt: isoOf(r[DONE_D_COL - 1]),
          problems: probs[String(r[0]).trim().toUpperCase()] || [],
          reviewAsked: isoOf(r[REVIEW_ASK_COL - 1]), payReminded: isoOf(r[PAY_REMIND_COL - 1]), ckey: custKey(r[4], r[12]),
          past: (function () { const s = whenStart(r[13], r[2]); return !!(s && s.getTime() < Date.now()); })()
        });
      }
      let reviews = [];
      try { reviews = allReviews(); } catch (e) {}
      let notes = {};
      try { notes = allNotes(); } catch (e) {}
      try {
        const inv = invoiceMap();
        jobs.forEach(j => { if (inv[j.ref]) j.invoice = inv[j.ref]; });
      } catch (e) {}
      let monthStats = null;
      try { monthStats = goalStats(rows, Utilities.formatDate(new Date(), 'Europe/London', 'yyyy-MM')); } catch (e) {}
      return send({ ok: true, monthStats: monthStats, timeOff: timeOffList(), dayRoles: dayRolesAll(), localMaxMiles: LOCAL_MAX_MILES, jobs: jobs, drivers: drivers, statuses: STATUSES, who: auth.name, me: auth.user, people: Object.keys(USERS).filter(u => u !== auth.user).map(u => ({ user: u, name: String(USERS[u].name), login: String(USERS[u].login || u) })), capacity: DAY_LIMIT, load: load, reviews: reviews, notes: notes, settings: officeSettings() });
    }

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      if (d.action === 'admin_set_password') {
        // set a new password for the other person in the office (e.g. forgotten password); your own password confirms it
        let target = String(d.forUser || '').trim().toLowerCase();
        if (Object.prototype.hasOwnProperty.call(USER_ALIASES, target)) target = USER_ALIASES[target];
        if (!Object.prototype.hasOwnProperty.call(USERS, target)) return send({ ok: false, message: 'Unknown user.' });
        if (target === auth.user) return send({ ok: false, message: 'Use "Change password" for your own password.' });
        if (!verifyPassword(auth.user, d.myPassword)) return send({ ok: false, message: 'Your own password is wrong.' });
        const np = String(d.newPassword || '');
        if (np.length < 10) return send({ ok: false, message: 'The new password must be at least 10 characters.' });
        setPassword(target, np);
        CacheService.getScriptCache().remove('lf_' + target);
        try { logUpload('-', 'Password set for ' + USERS[target].name + ' by ' + auth.name, auth.name, 0); } catch (e) {}
        return send({ ok: true, name: String(USERS[target].name) });
      }
      if (d.action === 'admin_diary_save') return send(await diarySave(d, auth.name));
      if (d.action === 'admin_diary_miles') return send(await diaryFillMiles(d.ids));
      if (d.action === 'admin_diary_order') return send(diaryReorder(d));
      // damrade.html: one shared debt tracker for the people who can log in to the panel
      if (d.action === 'admin_damrade') {
        const raw = props().getProperty('damrade_state') || '', by = String(props().getProperty('damrade_by') || '').split('|');
        let state = null; try { state = raw ? JSON.parse(raw) : null; } catch (e) {}
        return send({ ok: true, who: auth.name, rev: Number(props().getProperty('damrade_rev') || 0), state: state, savedBy: by[0] || '', savedAt: Number(by[1]) || 0 });
      }
      if (d.action === 'admin_damrade_save') {
        const rev = Number(props().getProperty('damrade_rev') || 0), st = d.state;
        if (Number(d.rev) !== rev) { let cur = null; try { cur = JSON.parse(props().getProperty('damrade_state') || 'null'); } catch (e) {} return send({ ok: false, conflict: true, rev: rev, state: cur, savedBy: String(props().getProperty('damrade_by') || '').split('|')[0], message: 'Someone else saved first.' }); }
        if (!st || typeof st !== 'object' || !Array.isArray(st.debts) || !Array.isArray(st.events)) return send({ ok: false, message: 'Nothing to save.' });
        const txt = JSON.stringify(st);
        if (txt.length > 800000) return send({ ok: false, message: 'Too much data to save.' });
        props().setProperty('damrade_state', txt); props().setProperty('damrade_rev', String(rev + 1)); props().setProperty('damrade_by', auth.name + '|' + Date.now());
        return send({ ok: true, rev: rev + 1 });
      }
      if (d.action === 'admin_selfemp' || d.action === 'admin_selfemp_save') {   // the work calculator's private year (payslips, bank income): one per person, only they can read it
        const k = 'selfemp_' + String(auth.name).toLowerCase().replace(/[^a-z0-9]/g, ''), rev = Number(props().getProperty(k + '_rev') || 0);
        if (d.action === 'admin_selfemp') { let state = null; try { state = JSON.parse(props().getProperty(k) || 'null'); } catch (e) {} return send({ ok: true, who: auth.name, rev: rev, state: state }); }
        if (Number(d.rev) !== rev) { let cur = null; try { cur = JSON.parse(props().getProperty(k) || 'null'); } catch (e) {} return send({ ok: false, conflict: true, rev: rev, state: cur, message: 'Saved from another device first.' }); }
        const st = d.state; if (!st || typeof st !== 'object' || Array.isArray(st)) return send({ ok: false, message: 'Nothing to save.' });
        const txt = JSON.stringify(st); if (txt.length > 900000) return send({ ok: false, message: 'Too much data to save.' });
        props().setProperty(k, txt); props().setProperty(k + '_rev', String(rev + 1));
        return send({ ok: true, rev: rev + 1 });
      }
      if (d.action === 'admin_issuer_save') {   // your own details, or the other person's (asked to confirm first in the panel)
        const names = Object.keys(USERS).map(u => String(USERS[u].name)), target = d.for ? cleanText(d.for, 40) : auth.name;
        if (names.indexOf(target) < 0) return send({ ok: false, message: 'Choose whose details these are.' });
        if (target !== auth.name && !d.forOther) return send({ ok: false, needsConfirm: true, message: 'You are changing ' + target + "'s invoice details. Continue?" });
        return send(issuerSave(d, target));
      }
      if (d.action === 'admin_diary_invoice') return send(diaryInvoiceMake(d, auth.name));
      if (d.action === 'admin_diary_invoice_status') return send(diaryInvoiceStatus(d));
      if (d.action === 'admin_diary_invoice_add') return send(diaryInvoiceAdd(d, auth.name));
      if (d.action === 'admin_diary_invoice_delete') return send(diaryInvoiceDelete(d));
      if (d.action === 'admin_spend_save') return send(spendSave(d, auth.name));
      if (d.action === 'admin_spend_paid') return send(spendPaid(cleanText(d.id, 20), !!d.paid, auth.name));
      if (d.action === 'admin_spend_delete') return send(spendDelete(cleanText(d.id, 20)));
      if (d.action === 'admin_broker_save') return send(brokerSave(d, auth.name));
      if (d.action === 'admin_partner_pw') return send(partnerSetPassword(d, auth.name));
      if (/^admin_agr_/.test(String(d.action))) return send(agrAdmin(d, auth.name));
      if (/^admin_ai(_ok|_no|_edit|_outreach|_chatclear)?$/.test(String(d.action))) return send(aiAdmin(d, auth.name));
      if (d.action === 'admin_broker_status') return send(brokerStatus(d, auth.name));
      if (d.action === 'admin_broker_delete') return send(brokerDelete(d.id));
      if (d.action === 'admin_broker_pod') return send(await brokerPod(d, auth.name));
      if (d.action === 'admin_diary_delete') return send(diaryDelete(cleanText(d.id, 20)));
      if (d.action === 'admin_outreach_save') return send(outreachSave(d, auth.name));
      if (d.action === 'admin_outreach_bulk') return send(outreachBulk(d, auth.name));
      if (d.action === 'admin_outreach_delete') return send(outreachDelete(cleanText(d.id, 20)));
      if (d.action === 'admin_outreach_email') return send(outreachEmail(d, auth.name));
      if (d.action === 'admin_outreach_email_many') return send(outreachEmailMany(d, auth.name));
      if (/^admin_out_daily(_make|_remove|_on|_last)?$/.test(String(d.action))) return send(outDailyAdmin(d));
      if (d.action === 'admin_timeoff_save') return send(timeOffSave(d, auth.name));
      if (d.action === 'admin_day_role') return send(dayRoleSave(d));
      if (d.action === 'admin_details_save') return send(adminDetailsSave(sh, d, auth.name));
      if (d.action === 'admin_timeoff_delete') return send(timeOffDelete(d.id));
      if (d.action === 'admin_note_save') return send(saveNote(d.ckey, d.note, auth.name));   // d.key is the login token
      if (d.action === 'admin_settings') return send(saveOfficeSettings(d));
      if (d.action === 'admin_push_sub') return send(savePushSub(d.sub, auth.name));
      if (d.action === 'admin_invoice') return send(makeInvoice(d, auth.name));
      if (d.action === 'admin_invoice_status') return send(invoiceStatus(sh, d, auth.name));
      if (d.action === 'admin_pay_remind' || d.action === 'admin_review_ask') {
        const row = findJobRow(sh, d.ref);
        if (!row) return send({ ok: false, message: 'Job not found.' });
        const q = rowValues(sh, row, PAY_REMIND_COL);
        const em = String(q[4]).trim();
        if (!validEmail(em)) return send({ ok: false, message: 'This job has no customer email.' });
        if (d.action === 'admin_review_ask') {
          if (String(q[1]).trim() !== 'Delivered') return send({ ok: false, message: 'Ask for a review after the delivery.' });
          sendReviewAskMail(String(q[0]).trim(), cleanText(q[11], 100), em);
          sh.getRange(row, REVIEW_ASK_COL).setValue(new Date());
          return send({ ok: true, mail: 'review-sent' });
        }
        const pay = String(q[26]).trim(), pr = cleanText(q[18], 40) || cleanText(q[21], 40);
        if (pay === 'Paid' || pay === 'Refunded') return send({ ok: false, message: 'This job is already marked ' + pay + '.' });
        if (!pr) return send({ ok: false, message: 'Add the price first.' });
        if (['Booked', 'Collected', 'Delivered'].indexOf(String(q[1]).trim()) < 0) return send({ ok: false, message: 'Only confirmed jobs can get a payment reminder.' });
        const dd = dateOf(q[DONE_D_COL - 1]);
        sendPayReminderMail(String(q[0]).trim(), cleanText(q[11], 100), em, pr, cleanText(q[25], 300), /^Invoice/.test(pay), dd ? Utilities.formatDate(dd, 'Europe/London', 'd MMM yyyy') : '');
        sh.getRange(row, PAY_REMIND_COL).setValue(new Date());
        return send({ ok: true, mail: 'reminder-sent' });
      }
      if (d.action === 'admin_customer_erase') {
        if (d.confirm !== 'ERASE') return send({ ok: false, message: 'Type ERASE to confirm.' });
        return send(await customerErase(d.q));
      }
      if (d.action === 'admin_delete_job') {
        // any job can be deleted (e.g. test jobs). A job that is not cancelled needs confirm: 'DELETE',
        // so a live booking is never removed by one click. Its photos and POD are deleted too.
        const ref = String(d.ref || '').trim();
        const vals = sh.getRange(1, 1, sh.getLastRow(), 2).getValues();
        for (let i = 1; i < vals.length; i++) {
          if (String(vals[i][0]).trim() === ref) {
            const st = String(vals[i][1]).trim();
            if (st !== 'Cancelled' && String(d.confirm || '') !== 'DELETE') return send({ ok: false, message: 'Type DELETE to confirm.' });
            let n = 0;
            try { const files = await findFiles(ref); files.forEach(f => { try { f.setTrashed(true); n++; } catch (e) {} }); } catch (e) {}
            sh.deleteRow(i + 1);
            try { logUpload(ref, 'Job deleted by admin (was ' + (st || 'no status') + ')', 'admin', n); } catch (e) {}
            return send({ ok: true, photos: n });
          }
        }
        return send({ ok: false, message: 'Job not found.' });
      }
      if (d.action === 'admin_update') {
        const ref = String(d.ref || '').trim();
        const refs = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
        let row = 0;
        for (let i = 1; i < refs.length; i++) if (String(refs[i][0]).trim() === ref) { row = i + 1; break; }
        if (!row) return send({ ok: false, message: 'Job not found.' });
        const set = (col, v) => sh.getRange(row, col).setValue(safeCell(v));
        /* two drivers: before saving, check the driver is free at that time (another job, or time off) */
        const before = sh.getRange(row, 1, 1, 14).getValues()[0];
        const curDrv = cleanText(before[10], 60), curSt = String(before[1]).trim(), curWhen = cleanText(before[13], 80);
        const newDrv = d.driver !== undefined ? cleanText(d.driver, 60) : curDrv, newWhen = d.when !== undefined ? cleanText(d.when, 80) : curWhen;
        const newSt = d.status !== undefined ? String(d.status) : curSt;
        const drvChanged = newDrv && newDrv !== curDrv, gotJob = newDrv && ['Booked', 'Collected'].indexOf(newSt) >= 0 && (drvChanged || (newSt === 'Booked' && curSt !== 'Booked'));
        if (newDrv && !d.force && ['Cancelled', 'Delivered'].indexOf(newSt) < 0 && (drvChanged || newWhen !== curWhen || (newSt === 'Booked' && curSt !== 'Booked'))) {
          const clash = [await driverClash(sh, row, newDrv, newWhen), await roleWarnings(sh, row, newDrv, newWhen)].filter(Boolean).join('\n\n\u26A0 ');
          if (clash) return send({ ok: false, needsForce: true, clash: true, message: '\u26A0 ' + clash });
        }
        const tellDriver = () => { if (gotJob && newDrv !== auth.name) { try { const now = sh.getRange(row, 1, 1, 14).getValues()[0];
          pushTo(newDrv, '\uD83D\uDE90 New job for you: ' + (cleanText(now[13], 80) || 'time to agree'), cleanText(now[8], 80) + ' \u2192 ' + cleanText(now[9], 80) + ' (' + ref + ')'); } catch (e) {} } };
        // job details changed in the admin panel (address, collection time, vehicle, load), e.g. the customer gave a different address
        {
          const cur = sh.getRange(row, 1, 1, 16).getValues()[0], changed = [];
          const edit = (key, col, max, label, required) => {
            if (d[key] === undefined) return null;
            const v = cleanText(d[key], max);
            if (required && !v) return label + ' cannot be empty.';
            if (v !== cleanText(cur[col - 1], max)) { set(col, v); changed.push(label + ': ' + (cleanText(cur[col - 1], max) || '-') + ' \u2192 ' + (v || '-')); }
            return null;
          };
          const bad = edit('from', 9, 200, 'Collect from', true) || edit('to', 10, 200, 'Deliver to', true) || edit('when', 14, 80, 'Collection') || edit('van', 15, 60, 'Vehicle') || edit('load', 16, 300, 'Load');
          if (bad) return send({ ok: false, message: bad });
          if (changed.length) {
            if (changed.some(x => /^(Collect from|Deliver to)/.test(x))) set(17, '');   // old miles no longer apply
            try { if (String(cur[1]).trim() === 'Booked') { await ensureBusy(sh, row, rowValues(sh, row, BUSY_COL), true); CacheService.getScriptCache().removeAll(busyCacheKeys()); } } catch (e) { logError('Busy time: ' + e); }
            try { logUpload(ref, 'Changed in admin: ' + changed.join('; ').slice(0, 400), auth.name, 0); } catch (e) {}
          }
        }
        if (d.price !== undefined) set(19, cleanText(d.price, 40));
        if (d.note !== undefined) set(4, cleanText(d.note, 300));
        if (d.driver !== undefined) {
          const dn = cleanText(d.driver, 60);
          if (dn && drivers.indexOf(dn) < 0) return send({ ok: false, message: 'Unknown driver.' });
          set(11, dn);
        }
        if (d.payment !== undefined || d.paymentLink !== undefined) ensurePayHeaders(sh);
        if (d.payment !== undefined) {
          const p = String(d.payment).trim();
          if (p && PAY_STATUSES.indexOf(p) < 0) return send({ ok: false, message: 'Unknown payment status.' });
          set(27, p);
          try { syncInvoicePaid(sh, ref); } catch (e) {}
        }
        if (d.paymentLink !== undefined) {
          const l = String(d.paymentLink).trim();
          if (l && !/^https:\/\/[^\s<>"']{4,280}$/.test(l)) return send({ ok: false, message: 'The payment link must start with https://' });
          set(26, l);
        }
        if (d.sendPayment || d.sendRefund) {
          const q = sh.getRange(row, 1, 1, 27).getValues()[0];
          const st = String(q[1]).trim(), em = String(q[4]).trim(), pr = cleanText(q[18], 40), lk = cleanText(q[25], 300), pay = cleanText(q[26], 30);
          if (!validEmail(em)) return send({ ok: true, mail: 'no-email' });
          if (!pr) return send({ ok: false, message: 'Add the price first.' });
          if (d.sendPayment) {
            if (MAIL_STATUSES.indexOf(st) < 0) return send({ ok: false, message: 'Confirm the booking first. The payment link is sent only after the booking is confirmed.' });
            if (!lk) return send({ ok: false, message: 'Paste the payment link first.' });
            if (pay === 'Paid' || pay === 'Refunded') return send({ ok: false, message: 'This job is already marked ' + pay + '.' });
            sendPaymentMail(String(q[0]).trim(), cleanText(q[11], 100), em, cleanText(q[8], 200), cleanText(q[9], 200), cleanText(q[13], 80), pr, lk);
            if (!pay) set(27, 'Unpaid');
            sh.getRange(row, 3).setValue(new Date());
            return send({ ok: true, mail: 'payment-sent' });
          }
          sendRefundMail(String(q[0]).trim(), cleanText(q[11], 100), em, pr);
          set(27, 'Refunded');
          sh.getRange(row, 3).setValue(new Date());
          return send({ ok: true, mail: 'refund-sent' });
        }
        let mail = '';
        if (d.sendQuote) {
          const q = sh.getRange(row, 1, 1, 19).getValues()[0];
          const qPrice = cleanText(q[18], 40), qEmail = String(q[4]).trim();
          if (!qPrice) return send({ ok: false, message: 'Add the price first.' });
          if (!validEmail(qEmail)) return send({ ok: true, mail: 'no-email' });
          const token = Utilities.getUuid().replace(/-/g, '');
          sendQuoteMail(String(q[0]).trim(), cleanText(q[11], 100), qEmail, cleanText(q[8], 200), cleanText(q[9], 200),
            cleanText(q[13], 80), cleanText(q[15], 300), qPrice, cleanText(q[3], 300), token);
          if (!sh.getRange(1, 20).getValue()) sh.getRange(1, 20).setValue('Quote sent');
          if (!sh.getRange(1, 21).getValue()) sh.getRange(1, 21, 1, 5).setValues([['Quote token', 'Quoted price', 'Customer answer', 'Answered', 'Customer comment']]);
          sh.getRange(row, 20).setValue(new Date());
          sh.getRange(row, 21, 1, 5).setValues([[token, qPrice, '', '', '']]); // new quote: any earlier answer no longer counts
          sh.getRange(row, 3).setValue(new Date());
          return send({ ok: true, mail: 'quote-sent' });
        }
        if (d.status !== undefined) {
          const st = String(d.status);
          if (STATUSES.indexOf(st) < 0) return send({ ok: false, message: 'Unknown status.' });
          if (st === 'Booked' && String(sh.getRange(row, 2).getValue()).trim() !== 'Booked' && !d.force) {
            const all = sh.getDataRange().getValues(), cur = all[row - 1];
            const startAt = whenStart(cur[13], cur[2]);
            if (startAt && startAt.getTime() < Date.now()) return send({ ok: false, needsForce: true, message: 'The collection time (' + cleanText(cur[13], 80) + ') has already passed. Agree a new time with the customer first (and change it in column N), or confirm anyway if you have already agreed it.' });
            const day = jobDay(cur[13], cur[2]);
            const used = day ? (dayLoadMap(all, row)[day] || 0) : 0;
            if (day && used + 1 > DAY_LIMIT) return send({ ok: false, needsForce: true, message: capacityMessage(day, used) });
          }
          sh.getRange(row, 2).setValue(st);
          sh.getRange(row, 3).setValue(new Date());
          markDone(sh, row, st);
          if (st === 'Cancelled' || st === 'Requested') sh.getRange(row, 7).setValue(''); // allows a later re-send
          if (st === 'Booked') { try { await ensureBusy(sh, row, rowValues(sh, row, BUSY_COL), true); CacheService.getScriptCache().removeAll(busyCacheKeys()); } catch (e) { logError('Busy time: ' + e); } }
          if (st === 'Cancelled') { try { CacheService.getScriptCache().removeAll(busyCacheKeys()); } catch (e) {} }
          mail = await processRow(sh, row, null, cleanText(sh.getRange(row, 11).getValue(), 60));
        } else sh.getRange(row, 3).setValue(new Date());
        tellDriver();   // only after everything was saved
        return send({ ok: true, mail: mail });
      }

      if (d.action === 'admin_create') {
        const name = cleanText(d.name, 100), email = cleanText(d.email, 120);
        const from = cleanText(d.from, 200), to = cleanText(d.to, 200);
        if (!name || !from || !to || (email && !validEmail(email))) return send({ ok: false, message: 'Name, collect from and deliver to are required. Check the email address.' });
        if (d.confirm && !d.force) {
          const day = jobDay(cleanText(d.when, 80), new Date());
          if (day) {
            const used = dayLoadMap(sh.getDataRange().getValues(), 0)[day] || 0;
            if (used + 1 > DAY_LIMIT) return send({ ok: false, needsForce: true, message: capacityMessage(day, used) });
          }
        }
        const ref = newRef();
        sh.appendRow([ref, 'Requested', new Date(), '', safeCell(email), '', '', '', safeCell(from), safeCell(to), '',
          safeCell(name), safeCell(cleanText(d.phone, 40)), safeCell(cleanText(d.when, 80)), safeCell(cleanText(d.van, 60)),
          safeCell(cleanText(d.load, 300)), '', '', safeCell(cleanText(d.price, 40))]);
        let mail = '';
        if (d.confirm) {
          const row = sh.getLastRow();
          sh.getRange(row, 2).setValue('Booked');
          mail = await processRow(sh, row, null, '');
        }
        return send({ ok: true, ref: ref, mail: mail });
      }
      return send({ ok: false, message: 'Unknown action.' });
    } finally { lock.releaseLock(); }
  } catch (err) {
    return send({ ok: false, message: 'Something went wrong.' });
  }
}

/* ---------- driver app: saves photos, updates the sheet, emails the customer ---------- */
async function handlePod(d, out) {
  const reply = (ok, msg, extra) =>
    out.setContent(JSON.stringify(Object.assign({ ok: ok, message: msg || '' }, extra || {})));
  try {
    const auth = checkKey(d);
    if (!auth.ok) return reply(false, auth.message);
    const ref = String(d.ref || '').trim().toUpperCase();
    const status = String(d.status || '');
    if (!/^[A-Z0-9-]{6,30}$/.test(ref)) return reply(false, 'Check the reference number.');
    if (['Collected', 'Delivered'].indexOf(status) < 0) return reply(false, 'Choose Collected or Delivered.');
    const photos = Array.isArray(d.photos) ? d.photos.slice(0, 8) : [];
    if (!photos.length) return reply(false, 'Add at least one photo.');

    // The driver app can resend after a bad signal. The same upload id is only processed once.
    const reqId = String(d.id || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 60);
    const seen = CacheService.getScriptCache();

    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      if (reqId && seen.get('pod_' + reqId)) return reply(true, 'Already received.', { emailed: false });
      const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
      const rows = sh.getDataRange().getValues();
      let row = 0;
      for (let i = 1; i < rows.length; i++) {
        if (String(rows[i][0]).trim().toUpperCase() === ref) { row = i + 1; break; }
      }
      if (!row) return reply(false, 'Reference not found in the sheet. Add the job to the sheet first.');

      const typed = cleanText(d.email, 120);
      if (!validEmail(rows[row - 1][4]) && validEmail(typed)) sh.getRange(row, 5).setValue(safeCell(typed));

      const folder = getPodFolder();
      const stamp = Utilities.formatDate(new Date(), 'Europe/London', 'yyyyMMdd-HHmm');
      const saved = [], photoBytes = [];
      photos.forEach((p, i) => {
        const m = /^data:image\/jpeg;base64,([A-Za-z0-9+\/=]+)$/.exec(String(p));
        if (!m || m[1].length > 5000000) return;
        const bytes = Utilities.base64Decode(m[1]);
        photoBytes.push(bytes);
        const blob = Utilities.newBlob(bytes, 'image/jpeg',
          ref + '-' + status + '-' + stamp + '-' + (i + 1) + '.jpg');
        saved.push(folder.createFile(blob));
      });
      if (!saved.length) return reply(false, 'The photos could not be read. Please try again.');

      sh.getRange(row, 2).setValue(status);
      sh.getRange(row, 3).setValue(new Date());
      markDone(sh, row, status, d.at);
      const note = cleanText(d.note, 200);
      if (note) sh.getRange(row, 4).setValue(safeCell(note));
      const by = cleanText(d.receivedBy, 80);
      if (by) sh.getRange(row, 8).setValue(safeCell(by));
      sh.getRange(row, 7).setValue(''); // allows a new email for this status
      sh.getRange(row, 11).setValue(auth.name);
      logUpload(ref, status, auth.name, saved.length);
      try {   // tell the office (not the driver who did it) on their phones
        const jr = rows[row - 1];
        notifyPhones((status === 'Delivered' ? '✅ ' + auth.name + ' delivered ' : '📦 ' + auth.name + ' collected ') + ref +
          '\n' + (cleanText(jr[28], 100) || cleanText(jr[11], 100)) + ' · ' + (areaOf(jr[8]) || cleanText(jr[8], 80)) + ' → ' + (areaOf(jr[9]) || cleanText(jr[9], 80)) +
          (status === 'Delivered' && by ? '\nReceived by ' + by : '') + (note ? '\n' + note : ''), auth.name);
      } catch (e) {}

      if (status === 'Delivered') {
        // signed proof of delivery: signature + remarks from the driver app, saved as a PDF next to the photos
        const remarks = cleanText(d.remarks, 300);
        if (remarks) { if (!sh.getRange(1, REMARKS_COL).getValue()) sh.getRange(1, REMARKS_COL, 1, 2).setValues([['Remarks at delivery', 'Signed POD (PDF)']]); sh.getRange(row, REMARKS_COL).setValue(safeCell(remarks)); }
        const sm = /^data:image\/jpeg;base64,([A-Za-z0-9+\/=]+)$/.exec(String(d.signature || ''));
        try {
          const r = rowValues(sh, row, DONE_D_COL), fmtT = v => { const t = dateOf(v); return t ? Utilities.formatDate(t, 'Europe/London', 'd MMM yyyy, HH:mm') : ''; };
          const bytes = buildPodPdf({
            ref: ref, customer: cleanText(r[11], 100), company: cleanText(r[28], 100), from: cleanText(r[8], 200), to: cleanText(r[9], 200),
            load: cleanText(r[15], 300), driver: auth.name, collectedAt: fmtT(r[DONE_C_COL - 1]), arrivedAt: fmtT(r[ARRIVED_D_COL - 1]),
            deliveredAt: fmtT(r[DONE_D_COL - 1]) || fmtT(new Date()), receivedBy: by, remarks: remarks,
            signature: sm && sm[1].length < 600000 ? Utilities.base64Decode(sm[1]) : null, photos: photoBytes
          });
          const pdfFile = folder.createFile(Utilities.newBlob(bytes, 'application/pdf', ref + '-Delivered-' + stamp + (sm ? '-POD-signed.pdf' : '-POD.pdf')));
          saved.push(pdfFile);
          if (!sh.getRange(1, POD_PDF_COL).getValue()) sh.getRange(1, REMARKS_COL, 1, 2).setValues([['Remarks at delivery', 'Signed POD (PDF)']]);
          sh.getRange(row, POD_PDF_COL).setValue(pdfFile.getUrl());
        } catch (e) { logError('Proof of delivery PDF failed for ' + ref + ': ' + e); }
      }

      const result = await processRow(sh, row, saved, auth.name);
      if (reqId) seen.put('pod_' + reqId, '1', 21600);
      if (result === 'sent') return reply(true, 'Saved and sent to the customer.', { emailed: true });
      if (result === 'no-email') return reply(true, 'Saved. There is no customer email in the sheet, so nothing was sent.', { emailed: false });
      return reply(true, 'Saved.', { emailed: false });
    } finally { lock.releaseLock(); }
  } catch (err) {
    return reply(false, 'Something went wrong. Please try again.');
  }
}

/* Driver code check with a lockout after 10 wrong tries. Returns {ok, name} or {ok:false, message}. */
/* Driver app: open jobs for this driver (assigned to them, or not assigned yet), their own first.
   Shows what the driver needs on the road: full addresses, time, load, customer name and phone. */
function handleJobs(d, out) {
  const send = o => out.setContent(JSON.stringify(o));
  try {
    const auth = checkKey(d);
    if (!auth.ok) return send({ ok: false, message: auth.message });
    const rows = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME).getDataRange().getValues();
    const mine = [], open = [];
    for (let i = rows.length - 1; i >= 1; i--) {
      const r = rows[i];
      const ref = String(r[0]).trim(), st = String(r[1]).trim();
      if (!ref || st === 'Delivered' || st === 'Cancelled' || st === 'Requested') continue;
      const drv = cleanText(r[10], 60);
      if (drv && drv !== auth.name) continue; // belongs to another driver
      const job = {
        ref: ref, status: st || 'Booked', mine: drv === auth.name,
        from: cleanText(r[8], 200), to: cleanText(r[9], 200), when: cleanText(r[13], 80), load: cleanText(r[15], 300),
        name: cleanText(r[11], 100), phone: cleanText(r[12], 40), note: cleanText(r[3], 300),
        details: detailsOf(r), onway: onWayText(r[ONWAY_COL - 1]),
        arrivedC: onWayText(r[ARRIVED_C_COL - 1]), arrivedD: onWayText(r[ARRIVED_D_COL - 1]),
        arrCAt: isoOf(r[ARRIVED_C_COL - 1]), arrDAt: isoOf(r[ARRIVED_D_COL - 1]), doneCAt: isoOf(r[DONE_C_COL - 1]), doneDAt: isoOf(r[DONE_D_COL - 1]),
        problem: cleanText(r[PROBLEM_COL - 1], 300),
        now: new Date().toISOString()
      };
      (job.mine ? mine : open).push(job);
    }
    return send({ ok: true, jobs: mine.slice(0, 30).concat(open.slice(0, 30)), driver: auth.name });
  } catch (err) {
    return send({ ok: false, message: 'Could not load jobs.' });
  }
}

/* ===================== signed Proof of Delivery (PDF) =====================
   The driver app sends the customer's signature (a JPEG drawn with a finger) with the delivery photos.
   The PDF is built by hand (no Google-only tools), so it works the same on Google and on Cloudflare.
   It is attached to the "delivered" email, linked in the admin panel (column AV) and deleted with the photos after 12 months. */
const REMARKS_COL = 47;      // column AU: condition / remarks written at delivery, before signing
const POD_PDF_COL = 48;      // column AV: link to the signed proof of delivery PDF
const POD_LOGO_JPG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDgwPDg4MDQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/2wBDAQQEBAYFBgsGBgsYEA0QGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBj/wAARCADgAggDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD4VoooruOUKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKK9O+DPhbwJ4v1+70fxZNdrfOqtYxRz+SkoGd65xkv0IHpmubGYqOEoyrzTajvbVkzkoLmZ5jRX19/wzx8Mv+fHU/8AwPf/AAo/4Z4+GX/Pjqf/AIHv/hXzX+umX9pfcv8AM5vrtPzPkGivr7/hnj4Zf8+Op/8Age/+FH/DPHwy/wCfHU//AAPf/Cj/AF0y/tL7l/mH12n5nyDRX19/wzx8Mv8Anx1P/wAD3/wo/wCGePhl/wA+Op/+B7/4Uf66Zf2l9y/zD67T8z5Bor6+/wCGePhl/wA+Op/+B7/4Uf8ADPHwy/58dT/8D3/wo/10y/tL7l/mH12n5nyDRX19/wAM8fDL/nx1P/wPf/Cj/hnj4Zf8+Op/+B7/AOFH+umX9pfcv8w+u0/M+QaK+vv+GePhl/z46n/4Hv8A4Uf8M8fDL/nx1P8A8D3/AMKP9dMv7S+5f5h9dp+Z8g0V9ff8M8fDL/nx1P8A8D3/AMKP+GePhl/z46n/AOB7/wCFH+umX9pfcv8AMPrtPzPkGivr7/hnj4Zf8+Op/wDge/8AhR/wzx8Mv+fHU/8AwPf/AAo/10y/tL7l/mH12n5nyDRX19/wzx8Mv+fHU/8AwPf/AAr1v4UfsYfBvxD4futc1/TdZukkmMNvA2ouiIFAywKYJJJI5JHFd2A4lwmOq+xoqV7X1S/zNaVeNWXLE/Oaiv1b/wCGG/2dv+hX1P8A8G9z/wDFUf8ADDf7O3/Qr6n/AODe5/8Aiq9v20Tq9mz8pKK/Vv8A4Yb/AGdv+hX1P/wb3P8A8VR/ww3+zt/0K+p/+De5/wDiqPbRD2bPykor9W/+GG/2dv8AoV9T/wDBvc//ABVH/DDf7O3/AEK+p/8Ag3uf/iqPbRD2bPykor9W/wDhhv8AZ2/6FfUv/Bvc/wDxVZt7+wR8A7tCIIPEtiTnBt9VZsf99q1Htoh7Nn5bUV99eLf+Cclo0Ms3gX4j3EcnWO11u0V1PsZYsEfXYa+W/id+zj8XfhLFJeeKvC0r6Uhx/a+nN9ptR6FmXmP/AIGFq1NPYlwaPKaKKKokKKKKACivQPgh4Cg+Jv7QfhXwRerObHUL0fbPIba4t0UySYbsdqkZ96/R2T9h79nWR948J6hGDj5U1e5AH/j9RKajoylBs/KKiv1b/wCGG/2dv+hX1P8A8G9z/wDFUf8ADDf7O3/Qr6n/AODe5/8Aiqn20SvZs/KSiv1b/wCGG/2dv+hX1P8A8G9z/wDFUf8ADDf7O3/Qr6n/AODe5/8AiqPbRD2bPykor9W/+GG/2dv+hX1P/wAG9z/8VR/ww3+zt/0K+p/+De5/+Ko9tEPZs/KSiv1aP7DX7O5BH/CL6mPcavcf/FVhav8A8E//AIIX1q66beeKdKmIwkkV+syqfUrIhz+dHtYh7Nn5hUV9n+O/+CeHjbSoGuvh94w0/wAQqBn7HqMf2KY+yuCyH8dtfJ3i7wV4s8BeJZfD/jLw/faLqUfJgu49u4f3kbo6/wC0pIq1JPYhxa3MGiiiqEFFFFABRRRQAUUUUAFFFfSn7HXwK8KfGnx34ibxtb3dxo+j2cTCC3naDzJpXIXcy84Co5wCOSKTdldjSu7HzXRX6tf8MN/s7f8AQr6n/wCDe5/+Kpf+GG/2dv8AoV9T/wDBvc//ABVZ+2iX7Nn5SUV+rf8Aww3+zt/0K+p/+De5/wDiq+Qf2y/g58N/g54q8KaX4Bsbyykv7S4uLyKe7e4BCuiow3kkHJcdccU41FJ2QnBpXPmKiiitCAooooAKKKKACpIJ57W6jubaZ4ZonDxyRnayMDkEHsQajooavowPsr4Q/E6Dx94b+zXzpHr1kgF1H085egmUeh7jsfYivSK/P3RNb1Pw7r1trOj3b2t5btujkX9QR3U9CO4r7T+Hfj/S/iB4TTUbRkivYgEvbPPMEmO3qp5IP4dRX5TxNw+8DP6xQX7t/wDkr/y7fd2v5WJw/I+aOx19FFFfInIFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAHbpn2r648FaT/AGH8P9J0xhiSK3Uycfxt8zfqTXzF4Q0k65470rS9pKS3CmTH9xTub9Aa+ux0r7vgzDfxcQ/JL83+h6uWw+KfyCiiivuz1QooooAKKKKACiiigApk0MVxA8E8SSxSKUdHUMrAjBBB6j2p9FAHwj+1R+xtp6aRf/Ej4QaWbeaEGfUfDtsv7uROrS2y/wALDqYxwRnbg8H4Fr96DyK/LD9tf4Ow/DX46DxJolmtvoHicPdxRxrhILpSPPjA7AllkA/2yB0ropTvozKceqPmaiiitjI+s/8Agn14ZOq/tI6n4jdCYtF0eQq/pLO6xr/46JK/TWvi7/gnT4XNl8KPFvi+RedT1NLKMkc7LePJP4tMfyr7Rrlqu8jogtAooorMoKKKKACiiigAooooAK474k/C7wV8WPBkvhrxto8d9atkwzD5Z7V8cSRSdUYfkehBHFdjRQnYD8bPj38DfEPwL+Jb6BqbNe6TdBptK1UJtW6iB5DDosi5AZfoRwRXlVfsf+0b8JbX4xfATV/DiwIdXt0N7pMxHMdygJVc+jjKH2b2r8cXV0kZJEKOpIZW6qR1Brrpy5kYTjZiUUUVZAUUUUAFFFFABX6Xf8E9vDMemfs76x4laLbcaxrEi78feigRUX8Axk/WvzRyFBY9Bya/Zb9nDwu3g/8AZV8DaHLCsU66VFczKB/y0mzM2ffMlZVnpY0prU9SooormNgr8r/27tfbWP2u7zThNvj0fTLWzUA5CsymZh/5FFfqeelfid8YvEf/AAlv7QXjTxGJvNjvdZunifOcxiQomPbaq4raitbmdR6HE0UUV0GIUUUUAFFFFABRRRQAVteF/FWueDvEMes6DeG3uVG1gw3JKp6q6/xCsWioqU41IuE1dPdMTSasz2P/AIaU8fb8/YtCxjp9mf8A+Lo/4aV8fbs/YdCxjp9nf/4uvHKK8r/V/Lv+fMfuMvq9P+U9k/4aV8e/8+Ghf+A7/wDxdH/DSvj3/nw0L/wHf/4uvG6KP9X8u/58xD6vT/lPZP8AhpXx7/z4aF/4Dv8A/F0f8NK+Pf8Anw0L/wAB3/8Ai68boo/1fy7/AJ8xD6vT/lPZP+GlfHv/AD4aF/4Dv/8AF0f8NK+Pf+fDQv8AwHf/AOLrxuij/V/Lv+fMQ+r0/wCU9k/4aV8e/wDPhoX/AIDv/wDF0f8ADSvj3/nw0L/wHf8A+Lrxuij/AFfy7/nzEPq9P+U9k/4aV8e/8+Ghf+A7/wDxdH/DSvj3/nw0L/wHf/4uvG6KP9X8u/58xD6vT/lPY2/aU8fFCFstCU9j9mc4/wDH6fB+0t46SRDPpmhzIPvL5LoW/EPxXjNFD4fy61vYxD6vT/lP0E/Zz/aC+Fmo+Mje+KNftvC97FZNti1SQRxFyQGCTH5TxnAODg19Pf8AC/vgj/0Vjwd/4NYf/iq/F2jA9B+VbYLK6GCp+yoaK7f3m1JKlHliftF/wv74I/8ARWPB3/g1h/8AiqP+F/fBH/orHg7/AMGsP/xVfi7geg/KjA9B+VdnsV3NPaM/aL/hf3wR/wCiseDv/BrD/wDFUf8AC/vgj/0Vjwd/4NYf/iq/F3A9B+VGB6D8qPYruHtGftF/wv74I/8ARWPB3/g1h/8AiqP+F/fBH/orHg7/AMGsP/xVfi7geg/KjA9B+VHsV3D2jP3D8OfEPwH4vfy/C3jPQdZkwT5dhfxTOAO+1WJ/Sulr8HLW5uLG9jvLKeW2uYm3RzwOY3Q+oZcEH6V+jn7Ff7Set/EIXPwx8e37X2uWNt9p07Upj+8vIFIDpIf4pEyDu6suc8gkxOlZXRcZ30Pseiiisiwr5t/bk8Hx+Jv2SdT1RY1Nz4fuoNTjbHO3d5UgH/AZCf8AgNfSVebftB2cd/8Asr/EK2lxtOgXb8jPKxFh+oFVF2aE9j8YDwcUd+aM5APrU9lZy6jqdtp0AzLdSpboP9p2Cj9TXYcx+un7JHhkeF/2PfBlsyFZr21bU5c92ndpB/46VH4V7bWb4f0iDQPCemaFagCDT7SK0jA6BY0CD+VaVcTd3c6UFFFYPjbXk8LfDbxB4lkYKumadcXuT/0zjZh+oFIZy+p/H34K6Pq1xpmp/FHwrbXlvKYJoX1CPdG46qRngg8H0o/4X98Ef+iseDv/AAaw/wDxVfjBLPNczvczuXllYySMepZjkn8yaZgeg/Kuj2KMfaM/aL/hf3wR/wCiseDv/BrD/wDFUD4+/BIsAPix4OyeP+QrD/8AFV+LuB6D8qMD0H5UexXcPaM/djR9e0TxDp4v9B1iw1S0PAuLG4SeM/8AAlJFaFfiB8P/AIi+Mfhf4wt/EngnWp9NvImBeNGPk3Cg8pLH0dT3B/DB5r9ivhL8RLD4q/BrQfHmnxeQupW++W3znyJlJSSPPs6sAe4waznT5TSMuY7WiiisyhD0r8aP2jfCsfgz9qnxxoUEAht11N7qCMDhY5wJlA9v3hH4V+zFflD+3EiJ+2j4gKqAXsrFm9z5AGf0Fa0dzOpsfOtFFFdJiFFFFABRRRQBqeGtFn8SeNNI8PWqM82pXsNmir1JkkVP61+5tnaw2OnwWduu2KCNYkX0VQAP0Ffkl+x94YbxP+2L4ST5fK0x5dVlJGeIYzt/8fZK/XQdK56z1sbU1oFFFFYmhynxO8SQ+D/gx4q8Tzy+WunaVc3Ib/aWNto/FsD8a/ELLEAucsfvH371+rf7cHiWPQP2PdbsvNCTazdW2mxju2ZBI/8A45E1flIeTmuiitLmNRhRRRWxmFFFFABRRRQAUUUUAFFFFABUtrFFNfQwz3C28TyKrzMpYRqTgsQOSAOfwqKikwPoW1/Zjtru2iurfx4k9vKgeOWGyDK6kZBB38g1J/wy3/1Oo/8AAD/7Oud+CPxaPhi+j8K+Irk/2LcPi3nc8WUhPf8A6Zk9fQ89M19VgggEHIIyCOcivzLOM0znLa7pTq3T2fLHVfdv3R5larWpys2fO3/DLf8A1Oo/8AP/ALOj/hlv/qdR/wCAH/2dfRP4Gj8DXlf61Zp/z9/8lj/kZfWqvc+dv+GW/wDqdR/4Af8A2dI37LbbTt8arntmw4/9Dr6KwfQ/lS4P90/lR/rXmn/P38I/5B9aq9z5u/4ZcvP+h0tv/AFv/i6jf9l3Uw37rxlZFf8Aas3B/wDQq+ldrf3G/KjY/wDcb8jVLizM/wDn7/5LH/If1ur3Pmj/AIZd1f8A6HDT/wDwEk/xpR+y7q2RnxjYY74tJP8A4qvpfY/9x/8Avk0mx/7jf98mn/rbmf8Az8X/AIDH/IPrdXufN/8Awy5ef9Dpb/8AgC3/AMXSf8MuXn/Q6W3/AIAt/wDF19I7W/uN+VG1v7jflU/62Zn/AM/f/JY/5B9bq9z5u/4ZcvP+h0tv/AFv/i6WT9mNLWykub3x3BBFEpeSRrLCIo5JJL8ACvo5yI42kkOxFBZmbgADqST0FfK3xr+Ly+KpX8LeG5j/AGNE/wDpFypx9scdAP8ApmD/AN9HnpivVyjNc5zOsqVOrZLd8sdF92/ZGtKrWquyZ4/fwW1tqtzb2d4t7bxyskVyqFBMoOA4U8jPXBrU8IeDvE3j3xjZ+FfCOkT6rq14xEVtDjoBksxOAqgcliQBVfw54c1zxd4qsfDfhvTZ9S1W/lENvawDLOx/kAMkk8AAk1+m/wAOvgnof7L/AOzH4u8UTyw3/i7+xbi61DU1XhSkTMsEOeVjDY56seT2A/SXLlSW7PUjG5+XE8MltdS20yhZInaNwDnDKSDyOvIqOgFiAWOWIySe570VoSFFFFABXtv7Il3e2n7Z/gZrEEtLczQyAHGY2t5N/wCnP4V4lX1X+wL4Lute/aWn8WGM/YvDunyO0hHHnTgxIv12+afwqZu0WVHc/TwfdFLRRXGdAV5h+0XqUek/sofEG8kAK/2FcxAH1dNg/VhXp9fNH7dfigaB+yPfaWkyJNrl/baeEJ5ZA3nPj8Iv1qoq7QnsfldjHHpxXqn7NfhpPFn7WPgTR5ofOgGqJdypjgpApmOfb92K8r719bf8E+PDi6n+0dq/iCWPcmj6M+xv7sk0ioP/AB1ZK6pOybMIq7P0xHSloorjOgK8A/bR8Rt4e/Y38TpFL5c2ptBpiEHBIllXeB/wBX/DNe/18Of8FHPEnk+EfBHhGOfm5vLjUZoh6RII0J/GVvyqoK8kTJ2R+fR60UUV2HOFFFFABX6mfsFrcD9kG1M5JQ6vemHIxhN4/P5t1flqiO8ipGjSOxAVFGSxPQAepr9nvgF4Fn+G37N3hLwfeIEvbSxWS7UDGJ5SZZB+DOR+FY1noaU9z0iiiiuc2A8A1+Rv7Y+rR6v+2j4ykhbcls1tZ9c4MdvGGH5k1+t80scFu80zqkaKWZmOAAOSfyr8QfiP4nPjX4weKPFuMLquq3N4g9EaQlR/3ztraitWzOpscxRRRXQYhRRRQAUUUUAfaP8AwTo8Ni7+Kvi/xXImV0/TIrKMkdGnk3H9If1r9F6+Q/8Agnp4ZbTP2fNa8SyDD6zrDhOOscCLGD/30ZK+vK5KjvI6IKyCiig8DNQUfBX/AAUc8U/N4G8FRn/n41WYZ+kUf85K+DK+jP24PE58Q/tgaxZJN5kGi2dtpseP4SE81x/31Kfyr5zrrpq0Uc83dhRRRVkhRRRQAUUUUAFFFFABRRRQAUUUUAFdDZePfG2naclhYeLNYt7WMAJDHdMFUDoBzwPaueorOpShVVqkU/VXE0nudP8A8LH+IH/Q6a7/AOBj/wCNH/Cx/iB/0Omu/wDgY/8AjXMUm5f7w/OsvqWH/wCfcfuQuSPY6STx/wCOpW3SeMdcJ6Z+2yD+tRt458auhVvF2uEHgg30n+Nc/uX+8v50bl/vL+dUsJQW1Nfcg5I9ja/4S/xZ/wBDRrX/AIHS/wDxVRN4m8SO5ZvEWrFjySbyXn/x6srcv94fnRkeo/OqWHpLaK+4fKuxqf8ACSeIv+hg1b/wMk/+Ko/4STxH/wBDBq3/AIGSf/FVl5HqPzoyPUfnT9hT/lX3BZG0fF3iw9fFGtf+B0v/AMVR/wAJf4s/6GjWv/A6X/4qsbr0NFT9WpfyL7kLlXY1p/FPia6spbS68RatPbyjEkUl3IyuPQgnkVV0rStS1zW7TRtHsbi/1C8lWC3tbdC8krscBVA6k1FZWV5qWowafp9rNdXdxIsMNvAhd5XY4VVUckknAFfqD+yd+y9bfCLQo/GfjG2in8b30JGwkOmlxN/yyQ95CPvuP90cZJdoUl7qsXCF9jZ/Ze/Zn0z4JeFBrWuJBe+NtRhAvbpTuSzQ8/Z4T6Djc38RHoBUf7b/AIhk0H9jrXLeGTy31a6ttNyDyVaQO4/FY2FfRdeFftPfArX/AI8+CNE8P6L4otNFSwvmvJluoGlSc+WUX7pBBXc3/fVYqV5XZu1ZWR+RneivtT/h3J43/wCileH/APwBm/8AiqP+Hcnjf/opXh//AMAZv/iq6PaR7mXIz4ror7U/4dyeN/8AopXh/wD8AZv/AIqt/wAO/wDBOEi7jk8V/FAtACC8GladtZh3AeRzj67TR7SPcORnxF4Z8M6/4x8V2XhrwxpVxqeq3sgjgtbdcsx7k+ijqWPAHJr9eP2dvgrp/wAD/g5beHFeO51m6YXerXqdJrgjG1c87EGFX6E9Sa1fhX8Dvht8G9Ie08E6AkFzKu241K5bzru4Ho8p5x/srhfavRawnU5tEaRhYKKKKzLCvzc/4KD/ABBXW/jDonw+tJQ1v4ftDdXIB/5eLjBAP+7Gqn/gZr71+J/xA0b4XfCjWvHGuOv2bTrcukWcNPKeI4l92YgfjntX4u+K/E2r+M/G+q+LNeuPP1LVLp7u4ftuY5wPRQMADsAK2pRu7mdR6WMev0Y/4J1eFzZfCfxZ4ulhAbU9USzicjkpBHk49t0rflX5z8Dk9K/YH9lDws/hL9kHwVYzRmO4urM6lKD63DtKP/HWUfhV1X7pNNans9FFFcxsFfl3+3z4kXWf2qo9HimDpoukQWzKDkLJIWmb8cOlfqJXiHjn9kz4KfEPx7f+MfEnh++k1XUGV7mW31GaFZGVQobarYBwo6elXTkou7Jkrqx+Q1Ffqx/wwx+zx/0Lmrf+De4/+KoX9hj9ngMCfDeqnB6HV7jB/wDHq29tEz9mz8p6VVZ5FRVLMx2qoGSx9AO5r9Yv+GJP2cv+hJuf/Brdf/HK77wR8A/g98O7uK88I/D/AEexvYhhL14jPcL7iWQswPuCKHWQKmz5D/ZG/ZJ1d/Een/FP4o6TJY2lmy3OkaLdptlnkHKTzIeVVTgqh5JwSAAM/oHRRWEpOTuzVKwUUUhIAyakZ4f+1r8Rx8OP2XNfura48rVNWT+x7DB+bfMCHYf7sYkbPqBX5EYAGB0HAr6O/bH+NkfxX+NZ0bQ7sTeGPDZe0tHjOUuZyQJpx2IyoRT6Ln+KvnGuqnGyMJu7CiiitCAooooAKMgDJ6DmitHw/o8/iHxbpegWys02o3kNmgUZJMkgT/2agD9fv2ZfC3/CH/sm+BtIZNkr6Yl7N675yZmz/wB/MfhXrNVdNsLfS9GtNMtF229rCkEa+iooUfoBVquJu7udSCkYhVJJAA6k0tcJ8afEx8Hfs8+NPEqy+VLZaPcvC+cYlMZVPx3MtJagfj38S/Ek3jD4yeKvFE7Bm1LVrm4GOgUyHaB7BQorlqACAATkgYJoruRysKKKKACiiigAooooAKKKKACiiigAooooAKKKKADqMV9V/BvWPAfjXwpHpc3hbRINZ0+FUnhNnGfOUDHmrkZOf4vQn0Ir5Uq7pGrajoWt22r6VdPbXls4kjlQ4II7H1B6EdxXk5zln9oUPZxk4yWqfn5+TMq1L2kbH3YvhHwohyvhjRgcY4soun/fNJ/wh/hL/oVtF/8AAGL/AOJryXTP2nPDb6XGdY0DVIb0IPMW12SRs3faSwIH1FWP+Gm/Bv8A0Atd/wC+Yv8A4qvzJ5JnCbXJL7/+CeZ7Ct2PTpPBHgyYgyeEtEYjpmyj/wAKZ/wgXgj/AKFDQ/8AwCj/AMK80/4ab8G/9ALXf++Yv/iqP+Gm/Bv/AEAtd/75i/8Aiqf9j5z/ACS+/wD4Iexrdmel/wDCBeCP+hQ0P/wCj/wpV8C+CkbcnhHQwfX7DH/hXmf/AA034N/6AWu/98xf/FVzXjX9pAah4ek0/wAHabe2F1MNr310y7olPXy1Un5vc9K0o5HnFSag1JX6t6L8RxoVm7Gf8ddY8AWoHhPwx4d0ldThlDXV9awKn2fH/LJSvVj/ABdh069PEI45JpkiijaSR2CqiAksScAADqSe1IzMzM7sSSSzMxySepJNfod+x5+yonh+2sPi18R9Pjk1aZFuNG0uZciyUjKzyA/8tSCCo/gHP3j8v6dgMJHAYdUVJyt1e7f9dD1aNLlXKje/ZD/ZXX4dWEHxI+IWnqfF1zHmysJQD/ZUbDqf+m7A8/3B8vUmvruiirlJt3Z1pWCiiikMKKKKACiiigAooooAKgvLy007T57+/uYba1t42lmnmcIkaKMlmY8AADJJrJ8XeM/C3gPwtceI/F+uWekaZAMvcXL7QT2VR1Zj2VQSfSvzS/ab/a21X4w+b4P8Hx3WkeC0fMok+S41Mg8GUA/LGDyI+55bsBcYORMpJFL9rb9o1vjN44j8PeGLmQeC9HlJtjyv2+fobhh/dAyEB7En+Lj5uoorqSSVkYN31NDQdHuPEXirTPD9oP8ASNSu4rKP/ekcIP8A0Kv3L0jTbfRvD9jpFoMW9nbx20QxjCooUfoK/I/9knwuPFf7YXg21kUNDY3D6pLkZAECF1/8f2V+vo6VhWetjWmtAooorE0CiiigAooooAKKKKACiiuV8cfErwJ8NtF/tXxx4o07Rbcg7Bcy4kl9kjGWc+yg0AdV0r4g/bE/artNM0u/+Evw21QS6pMGt9a1W2fi0To1vGw6yHoxH3RkfePHAfHz9ufWfFtpc+FfhHHd6FpEoMc+tTDZeXC9CIlH+pU/3vvn/Zr42JLMWYkknJJOc1vCl1ZlOfRCfSiiitzIKKKKACiiigAr3D9kLw0PE37Y3g6F498NhLLqcnHA8mNmUn/gZSvD6+2v+Cc3heS4+IHjPxlJEpis7GHTY3PXfK/mNj/gMS/nUzdosqCuz9Dh0ooorjOgK+Y/28fEg0X9km50tJdsutanbWO3PLIrGZv0iH519OV+f/8AwUc8TrJrvgbwbHJzDDc6pMgP98rFGT/3zJV01eSJk7I+F6KKK6znCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA6PwB4ck8X/Ffw14VjGW1TVLazP0eVQx/LNfuFFGkUKxRqFRAFVR0AHAr8l/2MfDSeJP2xvDLSgmHSkn1R8DvHGVT/AMfda/WscDFc9Z62Nqa0CiiisTQKTIr50/bc8a3Pg/8AZO1K30+6ltrzW7yDS45IXKOqsTJJgjnlI2U/71flf/a+rf8AQVv/APwJk/xrSFPmVyJTsfu3kUZFfhJ/a+rf9BW//wDAmT/Gj+19W/6Ct/8A+BMn+NX7HzJ9ofu3kVR1DW9G0mIy6pqtjYoOr3NwkQH4sRX4Zf2vq3/QVv8A/wACZP8AGq0801y++5mknb1lcuf1o9j5h7Q/Yvxb+038CfBkb/2t8SdFnmX/AJd9Nl+3Sk+m2ENj8cV80/Ej/gohbrDNYfCrwfJJIflXVNe+VB7rAhyfbcw+lfA4wBgAAeg4oqlSihOozrPH3xM8dfFDxGdc8deI7zV7oZ8pZSFigB/hijXCoPoPrmuToorUzCiiigD7W/4Jz+GPtXxJ8Y+L5IAy2Gnw2EUhH3XmkLtj32xD86/RKvlD/gn94bGk/sx3mvSQlJta1ieUOR9+OJViXHtlZK+r65KjvJnRBWQUUUVBR5V8Yf2hfh18D59Kt/Gs2pNcamsj28Gn2vnvsTAZm5AAywHXn8K8v/4b++A3/PLxZ/4Kx/8AHK+XP29fEr61+1e2jCXdDomlW9qFB4DyZmb8cOn5V8v10RpJq7MpTsz9RF/b9+ArOAU8VqCcFjpYwPfh6+l9H1fTtf8AD1jrmkXSXWn31ul1bTp0kjdQysPqCK/CSv0s/YE+KDeJ/gzffDzUrkvqHhmUG2DtktZyklAPUI4dfYFRU1KaSuhxnd2PryiiisTQD0r8e/2p/B+ueC/2qPFFjrWoXuoi8nOpWV5eOXeS3mJZQCeyHdHxx8lfsJXxz/wUB+F/9v8Awo034madblr3w7L9nvGUcmzlYDJ/3JNp9g7VpSlZkTV0fm7RRRXUYBRXs3wl/Ze+LPxj0mLXPDmmWdloUkjRrq2p3AiiYqcNsUAu+CCMhcZBGa+ovBX/AATp8P23k3HxA8e3+ouDmSz0eBbaP6eY+5iPoFqHOK3KUGz89yQMZIGeme9bV14P8W2PhWPxNfeGNZttFklEKalPZyR27uRkKHIAJIBr9f8AwJ+zx8Gvhxtk8L+AtLjuxj/TrtDd3GR3Eku4r/wHFeffty6ddXv7G2syWsZZLO+s7mXH8MYmCk/gWFQqt3ZFez0PynooorYzCv1C/YF8MHRf2WG1uWEpLrmq3F0GI+9Gm2FfwzG/51+YthY3mp6rbabp0D3F5dSpBBCgy0kjsFVQPUkgV+2Pws8EwfDn4M+GvBED7xpVhHbu/wDfkxmRvxcsfxrGs9LGlNdTr6KKK5zYDwM1+Tf7a3iYeI/2xPEEEcheHSILfTE56FI97j/vuRvyr9Xby7gsNPnvbqQRwQRtLI56KqjJP5A1+H3jrxPN41+J/iHxfOMPq+oz323+6JJCyj8FwPwraitbmdR6HP0UUV0GIUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFAH27/wTk8Ni48c+NvFrxg/Y7K306NiOhldpGx+ES/nX6F18o/8E/8AwyNI/ZiutekjKy61q88wYj70cQWFfwyr/nX1dXJUd5M6IbBRRQeBmoKPgL/go54ndtW8DeDI3wiRXOqTID1JKxRk/gJPzr4Ur6F/bY8SHxB+2Lr9uspkg0i3ttNjGeFKxiRx/wB9ytXz1XXTVoo55u7CiiirJCiiigAooooAKKKKACgnaC3oM0Vv+BvD0vi34n+HfC8IJfVNTt7MYGeHlVSfyJNAI/YH4AeF38G/sx+B/DsqhZrfSIXmUDGJJB5rj/vpzXpFMijSGBIY1CogCqB2A4FPribudQUh6Utcp8TfEsXg74M+KfFE0oiGm6Vc3Ksf76xttH4tgfjSA/H742eJv+Ew/aL8beI1mM0V3rFx5Lk5/dI5jjx7bUWuDoyzfM5Jc8sT3Peiu5aHMwr2j9lb4kj4ZftPaBql1OItL1J/7I1BmbCrFMQFc/7sgjb6A14vR+JHuO1Jq6sCdmfvQOlFeS/s1/EkfFL9mzw54jnnEupQw/YNSx1FzDhGJ/3htf8A4HXrVcbVnY6UFZfiXw/pfivwhqfhrWrdbjTtStpLS4iYfeR1Kn8ecj3rUopAfhx488Iah4A+Jmu+C9VybvSL2S0d8Y8wKflcezKVb8a56vtz/goV8Mf7O8X6F8VtOtiINST+y9SZV4E8YLQufdk3L/2zFfEddkXdXOeSsz9V/wBhjUlv/wBjfRrcMGawvr21Yen74uB+Ugr6Rr4L/wCCc3jRAnjL4fXEp37otYtUJ4wR5UuB9REfxr70rmqK0mbR2CsLxn4U0rx18P8AWPB+uRl9P1W0ktJwv3grDG5fRgcEe4FbtFQUfjV8XP2fviR8HvEtxZa9oV3d6UJCLXW7OFpLa5TsSwB2NjqjYIOcZHNee6PoGu+ItUj03QNF1DVbyQ7Ut7G2eZ2PphQa/dZlVlKsAQeCD3qGCztLXd9mtoYdxy3loFz9cVsqz7Gfsz4n/ZK/ZE1Xwn4itPih8U7JbbU7b95pOiOQzWzkf6+fHAcA/Kn8JOTyAB9v0UVnKTk7stKwUUUjMqIXYgKBkknAFSM+fP2y/iUvw9/Zf1W0tZzHqviI/wBj2gVsMqyAmZ/oIww+rLX5N8dhgV73+1t8ZU+L3x6uDpF0ZfDehBtP00g/JMQ372cf77DAP91VrwSuunHlRhN3YUUUVZAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFBO0FuuBmiul+Hfhybxf8XPDHhaCMyNqeqW1qV/2WkXcfoF3H8KAR+v/AMB/Cx8F/s1eCfDbxeVNbaRA0yHqJXXzJM++52r0SmIESMIm1VUYAHQCnZHqK4W7nUhabJIkULSyOERRuZjwAB1NLkeorzn4+eKV8Hfsy+OPEPmbJINInjiYHkSyL5Sf+POtNK4H5B/EPxEfFvxc8UeKC5canqtzdqT/AHXlYr/47iuaoA2qF9Biiu05WFFFFABRRRQAUUUUAFFFFABXvn7GXhn/AISX9sXwyzjMOlJPqknH/POMqn/j8iV4HX3L/wAE5PCyS+JPG/jSZBm3t7fS4GI/vsZZMfgkf51E3aLKgrs/QMcDFFJkeooyPUVyHQLXzf8AtyeJv7A/Y/1exV9sutXltpq+uC/mv/47Efzr6PyPUV8Hf8FHPFEf2fwN4MiY+YXuNVmGeMACJP1aT8qumryRMnZHwT3ooorrOcKKKKAPs3/gnt8Rm0j4n638NL24Itdbt/t9kh6C5hHzgf70Rz/2zFfo3X4efD7xjffD74p6B4204t5+k3sd1tB/1iA/On0ZCy/jX7aaLrGn6/4csNc0u4Wexv7eO6t5R0eN1DKfyIrmqxs7m1N3Vi/RSZHqKMj1FZGh558cvhvb/Ff4C+IvBbopurm2Mti7f8s7qP54mz2+YAH2Y1+L88E9rdS21zE0M8TmOSNhgowOGU+4IIr948j1FflD+2l8Nf8AhAP2ndQ1OytxHpXiVP7Wt9owqyk7Z09M7xvx6SCtqMuhnUXU8v8Ag/8AEnUfhL8Z9D8daeryLZTbbq3U4+0W7/LLH9SpJH+0FPav2Z8MeJNF8YeENO8T+Hb+K+0vUIFuLa4jOQ6n+RHIIPIIIPSvwtr6F/Zp/ai1v4G6o+iatbz6x4NvJfMnsUf97ZuessGeOf4kOA2M5B5N1Ic2qJhK2jP1jorkvAHxN8DfFDw0mueB/EVnq1sQPMSJsSwE/wAMkZ+ZD7EfTNdbXMbBRRRQAUUdK5jxv8RfBHw40BtZ8beJdP0W0AJU3MmHlPoiD5nPsoNAHT18N/tmftR2tlpV78Ifh1qqy31wDDrmp2r5FvH0a2Rh1dujkfdHy9SccD8fv25Nb8Z2d34T+FEV1oOiygxT6xL8l7dJ3EYH+oU+uS5H92vjkkk5Jya3hS6synPogooorcyCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAK0ND1zV/DPiSx8QaDfzWGp2My3FtdQkb4nHRhnj86z6KAPaP8AhrX9or/oqOpf+A1t/wDGqP8AhrX9or/oqOpf+A1t/wDGq8Xopcq7D5me0f8ADWv7RX/RUdS/8Brb/wCNVz3jP4+fGH4heGG8O+MfHmo6ppTusj2jrFGjspyu7Yi7sHBweMjNecUUcq7BdhRRRTEFFFFABRRRQAUUUUAFFFFABXd+AvjP8T/hfpt7p/gPxfeaLa3sgmuIoY43V3AwG+dWwcADj0FcJRQ1cD2j/hrX9or/AKKjqX/gNbf/ABqj/hrX9or/AKKjqX/gNbf/ABqvF6KXKuw+ZntH/DWv7RX/AEVHUv8AwGtv/jVedeNvH3jH4jeJRr/jfxBd61qKxLAs9xtGyMEkKqqAFGSTwOpJrnKKEkguwooopiCiiigAr1Lwx+0d8b/BvhWz8NeG/iJqdlpVmvl21t5cUgiXOdql0JwOwzx2ry2ik0nuCdj2j/hrX9or/oqOpf8AgNbf/GqP+Gtf2iv+io6l/wCA1t/8arxeijlXYfMz2j/hrX9or/oqOpf+A1t/8arifH3xX+InxRlsJPH3im71s2AcWonSNBFvxuwEVRk7V5PoK42iiyQXYUUUUxGloXiHXvC+txaz4b1m/wBI1CI5S7sZ2hkX/gSkZHseK+iPCP7dvx18NwR22rXOi+J4UGN2qWmyUj3kiK5+pBr5lopOKe41Jo+2bb/go74uVf8ATPhjokpwOYdRlTnv1Q027/4KOeMXU/YfhnoUJx1n1CaTn6BVr4ooqfZx7Fc7Po/xd+3F8e/E8csFhrGmeGreTjbo9mBIB7SSl2H1GK8B1vX9c8S6xJq3iLWb/Vr+Q5e6vrhp5D/wJiT+FZ1FUopbEtthRRRTEFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFem6Z8Afidq/wHu/jBY6JA/he2WSVpmuVWZ442KySLH1KqQcn2OAaTdhpXPMqKKKYgoq3pel6nres22kaNp9zqGoXUgigtbWMySSueiqo5Jr6O8P/ALCPx51rSUvr220DQmcBhbalfnzgPcRI4X6E0nJLcaTex8zUV6b8U/gB8U/g75c/jXw75WnSv5UWqWcouLV27LvHKk44DAE9s15lQnfYTVgoor3D4a/sl/Gn4n6HDrulaFbaTpFwu6C+1qf7Osy9mRAGdlPZtoB7GhtLcaTex4fRX0L47/Yt+OfgfRp9WXR7DxFZQKXlbQ7gzSoo6nymVXb/AICDXz0QQSCCCOxoTT2BprcKKACTgAknoB3r1D4lfs+/E/4S+ENJ8S+NdHtrXT9TcRRNBdLM0UhQuI5APuttB9RweaLiseX0UV3nww+DfxE+MGtT6d4D0Br4WwBuruWRYbe2B6b5G4BODhRknHSm3YErnB0V9Oa5+wd8eNI0R7+0h8O6zIi7jZ2F+RMRjPy+YiKx9s182ahp99pOq3OmapZz2d7ayNDPbXCFJInU4Ksp5BB7UlJPYbTW5Word8G+DvEPj/x1p3hDwrY/bdX1CQx28JcIDhSzEseFAVSST2Fe9L+wh+0Awz9g8OD2/tYf/EUOSW4KLex80UV9Lt+wh+0Aqk/YPDhIHQasMn/xyvnjXdE1Tw14n1Dw9rdq1pqWnXMlpdQMQTHIjFWXI4PI6ihST2Bxa3M+iu2+F/wn8afGHxjL4a8D2EFzeQWzXczXE4hjiiDBdzMfdgAACea5/wAUeGtZ8G+M9T8K+IbT7JqumXDWt1DuDhXXrhhwR0II6gii/QLdTJoor0z4YfAD4q/F9HufBXhl5tOjcxyandyC3tVYdQHb7xHcKCR3obtuCVzzOivprXv2EPjxo+jvfWcHh7W3RSxtNOvyJiB/dEiIGPtmvm7UdOv9I1a50vVbK4sr21kaGe2uIzHJE4OCrKeQR6UKSewNNblaiivYvhZ+zD8Xvi9pCa34Z0OC00V2KpqmqT/Z4ZSDg+WMFnAIIyq4yMZobS3BK547RXvfxF/Y8+Nnw48Nz+IL3SLDW9MtozLcz6LcGdrdRyWaNlV9oHJKg4HWvBKE09gaa3CiiimIKK2PCnhfW/G3jXTPCfhu0F3qupTi3toS4QM555Y8AAAkk9AK3fif8KPGvwf8Yx+GvHGnQ2l5Nbi6heCcTRTREldysPdSCCARilfoO3U4qiiuu+G/w08XfFjxynhLwVYRXeotC9ywmmWGOONMbmZj0GWUeuSKewjkaK+kYv2Fv2hZJNraJoUQ/vPq8ZH6Ami7/YX/AGgbWymuF0jQrkxoXEMGqKXfH8KgqMk9uannj3K5GfN1FOdHjlaORGR0JVlYYKkHBBr0b4TfAz4h/Gq71OHwLp9pOmmKjXU95crBGhfOxckEknaxwB2pt23Elc83or6Un/YU/aDiiLx6T4fnYfwR6sgJ/wC+lA/WvGfHvwu+IHww1aPTvHnhW/0WWXPkvMoaKbHXZIpKNj0ByKFJPYHFo5GiiimIKKKKACiiigAooooAKKKKACiiigAooooAKKKKAL9hoWt6rC8ul6PqF9Gh2s9tbvIFPoSoPNW/+EO8X/8AQq63/wCAMv8A8TVvw78QfGfhPTZdP8O+IbqwtZZPNaKPaRuwBuGQcHAHT0rW/wCF0fFL/odNQ/KP/wCJrz6ssdzv2UYcvS7lf8Imb576WOe/4Q7xf/0Kut/+AMv/AMTR/wAId4v/AOhV1v8A8AZf/ia6H/hdHxS/6HTUPyj/APiaP+F0fFL/AKHTUPyj/wDiaz5sy/lp/wDgUv8A5EX7zyOXvPDviHTrU3OoaDqdpCODLPauij6kjFZldbrHxP8AiBr+kTaVq/iu/urKYbZYGKqsgznBwBkcVyVdmHddx/fpJ+TbX4pFx5re8A61+jnwwili/wCCP2rGQ/f0LV3XnPymWbFfnGOor9Ivh66R/wDBHm/aRgq/8I7qoyfUzTAfrWlToaw6n5u0UpB9DSDg1oQfoX+xv4I8LfDH9mnWP2g/FFuj3s9vczxTsAWtrKDcpWPPRpHRsnuNg9a+bPG/7YHx08X+LJdVsfGV74asg5NtpmkFYo4UzkKxwTIfUsefQDivq34M6aPit/wSruvAvh2YPqsen32mGLOCLlZmmRD/ALwaP8Gr83poZoLmSC4hkhmjcpJFIpVkYHBUg9CDkEVlFJt3NJOyVj9I/wBmD43H9pLwH4k+FXxc0+z1a/gsw8s3kqi39qx2Eso4WVGKncuOqkYIr4F+KHguX4dfGTxL4IlkeQaTqEltHK/3pIs5jc+5RlP419Sf8E7vCOrXHxT8T+OPIdNKtNN/swTEfLJPJIj7Ae5VY8n03L614T+094hsvFH7XPjrVdOdXthqH2RHXkOYI1hYj23RtRFWk0glrFNm/wDshfCzTfin+0lZ2mvWwudG0a3bVru3YZWcoyrHG3qpdgSO4UjvXs37Wn7VvjfSPinffDH4aatJ4fsdGKwX2oWgAuLifaCyIxB8tEyF4wSQecACub/4J565aWH7Qev6LcSIkup6ITbg9XeKVWKj/gLMfw9q8v8A2svBmr+D/wBrLxcdRtpY7fWLxtVsZ2HyzRS/MSp77W3KR2xRa89Q2jodl8HP22/iR4E8ReR8QdUvPGnh+VSJIbqRPtkDY4eKU4z7q+QR0INeJfFbxlpPxC+Mmv8AjTRPD0egWWqXP2hNPjkD7DtAZiQANzMC5A4yxr7D/Zu+M3wR8U3ngv4QzfAixXWZbUWkupNp9rdJJLHEWeZyy+ZhtpYk5wW9K8x/bz8K+GvC37QmixeGdC0/R4bvQo5p4bCBYI3cTyru2qAM7QBnHYU01zWsDXuny5B/x9Rf76/zFfox/wAFBniH7OPg9GLeY2txlQCcYFrLnP6V+c8H/H1F/vr/ADFfol/wUJ/5IB4J/wCwyP8A0leifxIUdmfnV3r9M/2Z4tVb/gm+/wDwqE2SeM3S++eYKB9v81sb88bvL8vbu4+5nivzMr1X4U/Fb4vfBGB/Ffg0XlvoV/KIZxe2byadeSL0Uk4XeORlWDYyPanOPMhQdmekaV8fv2o/gj8Qk1D4ijxTf2Rcpc6X4mjcQTqevly7cIw6hkJHsRxXkHxl+J9z8YfjDqXjy60Sz0d7xI4xaWrF8LGu1S7kDe5HVsDoPSvtb4P/ALb2n/E/xtpnw7+IvgC2tpNamWyiubN/tFs8r8KkkMgyFJ4zlsZ545rwD9tT4ReGfhZ8bdPuPB9pHp+la9Ztef2fFxHbTI+1xGOyNlWA6A7scYAmL11WpUlpoz570HXta8L+JLPxB4d1O503VLKTzbe7tm2yRNjGQfoSMdwTX2/+xf8AHr4seP8A4733hXxt4vudc006PNdJHdRRho5EkjAYMqg9HYEHI6elfB9fVH7AH/J1d3/2L91/6NhqqiVmTB6mt+1D+0N8ZvCn7VHinwz4Y8e6jpGk2DQRW9paJGFUGBHJJKkklmJzmvknUL+91XVbnU9Tu5ru9upWnnuJmLPLIxyzMT1JJJzXtH7YH/J6njj/AK7W3/pLFXh9OCVkEnqfY/8AwTp/5Ll4u/7AC/8ApQleGftKkn9rv4iZJP8AxO5uv0Wvc/8AgnT/AMlz8Xf9gBf/AEoSvEP2nIfI/bA+Iabt2dXd84/vIjY/WpXxsp/CYHwc8AP8Ufjr4Z8C+Y8UOpXgW5kThkgQGSUj32K2Pcivun9qn493P7P3hzQPhN8JbOy0e+ewEguEiV1061BKIsaHIMjFWO5s4wTgk5HyN+yXr1h4d/bG8E32pSCKCa5lsg5OAHmheJM+xZlH4163/wAFCvBmpaf8adD8ciKV9M1XTVsfOx8sc8LMdhPYlHBA74b0pS1kkwjpG6PP/h1+2T8aPBvjW31LxB4ovPFekNIBeaZqRRt8eefKfAMb4zg9PUEVz37Snxf8N/Gv4wR+LvDfhWXQ4ksktZpLgr5946kkSSBMgEAhRyTgDJ6AeR2VlealqVvp2n2s11d3MiwwW8KF3ldjhVVRySScACtjxd4I8X+Adf8A7E8Z+HNQ0O/KCRYL2LYXQ9GU9GHuCeeKvlSdybtowRtz8+dv8WOuO9fqt8cI/ihH+yf4cH7NQZbZYbYsNH2/afsHk/J9nz77c7fmx071+VHTmvoP4Y/tL/G74B6RZ+HZrB7rQZI/Ps9K8Q2ksYWNjndbv8rBCSTgZXJ4FKcW7WHB2Og8F/tgfHf4T3N9onxBsL3xKJUIitPE6SW9xBJ0yHKBnX1U59iO/wAyX921/q11ftBBAbiZ5jFAmyOMsxbai9lGcAdgBX6b/Bz48eAv2s7HVvh945+HUEN9b2f2qS2uGF1bzRbgjPFIQHjcFl9DzkHivzz+Lfg61+H3xz8V+CrC4kuLTStRktoJJfvmPhk3epCsAT3IpQava1mElocZRRRWhB6/+yx/yeR8P/8AsJH/ANEyV65/wUOZj+0Z4dUsSB4djwM9P9ImryP9lf8A5PI+H/8A2Ej/AOiZK9b/AOChoJ/aO8PYH/MuR/8ApRNWb+NGn2T5Frc8JeMvFPgTxNH4h8Ha7eaNqkaNGt1asA21vvKcggg8cEdhWHgjqKK0Mz9E/wBhr4x/Er4k+KfGGl+OvFd1rsFna21xbm6RN0TM7q2CqjggDg+lfP8A8aP2kvjpp/x58b6Dp/xH1Sw0601e6sYLWyWONIokcooU7dwOAOc5zzmvRv8AgnF/yUPx5/2DrT/0bJXzN8dP+TnfiF/2MV9/6OaslFczNG3yo4AksxZiSSckk5JNffH/AATd/wCQf8Rv+u2n/wDoM1fA1ffP/BN3/kH/ABG/67af/wCgzVVX4WKG54D4r/af+P8ApfxX8QG0+JuqxLBqlzEluqRNAipMyhVjZCAoAAr6++DnjfSP2x/2Z9f8H/EfS7UazYMtvdT26BQHZSYLyIf8s3BDZA4ypHRsV+c/jzn4q+KGHIOsXhz/ANvD19zf8E8/CGo6L4H8Y/EDVopLTTNSeC3s5pvlSVIPMaWQZ6qC+3d0+VvSpmko3Ki23Y+Btb0m70HxLqOhX4AutPupbSYD+/G5Rv1U1RrovH+t2/iX4seJ/EdoMW+patdXkX+5JMzL+hFc7WpkwrZTwh4skRXTwvrLKwyGFlIQR/3zWOrMrBlJVgcgjqDXeQ/Gr4pQIEXxlesAAB5iRuePcrXLiniVb6uovvzNr8kyZc32Tnf+EN8X/wDQq63/AOAMv/xNJ/wh3i//AKFXW/8AwBl/+Jrpz8cPimRj/hLrn/vzF/8AE1D/AMLo+KX/AEOmoflH/wDE1yKWZ9YU/wDwKX/yJF6nZHPf8Id4v/6FXW//AABl/wDiar33h7X9MtftOpaHqVnDkL5txbPGuT0GSMV1P/C6Pil/0OmoflH/APE1na78SfHXiXR30nXfE17e2TsrtBJtCsVORnAGcGtKcsfzL2kYcvWzlf5e6Ne0vrY5WiiivRNAooooAKKKKACiiigAooooAKKKKACiiigAHWvvv9nj9pL4D+H/ANkrTfhl8StUaCaGO5s72xudPmuIriKWWRuCisCpV8EHBBzXwJRUyipbjjKx9/N4g/4JzNGqHR9NwhyMWGog/ie/418WfEufwRc/FzX7j4bWtxbeFHuidNhn3BljwOzfMF3bsA8gYzXKUURjbqNyue0/s7ftE6/8BfF9xLFaNq3hzUSv9o6X5mwll4WWJjwsgHHPDDg9AR9Wap8RP2Dfi3e/8JZ40tNPsdZkIe4F9aXNncSN/wBNDB8sp98n61+dVGT60nBN3BSsfeHxP/bL+HnhH4YSfD79nLRRZ7o2gj1OOz+x21mrDBeGMgM8p7MwAB5O48V8IO7ySM8js7sSWZjkknqSe5pKKcYqOwnJs2fCfirXfBHjbTPFnhq+ay1XTZxcW8wGQGHUMP4lIJBHcEivvvTf2p/2bfjn4EttD+O/h+20q/iGWS+tpJrdZMYL29xGC8efQ7T2yetfnXRRKKkNSaP0Ti+On7HfwB0+6vPhJodtrOuTxlB/ZUUru3P3Xup/uJ7KT06GviD4q/E/xL8X/idfeNvFMkYubgCKG2hyIrWFc7Ikz2GTyeSSSetcXknqaKIwS1ByuORtkqvjO1g2PXBzX17+1x+0P8N/jB8IvCGheC7y+uL61uxe3cdxaPCLceQ0exi3DNlv4cjA69K+QKKbjdpiTtoHQ19lfAD9qn4f2PwZj+DHxy0CO68O28Jt7W9W0+0xNCWJEc8QGQVJOJFBPAzgjJ+NaKJRUtwTsfol4e8c/sF/CPWD428GyW11rKAtbLbQ3l5PFkciJZvljJBxkkHtnrXyF+0D8a9R+OnxbfxVcWR0/TraAWem2LOHaGEMWy5HBdmJJxwOAOma8qyfWipUEncblfQK92/ZJ+KHhL4TftBHxJ41u57TS59MnsTcxQNN5Tu0bKWVctt+QjIB6ivCaKpq6sJO2p6Z+0J440L4j/tKeKfGfhp55NKv54/s0k8ZjZ1SFIy208gEoSM84xnFeZ0UUJWVhM+iP2PfjF4N+Dfxd1nVvHE91badqOlGzS4t4Gn8uQSq43KvOCARkDrivM/jV4w0rx/+0H4u8ZaGLj+zdT1Bp7Y3C7XKbVUEr2ztzjsCK4OijlV7j5tLD4ZZbe4jngleKWNg6SIdrKwOQQexBAOa+8Phz+2d8OfG3wzXwH+0doIuT5axS6ibP7Xa3gAwJJI1G6OTvlQRnkbelfBlFKUVLcFJo/RbR/ib+wl8HL4+KfAtrZ3usYPlHT7S5u7iPjojT/LFnpnIr5B/aA+OWtfHb4mL4gvbMadpdlGbbTNODBzBETlmdgPmdiASegwAOnPk+SepopKCTuNyb0JIJpLe5juIiBJE6yISAQCDkcHryK+/NJ/ah/Z4+OXw4sPDn7ROgRWGq25+ad7aV7cPjBlgmi/eQ7u6nA7ZYV+f9FOUVIFKx+iFp8ev2R/2evC+ov8ABnThretX0fK2KTu0pGdqzXM/3UB5wufpmvgfxZ4m1bxp451fxbrsqy6lqt3JeXDIMLvc5wo7KOAB6AVj5J6miiMUgcrhRRRVEnf/AAP8Y6T8P/2iPCPjLXjMNM02/Ety0KF2VCjIWCjk43ZwOeK+7fHXxv8A2IfiZqdlqXju5s9bu7KIwwTXGl3oZEJyV+VBkZJODnBJxX5p0VEoJu5Sk1ofVfx71j9je9+E13D8HdGaHxabqI281rb3cMapuBk3eadu0rkYAzuxXypRRVJW0E3c+mv2M/jP4C+DnjfxTdePL66sbbUrCGO3nht3nXfG7MUKoCQSGGD04Oa8N+JPiOy8X/GTxV4r02OaOz1XVrm9gSYYcRySMy7gOhwRxXL0UKOtwvpYK+sv2K/jn8Ovg83jG08f6rcaauqG1ktZ0tZJ0byxIGU7ASD86kcYPNfJtFEldWYJ2dz9CtR+If8AwT6m8TzeJLjQtNvtSuZmuJWGj3jq8hO4sYyNmSSe1ec/H79tC08X+AZ/hv8ACHRLnQtAuIvstzfzIsErwdDDDEhxEhHBJOSCQAK+O6KlU0inNhRRRVkBRRRQAUUUUAFFFFABRRRQAUUUUAf/2Q==';
function pdfBytesOf(arr) { const out = new Array(arr.length); for (let i = 0; i < arr.length; i++) out[i] = arr[i] & 255; return out; }
function pdfAscii(str) {
  str = String(str == null ? '' : str).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
    .replace(/→/g, '->').replace(/·/g, '-').replace(/ł/g, 'l').replace(/Ł/g, 'L');
  try { str = str.normalize('NFD').replace(/[̀-ͯ]/g, ''); } catch (e) {}
  return str;
}
function pdfStr(str) {
  str = pdfAscii(str);
  let o = '';
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c === 92 || c === 40 || c === 41) o += '\\' + str[i];
    else if (c >= 32 && c < 127) o += str[i];
    else if (c === 163) o += '\\243';
    else o += '?';
  }
  return o;
}
function pdfWrap(text, width, size, bold) {
  const cw = size * (bold ? 0.58 : 0.53), max = Math.max(8, Math.floor(width / cw)), out = [];
  String(text || '').split(/\n/).forEach(par => {
    let line = '';
    pdfAscii(par).split(/\s+/).forEach(w => {
      while (w.length > max) { if (line) { out.push(line); line = ''; } out.push(w.slice(0, max)); w = w.slice(max); }
      if (!w) return;
      if ((line ? line.length + 1 : 0) + w.length > max) { out.push(line); line = w; } else line = line ? line + ' ' + w : w;
    });
    out.push(line);
  });
  return out.filter((l, i, a) => l !== '' || (i > 0 && i < a.length - 1));
}
function jpegInfo(b) {
  if (!b || b.length < 4 || b[0] !== 0xFF || b[1] !== 0xD8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xFF) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], comps: b[i + 9] };
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}
/* o = {ref, customer, company, from, to, load, when, driver, collectedAt, arrivedAt, deliveredAt, receivedBy, remarks, signature (bytes), photos ([bytes])} */
function buildPodPdf(o) {
  const W = 595, H = 842, M = 40;
  const imgs = [];   // {name, bytes, info}
  const addImg = bytes => { const b = pdfBytesOf(bytes || []), info = jpegInfo(b); if (!info) return null; const name = 'Im' + (imgs.length + 1); imgs.push({ name: name, bytes: b, info: info }); return imgs[imgs.length - 1]; };
  const ops = [];
  const T = (x, y, size, bold, color, str) => ops.push('BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + color + ' rg ' + x.toFixed(1) + ' ' + (H - y).toFixed(1) + ' Td (' + pdfStr(str) + ') Tj ET');
  const R = (x, y, w, h, color) => ops.push(color + ' rg ' + x.toFixed(1) + ' ' + (H - y - h).toFixed(1) + ' ' + w.toFixed(1) + ' ' + h.toFixed(1) + ' re f');
  const S = (x, y, w, h) => ops.push('0.80 0.83 0.86 RG 0.8 w ' + x.toFixed(1) + ' ' + (H - y - h).toFixed(1) + ' ' + w.toFixed(1) + ' ' + h.toFixed(1) + ' re S');
  const D = (img, x, y, w, h) => ops.push('q ' + w.toFixed(1) + ' 0 0 ' + h.toFixed(1) + ' ' + x.toFixed(1) + ' ' + (H - y - h).toFixed(1) + ' cm /' + img.name + ' Do Q');
  const INK = '0.055 0.090 0.149', GREY = '0.40 0.45 0.52', WHITE = '1 1 1', GREEN = '0.467 0.718 0.169', NAVY = '0.016 0.047 0.094';
  // header band
  R(0, 0, W, 92, NAVY); R(0, 92, W, 4, GREEN);
  const logo = addImg(Utilities.base64Decode(POD_LOGO_JPG));
  if (logo) D(logo, 26, 12, 68 * logo.info.w / logo.info.h, 68);
  T(W - M - 214, 44, 20, true, WHITE, 'PROOF OF DELIVERY');
  T(W - M - 214, 66, 11, false, '0.79 0.83 0.88', 'Reference ' + o.ref);
  let y = 126;
  const field = (x, w, label, value) => { T(x, y, 8, true, GREY, String(label).toUpperCase()); const lines = pdfWrap(value || '-', w, 11, false); lines.forEach((l, i) => T(x, y + 16 + i * 14, 11, false, INK, l)); return 16 + lines.length * 14; };
  const row = (a, b) => { const h1 = field(M, 245, a[0], a[1]), h2 = b ? field(310, 245, b[0], b[1]) : 0; y += Math.max(h1, h2) + 12; };
  row(['Delivered', o.deliveredAt], ['Collected', o.collectedAt]);
  row(['Customer', [o.customer, o.company].filter(String).join(', ')], ['Driver', o.driver]);
  row(['Collect from', o.from], ['Deliver to', o.to]);
  row(['Load', o.load], ['Arrived at delivery', o.arrivedAt]);
  R(M, y - 4, W - 2 * M, 0.8, '0.86 0.89 0.84'); y += 14;
  row(['Received by', o.receivedBy], ['Condition / remarks at delivery', o.remarks || 'None']);
  // signature
  T(M, y, 8, true, GREY, 'SIGNATURE');
  const sig = addImg(o.signature);
  S(M, y + 8, 260, 96);
  if (sig) { const sc = Math.min(252 / sig.info.w, 88 / sig.info.h); D(sig, M + 4 + (252 - sig.info.w * sc) / 2, y + 12 + (88 - sig.info.h * sc) / 2, sig.info.w * sc, sig.info.h * sc); }
  else T(M + 12, y + 60, 10, false, GREY, 'No signature taken');
  T(310, y + 30, 10, false, INK, 'Signed by: ' + (o.receivedBy || '-'));
  T(310, y + 48, 10, false, INK, 'Date and time: ' + (o.deliveredAt || '-'));
  pdfWrap('By signing, the receiver confirms the goods above were delivered. Any damage or missing items are noted under remarks.', 245, 8.5, false)
    .forEach((l, i) => T(310, y + 70 + i * 11, 8.5, false, GREY, l));
  y += 124;
  // photos
  const pics = (o.photos || []).slice(0, 3).map(addImg).filter(Boolean);
  if (pics.length && y < H - 120) {
    T(M, y, 8, true, GREY, 'PHOTOS AT DELIVERY'); y += 10;
    const room = H - 70 - y, slot = (W - 2 * M - 20) / 3;
    pics.forEach((im, i) => { const sc = Math.min(slot / im.info.w, Math.min(170, room) / im.info.h); D(im, M + i * (slot + 10), y, im.info.w * sc, im.info.h * sc); });
  }
  // footer
  R(0, H - 44, W, 44, '0.96 0.97 0.95');
  T(M, H - 26, 7.5, false, GREY, COMPANY_LEGAL);
  T(M, H - 14, 7.5, false, GREY, 'contact@prjlogistics.co.uk - ' + PHONE + ' - prjlogistics.co.uk');
  // assemble
  const parts = [], offsets = [];
  let len = 0;
  const enc = str => { const a = new Array(str.length); for (let i = 0; i < str.length; i++) a[i] = str.charCodeAt(i) & 255; return a; };
  const push = a => { parts.push(a); len += a.length; };
  const content = ops.join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Contents 6 0 R /Resources << /Font << /F1 4 0 R /F2 5 0 R >> /XObject << ' +
      imgs.map((im, i) => '/' + im.name + ' ' + (7 + i) + ' 0 R').join(' ') + ' >> >> >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    { dict: '<< /Length ' + content.length + ' >>', data: enc(content) }
  ];
  imgs.forEach(im => objs.push({ dict: '<< /Type /XObject /Subtype /Image /Width ' + im.info.w + ' /Height ' + im.info.h + ' /ColorSpace /' +
    (im.info.comps === 1 ? 'DeviceGray' : im.info.comps === 4 ? 'DeviceCMYK' : 'DeviceRGB') + ' /BitsPerComponent 8 /Filter /DCTDecode /Length ' + im.bytes.length + ' >>', data: im.bytes }));
  push(enc('%PDF-1.4\n%âãÏÓ\n'));
  objs.forEach((ob, i) => {
    offsets.push(len);
    if (typeof ob === 'string') push(enc((i + 1) + ' 0 obj\n' + ob + '\nendobj\n'));
    else { push(enc((i + 1) + ' 0 obj\n' + ob.dict + '\nstream\n')); push(ob.data); push(enc('\nendstream\nendobj\n')); }
  });
  const xref = len;
  let x = 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n';
  offsets.forEach(off => { x += ('0000000000' + off).slice(-10) + ' 00000 n \n'; });
  x += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  push(enc(x));
  const out = new Array(len);
  let k = 0;
  parts.forEach(a => { for (let i = 0; i < a.length; i++) out[k++] = a[i] > 127 ? a[i] - 256 : a[i]; });
  return out;   // signed bytes, as Utilities.newBlob expects
}

/* ===================== personal data: keep it only as long as it is needed =====================
   Runs every night (installTrigger sets this up; on Cloudflare a Cron Trigger does it):
   - quotes that never became a job (Requested, or Cancelled without payment): deleted after 6 months
   - finished jobs older than 12 months: customer phone/email, the people at the addresses, notes and the photo link removed;
     name, company, invoice details, price and dates stay for the accounts
   - every job: deleted after 6 years (HMRC record keeping)
   - photos (proof of delivery and problem reports): deleted after 12 months
   - problem reports: deleted after 2 years; website messages: deleted after 12 months
   Reviews and client accounts are kept until you delete them. */
const KEEP = { requestsMonths: 6, contactsMonths: 12, photosMonths: 12, problemsMonths: 24, messagesMonths: 12, jobsMonths: 72 };
function monthsAgo(n) { const d = new Date(); d.setMonth(d.getMonth() - n); return d; }
function dateOf(v) { if (!v) return null; const d = v instanceof Date ? v : new Date(v); return isNaN(d.getTime()) ? null : d; }
/* a job that is part of the accounts: paid, invoiced, refunded, or carried out */
function inAccounts(r) {
  const st = String(r[1]).trim(), pay = String(r[26]).trim();
  return /^(Paid|Invoice|Refunded)/.test(pay) || st === 'Collected' || st === 'Delivered';
}
function postcodeOnly(s) {
  const m = String(s || '').toUpperCase().match(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/);
  return m ? m[0].replace(/\s+/, ' ').replace(/^([A-Z]{1,2}\d[A-Z\d]?)(\d[A-Z]{2})$/, '$1 $2') : '';
}
/* removes contact details from a finished job, keeps what the accounts need */
function trimJobRow(sh, row, full) {
  sh.getRange(row, 5).setValue('');                 // E customer email
  sh.getRange(row, 6).setValue('');                 // F photo link
  sh.getRange(row, 8).setValue('');                 // H received by
  sh.getRange(row, 13).setValue('');                // M phone
  sh.getRange(row, 25).setValue('');                // Y customer comment
  sh.getRange(row, 32, 1, 6).setValues([['', '', '', '', '', '']]); // AF-AK people at the addresses, phones, notes
  sh.getRange(row, REMARKS_COL, 1, 2).setValues([['', '']]);      // AU-AV remarks, signed POD link (the PDF itself goes with the photos)
  if (full) {                                       // erasure request: addresses cut down to the postcode
    const v = sh.getRange(row, 9, 1, 2).getValues()[0];
    sh.getRange(row, 9, 1, 2).setValues([[postcodeOnly(v[0]), postcodeOnly(v[1])]]);
    sh.getRange(row, 4).setValue('Personal data erased ' + Utilities.formatDate(new Date(), 'Europe/London', 'd MMM yyyy'));
  }
}
async function cleanUpOldData() {
  const ss = SpreadsheetApp.getActive(), out = { deleted: 0, trimmed: 0, problems: 0, messages: 0, photos: 0 };
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sh = ss.getSheetByName(SHEET_NAME);
    if (sh && sh.getLastRow() > 1) {
      const rows = sh.getDataRange().getValues();
      const reqCut = monthsAgo(KEEP.requestsMonths), conCut = monthsAgo(KEEP.contactsMonths), jobCut = monthsAgo(KEEP.jobsMonths);
      for (let i = rows.length - 1; i >= 1; i--) {
        const r = rows[i];
        if (!String(r[0]).trim()) continue;
        const d = dateOf(r[2]);
        if (!d) continue;
        const st = String(r[1]).trim();
        if (d < jobCut || (d < reqCut && (st === 'Requested' || st === 'Cancelled') && !inAccounts(r))) { sh.deleteRow(i + 1); out.deleted++; continue; }
        if (d < conCut && (st === 'Delivered' || st === 'Cancelled') && [4, 5, 7, 12, 24, 31, 32, 33, 34, 35, 36, REMARKS_COL - 1, POD_PDF_COL - 1].some(k => String(r[k] || '') !== '')) {
          trimJobRow(sh, i + 1, false); out.trimmed++;
        }
      }
    }
    const pr = ss.getSheetByName(PROBLEMS_SHEET);
    if (pr && pr.getLastRow() > 1) {
      const rows = pr.getDataRange().getValues(), cut = monthsAgo(KEEP.problemsMonths);
      for (let i = rows.length - 1; i >= 1; i--) { const d = dateOf(rows[i][0]); if (d && d < cut) { pr.deleteRow(i + 1); out.problems++; } }
    }
    const ms = ss.getSheetByName(MESSAGES_SHEET);
    if (ms && ms.getLastRow() > 1) {
      const rows = ms.getDataRange().getValues(), cut = monthsAgo(KEEP.messagesMonths);
      for (let i = rows.length - 1; i >= 1; i--) { const d = dateOf(rows[i][0]); if (d && d < cut) { ms.deleteRow(i + 1); out.messages++; } }
    }
  } finally { lock.releaseLock(); }
  try { out.photos = await cleanUpOldPhotos(); } catch (e) { logError('Photo clean-up: ' + e); }
  if (out.deleted + out.trimmed + out.problems + out.messages + out.photos) {
    try { logUpload('-', 'Data clean-up: ' + out.deleted + ' old jobs/quotes deleted, ' + out.trimmed + ' trimmed, ' + out.problems + ' problem reports, ' + out.messages + ' messages', 'automatic', out.photos); } catch (e) {}
  }
  return out;
}
async function cleanUpOldPhotos() {
  const cut = monthsAgo(KEEP.photosMonths).toISOString();
  const r = await RT.db.prepare('SELECT COUNT(DISTINCT id) AS n FROM photos WHERE created < ?').bind(cut).first();
  await RT.db.prepare('DELETE FROM photos WHERE created < ?').bind(cut).run();
  return (r && r.n) || 0;
}

/* ---------- a customer asks what data we hold, or asks us to delete it (admin panel > Customer data) ---------- */
function customerKey(q) {
  q = String(q || '').trim().toLowerCase();
  if (validEmail(q)) return { email: q };
  const digits = q.replace(/\D/g, '');
  if (digits.length >= 9) return { phone: digits.slice(-10) };
  return null;
}
function sameCustomer(k, email, phone, email2) {
  if (k.email) return [email, email2].some(e => String(e || '').trim().toLowerCase() === k.email);
  const d = String(phone || '').replace(/\D/g, '');
  return d.length >= 9 && d.slice(-10) === k.phone;
}
function customerData(q) {
  const k = customerKey(q);
  if (!k) return { ok: false, message: 'Enter the customer\'s email address or phone number.' };
  const ss = SpreadsheetApp.getActive(), out = { ok: true, jobs: [], client: null, messages: [] };
  const sh = ss.getSheetByName(SHEET_NAME), rows = sh.getDataRange().getValues(), head = rows[0] || [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!String(r[0]).trim() || !sameCustomer(k, r[4], r[12], r[29])) continue;
    const all = {};
    r.forEach((v, j) => { if (v !== '' && v !== null) all[String(head[j] || ('Column ' + (j + 1)))] = v instanceof Date ? v.toISOString() : String(v); });
    out.jobs.push({ ref: String(r[0]).trim(), status: String(r[1]).trim(), updated: isoOf(r[2]), name: cleanText(r[11], 100), from: cleanText(r[8], 200), to: cleanText(r[9], 200),
      payment: cleanText(r[26], 30), active: ['Booked', 'Collected'].indexOf(String(r[1]).trim()) >= 0, keep: inAccounts(r), all: all });
  }
  const cs = ss.getSheetByName(CLIENTS_SHEET);
  if (cs) cs.getDataRange().getValues().slice(1).forEach(r => {
    if (sameCustomer(k, r[0], r[3])) out.client = { email: String(r[0]), name: String(r[1]), company: String(r[2] || ''), phone: String(r[3] || ''), created: isoOf(r[5]), addresses: String(r[6] || '') };
  });
  const ms = ss.getSheetByName(MESSAGES_SHEET);
  if (ms && ms.getLastRow() > 1) ms.getDataRange().getValues().slice(1).forEach(r => {
    if (sameCustomer(k, r[2], r[3])) out.messages.push({ received: isoOf(r[0]), name: String(r[1]), email: String(r[2]), phone: String(r[3] || ''), message: String(r[4] || '') });
  });
  const ns = ss.getSheetByName(NOTES_SHEET);
  if (ns && ns.getLastRow() > 1) ns.getDataRange().getValues().slice(1).forEach(r => {
    const nk = String(r[0]);
    if (sameCustomer(k, nk, nk.replace(/^tel:/, ''))) out.note = { note: String(r[1] || ''), updated: isoOf(r[2]) };
  });
  return out;
}
/* Erasure: jobs that are not part of the accounts are deleted; jobs in the accounts keep only what HMRC needs.
   Jobs still in progress are left alone. Photos, the client account and website messages are deleted. */
async function customerErase(q) {
  const k = customerKey(q);
  if (!k) return { ok: false, message: 'Enter the customer\'s email address or phone number.' };
  const ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(SHEET_NAME), rows = sh.getDataRange().getValues();
  const res = { ok: true, deleted: 0, trimmed: 0, skipped: [], photos: 0, client: false, messages: 0 };
  for (let i = rows.length - 1; i >= 1; i--) {
    const r = rows[i], ref = String(r[0]).trim();
    if (!ref || !sameCustomer(k, r[4], r[12], r[29])) continue;
    if (['Booked', 'Collected'].indexOf(String(r[1]).trim()) >= 0) { res.skipped.push(ref); continue; }
    const files = await findFiles(ref);
    files.forEach(f => { try { f.setTrashed(true); res.photos++; } catch (e) {} });
    if (inAccounts(r)) { trimJobRow(sh, i + 1, true); res.trimmed++; }
    else { sh.deleteRow(i + 1); res.deleted++; }
  }
  const cs = ss.getSheetByName(CLIENTS_SHEET);
  if (cs) {
    const cr = cs.getDataRange().getValues();
    for (let i = cr.length - 1; i >= 1; i--) if (sameCustomer(k, cr[i][0], cr[i][3])) {
      const e = String(cr[i][0]).trim().toLowerCase();
      cs.deleteRow(i + 1); props().deleteProperty('cpw_' + e); props().deleteProperty('cver_' + e); res.client = true;
    }
  }
  const os = ss.getSheetByName(OUTREACH_SHEET);
  if (os && os.getLastRow() > 1) {
    const orr = os.getDataRange().getValues();
    for (let i = orr.length - 1; i >= 1; i--) if (sameCustomer(k, orr[i][2], orr[i][3])) { os.deleteRow(i + 1); res.outreach = (res.outreach || 0) + 1; }
  }
  const ns = ss.getSheetByName(NOTES_SHEET);
  if (ns && ns.getLastRow() > 1) {
    const nr = ns.getDataRange().getValues();
    for (let i = nr.length - 1; i >= 1; i--) { const nk = String(nr[i][0]); if (sameCustomer(k, nk, nk.replace(/^tel:/, ''))) { ns.deleteRow(i + 1); res.notes = (res.notes || 0) + 1; } }
  }
  const cos = ss.getSheetByName('Companies');
  if (cos && cos.getLastRow() > 1) {
    const cr2 = cos.getDataRange().getValues();
    for (let i = cr2.length - 1; i >= 1; i--) if (sameCustomer(k, cr2[i][0], '')) { cos.deleteRow(i + 1); res.companies = (res.companies || 0) + 1; }
  }
  const ms = ss.getSheetByName(MESSAGES_SHEET);
  if (ms && ms.getLastRow() > 1) {
    const mr = ms.getDataRange().getValues();
    for (let i = mr.length - 1; i >= 1; i--) if (sameCustomer(k, mr[i][2], mr[i][3])) { ms.deleteRow(i + 1); res.messages++; }
  }
  try { logUpload('-', 'Customer data erased (' + res.deleted + ' deleted, ' + res.trimmed + ' kept for accounts, ' + res.skipped.length + ' in progress)', 'admin', res.photos); } catch (e) {}
  return res;
}

/* ---------- driver app: report a problem (breakdown, running late, nobody there, load not as described, damage...) ----------
   Saved in sheet "Problems" (and the latest one in column AT), photos go in the documents folder,
   and both phones get a notification straight away. Nothing is sent to the customer automatically. */
const PROBLEM_COL = 46;      // column AT
const PROBLEMS_SHEET = 'Problems';
const PROBLEM_KINDS = {
  breakdown: 'Breakdown', late: 'Running late', no_customer: 'Nobody at collection', no_receiver: 'Nobody at delivery',
  load: 'Load not as described', damage: 'Damage noticed', accident: 'Accident', other: 'Other problem'
};
function problemsSheet() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(PROBLEMS_SHEET);
  if (!sh) { sh = ss.insertSheet(PROBLEMS_SHEET); sh.appendRow(['Time', 'Reference', 'Driver', 'Problem', 'Note', 'Photos']); }
  return sh;
}
function handleProblem(d, out) {
  const send = o => out.setContent(JSON.stringify(o));
  try {
    const auth = checkKey(d);
    if (!auth.ok) return send({ ok: false, message: auth.message });
    const ref = String(d.ref || '').trim().toUpperCase();
    if (!/^[A-Z0-9-]{6,30}$/.test(ref)) return send({ ok: false, message: 'Check the reference number.' });
    const kind = String(d.kind || '');
    if (!PROBLEM_KINDS[kind]) return send({ ok: false, message: 'Choose what happened.' });
    const label = PROBLEM_KINDS[kind];
    let note = cleanText(d.note, 500);
    const eta = parseInt(d.eta, 10);
    if (kind === 'late' && eta > 0 && eta < 1000) note = 'About ' + eta + ' min late' + (note ? '. ' + note : '');
    const photos = Array.isArray(d.photos) ? d.photos.slice(0, 4) : [];
    const reqId = String(d.id || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 60);
    const seen = CacheService.getScriptCache();
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    let r, links = [];
    try {
      if (reqId && seen.get('prob_' + reqId)) return send({ ok: true, already: true });
      const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
      const refs = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
      let row = 0;
      for (let i = 1; i < refs.length; i++) if (String(refs[i][0]).trim().toUpperCase() === ref) { row = i + 1; break; }
      if (!row) return send({ ok: false, message: 'Job not found.' });
      r = rowValues(sh, row, 13);
      const drv = cleanText(r[10], 60);
      if (drv && drv !== auth.name) return send({ ok: false, message: 'This job belongs to ' + drv + '.' });
      if (photos.length) {
        const folder = getPodFolder();
        const stamp = Utilities.formatDate(new Date(), 'Europe/London', 'yyyyMMdd-HHmm');
        photos.forEach((p, i) => {
          const m = /^data:image\/jpeg;base64,([A-Za-z0-9+\/=]+)$/.exec(String(p));
          if (!m || m[1].length > 5000000) return;
          const f = folder.createFile(Utilities.newBlob(Utilities.base64Decode(m[1]), 'image/jpeg', ref + '-Problem-' + stamp + '-' + (i + 1) + '.jpg'));
          try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
          links.push(f.getUrl());
        });
      }
      const now = new Date();
      problemsSheet().appendRow([now, ref, auth.name, label, safeCell(note), links.join(' ')]);
      if (!sh.getRange(1, PROBLEM_COL).getValue()) sh.getRange(1, PROBLEM_COL).setValue('Last problem');
      sh.getRange(row, PROBLEM_COL).setValue(safeCell(Utilities.formatDate(now, 'Europe/London', 'd MMM HH:mm') + ' ' + label + (note ? ': ' + note : '') + ' (' + auth.name + ')'));
      sh.getRange(row, 3).setValue(now);
      if (reqId) seen.put('prob_' + reqId, '1', 21600);
    } finally { lock.releaseLock(); }
    try { logUpload(ref, 'Problem: ' + label, auth.name, links.length); } catch (e) {}
    try {
      MailApp.sendEmail({ to: OWNER_EMAIL, name: COMPANY + ' driver app',
        subject: '⚠ PROBLEM: ' + label + ' - ' + ref + ' (' + auth.name + ')',
        body: label + ' reported by ' + auth.name + ' for ' + ref + '.\n\n' + (note ? 'Note: ' + note + '\n' : '') +
          'Customer: ' + [cleanText(r[11], 100), cleanText(r[12], 40)].filter(String).join(', ') + '\n' +
          (links.length ? 'Photos: ' + links.join(' ') + '\n' : '') + '\nOpen the admin panel: ' + SITE_URL + '/' + ADMIN_PAGE });
    } catch (e) { logError('Problem email failed: ' + e); }
    notifyPhones('⚠️ PROBLEM: ' + label + ' - ' + ref + ' (' + auth.name + ')' + (note ? '\n' + note : '') +
      '\nCustomer: ' + [cleanText(r[11], 100), cleanText(r[12], 40)].filter(String).join(', ') + (links.length ? '\n' + links.length + ' photo(s) in the admin panel' : ''));
    return send({ ok: true, label: label, photos: links.length });
  } catch (err) {
    logError('Problem report failed: ' + err);
    return send({ ok: false, message: 'Could not send. Call the office.' });
  }
}
/* all reported problems by reference, newest first (for the admin panel) */
function problemsByRef() {
  const ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(PROBLEMS_SHEET), map = {};
  if (!sh || sh.getLastRow() < 2) return map;
  const rows = sh.getDataRange().getValues();
  for (let i = rows.length - 1; i >= 1; i--) {
    const ref = String(rows[i][1]).trim().toUpperCase();
    if (!ref) continue;
    (map[ref] = map[ref] || []);
    if (map[ref].length >= 10) continue;
    map[ref].push({ at: isoOf(rows[i][0]), when: onWayText(rows[i][0]), driver: cleanText(rows[i][2], 60), label: cleanText(rows[i][3], 60),
      note: cleanText(rows[i][4], 500), photos: String(rows[i][5] || '').split(/\s+/).filter(u => /^https:\/\/[^\s<>"']+$/.test(u)) });
  }
  return map;
}

function logUpload(ref, status, driver, count) {
  const ss = SpreadsheetApp.getActive();
  let log = ss.getSheetByName('Log');
  if (!log) {
    log = ss.insertSheet('Log');
    log.appendRow(['Time', 'Reference', 'Status', 'Driver', 'Photos']);
  }
  log.appendRow([new Date(), ref, status, driver, count]);
}

function getPodFolder() {
  return DriveApp.folder;
}

/* ---------- runs when you change a status in column B ---------- */

/* Menu: Sheet > PRJ > Send pending emails (use if a photo was added after the status) */

/* Run this ONCE after pasting the script (it also asks for permissions) */

/* Returns 'sent', 'no-email' or 'skip' */
async function processRow(sh, row, extra, driver) {
  const v = sh.getRange(row, 1, 1, 8).getValues()[0];
  const ref = String(v[0]).trim(), status = String(v[1]).trim();
  const email = String(v[4]).trim(), sent = String(v[6]).trim();
  if (!ref || MAIL_STATUSES.indexOf(status) < 0 || status === sent) return 'skip';
  if (!validEmail(email)) return 'no-email';

  let files = [], podUrl = '';
  if (status === 'Delivered' || status === 'Collected') {
    const all = uniqueFiles((extra || []).concat(await findFiles(ref)));
    const pod = all.filter(f => f.getName().indexOf('-Problem-') < 0); // photos sent with a problem report are not proof of delivery
    files = status === 'Delivered'
      ? pod.filter(f => f.getName().indexOf('-Collected-') < 0)
      : pod.filter(f => f.getName().indexOf('-Collected-') >= 0);
    if (status === 'Delivered' && files.length) {
      const main = files.find(f => /^image\//.test(f.getMimeType())) || files[0];
      main.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      podUrl = main.getUrl();
      sh.getRange(row, 6).setValue(podUrl);
    }
  }
  const price = status === 'Booked' ? cleanText(sh.getRange(row, 19).getValue(), 40) : '';
  let detailsLink = '', pay = null;
  if (status === 'Booked') {
    const all = rowValues(sh, row, 39);
    // business customers are not asked for the extra details (company name, from and to are enough); you can add them in the admin panel
    if (!all[38] && String(all[27]) !== 'Business' && !/^Invoice/.test(String(all[26] || ''))) detailsLink = detailsUrl(sh, row, ref);
    pay = { link: cleanText(all[25], 300), state: cleanText(all[26], 30) };
    // private customer, no link pasted, Stripe connected: the email gets our own "Pay" link (a Stripe page for the exact price is made when they click)
    if (!pay.link && !/^(Invoice|Paid|Refunded)/.test(pay.state) && String(all[27]) !== 'Business' && stripeKey() && Number(String(price).replace(/[^0-9.]/g, '')) > 0) {
      pay.link = SITE_URL + '/quote.html?pay=1&ref=' + encodeURIComponent(ref) + '&t=' + encodeURIComponent(detailsUrl(sh, row, ref).split('&t=')[1] || '');
    }
    // a business customer with no payment chosen yet pays by invoice: no "payment link" text in the email
    if (!pay.state && !pay.link && String(all[27]) === 'Business') { pay.state = 'Invoice (7 days)'; ensurePayHeaders(sh); sh.getRange(row, 27).setValue(pay.state); }
  }
  const jr = rowValues(sh, row, 16);
  const job = { name: cleanText(jr[11], 100), when: cleanText(jr[13], 80), from: cleanText(jr[8], 200), to: cleanText(jr[9], 200), load: cleanText(jr[15], 300) };
  sendMail(ref, status, email, files, podUrl, String(v[3] || ''), String(v[7] || ''), driver || '', price, detailsLink, pay, job);
  // the payment link went out with the booking confirmation: the job now waits for payment
  if (pay && pay.link && /^https:\/\//.test(pay.link) && !pay.state) sh.getRange(row, 27).setValue('Unpaid');
  sh.getRange(row, 7).setValue(status);
  return 'sent';
}

function uniqueFiles(list) {
  const seen = {}, out = [];
  list.forEach(f => { const id = f.getId(); if (!seen[id]) { seen[id] = 1; out.push(f); } });
  return out;
}

async function findFiles(ref) {
  if (!/^[A-Z0-9-]+$/i.test(ref)) return [];
  return await photosForRef(ref);
}

/* ---------- daily capacity ---------- */
/* Works out the collection day (yyyy-MM-dd, UK time) from the Collection text, e.g. "Sun, 20 Oct 2026 at 10:00",
   "As soon as possible" (counts as the day the request came in), "2026-10-20" or "20/10/2026". Returns '' if it cannot tell. */
function jobDay(whenText, created) {
  const t = String(whenText || '').trim(), tz = 'Europe/London';
  const fmt = d => Utilities.formatDate(d, tz, 'yyyy-MM-dd');
  const z = n => ('0' + n).slice(-2);
  let m = /(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = /(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})/.exec(t);
  if (m) {
    const mi = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase());
    if (mi >= 0) return m[3] + '-' + z(mi + 1) + '-' + z(parseInt(m[1], 10));
  }
  m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
  if (m) return m[3] + '-' + z(parseInt(m[2], 10)) + '-' + z(parseInt(m[1], 10));
  const base = created ? new Date(created) : new Date();
  if (/tomorrow/i.test(t)) return fmt(new Date(base.getTime() + 86400000));
  if (/as soon as possible|asap|today|now/i.test(t)) return fmt(base);
  return '';
}

/* Number of confirmed jobs on each day (Booked, Collected, Delivered). excludeRow is a 1-based sheet row to skip. */
function dayLoadMap(rows, excludeRow) {
  const map = {};
  for (let i = 1; i < rows.length; i++) {
    if (excludeRow && i + 1 === excludeRow) continue;
    const r = rows[i];
    if (!String(r[0]).trim() || MAIL_STATUSES.indexOf(String(r[1]).trim()) < 0) continue;
    const day = jobDay(r[13], r[2]);
    if (day) map[day] = (map[day] || 0) + 1;
  }
  return map;
}

function capacityMessage(day, used) {
  return 'On ' + day + ' there are already ' + used + ' confirmed jobs (limit ' + DAY_LIMIT + ').';
}

/* Payment columns: headers are added the first time they are needed */
function ensurePayHeaders(sh) {
  if (!sh.getRange(1, 26).getValue()) sh.getRange(1, 26, 1, 2).setValues([['Payment link', 'Payment']]);
}

/* Email with the payment link. Sent from the admin panel only after the booking is confirmed. */
function sendPaymentMail(ref, name, email, from, to, when, price, link) {
  if (!validEmail(email)) throw new Error('sendPaymentMail needs a customer email. Do not run it directly; use testPaymentMail to test, or the Email payment link button in the admin panel.');
  const first = String(name).split(' ')[0] || 'there';
  const html =
    '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0E1726;max-width:560px">' +
    '<h2 style="margin:0 0 8px">Payment for your delivery</h2>' +
    '<p>Hello ' + esc(first) + ',</p>' +
    '<p>Your booking is confirmed. Please pay securely online before collection.</p>' +
    '<p style="font-size:20px;margin:14px 0"><b>Amount: ' + esc(price) + '</b></p>' +
    '<p><b>Reference:</b> ' + esc(ref) + '<br><b>Collect from:</b> ' + esc(from) + '<br><b>Deliver to:</b> ' + esc(to) +
    (when ? '<br><b>Collection:</b> ' + esc(when) : '') + '</p>' +
    '<p style="margin:22px 0"><a href="' + esc(link) + '" style="background:#77B72B;color:#0E1726;text-decoration:none;font-weight:bold;padding:14px 24px;border-radius:10px;display:inline-block">Pay ' + esc(price) + ' securely</a></p>' +
    '<p>We are not VAT registered, so no VAT is added. If we are unable to carry out your delivery, we will refund you in full.</p>' +
    '<p style="font-size:13px;color:#5E6B7C"><b>Cancellation:</b> free before the driver sets off to collect. Up to 50% of the price once the driver is on the way or has arrived (load not yet collected). Full price once the load has been collected. <a href="' + SITE_URL + '/terms.html" style="color:#5E6B7C">Terms and conditions</a></p>' +
    '<p>Questions? Reply to this email or call us on ' + esc(PHONE) + '.</p>' +
    '<p>Kind regards,<br>' + esc(COMPANY) + '</p>' + SPAM_NOTE_HTML + '</div>';
  sendCustomerMail({
    to: email,
    subject: 'Payment for your delivery (' + ref + ')',
    htmlBody: html,
    body: 'Your booking ' + ref + ' with ' + COMPANY + ' is confirmed. Please pay ' + price + ' securely before collection: ' + link + ' . If we cannot carry out your delivery we will refund you in full. Cancellation is free before the driver sets off, 50% once the driver is on the way or has arrived (load not yet collected), and the full price once the load is collected. Questions: reply to this email.',
    replyTo: OWNER_EMAIL,
    name: COMPANY
  });
}

/* Email to tell the customer a refund has been made (the refund itself is done in Stripe / SumUp) */
function sendRefundMail(ref, name, email, price) {
  const first = String(name).split(' ')[0] || 'there';
  const html =
    '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0E1726;max-width:560px">' +
    '<h2 style="margin:0 0 8px">Your refund</h2>' +
    '<p>Hello ' + esc(first) + ',</p>' +
    '<p>We have refunded <b>' + esc(price) + '</b> for booking <b>' + esc(ref) + '</b>. It can take a few working days to appear, depending on your bank or card provider.</p>' +
    '<p>We are sorry we could not help this time. If you need a delivery again, you are always welcome to ask for a new quote. Questions? Reply to this email or call us on ' + esc(PHONE) + '.</p>' +
    '<p>Kind regards,<br>' + esc(COMPANY) + '</p></div>';
  sendCustomerMail({
    to: email,
    subject: 'Your refund (' + ref + ')',
    htmlBody: html,
    body: 'We have refunded ' + price + ' for booking ' + ref + '. It can take a few working days to appear. ' + COMPANY,
    replyTo: OWNER_EMAIL,
    name: COMPANY
  });
}

/* Email with the price for a transport request (status stays "Requested" until the customer accepts) */
function sendQuoteMail(ref, name, email, from, to, when, load, price, note, token) {
  const link = SITE_URL + '/quote.html?ref=' + encodeURIComponent(ref) + '&t=' + encodeURIComponent(token);
  const first = String(name).split(' ')[0] || 'there';
  const html =
    '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0E1726;max-width:560px">' +
    '<h2 style="margin:0 0 8px">Your transport quote</h2>' +
    '<p>Hello ' + esc(first) + ',</p>' +
    '<p>Thank you for your enquiry. Here is our price for your delivery.</p>' +
    '<p style="font-size:20px;margin:14px 0"><b>Price: ' + esc(price) + '</b></p>' +
    '<p><b>Reference:</b> ' + esc(ref) + '<br><b>Collect from:</b> ' + esc(from) + '<br><b>Deliver to:</b> ' + esc(to) +
    (when ? '<br><b>Collection:</b> ' + esc(when) : '') + (load ? '<br><b>Load:</b> ' + esc(load) : '') + '</p>' +
    (note ? '<p>' + esc(note) + '</p>' : '') +
    '<p style="margin:22px 0"><a href="' + link + '" style="background:#77B72B;color:#0E1726;text-decoration:none;font-weight:bold;padding:14px 24px;border-radius:10px;display:inline-block">Review and accept your quote</a></p>' +
    '<p>Click the button to accept the price, or let us know it does not suit you. We will then confirm your collection time. You can also reply to this email.</p>' +
    '<p>If anything about the load or addresses changes, please let us know so we can confirm the price.</p>' +
    '<p>Kind regards,<br>' + esc(COMPANY) + '</p>' + SPAM_NOTE_HTML + '</div>';
  sendCustomerMail({
    to: email,
    subject: 'Your transport quote (' + ref + ')',
    htmlBody: html,
    body: 'Your quote from ' + COMPANY + ' (' + ref + '): ' + price + '. Collect from ' + from + ', deliver to ' + to + '. To accept the price, open ' + link + ' or reply to this email.',
    replyTo: OWNER_EMAIL,
    name: COMPANY
  });
}

/* Quick quote from the admin panel: a price by email for a customer who asked "how much from A to B".
   The quote is saved as a job with status Requested and "Quote sent" (tab Quoted in the admin panel), with no collection time.
   The customer accepts with the button in the email (quote.html) and tells us when; then you confirm the booking as usual. */
/* Sheet "Companies": business customers saved from Quick quote, so the next quote fills in by itself.
   A: Email | B: Company | C: Contact name | D: Usual collection address | E: Saved | F: Saved by */
function companiesSheet() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('Companies');
  if (!sh) { sh = ss.insertSheet('Companies'); sh.appendRow(['Email', 'Company', 'Contact name', 'Usual collection address', 'Saved', 'Saved by']); }
  return sh;
}
function allCompanies() {
  const v = companiesSheet().getDataRange().getValues(), out = [];
  for (let i = 1; i < v.length; i++) if (validEmail(String(v[i][0]))) out.push({ email: String(v[i][0]).trim().toLowerCase(), company: String(v[i][1]), name: String(v[i][2]), from: String(v[i][3]) });
  return out.sort((a, b) => a.company.localeCompare(b.company));
}
function saveCompany(email, company, name, from, who) {
  const sh = companiesSheet(), v = sh.getDataRange().getValues(), row = [email, safeCell(company), safeCell(name), safeCell(from), new Date(), who || ''];
  for (let i = 1; i < v.length; i++) if (String(v[i][0]).trim().toLowerCase() === email) { sh.getRange(i + 1, 1, 1, 6).setValues([row]); return; }
  sh.appendRow(row);
}
function forgetCompany(email) {
  email = String(email || '').trim().toLowerCase();
  const sh = companiesSheet(), v = sh.getDataRange().getValues();
  for (let i = v.length - 1; i >= 1; i--) if (String(v[i][0]).trim().toLowerCase() === email) { sh.deleteRow(i + 1); return { ok: true }; }
  return { ok: false, message: 'Not found.' };
}
function quickQuote(d, who) {
  const email = String(d.email || '').trim().toLowerCase(), from = cleanText(d.from, 200), to = cleanText(d.to, 200);
  const van = cleanText(d.van, 60), load = cleanText(d.load, 300), note = cleanText(d.note, 500), n = rateNum(d.price);
  if (!validEmail(email)) return { ok: false, message: 'Enter the customer email.' };
  if (!from || !to) return { ok: false, message: 'Enter both addresses.' };
  if (!n || n > 20000) return { ok: false, message: 'Enter the price.' };
  const cache = CacheService.getScriptCache(), dk = 'qq_' + Utilities.formatDate(new Date(), 'Europe/London', 'yyyyMMdd'), cnt = Number(cache.get(dk) || 0);
  if (cnt >= 100) return { ok: false, message: 'Too many quotes today. Please try again tomorrow.' };
  cache.put(dk, String(cnt + 1), 86400);
  let c = null;
  try { c = findClient(email); } catch (e) {}
  const biz = d.kind !== 'private';   // business (pays by invoice) or private customer (pays by card before collection)
  const name = cleanText(d.name, 100) || (c && c.name) || '', company = biz ? (cleanText(d.company, 100) || (c && c.company) || '') : '';
  if (biz && !company) return { ok: false, message: 'Enter the company name (or choose Private customer).' };
  const price = priceText(n), token = Utilities.getUuid().replace(/-/g, '');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  let ref;
  try {
    const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
    ref = newRef();
    const row = [ref, 'Requested', new Date(), safeCell(note), safeCell(email), '', '', '', safeCell(from), safeCell(to), '',
      safeCell(name || email), safeCell((c && c.phone) || ''), '', safeCell(van), safeCell(load), '', '', price,
      new Date(), token, price, '', '', ''];
    while (row.length < 26) row.push('');
    if (biz) row.push('Invoice (7 days)', 'Business', safeCell(company));   // business customer: pays by invoice after the job
    else row.push('', 'Private', '');                                       // private customer: the card payment link is sent with the booking
    ensureDetailHeaders(sh);
    if (!sh.getRange(1, 20).getValue()) sh.getRange(1, 20).setValue('Quote sent');
    if (!sh.getRange(1, 21).getValue()) sh.getRange(1, 21, 1, 5).setValues([['Quote token', 'Quoted price', 'Customer answer', 'Answered', 'Customer comment']]);
    sh.appendRow(row);
  } finally { lock.releaseLock(); }
  const link = SITE_URL + '/quote.html?ref=' + encodeURIComponent(ref) + '&t=' + encodeURIComponent(token);
  const first = (name.split(' ')[0] || '').replace(/[^A-Za-zÀ-ſ'-]/g, '') || 'there';
  const tr = (k, v) => v ? '<tr><td style="padding:4px 14px 4px 0;color:#5E6B7C;white-space:nowrap;vertical-align:top">' + k + '</td><td style="padding:4px 0"><b>' + esc(v) + '</b></td></tr>' : '';
  const html =
    '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0E1726;max-width:560px">' +
    '<h2 style="margin:0 0 8px">Your delivery quote</h2>' +
    '<p>Hello ' + esc(first) + ',</p>' +
    '<p>Thank you for your enquiry. Here is our price for this delivery.</p>' +
    '<p style="font-size:26px;margin:16px 0"><b>' + esc(price) + '</b></p>' +
    '<table style="border-collapse:collapse;font-size:15px">' + tr('Company', company) + tr('Collect from', from) + tr('Deliver to', to) + tr('Vehicle', van) + tr('Load', load) + tr('Payment', biz ? 'By invoice, within 7 days' : 'By card before collection (we email you a secure link)') + tr('Reference', ref) + '</table>' +
    (note ? '<p>' + esc(note).replace(/\n/g, '<br>') + '</p>' : '') +
    '<p style="margin:22px 0"><a href="' + link + '" style="background:#77B72B;color:#0E1726;text-decoration:none;font-weight:bold;padding:14px 26px;border-radius:10px;display:inline-block">Accept this price</a></p>' +
    '<p>Tap the button to accept and tell us when you would like the collection. We will then confirm your booking. You can also reply to this email, or call or WhatsApp us.</p>' +
    '<p style="font-size:13px;color:#5E6B7C">The price is for the addresses and load above and is valid for 7 days. No VAT is added. Waiting time over 20 minutes and extra stops are charged as set out in our <a href="' + SITE_URL + '/terms.html" style="color:#5E6B7C">terms</a>.</p>' +
    '<p>Kind regards,<br>' + esc(who || '') + (who ? '<br>' : '') + esc(COMPANY) + '<br>' + esc(PHONE) + ' · +44 7598 888192 (WhatsApp)</p>' + SPAM_NOTE_HTML + '</div>';
  try {
    sendCustomerMail({
      to: email, subject: 'Your delivery quote: ' + price + ' (' + ref + ')', htmlBody: html, replyTo: OWNER_EMAIL, name: COMPANY,
      body: 'Your delivery quote from ' + COMPANY + ': ' + price + '\nCollect from: ' + from + '\nDeliver to: ' + to + (van ? '\nVehicle: ' + van : '') + (load ? '\nLoad: ' + load : '') +
        '\nReference: ' + ref + (note ? '\n\n' + note : '') + '\n\nTo accept the price, open ' + link + ' or reply to this email. Valid for 7 days. No VAT is added.'
    });
  } catch (e) { logError('Quick quote email failed (' + ref + '): ' + e); return { ok: true, ref: ref, price: price, mail: 'failed', message: 'Saved as ' + ref + ', but the email could not be sent. Open it in Quoted and press "Resend quote".' }; }
  try { logUpload(ref, 'Quick quote ' + price + ' sent', who, 0); } catch (e) {}
  if (d.saveCompany && biz) { try { saveCompany(email, company, name, from, who); } catch (e) { logError('Company not saved: ' + e); } }
  return { ok: true, ref: ref, price: price, mail: 'sent' };
}

function sendMail(ref, status, to, files, podUrl, note, receivedBy, driver, price, detailsLink, pay, job) {
  job = job || {};
  const first = (String(job.name || '').split(/[\s(]/)[0] || '').replace(/[^A-Za-z\u00C0-\u017F'-]/g, '');
  const link = SITE_URL + '/track.html?ref=' + encodeURIComponent(ref);
  const titles = {
    Booked: 'Your delivery is booked',
    Collected: 'Your delivery has been collected',
    Delivered: 'Your delivery has been delivered'
  };
  const lines = {
    Booked: 'Thank you for booking with ' + COMPANY + '. Here are the details of your booking.',
    Collected: 'Your load has been collected and is safely with us. We will email you again as soon as it has been delivered.',
    Delivered: 'Your load has been delivered. Thank you for choosing ' + COMPANY + ', we hope to help you again soon.'
  };
  // the job at a glance: collection time and addresses (the most important part of the "booked" email)
  const row2 = (k, val) => val ? '<tr><td style="padding:4px 14px 4px 0;color:#5E6B7C;white-space:nowrap;vertical-align:top">' + k + '</td><td style="padding:4px 0"><b>' + esc(val) + '</b></td></tr>' : '';
  const summary = status === 'Booked'
    ? '<table style="border-collapse:collapse;font-size:15px;margin:8px 0 6px">' + row2('Collection', job.when && !/not specified/i.test(job.when) ? job.when : 'We will confirm the time with you') + row2('Collect from', job.from) + row2('Deliver to', job.to) + row2('Load', job.load) + '</table>'
    : (job.from && job.to ? '<p style="color:#5E6B7C;margin:4px 0 10px">' + esc(job.from) + ' \u2192 ' + esc(job.to) + '</p>' : '');
  let extra = '';
  let attachments = [];
  let inline = {};
  const pdfs = files.filter(f => f.getMimeType() === 'application/pdf');
  files = files.filter(f => f.getMimeType() !== 'application/pdf');
  const total = files.reduce((n, f) => n + f.getSize(), 0);
  if (pdfs.length) {
    attachments = pdfs.map(f => f.getBlob());
    extra += '<p><b>Your ' + (pdfs.some(f => /signed/.test(f.getName())) ? 'signed ' : '') + 'proof of delivery (PDF) is attached.</b></p>';
  }
  if (pdfs.length) {
    // proof of delivery PDF plus the delivery photos (with our logo on them) as attachments
    if (files.length && total <= MAX_ATTACH_BYTES) {
      attachments = attachments.concat(files.map(f => f.getBlob()));
      extra += '<p>Photos taken at delivery are attached to this email.</p>';
    }
  } else if (files.length && total <= MAX_ATTACH_BYTES) {
    attachments = attachments.concat(files.map(f => f.getBlob()));
    const firstImg = files.find(f => /^image\//.test(f.getMimeType()));
    if (firstImg) {
      inline = { photo1: firstImg.getBlob() };
      extra += '<p><img src="cid:photo1" alt="Photo" style="max-width:100%;border-radius:8px"></p>';
    }
    extra += '<p>' + (status === 'Delivered'
      ? 'Your proof of delivery is attached to this email.'
      : 'Photos taken at collection are attached to this email.') + '</p>';
  } else if (podUrl) {
    extra += '<p>View your proof of delivery: <a href="' + esc(podUrl) + '">open photo</a></p>';
  }
  if (status === 'Delivered' && receivedBy) extra += '<p><b>Received by:</b> ' + esc(receivedBy) + '</p>';
  if (price) extra += '<p><b>Price:</b> ' + esc(price) + '</p>';
  if (status === 'Booked') {
    const ps = (pay && pay.state) || '', pl = pay && /^https:\/\/[^\s<>"']{4,280}$/.test(pay.link || '') ? pay.link : '';
    if (ps === 'Paid') extra += '<p><b>Payment:</b> received, thank you.</p>';
    else if (/^Invoice/.test(ps)) extra += '<p><b>Payment:</b> we will send you an invoice (payment within 7 days).</p>';
    else if (pl) extra += '<p><b>Payment is due before collection.</b> Pay securely by card:</p>' +
      '<p style="margin:18px 0"><a href="' + esc(pl) + '" style="background:#77B72B;color:#0E1726;text-decoration:none;font-weight:bold;padding:14px 24px;border-radius:10px;display:inline-block">Pay ' + esc(price || 'now') + ' securely</a></p>' +
      '<p style="font-size:13px;color:#5E6B7C"><b>Cancellation:</b> free before the driver sets off to collect. Up to 50% of the price once the driver is on the way or has arrived (load not yet collected). Full price once the load has been collected. <a href="' + SITE_URL + '/terms.html" style="color:#5E6B7C">Terms and conditions</a></p>';
    else extra += '<p><b>Next step:</b> you will receive a separate email with a secure payment link shortly. Payment is due before collection.</p>';
  }
  if (status === 'Booked' && detailsLink) extra += '<p><b>We still need a few details</b> for the collection and delivery (who to meet, phone numbers, access notes' +
    ' and, for businesses, invoice details):</p><p><a href="' + esc(detailsLink) + '" style="background:#77B72B;color:#0E1726;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:10px;display:inline-block">Add delivery details</a></p>';
  if (driver && status !== 'Booked') extra += '<p><b>Your driver:</b> ' + esc(driver) + '</p>';
  const html =
    '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0E1726;max-width:560px">' +
    '<h2 style="margin:0 0 8px">' + titles[status] + '</h2>' +
    (first ? '<p>Hello ' + esc(first) + ',</p>' : '') +
    '<p>' + lines[status] + '</p>' + summary +
    '<p><b>Reference:</b> ' + esc(ref) + '</p>' +
    (note ? '<p>' + esc(note) + '</p>' : '') + extra +
    '<p><a href="' + esc(link) + '">Track your delivery</a></p>' +
    '<p>Questions? Reply to this email or call us on ' + esc(PHONE) + '.<br>' + COMPANY + '</p>' + (status === 'Booked' ? SPAM_NOTE_HTML : '') + '</div>';
  sendCustomerMail({
    to: to,
    subject: titles[status] + ' (' + ref + ')',
    htmlBody: html,
    body: titles[status] + '. Reference: ' + ref + '. Track: ' + link,
    name: COMPANY,
    replyTo: OWNER_EMAIL,
    attachments: attachments,
    inlineImages: inline
  });
}


/* ---------- customer accepts or declines the quote on the website (quote.html) ---------- */
function findQuoteRow(sh, ref, token) {
  if (!/^PRJ-\d{6}-[A-Z2-9]{5}$/.test(ref) || !/^[0-9a-f]{32}$/.test(token)) return 0;
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const refs = sh.getRange(1, 1, last, 1).getValues();
  for (let i = 1; i < refs.length; i++) {
    if (String(refs[i][0]).trim() === ref) {
      const r = sh.getRange(i + 1, 1, 1, 25).getValues()[0];
      if (String(r[20]) !== token) return 0;
      if (cleanText(r[18], 40) !== cleanText(r[21], 40)) return 0; // price changed after the quote was sent: link is no longer valid
      return i + 1;
    }
  }
  return 0;
}

function handleQuoteView(e) {
  const out = ContentService.createTextOutput().setMimeType(ContentService.MimeType.JSON);
  const send = o => out.setContent(JSON.stringify(o));
  try {
    const ref = String(e.parameter.ref || '').trim().toUpperCase(), token = String(e.parameter.t || '').trim().toLowerCase();
    const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
    const row = findQuoteRow(sh, ref, token);
    if (!row) return send({ found: false });
    const r = sh.getRange(row, 1, 1, 29).getValues()[0];
    if (String(r[1]).trim() === 'Cancelled') return send({ found: false });
    return send({
      found: true, ref: ref, name: cleanText(r[11], 100).split(' ')[0], from: cleanText(r[8], 200), to: cleanText(r[9], 200),
      when: cleanText(r[13], 80), load: cleanText(r[15], 300), price: cleanText(r[18], 40), answer: cleanText(r[22], 20),
      invoice: /^Invoice/.test(String(r[26] || '')), company: String(r[27]) === 'Business' ? cleanText(r[28], 100) : ''
    });
  } catch (err) {
    return send({ found: false });
  }
}

function handleQuoteAnswer(d, out) {
  const send = o => out.setContent(JSON.stringify(o));
  try {
    const ref = String(d.ref || '').trim().toUpperCase(), token = String(d.t || '').trim().toLowerCase();
    const answer = d.answer === 'accept' ? 'Accepted' : d.answer === 'decline' ? 'Declined' : '';
    if (!answer) return send({ ok: false });
    const comment = cleanText(d.comment, 500);
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    let r;
    try {
      const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
      const row = findQuoteRow(sh, ref, token);
      if (!row) return send({ ok: false, message: 'This quote link is no longer valid. Please contact us.' });
      r = sh.getRange(row, 1, 1, 25).getValues()[0];
      if (String(r[22])) return send({ ok: true, answer: String(r[22]), already: true });
      sh.getRange(row, 23, 1, 3).setValues([[answer, new Date(), safeCell(comment)]]);
      sh.getRange(row, 3).setValue(new Date());
    } finally { lock.releaseLock(); }

    const name = cleanText(r[11], 100), email = String(r[4]).trim(), price = cleanText(r[18], 40);
    const from = cleanText(r[8], 200), to = cleanText(r[9], 200);
    try {
      MailApp.sendEmail({
        to: OWNER_EMAIL,
        subject: 'Quote ' + answer.toUpperCase() + ': ' + ref + ' (' + name + ')',
        body: name + ' has ' + answer.toLowerCase() + ' the price ' + price + '.\n\nReference: ' + ref + '\nCollect from: ' + from + '\nDeliver to: ' + to +
          '\nPhone: ' + cleanText(r[12], 40) + '\nEmail: ' + email + (comment ? '\n\nCustomer comment: ' + comment : '') +
          (answer === 'Accepted' ? '\n\nOpen the admin panel and tap "Confirm booking and email customer".' : ''),
        replyTo: validEmail(email) ? email : OWNER_EMAIL,
        name: COMPANY + ' website'
      });
    } catch (e) { logError('Owner notification for quote answer failed for ' + ref + ': ' + e); }
    notifyPhones((answer === 'Accepted' ? '✅ Price ACCEPTED ' : '❌ Price declined ') + ref + '\n' + name + ' · ' + price + '\n' + from + ' → ' + to +
      (comment ? '\nComment: ' + comment : '') + (answer === 'Accepted' ? '\nOpen the admin panel and confirm the booking.' : ''));
    if (validEmail(email) && answer !== 'Accepted') { // an acceptance gets no extra email: the booking confirmation follows
      try {
        const first = name.split(' ')[0] || 'there';
        const msg = answer === 'Accepted'
          ? 'Thank you, we have your acceptance of ' + price + ' for ' + ref + '. We will confirm your collection time shortly.'
          : 'Thank you for letting us know. We have noted that the price for ' + ref + ' does not suit you. If you would like to talk it over, reply to this email.';
        sendCustomerMail({
          to: email, subject: (answer === 'Accepted' ? 'We received your acceptance' : 'Thank you for your reply') + ' (' + ref + ')',
          htmlBody: '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0E1726;max-width:560px"><p>Hello ' + esc(first) + ',</p><p>' + esc(msg) + '</p><p>Kind regards,<br>' + esc(COMPANY) + '</p></div>',
          body: msg, replyTo: OWNER_EMAIL, name: COMPANY
        });
      } catch (e) { logError('Customer answer confirmation failed for ' + ref + ': ' + e); }
    }
    return send({ ok: true, answer: answer });
  } catch (err) {
    return send({ ok: false });
  }
}




/* ---------- price suggestion (collection address -> delivery address) ---------- */
function milesBetween(a, b) {
  const R = 3958.8, rad = x => x * Math.PI / 180;
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.sqrt(h));
}

/* Finds [lat, lon] for a UK address. A postcode in the text is the most accurate, otherwise OpenStreetMap search (Photon). */
async function geocodeUK(text) {
  const pc = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i.exec(text);
  if (pc) {
    try {
      const r = await UrlFetchApp.fetch('https://api.postcodes.io/postcodes/' + encodeURIComponent(pc[1] + pc[2]).toUpperCase(), { muteHttpExceptions: true });
      if (r.getResponseCode() === 200) {
        const j = JSON.parse(r.getContentText());
        if (j.result && j.result.latitude) return { p: [Number(j.result.latitude), Number(j.result.longitude)], london: String(j.result.region || '') === 'London' };
      }
    } catch (e) {}
  }
  try {
    const r = await UrlFetchApp.fetch('https://photon.komoot.io/api/?limit=5&lang=en&lat=51.45&lon=-0.97&q=' + encodeURIComponent(text), { muteHttpExceptions: true });
    if (r.getResponseCode() === 200) {
      const f = (JSON.parse(r.getContentText()).features || []).filter(x => x.properties && x.properties.countrycode === 'GB')[0];
      if (f) {
        const p = [Number(f.geometry.coordinates[1]), Number(f.geometry.coordinates[0])], pr = f.properties || {};
        const named = /london/i.test(String(pr.county || '') + ' ' + String(pr.state || '') + ' ' + String(pr.city || ''));
        const known = !!(pr.county || pr.state || pr.city);
        return { p: p, london: known ? named : milesBetween(p, LONDON_CENTRE) <= LONDON_RADIUS_MILES };
      }
    }
  } catch (e) {}
  return null;
}

/* Route between two points.
   With a TomTom key saved (run setTomTomKey once): fastest van route using live / predicted traffic at the collection time.
   Without a key: OSRM (no traffic). If both fail: straight line plus 25%. */
async function routeMiles(a, b, when) {
  const key = props().getProperty('tomtom_key');
  if (key) {
    try {
      const dep = departAtFrom(when);
      const url = 'https://api.tomtom.com/routing/1/calculateRoute/' + a[0] + ',' + a[1] + ':' + b[0] + ',' + b[1] +
        '/json?key=' + encodeURIComponent(key) + '&traffic=true&travelMode=van&routeType=fastest&routeRepresentation=polyline' + (dep ? '&departAt=' + encodeURIComponent(dep) : '');
      const r = await UrlFetchApp.fetch(url, { muteHttpExceptions: true });
      if (r.getResponseCode() === 200) {
        const route = JSON.parse(r.getContentText()).routes[0], s = route.summary, pts = [];
        (route.legs || []).forEach(l => (l.points || []).forEach(p => pts.push([p.latitude, p.longitude])));
        return { miles: s.lengthInMeters / 1609.344, exact: true, traffic: true, mins: Math.round(s.travelTimeInSeconds / 60),
          delayMins: Math.round((s.trafficDelayInSeconds || 0) / 60), departAt: dep || 'now', path: thinPath(pts) };
      }
      logError('TomTom routing failed (' + r.getResponseCode() + '), using OSRM instead');
    } catch (e) { logError('TomTom routing failed: ' + e); }
  }
  const o = await osrmRoute(a, b);
  if (o) return o;
  return { miles: milesBetween(a, b) * 1.25, exact: false, traffic: false }; // routing service not reachable: straight line plus 25%
}

/* Route without traffic from the free OSRM server: the same route the customer sees on the website */
async function osrmRoute(a, b) {
  try {
    const r = await UrlFetchApp.fetch('https://router.project-osrm.org/route/v1/driving/' + a[1] + ',' + a[0] + ';' + b[1] + ',' + b[0] + '?overview=simplified&geometries=geojson', { muteHttpExceptions: true });
    if (r.getResponseCode() === 200) {
      const j = JSON.parse(r.getContentText());
      if (j.code === 'Ok' && j.routes && j.routes[0]) {
        const c = (j.routes[0].geometry && j.routes[0].geometry.coordinates) || [];
        return { miles: j.routes[0].distance / 1609.344, exact: true, traffic: false, mins: Math.round(j.routes[0].duration / 60), path: thinPath(c.map(p => [p[1], p[0]])) };
      }
    }
  } catch (e) {}
  return null;
}

/* keep at most about 300 points of a route line for the admin map, rounded to 5 decimals */
function thinPath(pts) {
  if (!pts || !pts.length) return [];
  const step = Math.max(1, Math.ceil(pts.length / 300)), out = [];
  for (let i = 0; i < pts.length; i += step) out.push([Math.round(pts[i][0] * 1e5) / 1e5, Math.round(pts[i][1] * 1e5) / 1e5]);
  const last = pts[pts.length - 1];
  const end = [Math.round(last[0] * 1e5) / 1e5, Math.round(last[1] * 1e5) / 1e5], prev = out[out.length - 1];
  if (prev[0] !== end[0] || prev[1] !== end[1]) out.push(end);
  return out;
}

/* Collection time text ("Tue, 20 Oct 2026 at 07:30", "20 Oct 2026 10:00", "Today 15:00", "Tomorrow 09:00") -> ISO time for TomTom, or '' for "now" */
function departAtFrom(when) {
  const t = String(when || '').trim();
  if (!t || /soon|asap|not specified/i.test(t)) return '';
  const M = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const z = n => ('0' + n).slice(-2), tz = 'Europe/London';
  let y, mo, d;
  const m = /(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})/.exec(t);
  if (m && M[m[2].toLowerCase()]) { d = +m[1]; mo = M[m[2].toLowerCase()]; y = +m[3]; }
  else if (/today|tomorrow/i.test(t)) {
    const base = new Date(Date.now() + (/tomorrow/i.test(t) ? 86400000 : 0));
    y = +Utilities.formatDate(base, tz, 'yyyy'); mo = +Utilities.formatDate(base, tz, 'MM'); d = +Utilities.formatDate(base, tz, 'dd');
  } else return '';
  const hm = /(\d{1,2}):(\d{2})/.exec(t.replace(/\d{4}/, ''));
  const h = hm ? +hm[1] : 9, mi = hm ? +hm[2] : 0;
  const offset = Utilities.formatDate(new Date(), tz, 'XXX');
  const iso = y + '-' + z(mo) + '-' + z(d) + 'T' + z(h) + ':' + z(mi) + ':00' + (offset === 'Z' ? '+00:00' : offset);
  const when2 = new Date(iso);
  if (isNaN(when2.getTime()) || when2.getTime() < Date.now() + 60000) return ''; // in the past: use traffic now
  return iso;
}

/* RUN ONCE: paste your TomTom API key between the quotes, Save, choose setTomTomKey and Run. Then delete the key from the code again. */

function nearLocal(p) { return LOCAL_CENTRES.some(c => milesBetween(p, c) <= LOCAL_RADIUS_MILES); }

function priceText(n) { return '£' + (n % 1 === 0 ? String(n) : n.toFixed(2)); }

/* Returns { ok, price (number), priceText, miles, local, london, why } */
async function suggestPrice(from, to, when, kind) {
  kind = kind === 'business' ? 'business' : 'private';
  try {
    const ga = await geocodeUK(from), gb = await geocodeUK(to);
    const a = ga && ga.p, b = gb && gb.p;
    if (!a || !b) return { ok: false, message: 'Could not find ' + (!a && !b ? 'either address' : !a ? 'the collection address' : 'the delivery address') + '. Check the postcode or enter the price yourself.' };
    const rt = await routeMiles(a, b, when);
    const map = { from: a, to: b, path: rt.path || [], traffic: !!rt.traffic, mins: rt.mins || null, miles: Math.round(rt.miles) };
    // what the customer saw on the website (route without traffic), so both can be compared in the admin panel
    const cust = rt.traffic ? await osrmRoute(a, b) : rt;
    if (cust && cust.exact) map.customer = { miles: Math.round(cust.miles * 10) / 10, mins: cust.mins || null, path: rt.traffic ? (cust.path || []) : [] };
    const london = !!(ga.london || gb.london), R = priceRates();
    const rate = london ? R.london : R[kind];
    const mi = Math.max(1, Math.round(rt.miles));
    const minC = kind === 'business' ? R.minBusiness : R.minPrivate;
    const raw = Math.round(mi * rate), price = Math.max(raw, minC);
    let why = (kind === 'business' ? 'Business' : 'Private') + ' rate: ' + mi + ' miles x ' + priceText(rate) + ' per mile' + (london ? ' (London area rate)' : '') + ' = ' + priceText(raw) + '.';
    if (price > raw) why += ' Minimum charge ' + priceText(minC) + ' applies.';
    if (!rt.exact) why += ' Distance is approximate (routing service unavailable).';
    if (rt.traffic) why += ' Fastest route with traffic' + (rt.departAt && rt.departAt !== 'now' ? ' at the collection time' : ' right now') + ': about ' + rt.mins + ' min' + (rt.delayMins > 0 ? ' (' + rt.delayMins + ' min traffic delay)' : '') + '.';
    else if (rt.mins) why += ' About ' + rt.mins + ' min without traffic.';
    return { ok: true, kind: kind, price: price, priceText: priceText(price), local: false, london: london, miles: mi, mins: rt.mins || null, traffic: !!rt.traffic, route: map, why: why };
  } catch (e) {
    logError('Price suggestion failed: ' + e);
    return { ok: false, message: 'Could not calculate a suggestion. Enter the price yourself.' };
  }
}

/* ---------- delivery details (company or private, contacts, notes) ----------
   The customer fills these in on quote.html after accepting the price, or from the link in the "booked" email. */
const DETAIL_HEADERS = ['Customer type', 'Company', 'Invoice email', 'Invoice address', 'Collection contact', 'Collection phone', 'Collection notes',
  'Delivery contact', 'Delivery phone', 'Delivery notes', 'Signature needed', 'Details received'];
function ensureDetailHeaders(sh) {
  if (!sh.getRange(1, 28).getValue()) sh.getRange(1, 28, 1, DETAIL_HEADERS.length).setValues([DETAIL_HEADERS]);
}

/* Reads the first n columns of a row (fewer if the sheet is narrower; missing cells are blank). */
function rowValues(sh, row, n) {
  const have = Math.min(n, sh.getMaxColumns());
  const v = sh.getRange(row, 1, 1, have).getValues()[0];
  while (v.length < n) v.push('');
  return v;
}

/* Reads the details of a sheet row (array of values). Returns null if the customer has not filled them in yet. */
function detailsOf(r) {
  if (!r[38]) return null;
  return {
    type: cleanText(r[27], 20), company: cleanText(r[28], 100), invEmail: cleanText(r[29], 120), invAddress: cleanText(r[30], 300),
    cName: cleanText(r[31], 100), cPhone: cleanText(r[32], 40), cNotes: cleanText(r[33], 300),
    dName: cleanText(r[34], 100), dPhone: cleanText(r[35], 40), dNotes: cleanText(r[36], 300),
    signature: String(r[37]) === 'Yes', at: new Date(r[38]).toISOString()
  };
}

/* Finds the job by reference and token only (the price may have changed since). Returns the sheet row or 0. */
function findDetailsRow(sh, ref, token) {
  if (!/^PRJ-\d{6}-[A-Z2-9]{5}$/.test(ref) || !/^[0-9a-f]{32}$/.test(token)) return 0;
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const refs = sh.getRange(1, 1, last, 1).getValues();
  for (let i = 1; i < refs.length; i++) {
    if (String(refs[i][0]).trim() === ref) {
      const tk = String(sh.getRange(i + 1, 21).getValue());
      if (tk !== token) return 0;
      if (String(sh.getRange(i + 1, 2).getValue()).trim() === 'Cancelled') return 0;
      return i + 1;
    }
  }
  return 0;
}

/* Link to the details form. Creates the job's private token if it has none yet (for example a booking made by phone). */
function detailsUrl(sh, row, ref) {
  let token = String(sh.getRange(row, 21).getValue());
  if (!/^[0-9a-f]{32}$/.test(token)) {
    token = Utilities.getUuid().replace(/-/g, '');
    if (!sh.getRange(1, 21).getValue()) sh.getRange(1, 21, 1, 5).setValues([['Quote token', 'Quoted price', 'Customer answer', 'Answered', 'Customer comment']]);
    sh.getRange(row, 21).setValue(token);
  }
  return SITE_URL + '/quote.html?details=1&ref=' + encodeURIComponent(ref) + '&t=' + encodeURIComponent(token);
}

function handleDetailsView(e) {
  const out = ContentService.createTextOutput().setMimeType(ContentService.MimeType.JSON);
  const send = o => out.setContent(JSON.stringify(o));
  try {
    const ref = String(e.parameter.ref || '').trim().toUpperCase(), token = String(e.parameter.t || '').trim().toLowerCase();
    const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
    const row = findDetailsRow(sh, ref, token);
    if (!row) return send({ found: false });
    const r = rowValues(sh, row, 39);
    return send({
      found: true, ref: ref, name: cleanText(r[11], 100).split(' ')[0], from: cleanText(r[8], 200), to: cleanText(r[9], 200),
      when: cleanText(r[13], 80), details: detailsOf(r),
      pre: { type: cleanText(r[27], 20), company: cleanText(r[28], 100) },
      me: { name: cleanText(r[11], 100).replace(/\s*\(.*\)\s*$/, ''), phone: cleanText(r[12], 40) }   // the customer's own name and phone, to fill in the collection contact
    });
  } catch (err) {
    return send({ found: false });
  }
}

/* the office types the delivery details in the admin panel (e.g. given by phone or email); nothing is required */
function adminDetailsSave(sh, d, who) {
  const row = findJobRow(sh, d.ref);
  if (!row) return { ok: false, message: 'Job not found.' };
  const type = d.type === 'Business' ? 'Business' : d.type === 'Private' ? 'Private' : '';
  const invEmail = cleanText(d.invEmail, 120);
  if (invEmail && !validEmail(invEmail)) return { ok: false, message: 'Check the invoice email address.' };
  const ph = v => { const s2 = String(v || '').trim(); if (!s2) return ''; const p2 = ukPhone(s2); return p2 === null ? null : p2; };
  const cPhone = ph(d.cPhone), dPhone = ph(d.dPhone);
  if (cPhone === null || dPhone === null) return { ok: false, message: 'Check the phone numbers (UK numbers), or leave them empty.' };
  ensureDetailHeaders(sh);
  const cur = rowValues(sh, row, 39);
  sh.getRange(row, 28, 1, 12).setValues([[type || cleanText(cur[27], 20), safeCell(cleanText(d.company, 100)), safeCell(invEmail), safeCell(cleanText(d.invAddress, 300)),
    safeCell(cleanText(d.cName, 100)), cPhone, safeCell(cleanText(d.cNotes, 300)), safeCell(cleanText(d.dName, 100)), dPhone, safeCell(cleanText(d.dNotes, 300)),
    d.signature ? 'Yes' : 'No', new Date()]]);
  sh.getRange(row, 3).setValue(new Date());
  try { logUpload(String(d.ref).trim(), 'Delivery details added in the admin panel', who, 0); } catch (e) {}
  return { ok: true };
}
function handleDetailsSave(d, out) {
  const send = o => out.setContent(JSON.stringify(o));
  try {
    const ref = String(d.ref || '').trim().toUpperCase(), token = String(d.t || '').trim().toLowerCase();
    const type = d.type === 'Business' ? 'Business' : d.type === 'Private' ? 'Private' : '';
    const company = cleanText(d.company, 100), invEmail = cleanText(d.invEmail, 120), invAddress = cleanText(d.invAddress, 300);
    const cName = cleanText(d.cName, 100), dName = cleanText(d.dName, 100);
    const cPhone = ukPhone(d.cPhone), dPhone = ukPhone(d.dPhone);
    const cNotes = cleanText(d.cNotes, 300), dNotes = cleanText(d.dNotes, 300), sig = d.signature ? 'Yes' : 'No';
    if (!type) return send({ ok: false, message: 'Please choose business or private.' });
    if (type === 'Business' && !company) return send({ ok: false, message: 'Please enter the company name.' });
    if (invEmail && !validEmail(invEmail)) return send({ ok: false, message: 'Check the invoice email address.' });
    if (!cName || !dName) return send({ ok: false, message: 'Please enter a contact name for the collection and for the delivery.' });
    if (!cPhone || !dPhone) return send({ ok: false, message: 'Please enter a UK phone number for the collection and for the delivery contact.' });
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    let r;
    try {
      const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
      const row = findDetailsRow(sh, ref, token);
      if (!row) return send({ ok: false, message: 'This link is no longer valid. Please contact us.' });
      ensureDetailHeaders(sh);
      sh.getRange(row, 28, 1, 12).setValues([[type, safeCell(company), safeCell(invEmail), safeCell(invAddress), safeCell(cName), cPhone, safeCell(cNotes),
        safeCell(dName), dPhone, safeCell(dNotes), sig, new Date()]]);
      sh.getRange(row, 3).setValue(new Date());
      r = sh.getRange(row, 1, 1, 27).getValues()[0];
    } finally { lock.releaseLock(); }
    const name = cleanText(r[11], 100);
    const text = 'Delivery details received for ' + ref + ' (' + name + ')\n' + (type === 'Business' ? 'Business: ' + company : 'Private customer') +
      '\nCollection: ' + cName + ', ' + cPhone + (cNotes ? ' (' + cNotes + ')' : '') +
      '\nDelivery: ' + dName + ', ' + dPhone + (dNotes ? ' (' + dNotes + ')' : '') + (sig === 'Yes' ? '\nSignature needed' : '');
    try {
      MailApp.sendEmail({ to: OWNER_EMAIL, subject: 'Delivery details: ' + ref + ' (' + name + ')', body: text, name: COMPANY + ' website' });
    } catch (e) { logError('Owner notification for delivery details failed for ' + ref + ': ' + e); }
    notifyPhones('📋 ' + text);
    return send({ ok: true });
  } catch (err) {
    return send({ ok: false, message: 'Sorry, that did not go through. Please try again or call us.' });
  }
}

/* ---------- phone notifications through Telegram ----------
   One-time setup (see the instructions): 1) setTelegramToken  2) findTelegramChats  3) testTelegram.
   The token and chat ids are kept in the script's hidden settings, not in the code. */
function notifyPhones(text, except) {   // except: a person in the office who should not get the phone notification (they did it themselves)
  try {
    const token = props().getProperty('tg_token'), chats = props().getProperty('tg_chats');
    const env = RT.env;
    if (token && chats) String(chats).split(',').forEach(id => {   // (no Telegram set up: the phone notifications below still go out)
      if (!id) return;
      if (env.TEST_TELEGRAM) { env.TEST_TELEGRAM.push({ chat_id: id, text: String(text) }); return; }
      RT.queue.push(async () => {
        const r = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: id, text: String(text).slice(0, 3500) }) });
        if (!r.ok) await logDirect(env, 'Telegram notification failed (' + r.status + ') for chat ' + id);
      });
    });
  } catch (e) { logError('Telegram notification failed: ' + e); }
  try {   // phone notifications (web push) for everyone in the office who turned them on in the admin panel
    const env = RT.env, P = RT.props;
    if (!P.push_subs || P.push_subs === '[]') return;
    let subs = [];
    try { subs = JSON.parse(P.push_subs); } catch (e) {}
    if (except) subs = subs.filter(x => x.by !== except);
    if (!subs.length) return;
    const snap = { push_subs: JSON.stringify(subs), vapid_jwk: P.vapid_jwk, vapid_pub: P.vapid_pub };
    const lines = String(text).split('\n'), title = lines[0].slice(0, 80), body = lines.slice(1).join('\n') || 'Open the admin panel';
    if (env.TEST_PUSH) env.TEST_PUSH.push({ title: title, body: body, except: except || '' });
    RT.queue.push(async () => { await pushAll(env, snap, title, body); });
  } catch (e) { logError('Push notification failed: ' + e); }
}

/* STEP 1: paste the token from @BotFather between the quotes, Save, choose setTelegramToken and Run. Then delete the token from the code. */

/* STEP 2: after everyone pressed Start (or sent any message) to the bot, choose findTelegramChats and Run. */

/* STEP 3 (any time): sends a test message to everyone who is connected. */

/* TEST: choose testPaymentMail and click Run. Sends a sample payment email to YOU (OWNER_EMAIL). */

/* Run this to see how many emails the script may still send today */

/* Test: choose testSuggest in the editor, press Run (approve the permission prompt), then read the result in "Execution log" */


/* ---------- customer reviews: customers submit on the website, you approve them in the admin panel ---------- */
const REVIEWS_SHEET = 'Reviews';
function reviewsSheet() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(REVIEWS_SHEET);
  if (!sh) { sh = ss.insertSheet(REVIEWS_SHEET); sh.appendRow(['Received', 'Name', 'Rating', 'Review', 'Status', 'ID', 'Town']); }
  return sh;
}
function handleReviewSubmit(d, out) {
  const send = o => out.setContent(JSON.stringify(o));
  try {
    if (String(d.website || '').trim()) return send({ ok: true }); // spam bot: pretend OK
    const name = cleanText(d.name, 60), town = cleanText(d.town, 40), text = cleanText(d.text, 600), rating = Math.round(Number(d.rating));
    if (!name || !town || text.length < 10 || !(rating >= 1 && rating <= 5)) return send({ ok: false, message: 'Please add your name, town, a star rating and a few words (at least 10 characters).' });
    const cache = CacheService.getScriptCache(), day = 'rv_' + Utilities.formatDate(new Date(), 'Europe/London', 'yyyyMMdd');
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const n = Number(cache.get(day) || '0');
      if (n >= 20) return send({ ok: false, message: 'Too many reviews today. Please try again tomorrow.' });
      cache.put(day, String(n + 1), 86400);
      reviewsSheet().appendRow([new Date(), safeCell(name), rating, safeCell(text), 'Pending', Utilities.getUuid().slice(0, 8), safeCell(town)]);
    } finally { lock.releaseLock(); }
    notifyPhones('New review (' + rating + '/5) from ' + name + ' is waiting for your approval in the admin panel (Reviews tab).');
    return send({ ok: true });
  } catch (e) { logError('Review submit failed: ' + e); return send({ ok: false, message: 'Sorry, that did not go through. Please try again.' }); }
}
function shortName(n) { const p = String(n).trim().split(/\s+/); return p.length > 1 ? p[0] + ' ' + p[p.length - 1].charAt(0).toUpperCase() + '.' : p[0]; }
function handleReviewsList(d, out) {
  const send = o => out.setContent(JSON.stringify(o));
  try {
    const rows = reviewsSheet().getDataRange().getValues().slice(1).filter(r => r[4] === 'Approved').reverse().slice(0, 30);
    const list = rows.map(r => ({ name: shortName(r[1]), town: String(r[6] || ''), rating: Number(r[2]), text: String(r[3]),
      date: r[0] instanceof Date ? Utilities.formatDate(r[0], 'Europe/London', 'MMM yyyy') : '' }));
    const avg = list.length ? Math.round(list.reduce((s, r) => s + r.rating, 0) / list.length * 10) / 10 : 0;
    return send({ ok: true, reviews: list, avg: avg, count: list.length });
  } catch (e) { return send({ ok: true, reviews: [], avg: 0, count: 0 }); }
}
function allReviews() {
  return reviewsSheet().getDataRange().getValues().slice(1).map(r => ({
    id: String(r[5]), name: String(r[1]), town: String(r[6] || ''), rating: Number(r[2]), text: String(r[3]), status: String(r[4]),
    date: r[0] instanceof Date ? Utilities.formatDate(r[0], 'Europe/London', 'd MMM yyyy, HH:mm') : '' })).reverse();
}
function setReviewStatus(id, status) {
  if (!id || ['Approved', 'Hidden', 'Delete'].indexOf(status) < 0) return { ok: false, message: 'Not valid.' };
  const sh = reviewsSheet(), rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][5]) === id) {
      if (status === 'Delete') sh.deleteRow(i + 1); else sh.getRange(i + 1, 5).setValue(status);
      return { ok: true };
    }
  }
  return { ok: false, message: 'Review not found.' };
}


/* ---------- regular customers: client accounts (you create them in the admin panel) ----------
   Sheet "Clients": Email | Name | Company | Phone | Active | Created | Saved addresses (JSON)
   Passwords are stored hashed in the script's hidden settings, never in the sheet. */
const CLIENTS_SHEET = 'Clients';
function clientsSheet() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(CLIENTS_SHEET);
  if (!sh) { sh = ss.insertSheet(CLIENTS_SHEET); sh.appendRow(['Email', 'Name', 'Company', 'Phone', 'Active', 'Created', 'Saved addresses']); }
  return sh;
}
/* agreed per-mile rates for a regular client (columns H-J of Clients): blank = no agreed rate */
function rateNum(v) { const n = Number(String(v == null ? '' : v).replace(/[£,\s]/g, '')); return String(v == null ? '' : v).trim() !== '' && isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0; }
function ensureClientRateHeaders(sh) {
  if (!sh.getRange(1, 8).getValue()) sh.getRange(1, 8, 1, 3).setValues([['Rate per mile', '(not used)', 'Minimum price']]);
  if (!sh.getRange(1, 11).getValue()) sh.getRange(1, 11).setValue('Demo account');
}
function hasAgreedRate(c) { return !!(c && (c.rateSwb || c.rateLwb)); }
function agreedRate(c) { return (c && (c.rateSwb || c.rateLwb)) || 0; }   // one rate per mile for the client (older accounts may have it in the LWB column)
function parseAddrs(v) { try { const a = JSON.parse(String(v || '[]')); return Array.isArray(a) ? a.filter(x => x && x.text).slice(0, 20) : []; } catch (e) { return []; } }
function findClient(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!validEmail(e)) return null;
  const rows = clientsSheet().getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).trim().toLowerCase() === e) {
      return { row: i + 1, email: e, name: String(rows[i][1]), company: String(rows[i][2] || ''), phone: String(rows[i][3] || ''),
        active: String(rows[i][4]) !== 'No', addresses: parseAddrs(rows[i][6]),
        rateSwb: rateNum(rows[i][7]), rateLwb: rateNum(rows[i][8]), minPrice: rateNum(rows[i][9]), demo: String(rows[i][10]) === 'Yes' };
    }
  }
  return null;
}
function setClientPassword(email, password) {
  if (String(password).length < 10) throw new Error('Password must be at least 10 characters.');
  const salt = Utilities.getUuid();
  props().setProperty('cpw_' + email, salt + ':' + hashPassword(salt, String(password)));
  props().setProperty('cver_' + email, String(Number(props().getProperty('cver_' + email) || '1') + 1));
}
function verifyClientPassword(email, password) {
  const stored = props().getProperty('cpw_' + email);
  if (!stored || !String(password || '')) return false;
  const salt = stored.split(':')[0];
  return hashPassword(salt, String(password)) === stored.slice(salt.length + 1);
}
function makeClientToken(email) {
  const exp = Date.now() + SESSION_DAYS * 86400000, ver = props().getProperty('cver_' + email) || '1';
  const body = 'c|' + email + '|' + exp + '|' + ver;
  return body + '|' + sign(body);
}
function checkClientToken(key) {
  const p = String(key || '').split('|');
  if (p.length !== 5 || p[0] !== 'c') return null;
  const email = p[1], exp = Number(p[2]), ver = p[3];
  if (!(exp > Date.now()) || ver !== (props().getProperty('cver_' + email) || '1')) return null;
  if (sign(p[0] + '|' + email + '|' + p[2] + '|' + ver) !== p[4]) return null;
  const c = findClient(email);
  return c && c.active ? c : null;
}
function recentAddresses(email) {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
  if (!sh) return [];
  const rows = sh.getDataRange().getValues(), seen = {}, out = [];
  for (let i = rows.length - 1; i >= 1 && out.length < 10; i--) {
    if (String(rows[i][4]).trim().toLowerCase() !== email) continue;
    [rows[i][8], rows[i][9]].forEach(a => { const t = String(a || '').trim(); if (t && !seen[t.toLowerCase()] && out.length < 10) { seen[t.toLowerCase()] = 1; out.push(t); } });
  }
  return out;
}
async function handleClient(d, out) {
  const send = o => out.setContent(JSON.stringify(o));
  try {
    const cache = CacheService.getScriptCache();
    if (d.action === 'client_login') {
      const email = String(d.email || '').trim().toLowerCase(), ck = 'lf_c_' + (validEmail(email) ? email : 'unknown');
      const fails = Number(cache.get(ck) || 0);
      if (fails >= 10) return send({ ok: false, message: 'Too many wrong attempts. Try again in 10 minutes.' });
      const c = findClient(email);
      if (c && c.active && verifyClientPassword(email, d.password)) { cache.remove(ck); return send({ ok: true, token: makeClientToken(email) }); }
      cache.put(ck, String(fails + 1), 600);
      return send({ ok: false, message: 'Wrong email or password.' });
    }
    if (d.action === 'client_demo_login') {   // QR code on the meeting table: opens the demo account without typing a password
      const dk = 'dl_' + Utilities.formatDate(new Date(), 'Europe/London', 'yyyyMMdd'), dn = Number(cache.get(dk) || 0);
      if (dn >= 300) return send({ ok: false, message: 'The demo is busy. Please try again later.' });
      cache.put(dk, String(dn + 1), 86400);
      const rows = clientsSheet().getDataRange().getValues();
      for (let i = 1; i < rows.length; i++) {
        if (String(rows[i][10]) === 'Yes' && String(rows[i][4]) !== 'No' && validEmail(String(rows[i][0]).trim())) {
          return send({ ok: true, token: makeClientToken(String(rows[i][0]).trim().toLowerCase()) });
        }
      }
      return send({ ok: false, message: 'The demo is not available at the moment.' });
    }
    const c = checkClientToken(d.key);
    if (!c) return send({ ok: false, message: LOGIN_AGAIN });
    if (d.action === 'client_me') return send({ ok: true, name: c.name, company: c.company, phone: c.phone, email: c.email, saved: c.addresses, recent: recentAddresses(c.email),
      agreed: hasAgreedRate(c) ? { rate: agreedRate(c), min: c.minPrice || 0 } : null, demo: !!c.demo });
    if (d.action === 'client_price') {
      if (!hasAgreedRate(c)) return send({ ok: true, instant: false });
      const pk = 'cp_' + c.email + Utilities.formatDate(new Date(), 'Europe/London', 'yyyyMMdd'), pn = Number(cache.get(pk) || 0);
      if (pn >= 300) return send({ ok: true, instant: false, reason: 'limit' });
      cache.put(pk, String(pn + 1), 86400);
      return send(await clientInstantPrice(c, cleanText(d.from, 200), cleanText(d.to, 200)));
    }
    if (d.action === 'client_address') {
      const text = cleanText(d.text, 200);
      if (!text) return send({ ok: false, message: 'Address missing.' });
      let list = c.addresses.filter(a => String(a.text).toLowerCase() !== text.toLowerCase());
      if (d.op === 'add') list.unshift({ text: text });
      list = list.slice(0, 20);
      clientsSheet().getRange(c.row, 7).setValue(JSON.stringify(list));
      return send({ ok: true, saved: list });
    }
    if (d.action === 'client_password') {
      const ck = 'lf_c_' + c.email;
      if (Number(cache.get(ck) || 0) >= 10) return send({ ok: false, message: 'Too many wrong attempts. Try again in 10 minutes.' });
      if (!verifyClientPassword(c.email, d.oldPassword)) { cache.put(ck, String(Number(cache.get(ck) || 0) + 1), 600); return send({ ok: false, message: 'Current password is wrong.' }); }
      if (String(d.newPassword || '').length < 10) return send({ ok: false, message: 'New password must be at least 10 characters.' });
      setClientPassword(c.email, d.newPassword);
      return send({ ok: true, token: makeClientToken(c.email) });
    }
    if (d.action === 'client_book') return await clientBook(d, c, send);
    return send({ ok: false });
  } catch (err) {
    logError('Client request failed: ' + err);
    return send({ ok: false, message: 'Something went wrong. Please try again.' });
  }
}
/* Price at the client's agreed rate: road miles (route without traffic, so the price stays the same all day) x rate per mile, at least the minimum.
   London jobs (ULEZ / Congestion Charge) are not priced automatically: they go through the normal quote. */
async function clientInstantPrice(c, from, to) {
  if (!hasAgreedRate(c)) return { ok: true, instant: false };
  if (!from || !to) return { ok: true, instant: false, reason: 'addresses' };
  const ck = 'cpr_' + Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, from.toLowerCase() + '|' + to.toLowerCase()).map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('').slice(0, 40);
  const cache = CacheService.getScriptCache();
  let r = null;
  try { r = JSON.parse(cache.get(ck) || 'null'); } catch (e) { r = null; }
  if (!r) {
    const ga = await geocodeUK(from), gb = await geocodeUK(to);
    if (!ga || !ga.p || !gb || !gb.p) return { ok: true, instant: false, reason: 'address', message: 'We could not find ' + (!(ga && ga.p) ? 'the collection address' : 'the delivery address') + ' on the map. Send the request and we will price it for you.' };
    if (ga.london || gb.london) return { ok: true, instant: false, reason: 'london', message: 'London jobs include ULEZ and Congestion Charge, so we price them for you. Send the request and we will reply quickly.' };
    const rt = await osrmRoute(ga.p, gb.p) || await routeMiles(ga.p, gb.p, '');
    r = { miles: Math.round(rt.miles * 10) / 10, exact: !!rt.exact };
    cache.put(ck, JSON.stringify(r), 21600);
  }
  const mi = Math.max(1, Math.round(r.miles)), rate = agreedRate(c);
  const price = Math.max(c.minPrice || 0, Math.round(mi * rate));
  return { ok: true, instant: true, miles: mi, approx: !r.exact, price: price, text: priceText(price), rate: rate, min: (c.minPrice || 0) > Math.round(mi * rate) };
}
async function clientBook(d, c, send) {
  const from = cleanText(d.from, 200), to = cleanText(d.to, 200), when = cleanText(d.when, 80), van = cleanText(d.van, 60), load = cleanText(d.load, 300);
  if (!from || !to || !load) return send({ ok: false, message: 'Please fill in where from, where to, and what we are carrying.' });
  if (c.demo) return await clientBookDemo(d, c, send, from, to, when, van, load);
  if (d.instant) return await clientBookInstant(d, c, send, from, to, when, van, load);
  const cache = CacheService.getScriptCache(), dk = 'cb_' + c.email + Utilities.formatDate(new Date(), 'Europe/London', 'yyyyMMdd');
  const n = Number(cache.get(dk) || 0);
  if (n >= 30) return send({ ok: false, message: 'Too many requests today. Please call or email us.' });
  const ref = newRef(), phone = c.phone;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    cache.put(dk, String(n + 1), 86400);
    const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
    const crow = [safeCell(ref), 'Requested', new Date(), '', safeCell(c.email), '', '', '', safeCell(from), safeCell(to), '',
      safeCell(c.name + (c.company ? ' (' + c.company + ')' : '')), safeCell(phone), safeCell(when), safeCell(van), safeCell(load), '', ''];
    while (crow.length < 27) crow.push('');
    crow.push(c.company ? 'Business' : 'Private', safeCell(c.company || ''));
    ensureDetailHeaders(sh);
    sh.appendRow(crow);
  } finally { lock.releaseLock(); }
  try { MailApp.sendEmail({ to: OWNER_EMAIL, subject: 'New request from regular client ' + c.name + ' (' + ref + ')', replyTo: c.email, name: COMPANY + ' website',
    body: 'Reference: ' + ref + '\nClient: ' + c.name + (c.company ? ' (' + c.company + ')' : '') + '\nEmail: ' + c.email + '\nPhone: ' + (phone || '-') +
      '\n\nCollect from: ' + from + '\nDeliver to: ' + to + '\nCollection: ' + when + '\nVehicle: ' + van + '\nLoad: ' + load + '\n\nIt is in your admin panel under Requests.' }); } catch (e) { logError('Owner email failed for ' + ref + ': ' + e); }
  try { sendQuoteAck(ref, c.name, c.email, from, to, when, load); } catch (e) { logError('Client confirmation email failed for ' + ref + ': ' + e); }
  notifyPhones('\uD83C\uDD95 Regular client request ' + ref + '\n' + c.name + (c.company ? ' (' + c.company + ')' : '') + '\n' + from + ' \u2192 ' + to + '\n' + (when ? when + '\n' : '') + load + '\nOpen the admin panel to send the quote.');
  return send({ ok: true, ref: ref });
}
/* Demo account (for showing the client panel to a potential customer): the booking looks real in the panel,
   but nothing is saved. The demo account's email gets the usual confirmation marked [DEMO],
   and the office phones get a clearly marked DEMO notification. */
async function clientBookDemo(d, c, send, from, to, when, van, load) {
  const ref = 'DEMO-' + newRef().slice(4);
  let price = '';
  if (d.instant) {
    const q = await clientInstantPrice(c, from, to);
    if (!q.instant) return send({ ok: false, message: q.message || 'We cannot price this trip automatically. Send it as a request and we will price it for you.' });
    price = q.text;
  }
  notifyPhones('\uD83E\uDDEA DEMO ' + (price ? 'booking at ' + price : 'request') + ' (test account, nothing booked)\n' + c.name + (c.company ? ' (' + c.company + ')' : '') + '\n' + from + ' \u2192 ' + to + '\n' + load);
  try {   // the same confirmation email a real client gets, marked DEMO, to the email of the demo account
    const first = c.name.split(' ')[0] || 'there';
    const msg = price
      ? 'Thank you, your booking ' + ref + ' is in at your agreed price of ' + price + '. We will confirm your collection time shortly.'
      : 'Thank you, we have your request ' + ref + '. We will email you a price shortly. Nothing is booked until you accept it.';
    sendCustomerMail({ to: c.email, subject: '[DEMO] ' + (price ? 'Booked at ' + price : 'We received your request') + ' (' + ref + ')',
      htmlBody: '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0E1726;max-width:560px"><p style="color:#6B7684;font-size:13px">DEMO: this is how the email looks for a real booking. Nothing was booked.</p><p>Hello ' + esc(first) + ',</p><p>' + esc(msg) + '</p><p>Collect from: ' + esc(from) + '<br>Deliver to: ' + esc(to) + '<br>Collection: ' + esc(when || 'as soon as possible') + '<br>Load: ' + esc(load) + '</p><p>Kind regards,<br>' + esc(COMPANY) + '</p></div>',
      body: 'DEMO: nothing was booked.\n\n' + msg, replyTo: OWNER_EMAIL, name: COMPANY });
  } catch (e) { logError('Demo email failed: ' + e); }
  return send({ ok: true, ref: ref, booked: !!price, price: price, demo: true });
}
async function clientBookInstant(d, c, send, from, to, when, van, load) {
  const q = await clientInstantPrice(c, from, to);
  if (!q.instant) return send({ ok: false, message: q.message || 'We cannot price this trip automatically. Send it as a request and we will price it for you.' });
  const price = q.text;
  if (cleanText(d.expect, 40) !== price) return send({ ok: false, priceChanged: true, price: price, message: 'The price for this trip is ' + price + '. Please check and book again.' });
  const cache = CacheService.getScriptCache(), dk = 'cb_' + c.email + Utilities.formatDate(new Date(), 'Europe/London', 'yyyyMMdd');
  const n = Number(cache.get(dk) || 0);
  if (n >= 30) return send({ ok: false, message: 'Too many requests today. Please call or email us.' });
  const ref = newRef(), now = new Date(), vanText = van || 'Not sure, you choose';
  const how = q.miles + ' miles x ' + priceText(q.rate) + ' per mile' + (q.min ? ' (minimum ' + priceText(c.minPrice) + ')' : '');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    cache.put(dk, String(n + 1), 86400);
    const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
    const crow = [safeCell(ref), 'Requested', now, '', safeCell(c.email), '', '', '', safeCell(from), safeCell(to), '',
      safeCell(c.name + (c.company ? ' (' + c.company + ')' : '')), safeCell(c.phone), safeCell(when), vanText, safeCell(load), q.miles, '', price,
      now, Utilities.getUuid().replace(/-/g, ''), price, 'Accepted', now, safeCell('Booked online at the agreed rate: ' + how)];
    while (crow.length < 27) crow.push('');
    crow.push(c.company ? 'Business' : 'Private', safeCell(c.company || ''));
    ensureDetailHeaders(sh);
    sh.appendRow(crow);
  } finally { lock.releaseLock(); }
  const line = c.name + (c.company ? ' (' + c.company + ')' : '');
  try { MailApp.sendEmail({ to: OWNER_EMAIL, subject: 'BOOKED at agreed rate: ' + ref + ' ' + price + ' (' + line + ')', replyTo: c.email, name: COMPANY + ' website',
    body: 'Reference: ' + ref + '\nClient: ' + line + '\nEmail: ' + c.email + '\nPhone: ' + (c.phone || '-') + '\n\nPrice: ' + price + ' (' + how + ')\nCollect from: ' + from + '\nDeliver to: ' + to +
      '\nCollection: ' + when + '\nLoad: ' + load + '\n\nThe price is accepted. Open the admin panel and tap "Confirm booking and email customer".' }); } catch (e) { logError('Owner email failed for ' + ref + ': ' + e); }
  try {
    const first = c.name.split(' ')[0] || 'there';
    const msg = 'Thank you, your booking ' + ref + ' is in at your agreed price of ' + price + ' (' + how + '). We will confirm your collection time shortly.';
    sendCustomerMail({ to: c.email, subject: 'Booked at ' + price + ' (' + ref + ')',
      htmlBody: '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0E1726;max-width:560px"><p>Hello ' + esc(first) + ',</p><p>' + esc(msg) + '</p><p>Collect from: ' + esc(from) + '<br>Deliver to: ' + esc(to) + '<br>Collection: ' + esc(when || 'as soon as possible') + '</p><p>Kind regards,<br>' + esc(COMPANY) + '</p></div>',
      body: msg, replyTo: OWNER_EMAIL, name: COMPANY });
  } catch (e) { logError('Client booking email failed for ' + ref + ': ' + e); }
  notifyPhones('\u26A1 BOOKED at agreed rate ' + ref + ' \u00b7 ' + price + '\n' + line + '\n' + from + ' \u2192 ' + to + '\n' + (when ? when + '\n' : '') + load + '\nOpen the admin panel and confirm the collection time.');
  return send({ ok: true, ref: ref, booked: true, price: price });
}
function allClients() {
  return clientsSheet().getDataRange().getValues().slice(1).filter(r => r[0]).map(r => ({
    email: String(r[0]), name: String(r[1]), company: String(r[2] || ''), phone: String(r[3] || ''), active: String(r[4]) !== 'No',
    rateSwb: rateNum(r[7]), rateLwb: rateNum(r[8]), rate: rateNum(r[7]) || rateNum(r[8]), minPrice: rateNum(r[9]), demo: String(r[10]) === 'Yes' }));
}
function saveClientByAdmin(d) {
  const email = cleanText(d.email, 120).toLowerCase(), name = cleanText(d.name, 100), company = cleanText(d.company, 100), phone = ukPhone(d.phone);
  if (!validEmail(email) || !name || phone === null) return { ok: false, message: 'Please give a valid email, a name and a UK phone number (or leave the phone empty).' };
  const pw = String(d.password || ''), active = d.active === false ? 'No' : 'Yes';
  const sh = clientsSheet(), ex = findClient(email);
  if (!ex && pw.length < 10) return { ok: false, message: 'New client: set a temporary password of at least 10 characters.' };
  if (pw && pw.length < 10) return { ok: false, message: 'The password must be at least 10 characters.' };
  if (d.rate !== undefined) { d.rateSwb = d.rate; d.rateLwb = ''; }   // one agreed rate per mile (stored in column H)
  const rv = k => String(d[k] == null ? '' : d[k]).trim();
  const rates = ['rateSwb', 'rateLwb', 'minPrice'].map(k => rv(k) === '' ? '' : rateNum(rv(k)));
  if ((rv('rateSwb') && !(rates[0] > 0 && rates[0] <= 20)) || (rv('rateLwb') && !(rates[1] > 0 && rates[1] <= 20))) return { ok: false, message: 'The rate per mile must be a number between 0.01 and 20, e.g. 1.60.' };
  if (rv('minPrice') && !(rates[2] > 0 && rates[2] <= 2000)) return { ok: false, message: 'The minimum price must be a number, e.g. 45.' };
  if (rv('minPrice') && !rates[0] && !rates[1]) return { ok: false, message: 'Add a rate per mile, or leave the minimum empty.' };
  ensureClientRateHeaders(sh);
  if (ex) sh.getRange(ex.row, 2, 1, 4).setValues([[safeCell(name), safeCell(company), safeCell(phone), active]]);
  else sh.appendRow([email, safeCell(name), safeCell(company), safeCell(phone), active, new Date(), '[]']);
  const crow = ex ? ex.row : sh.getLastRow();
  if (d.rateSwb !== undefined || d.rateLwb !== undefined || d.minPrice !== undefined) sh.getRange(crow, 8, 1, 3).setValues([rates]);
  if (d.demo !== undefined) sh.getRange(crow, 11).setValue(d.demo ? 'Yes' : '');
  if (pw) setClientPassword(email, pw);
  return { ok: true, created: !ex };
}

function deleteClientByAdmin(d) {
  const c = findClient(cleanText(d.email, 120));
  if (!c) return { ok: false, message: 'Client not found.' };
  clientsSheet().deleteRow(c.row);
  props().deleteProperty('cpw_' + c.email);
  props().deleteProperty('cver_' + c.email);
  return { ok: true };
}



/* ===================== office tools: notes, payment reminders, review requests, monthly invoices, push =====================
   Column AW = review request sent (date), column AX = last payment reminder (date).
   Sheet "Notes": one note per customer (key = email, or phone digits when there is no email).
   Sheet "Invoices": every monthly invoice (number, date, month, customer, email, references, total, sent to). */
const REVIEW_ASK_COL = 49;   // column AW
const PAY_REMIND_COL = 50;   // column AX
const NOTES_SHEET = 'Notes';
const INVOICES_SHEET = 'Invoices';
const REVIEW_PAGE = SITE_URL + '/#rvform';

function notesSheet() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(NOTES_SHEET);
  if (!sh) { sh = ss.insertSheet(NOTES_SHEET); sh.appendRow(['Customer', 'Note', 'Updated', 'By']); }
  return sh;
}
function invoicesSheet() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(INVOICES_SHEET);
  if (!sh) { sh = ss.insertSheet(INVOICES_SHEET); sh.appendRow(['Number', 'Created', 'Month', 'Customer', 'Email', 'References', 'Total', 'Sent to', 'Status', 'Status changed']); }
  if (!sh.getRange(1, 9).getValue()) sh.getRange(1, 9, 1, 2).setValues([['Status', 'Status changed']]);
  return sh;
}
/* the same customer key in the server and in the admin panel: email (lower case), or the phone digits */
function custKey(email, phone) {
  const e = String(email || '').trim().toLowerCase();
  if (validEmail(e)) return e;
  const p = String(phone || '').replace(/\D/g, '');
  return p ? 'tel:' + p.replace(/^44/, '0') : '';
}
function allNotes() {
  const out = {};
  notesSheet().getDataRange().getValues().slice(1).forEach(r => { if (r[0]) out[String(r[0])] = { note: String(r[1] || ''), updated: isoOf(r[2]), by: String(r[3] || '') }; });
  return out;
}
function saveNote(key, note, by) {
  key = cleanText(key, 130).toLowerCase();
  if (!key) return { ok: false, message: 'No customer.' };
  note = String(note || '').slice(0, 2000);
  const sh = notesSheet(), rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) if (String(rows[i][0]) === key) {
    if (!note.trim()) { sh.deleteRow(i + 1); return { ok: true }; }
    sh.getRange(i + 1, 2, 1, 3).setValues([[safeCell(note), new Date(), by]]);
    return { ok: true };
  }
  if (note.trim()) sh.appendRow([key, safeCell(note), new Date(), by]);
  return { ok: true };
}
function officeSettings() {
  const p = props();
  const b = bankDetails();
  const R = priceRates();
  let tpl = null; try { tpl = JSON.parse(p.getProperty('outreach_tpl') || 'null'); } catch (e) {}
  let tplLaw = null; try { tplLaw = JSON.parse(p.getProperty('outreach_tpl_law') || 'null'); } catch (e) {}
  let goals = {}; try { goals = JSON.parse(p.getProperty('goals') || '{}') || {}; } catch (e) {}
  return { goals: goals, stripe: !!stripeKey(), priceOnWeb: p.getProperty('price_on_web') !== 'off', outreachTpl: tpl, outreachTplLaw: tplLaw, rateBusiness: R.business, ratePrivate: R.private, minCharge: R.min, minPrivate: R.minPrivate, minBusiness: R.minBusiness, rateMile: R.business, rateLondon: R.london, googleReview: p.getProperty('google_review_url') || '', autoReview: p.getProperty('auto_review') === 'on', bank: p.getProperty('invoice_bank') || '',
    bankName: b.name, sortCode: b.sort, accNo: b.acc, bankNote: b.note };
}
/* bank details for invoices and reminders: {name, sort, acc, note} (empty strings when not set) */
function bankDetails() {
  try { const j = JSON.parse(props().getProperty('invoice_bank_json') || 'null'); if (j && j.name) return { name: String(j.name), sort: String(j.sort), acc: String(j.acc), note: String(j.note || '') }; } catch (e) {}
  return { name: '', sort: '', acc: '', note: '' };
}
function saveOfficeSettings(d) {
  const p = props();
  if (d.aiDailyLimit !== undefined) { const n = Math.round(Number(d.aiDailyLimit)); if (!(n >= 1 && n <= 200)) return { ok: false, message: 'Limit zadań: od 1 do 200 dziennie.' }; p.setProperty('ai_daily_limit', String(n)); }
  if (d.googleReview !== undefined) {
    const u = String(d.googleReview || '').trim();
    if (u && !/^https:\/\/[^\s<>"']{4,300}$/.test(u)) return { ok: false, message: 'The Google review link must start with https://' };
    if (u) p.setProperty('google_review_url', u); else p.deleteProperty('google_review_url');
  }
  if (d.autoReview !== undefined) p.setProperty('auto_review', d.autoReview ? 'on' : 'off');
  if (d.priceOnWeb !== undefined) p.setProperty('price_on_web', d.priceOnWeb ? 'on' : 'off');
  if (d.goal) {   // monthly goal shown in the corner of the admin panel: {month 'yyyy-MM', money, jobs}
    const g = d.goal, month = String(g.month || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { ok: false, message: 'Choose the month.' };
    const money = Math.round(rateNum(g.money) || 0), jobsN = Math.round(Number(String(g.jobs || '').replace(/[^\d.]/g, '')) || 0);
    if (!(money >= 0 && money <= 1000000) || !(jobsN >= 0 && jobsN <= 10000)) return { ok: false, message: 'Enter the goal as numbers, e.g. 5000 and 30.' };
    let goals = {}; try { goals = JSON.parse(p.getProperty('goals') || '{}') || {}; } catch (e) {}
    if (!money && !jobsN) delete goals[month]; else goals[month] = { money: money, jobs: jobsN };
    Object.keys(goals).sort().slice(0, -24).forEach(k => delete goals[k]);   // keep two years
    p.setProperty('goals', JSON.stringify(goals));
  }
  if (d.outreachTplLaw !== undefined) {   // second Outreach template: solicitors and accountants
    const t = d.outreachTplLaw || {};
    if (t.subject || t.body) p.setProperty('outreach_tpl_law', JSON.stringify({ subject: cleanText(t.subject, 150), body: String(t.body || '').replace(/\r/g, '').slice(0, 5000) }));
    else p.deleteProperty('outreach_tpl_law');
  }
  if (d.outreachTpl !== undefined) {
    const t = d.outreachTpl || {};
    if (t.subject || t.body) p.setProperty('outreach_tpl', JSON.stringify({ subject: cleanText(t.subject, 150), body: String(t.body || '').replace(/\r/g, '').slice(0, 5000) }));
    else p.deleteProperty('outreach_tpl');
  }
  if (d.minPrivate !== undefined || d.minBusiness !== undefined) {   // minimum charge for each type of customer (empty = none)
    const mv = v => String(v == null ? '' : v).trim() === '' ? 0 : rateNum(v), a = mv(d.minPrivate), b2 = mv(d.minBusiness);
    const bad = v => String(v == null ? '' : v).trim() !== '' && !(rateNum(v) > 0 && rateNum(v) <= 1000) && !/^\s*£?\s*0*(\.0+)?\s*$/.test(String(v));
    if (bad(d.minPrivate) || bad(d.minBusiness)) return { ok: false, message: 'The minimum charge must be a number, e.g. 45 (or leave it empty for none).' };
    if (d.minPrivate !== undefined) p.setProperty('min_private', String(a));
    if (d.minBusiness !== undefined) p.setProperty('min_business', String(b2));
  }
  if (d.rateBusiness !== undefined || d.ratePrivate !== undefined || d.rateLondon !== undefined || d.minCharge !== undefined || d.rateMile !== undefined) {
    const R = priceRates(), num = (v, def) => v === undefined ? def : rateNum(v);
    const b = num(d.rateBusiness !== undefined ? d.rateBusiness : d.rateMile, R.business), pr = num(d.ratePrivate, R.private), l = num(d.rateLondon, R.london);
    const mc = d.minCharge === undefined ? R.min : (String(d.minCharge).trim() === '' ? 0 : rateNum(d.minCharge));
    if (![b, pr, l].every(x => x >= 0.2 && x <= 20)) return { ok: false, message: 'Enter the rates per mile, e.g. 2.00, 1.84 and 2.40.' };
    if (!(mc >= 0 && mc <= 1000) || (d.minCharge !== undefined && !mc && !/^\s*£?\s*0*(\.0+)?\s*$/.test(String(d.minCharge)))) return { ok: false, message: 'The minimum charge must be a number, e.g. 45 (or leave it empty for none).' };
    p.setProperty('rate_business', String(b)); p.setProperty('rate_private', String(pr)); p.setProperty('rate_london', String(l)); p.setProperty('min_charge', String(mc));
    if (d.minCharge !== undefined) { p.setProperty('min_private', String(mc)); p.setProperty('min_business', String(mc)); }   // one minimum for both
    try { logUpload('-', 'Prices changed: private ' + priceText(pr) + ', business ' + priceText(b) + ', London ' + priceText(l) + ' per mile, minimum ' + (mc ? priceText(mc) : 'none'), 'admin', 0); } catch (e) {}
  }
  if (d.bank !== undefined) { const b = String(d.bank || '').trim().slice(0, 300); if (b) p.setProperty('invoice_bank', b); else p.deleteProperty('invoice_bank'); }
  if (d.bankName !== undefined || d.sortCode !== undefined || d.accNo !== undefined) {
    const name = cleanText(d.bankName, 80), sort = String(d.sortCode || '').replace(/\D/g, ''), acc = String(d.accNo || '').replace(/\D/g, ''), note = cleanText(d.bankNote, 120);
    if (!name || sort.length !== 6 || acc.length !== 8) return { ok: false, message: 'Please give the account name, a 6-digit sort code and an 8-digit account number.' };
    const nice = sort.slice(0, 2) + '-' + sort.slice(2, 4) + '-' + sort.slice(4);
    p.setProperty('invoice_bank_json', JSON.stringify({ name: name, sort: nice, acc: acc, note: note }));
    p.setProperty('invoice_bank', 'Account name ' + name + ', sort code ' + nice + ', account number ' + acc + (note ? ', ' + note : ''));
  }
  return { ok: true, settings: officeSettings() };
}
function findJobRow(sh, ref) {
  ref = String(ref || '').trim();
  const refs = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
  for (let i = 1; i < refs.length; i++) if (String(refs[i][0]).trim() === ref) return i + 1;
  return 0;
}

/* friendly payment reminder (card link, or bank transfer for invoice customers) */
function sendPayReminderMail(ref, name, email, price, link, invoice, deliveredText) {
  const first = String(name).split(' ')[0] || 'there', bank = props().getProperty('invoice_bank') || '';
  const okLink = /^https:\/\/[^\s<>"']{4,280}$/.test(link || '') ? link : '';
  const html =
    '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0E1726;max-width:560px">' +
    '<h2 style="margin:0 0 8px">A quick reminder about payment</h2>' +
    '<p>Hello ' + esc(first) + ',</p>' +
    '<p>Thank you again for using ' + esc(COMPANY) + '. Our records show that payment for your delivery is still open. If you have already paid, thank you, and please ignore this email.</p>' +
    '<p style="font-size:20px;margin:14px 0"><b>Amount: ' + esc(price) + '</b></p>' +
    '<p><b>Reference:</b> ' + esc(ref) + (deliveredText ? '<br><b>Delivered:</b> ' + esc(deliveredText) : '') + '</p>' +
    (okLink ? '<p style="margin:22px 0"><a href="' + esc(okLink) + '" style="background:#77B72B;color:#0E1726;text-decoration:none;font-weight:bold;padding:14px 24px;border-radius:10px;display:inline-block">Pay ' + esc(price) + ' securely</a></p>' : '') +
    (!okLink && bank ? '<p><b>Bank transfer:</b> ' + esc(bank) + '<br>Please use <b>' + esc(ref) + '</b> as the payment reference.</p>' : '') +
    (!okLink && !bank ? '<p>Please reply to this email and we will send you the payment details.</p>' : '') +
    '<p>Questions? Reply to this email or call us on ' + esc(PHONE) + '.</p>' +
    '<p>Kind regards,<br>' + esc(COMPANY) + '</p></div>';
  sendCustomerMail({
    to: email, subject: 'Payment reminder (' + ref + ')', htmlBody: html,
    body: 'A quick reminder: payment of ' + price + ' for delivery ' + ref + ' is still open.' + (okLink ? ' Pay securely: ' + okLink : (bank ? ' Bank transfer: ' + bank + ', reference ' + ref : '')) + ' If you have already paid, please ignore this email. ' + COMPANY,
    replyTo: OWNER_EMAIL, name: COMPANY
  });
}

/* after delivery: ask how it went (site review form, and Google if a link is set) */
function sendReviewAskMail(ref, name, email) {
  const first = String(name).split(' ')[0] || 'there', g = props().getProperty('google_review_url') || '';
  const btn = (href, text, bg) => '<a href="' + esc(href) + '" style="background:' + bg + ';color:#0E1726;text-decoration:none;font-weight:bold;padding:13px 22px;border-radius:10px;display:inline-block;margin:0 8px 8px 0">' + text + '</a>';
  const html =
    '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0E1726;max-width:560px">' +
    '<h2 style="margin:0 0 8px">How did we do?</h2>' +
    '<p>Hello ' + esc(first) + ',</p>' +
    '<p>Thank you for choosing ' + esc(COMPANY) + ' for your delivery (' + esc(ref) + '). We are a small local team, so a few words from you really help other people find us.</p>' +
    '<p>It takes less than a minute:</p>' +
    '<p style="margin:18px 0">' + (g ? btn(g, '★ Review us on Google', '#77B72B') : '') + btn(REVIEW_PAGE, g ? 'Review on our website' : '★ Leave a quick review', g ? '#E8EDF3' : '#77B72B') + '</p>' +
    '<p>If anything was not right, please just reply to this email. We would like to hear about it and put it right.</p>' +
    '<p>Thank you,<br>Pawel and Patryk<br>' + esc(COMPANY) + '</p></div>';
  sendCustomerMail({
    to: email, subject: 'How did we do? (' + ref + ')', htmlBody: html,
    body: 'Thank you for choosing ' + COMPANY + ' (' + ref + '). Could you leave us a quick review? ' + (g ? g + ' or ' : '') + REVIEW_PAGE + ' . If anything was not right, just reply to this email.',
    replyTo: OWNER_EMAIL, name: COMPANY
  });
}

/* runs every hour on the server: review requests a few hours after delivery (only when switched on in the admin panel) */
function autoReviewRequests() {
  const out = { sent: 0 };
  if (props().getProperty('auto_review') !== 'on') return out;
  const hour = Number(Utilities.formatDate(new Date(), 'Europe/London', 'HH'));
  if (hour < 9 || hour > 19) return out;   // no emails at night
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
  if (!sh || sh.getLastRow() < 2) return out;
  const rows = sh.getDataRange().getValues(), now = Date.now();
  for (let i = 1; i < rows.length && out.sent < 20; i++) {
    const r = rows[i];
    if (String(r[1]).trim() !== 'Delivered' || r[REVIEW_ASK_COL - 1] || !validEmail(String(r[4]).trim())) continue;
    const at = dateOf(r[DONE_D_COL - 1]) || dateOf(r[2]);
    if (!at) continue;
    const age = now - at.getTime();
    if (age < 3 * 3600000 || age > 72 * 3600000) continue;
    sendReviewAskMail(String(r[0]).trim(), cleanText(r[11], 100), String(r[4]).trim());
    sh.getRange(i + 1, REVIEW_ASK_COL).setValue(new Date());
    out.sent++;
  }
  if (out.sent) { try { logUpload('-', 'Review requests sent automatically: ' + out.sent, 'automatic', 0); } catch (e) {} }
  return out;
}

/* ---------- monthly invoice for business customers: one PDF with every delivered job of the month ---------- */
function invoiceJobs(rows, month, key) {
  const list = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (String(r[1]).trim() !== 'Delivered') continue;
    if (String(jobDay(r[13], r[2]) || '').slice(0, 7) !== month) continue;
    if (invoiceKey(r) !== key) continue;
    list.push(r);
  }
  return list;
}
function invoiceKey(r) {
  const c = String(r[28] || '').trim().toLowerCase();
  if (c) return 'co:' + c;
  return custKey(r[29] || r[4], r[12]);
}
function priceNum(v) { const m = String(v || '').replace(/,/g, '').match(/\d+(\.\d+)?/); return m ? parseFloat(m[0]) : 0; }
function monthLabel(month) { const p = String(month).split('-'); return ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][Number(p[1]) - 1] + ' ' + p[0]; }

/* pages = [ [pdf operators...], ... ]; imgs = [{name, bytes, info}] shared by all pages */
function pdfDocument(pages, imgs, W, H) {
  const parts = [], offsets = [];
  let len = 0;
  const enc = str => { const a = new Array(str.length); for (let i = 0; i < str.length; i++) a[i] = str.charCodeAt(i) & 255; return a; };
  const push = a => { parts.push(a); len += a.length; };
  const n = pages.length, firstPage = 5, firstContent = firstPage + n, firstImg = firstContent + n;
  const xo = '/XObject << ' + imgs.map((im, i) => '/' + im.name + ' ' + (firstImg + i) + ' 0 R').join(' ') + ' >>';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + pages.map((p, i) => (firstPage + i) + ' 0 R').join(' ') + '] /Count ' + n + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
  ];
  pages.forEach((p, i) => objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Contents ' + (firstContent + i) + ' 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> ' + xo + ' >> >>'));
  pages.forEach(p => { const c = p.join('\n'); objs.push({ dict: '<< /Length ' + c.length + ' >>', data: enc(c) }); });
  imgs.forEach(im => objs.push({ dict: '<< /Type /XObject /Subtype /Image /Width ' + im.info.w + ' /Height ' + im.info.h + ' /ColorSpace /' +
    (im.info.comps === 1 ? 'DeviceGray' : im.info.comps === 4 ? 'DeviceCMYK' : 'DeviceRGB') + ' /BitsPerComponent 8 /Filter /DCTDecode /Length ' + im.bytes.length + ' >>', data: im.bytes }));
  push(enc('%PDF-1.4\n%âãÏÓ\n'));
  objs.forEach((ob, i) => {
    offsets.push(len);
    if (typeof ob === 'string') push(enc((i + 1) + ' 0 obj\n' + ob + '\nendobj\n'));
    else { push(enc((i + 1) + ' 0 obj\n' + ob.dict + '\nstream\n')); push(ob.data); push(enc('\nendstream\nendobj\n')); }
  });
  const xref = len;
  let x = 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n';
  offsets.forEach(off => { x += ('0000000000' + off).slice(-10) + ' 00000 n \n'; });
  x += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  push(enc(x));
  const out = new Array(len);
  let k = 0;
  parts.forEach(a => { for (let i = 0; i < a.length; i++) out[k++] = a[i] > 127 ? a[i] - 256 : a[i]; });
  return out;
}

/* o = {number, date, due, month, customer, company, address, email, lines: [{date, ref, route, price}], total, bank} */
function buildInvoicePdf(o) {
  const W = 595, H = 842, M = 40;
  const INK = '0.055 0.090 0.149', GREY = '0.40 0.45 0.52', WHITE = '1 1 1', GREEN = '0.467 0.718 0.169', NAVY = '0.016 0.047 0.094';
  const imgs = [], b = pdfBytesOf(Utilities.base64Decode(POD_LOGO_JPG)), li = jpegInfo(b);
  if (li && !o.noLogo) imgs.push({ name: 'Im1', bytes: b, info: li });
  const pages = [];
  let ops = null, y = 0;
  const T = (x, yy, size, bold, color, str) => ops.push('BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + color + ' rg ' + x.toFixed(1) + ' ' + (H - yy).toFixed(1) + ' Td (' + pdfStr(str) + ') Tj ET');
  const TR = (xr, yy, size, bold, color, str) => T(xr - pdfAscii(str).length * size * (bold ? 0.56 : 0.5), yy, size, bold, color, str);
  const R = (x, yy, w, h, color) => ops.push(color + ' rg ' + x.toFixed(1) + ' ' + (H - yy - h).toFixed(1) + ' ' + w.toFixed(1) + ' ' + h.toFixed(1) + ' re f');
  const footer = () => {
    R(0, H - 44, W, 44, '0.96 0.97 0.95');
    const fl = o.footer || [COMPANY_LEGAL, OWNER_EMAIL + ' - ' + PHONE + ' - prjlogistics.co.uk'];
    T(M, H - 26, 7.5, false, GREY, fl[0] || ''); T(M, H - 14, 7.5, false, GREY, fl[1] || '');
  };
  const newPage = first => {
    ops = []; pages.push(ops);
    const HB = first ? (o.tight ? 64 : 92) : 50;
    R(0, 0, W, HB, NAVY); R(0, HB, W, 4, GREEN);
    if (imgs.length) { const hh = first ? 68 : 34; ops.push('q ' + (hh * li.w / li.h).toFixed(1) + ' 0 0 ' + hh + ' 26 ' + (H - (first ? 12 : 8) - hh).toFixed(1) + ' cm /Im1 Do Q'); }
    else if (o.headName) { T(M, first ? (o.tight ? 38 : 52) : 32, first ? (o.tight ? 17 : 20) : 13, true, WHITE, o.headName); if (first && o.headSub) T(M, o.tight ? 53 : 70, 10, false, '0.79 0.83 0.88', o.headSub); }
    T(W - M - 150, first ? (o.tight ? 34 : 44) : 30, first ? (o.tight ? 19 : 22) : 14, true, WHITE, 'INVOICE');
    if (first) T(W - M - 150, o.tight ? 52 : 66, 11, false, '0.79 0.83 0.88', o.number);
    footer();
    y = first ? (o.tight ? 92 : 126) : 82;
  };
  newPage(true);
  // who and when
  let ty = y;
  if (o.from && o.from.length) {   // invoices from the Diary: the driver's own details
    T(M, ty, 8, true, GREY, 'FROM'); ty += o.tight ? 13 : 16;
    if (o.tight) {   // name, then the address on one line, then contact details on one line
      const fa = o.from.slice(1);
      [[o.from[0], 10.5, true]].concat(pdfWrap(fa.join(', '), 270, 9, false).slice(0, 4).map(l => [l, 9, false])).forEach(v => { T(M, ty, v[1], v[2], INK, v[0]); ty += 11.5; });
      ty += 8;
    } else {
    o.from.forEach((v, k) => pdfWrap(v, 250, k ? 10 : 11, !k).forEach(l => { T(M, ty, k ? 10 : 11, !k, INK, l); ty += 13; }));
    ty += 12;
    }
  }
  T(M, ty, 8, true, GREY, 'BILL TO');
  const to = [o.company, o.customer, o.address, o.email].filter(v => String(v || '').trim());
  ty += o.tight ? 13 : 16;
  if (o.tight) to.forEach((v, k) => pdfWrap(v, 270, k ? 9 : 10.5, !k).forEach(l => { T(M, ty, k ? 9 : 10.5, !k, INK, l); ty += 11.5; }));
  else to.forEach(v => pdfWrap(v, 250, 11, false).forEach(l => { T(M, ty, 11, false, INK, l); ty += 14; }));
  const meta = [['Invoice number', o.number], ['Invoice date', o.date], ['Payment due', o.due], o.single ? ['Delivery date', o.lines[0].date || '-'] : ['Period', o.period || monthLabel(o.month)]];
  if (o.weekEnding) meta.splice(1, 0, ['Week ending', o.weekEnding]);
  if (o.terms) meta.splice(meta.length - 1, 0, ['Payment terms', o.terms]);
  const MS = o.tight ? 15 : 18;
  meta.forEach((m, i) => { T(330, y + i * MS, 8, true, GREY, m[0].toUpperCase()); TR(W - M, y + i * MS, 10, false, INK, m[1]); });
  y = Math.max(ty, y + meta.length * MS) + (o.tight ? 12 : 18);
  // table
  const head = () => { R(M, y - 12, W - 2 * M, 20, NAVY); T(M + 8, y + 2, 9, true, WHITE, 'Date'); if (o.noRef) T(M + 90, y + 2, 9, true, WHITE, 'Job / route'); else { T(M + 78, y + 2, 9, true, WHITE, 'Reference'); T(M + 190, y + 2, 9, true, WHITE, 'Route'); } TR(W - M - 8, y + 2, 9, true, WHITE, 'Amount'); y += 24; };
  head();
  o.lines.forEach((ln, i) => {
    const FS = o.compact ? 8 : 9, LH = o.compact ? 9.4 : 12, PAD = o.compact ? 4 : 8;
    const route = o.noRef ? [].concat(...String(ln.route).split('\n').map((x, j) => pdfWrap(x, o.compact ? 345 : 330, j ? FS - (o.compact ? 0.5 : 0) : FS, false))).slice(0, 14) : pdfWrap(ln.route, 230, 9, false).slice(0, 3);
    const h = Math.max(1, route.length) * LH + PAD;
    if (y + h > H - (o.compact ? (i === o.lines.length - 1 ? 175 : 70) : 150)) { newPage(false); head(); }
    if (i % 2) R(M, y - LH + 1, W - 2 * M, h, '0.96 0.97 0.95');
    T(M + 8, y, FS, false, INK, ln.date); if (!o.noRef) T(M + 78, y, 9, false, INK, ln.ref);
    route.forEach((l, j) => T(M + (o.noRef ? 90 : 190), y + j * LH, j && o.noRef ? FS - (o.compact ? 0.5 : 0) : FS, false, j && o.noRef ? GREY : INK, l));
    TR(W - M - 8, y, 9, false, INK, ln.price);
    y += h;
  });
  if (y > H - (o.compact ? 175 : 190)) newPage(false);
  y += o.tight ? 2 : 6; R(M, y - 8, W - 2 * M, 0.8, '0.86 0.89 0.84'); y += 14;
  if (o.vat) { T(330, y, 10, false, INK, 'Subtotal (net)'); TR(W - M - 8, y, 10, false, INK, o.vat.net); y += 16;
    T(330, y, 10, false, INK, 'VAT @ ' + o.vat.rate + '%'); TR(W - M - 8, y, 10, false, INK, o.vat.vat); y += 18; }
  T(330, y, 11, true, INK, o.vat ? 'Total due (incl. VAT)' : 'Total due'); TR(W - M - 8, y, 13, true, INK, o.total); y += 18;
  const vn = o.vat ? (o.vat.no ? 'VAT registration number: ' + o.vat.no : '') : (o.vatNote != null ? o.vatNote : 'Not VAT registered - no VAT charged.');
  if (vn) T(330, y, 8.5, false, GREY, vn); y += o.tight ? 22 : 28;
  // payment box: bank details printed clearly, with the invoice number as the reference
  const bd = o.bankDetails || {}, rowsB = bd.name ? [['Account name', bd.name], ['Sort code', bd.sort], ['Account number', bd.acc], ['Payment reference', o.number]] : (o.bank ? [['Bank transfer', o.bank], ['Payment reference', o.number]] : []);
  const boxH0 = (o.tight || o.compact) && rowsB.length === 4 ? 74 : 30 + Math.max(1, rowsB.length) * 16 + 18;
  if (y + boxH0 + 10 > H - 48) newPage(false);
  const boxH = (o.tight || o.compact) && rowsB.length === 4 ? 30 + 30 + 14 : 30 + Math.max(1, rowsB.length) * 16 + 18;
  R(M, y - 12, W - 2 * M, boxH, '0.95 0.97 0.92'); R(M, y - 12, 4, boxH, GREEN);
  T(M + 14, y + 2, 9, true, INK, 'PAY BY BANK TRANSFER');
  let by = y + 20;
  if (rowsB.length && (o.tight || o.compact)) {   // two columns: name and reference on the left, sort code and account number on the right
    [[rowsB[0], rowsB[3]], [rowsB[1], rowsB[2]]].forEach((col, c) => col.forEach((rw, i) => { if (!rw) return; T(M + 14 + c * 250, by + i * 15, 8.5, false, GREY, rw[0]); T(M + 14 + c * 250 + 92, by + i * 15, 10, true, INK, pdfWrap(rw[1], 150, 10, true)[0] || ''); }));
    by += 30;
  } else if (rowsB.length) rowsB.forEach(rw => { T(M + 14, by, 9, false, GREY, rw[0]); pdfWrap(rw[1], 330, 10.5, true).slice(0, 2).forEach((l, i) => T(M + 150, by + i * 13, 10.5, true, INK, l)); by += 16; });
  else { T(M + 14, by, 10, false, INK, 'Please contact us for payment details: ' + (o.contact || OWNER_EMAIL)); by += 16; }
  T(M + 14, by + 2, 9, false, GREY, 'Please pay by ' + o.due + (bd.note ? ' - ' + bd.note : '') + '. Questions: ' + (o.contact || OWNER_EMAIL + ' or ' + PHONE) + '.');
  y += boxH + 6;
  pdfWrap(o.thanks || 'Thank you for your business.' + (o.single ? '' : ' ' + o.lines.length + ' delivery job' + (o.lines.length === 1 ? '' : 's') + (o.period ? ', ' + o.period : ' in ' + monthLabel(o.month)) + '.'), W - 2 * M, 9, false).forEach(l => { T(M, y, 9, false, GREY, l); y += 12; });
  return pdfDocument(pages, imgs, W, H);
}

/* ---------- monthly goal (admin panel corner): what we earned and booked this month ----------
   Earned = delivered jobs with a collection date in the month. Booked = confirmed jobs of the month not delivered yet. */
function goalStats(rows, month) {
  const o = { month: month, earned: 0, delivered: 0, booked: 0, bookedJobs: 0, workDaysLeft: 0 };
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i], st = String(r[1]).trim();
    if (['Delivered', 'Booked', 'Collected'].indexOf(st) < 0) continue;
    if (String(jobDay(r[13], r[2]) || '').slice(0, 7) !== month) continue;
    const v = priceNum(r[18] || r[21]);
    if (st === 'Delivered') { o.earned += v; o.delivered++; } else { o.booked += v; o.bookedJobs++; }
  }
  const today = Utilities.formatDate(new Date(), 'Europe/London', 'yyyy-MM-dd');
  o.diaryMoney = 0; o.diaryRuns = 0;
  try {   // runs from the Diary (Tradeteam etc.) count too: done when the day has come, booked when it is still ahead
    diaryList(month).forEach(x => { const v = Number(x.amount) || 0;
      if (x.date <= today) { o.earned += v; o.delivered++; o.diaryMoney += v; o.diaryRuns++; } else { o.booked += v; o.bookedJobs++; } });
  } catch (e) {}
  o.earned = Math.round(o.earned * 100) / 100; o.booked = Math.round(o.booked * 100) / 100; o.diaryMoney = Math.round(o.diaryMoney * 100) / 100;
  if (today.slice(0, 7) === month) {   // Monday-Friday left in the month, today included
    const y = +month.slice(0, 4), m = +month.slice(5, 7), last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    for (let dd = +today.slice(8, 10); dd <= last; dd++) { const w = new Date(Date.UTC(y, m - 1, dd)).getUTCDay(); if (w && w < 6) o.workDaysLeft++; }
  }
  return o;
}

/* ---------- invoices: every job is on at most one live invoice ----------
   Sheet "Invoices": Number | Created | Month | Customer key | Email | References | Total | Sent to | Status ('' = open, 'Paid', 'Void') | Status changed
   A void invoice frees its jobs, so they can go on a new invoice. Its number is never used again. */
function invoiceRows() {
  return invoicesSheet().getDataRange().getValues().slice(1).filter(x => String(x[0] || '').trim()).map((x, i) => ({
    row: i + 2, number: String(x[0]).trim(), created: isoOf(x[1]), month: String(x[2] || ''), key: String(x[3] || ''), email: String(x[4] || ''),
    refs: String(x[5] || '').split(/,\s*/).map(v => v.trim()).filter(Boolean), total: String(x[6] || ''), sentTo: String(x[7] || ''),
    status: String(x[8] || '').trim(), changed: isoOf(x[9])
  }));
}
/* ref -> the live (not void) invoice it is on */
function invoiceMap() {
  const m = {};
  invoiceRows().forEach(v => { if (v.status === 'Void') return; v.refs.forEach(rf => { m[rf] = { number: v.number, sentTo: v.sentTo, at: v.created, jobs: v.refs.length, total: v.total, status: v.status }; }); });
  return m;
}
function invoiceBusiness(r) { return String(r[27]).trim() === 'Business' || !!String(r[28] || '').trim() || /^Invoice/.test(String(r[26])); }
function shortRoute(r) { return (areaOf(r[8]) || cleanText(r[8], 60)) + ' -> ' + (areaOf(r[9]) || cleanText(r[9], 60)); }

/* Invoices tab: business customers with their delivered jobs not on an invoice yet, plus their invoices */
function invoiceCandidates() {
  const rows = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME).getDataRange().getValues(), by = {};
  const map = invoiceMap(), invs = invoiceRows(), everInvoiced = {};
  invs.forEach(v => v.refs.forEach(rf => { everInvoiced[rf] = 1; }));
  const cust = (k, r) => by[k] = by[k] || { key: k, company: cleanText(r[28], 100), name: cleanText(r[11], 100), email: cleanText(r[29], 120) || cleanText(r[4], 120), jobs: [], invoices: [] };
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const ref = String(r[0]).trim(), st = String(r[1]).trim();
    if (!invoiceBusiness(r) && !everInvoiced[ref]) continue;
    const k = invoiceKey(r);
    if (!k) continue;
    if (st !== 'Delivered' || map[ref]) continue;
    const day = jobDay(r[13], r[2]) || '';
    cust(k, r).jobs.push({ ref: ref, day: day, route: shortRoute(r), price: priceNum(r[18] || r[21]), paid: String(r[26]).trim() === 'Paid' });
  }
  invs.forEach(v => {
    if (!v.key) return;
    if (!by[v.key]) {
      if (v.status) return;   // paid or void, and nothing new to invoice: no card needed
      const r = rows.find((x, i) => i > 0 && v.refs.indexOf(String(x[0]).trim()) >= 0);
      if (!r) return;
      cust(v.key, r);
    }
    by[v.key].invoices.push({ number: v.number, created: v.created, total: v.total, sentTo: v.sentTo, jobs: v.refs.length, refs: v.refs, status: v.status, changed: v.changed });
  });
  return Object.keys(by).map(k => {
    const c = by[k];
    c.jobs.sort((a, b) => String(a.day).localeCompare(String(b.day)));
    c.invoices.sort((a, b) => String(b.created).localeCompare(String(a.created)));
    c.invoices = c.invoices.slice(0, 8);
    c.total = Math.round(c.jobs.reduce((t, j) => t + j.price, 0) * 100) / 100;
    c.open = c.invoices.filter(v => !v.status).length;
    return c;
  }).sort((a, b) => (b.jobs.length - a.jobs.length) || (b.open - a.open) || String(a.company || a.name).localeCompare(String(b.company || b.name)));
}

/* "28 Oct - 3 Nov 2026", "28 Oct 2026", "28 Dec 2025 - 3 Jan 2026" */
function periodLabel(days) {
  const ds = days.filter(Boolean).sort();
  if (!ds.length) return '';
  const f = (x, y) => Utilities.formatDate(new Date(x + 'T12:00:00Z'), 'Europe/London', y ? 'd MMM yyyy' : 'd MMM');
  const a = ds[0], b = ds[ds.length - 1];
  if (a === b) return f(a, true);
  return f(a, a.slice(0, 4) !== b.slice(0, 4)) + ' - ' + f(b, true);
}

/* d.refs: jobs to put on a new invoice | d.ref: one job (job card) | d.number: an invoice already made (preview or send it again)
   | d.month + d.ikey: every delivered job of the month not on an invoice yet (old monthly button) */
function makeInvoice(d, by) {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME), rows = sh.getDataRange().getValues();
  const p = props(), map = invoiceMap(), invs = invoiceRows();
  let number = String(d.number || '').trim(), refs = [], single = false;
  let existing = number ? (invs.filter(v => v.number === number && v.status !== 'Void')[0] || invs.find(v => v.number === number)) : null;
  if (existing && existing.status === 'Void') return { ok: false, message: 'Invoice ' + number + ' was cancelled (void).' };
  if (existing) {
    refs = existing.refs.slice();   // the same invoice again: always the same jobs
  } else {
    number = '';
    if (Array.isArray(d.refs)) refs = d.refs.map(v => String(v || '').trim().toUpperCase()).filter(Boolean).slice(0, 200);
    else if (d.ref) {
      const rf = String(d.ref).trim().toUpperCase();
      if (map[rf]) { number = map[rf].number; existing = invs.find(v => v.number === number && v.status !== 'Void'); refs = existing.refs.slice(); }   // already on an invoice: open that one
      else refs = [rf];
    } else {
      const month = String(d.month || ''), key = cleanText(d.ikey, 140);
      if (!/^\d{4}-\d{2}$/.test(month)) return { ok: false, message: 'Choose the jobs to invoice.' };
      refs = invoiceJobs(rows, month, key).map(r => String(r[0]).trim()).filter(rf => !map[rf]);
      if (!refs.length) return { ok: false, message: 'No delivered jobs left to invoice for this customer in ' + monthLabel(month) + '.' };
    }
  }
  refs = refs.filter((v, i) => refs.indexOf(v) === i);
  if (!refs.length) return { ok: false, message: 'Choose at least one job.' };
  const isNew = !number;
  const jobs = [];
  for (let k = 0; k < refs.length; k++) {
    const r = rows.find((x, i) => i > 0 && String(x[0]).trim().toUpperCase() === refs[k]);
    if (!r) return { ok: false, message: 'Job ' + refs[k] + ' not found.' };
    if (isNew) {
      if (map[refs[k]]) return { ok: false, message: refs[k] + ' is already on invoice ' + map[refs[k]].number + '. Void that invoice first if it was wrong.' };
      const st = String(r[1]).trim();
      if (refs.length > 1 ? st !== 'Delivered' : ['Booked', 'Collected', 'Delivered'].indexOf(st) < 0) return { ok: false, message: refs.length > 1 ? refs[k] + ' is not delivered yet.' : 'Confirm the booking first.' };
      if (!priceNum(r[18] || r[21])) return { ok: false, message: refs.length > 1 ? 'Add the price to ' + refs[k] + ' first.' : 'Add the price first.' };
    }
    jobs.push(r);
  }
  const key = invoiceKey(jobs[0]);
  if (isNew && jobs.some(r => invoiceKey(r) !== key)) return { ok: false, message: 'One invoice can only have jobs of one customer.' };
  jobs.sort((a, b) => String(jobDay(a[13], a[2])).localeCompare(String(jobDay(b[13], b[2]))));
  single = jobs.length === 1;
  const days = jobs.map(r => jobDay(r[13], r[2]));
  const month = String(days.filter(Boolean)[0] || Utilities.formatDate(new Date(), 'Europe/London', 'yyyy-MM-dd')).slice(0, 7);
  const f = jobs[0];
  if (!bankDetails().name && !p.getProperty('invoice_bank') && !d.noBank) return { ok: false, needsBank: true, message: 'Add your bank details first, so the customer knows where to pay.' };
  if (isNew) { const nx = Number(p.getProperty('inv_next') || '1'); number = 'PRJ-INV-' + new Date().getFullYear() + '-' + ('000' + nx).slice(-4); if (d.send || d.save) p.setProperty('inv_next', String(nx + 1)); }
  const now = new Date(), due = new Date(now.getTime() + 7 * 86400000);
  const total = jobs.reduce((t, r) => t + priceNum(r[18] || r[21]), 0);
  const fmtD = x => Utilities.formatDate(x, 'Europe/London', 'd MMM yyyy');
  const period = periodLabel(days);
  const o = {
    number: number, date: fmtD(now), due: fmtD(due), month: month, period: period,
    customer: cleanText(f[11], 100), company: cleanText(f[28], 100), address: cleanText(f[30], 300),
    email: cleanText(f[29], 120) || cleanText(f[4], 120),
    lines: jobs.map(r => { const dy = jobDay(r[13], r[2]); return { date: dy ? fmtD(new Date(dy + 'T12:00:00')) : '', ref: String(r[0]).trim(), route: cleanText(r[8], 200) + ' -> ' + cleanText(r[9], 200), price: priceText(priceNum(r[18] || r[21])) }; }),
    total: priceText(Math.round(total * 100) / 100), bank: p.getProperty('invoice_bank') || '', bankDetails: bankDetails(), single: single
  };
  const bytes = buildInvoicePdf(o);
  const name = number + '.pdf';
  let sentTo = '';
  if (d.send) {
    const to = cleanText(d.to, 120) || o.email;
    if (!validEmail(to)) return { ok: false, message: 'This customer has no invoice email. Type the address to send it to.' };
    const first = String(o.customer || '').trim().split(/\s+/)[0] || 'there';
    const dueDay = Utilities.formatDate(due, 'Europe/London', 'EEEE d MMMM');
    const td = 'padding:5px 14px 5px 0;color:#5E6B7C;vertical-align:top;white-space:nowrap', tv = 'padding:5px 0;vertical-align:top';
    const jobLine = r => { const dy = jobDay(r[13], r[2]); return (dy ? Utilities.formatDate(new Date(dy + 'T12:00:00Z'), 'Europe/London', 'd MMM') + ' · ' : '') + shortRoute(r).replace(' -> ', ' → '); };
    const jobsHtml = single
      ? '<tr><td style="' + td + '">Delivery</td><td style="' + tv + '">' + esc(jobLine(jobs[0])) + '<br><span style="font-size:12px;color:#8A94A3">' + esc(o.lines[0].ref) + '</span></td></tr>'
      : '<tr><td style="' + td + '">Deliveries</td><td style="' + tv + '">' + jobs.map((r, k) => esc(jobLine(r)) + ' &nbsp;<b>' + esc(o.lines[k].price) + '</b><br><span style="font-size:12px;color:#8A94A3">' + esc(o.lines[k].ref) + '</span>').join('<div style="height:6px"></div>') + '</td></tr>';
    const html = '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#0E1726;max-width:560px">' +
      '<p style="margin:0 0 12px">Hi ' + esc(first) + ',</p>' +
      '<p style="margin:0 0 12px">Thank you for choosing PRJ Logistics' + (single ? ' - it was a pleasure to deliver for you.' : ' again - here is one invoice for your recent deliveries.') + ' Your invoice is attached as a PDF.</p>' +
      '<div style="background:#F4F8EE;border-left:4px solid #77B72B;border-radius:10px;padding:12px 16px;margin:16px 0">' +
      '<table style="border-collapse:collapse;font-size:15px;width:100%">' +
      '<tr><td style="' + td + '">Invoice</td><td style="' + tv + '">' + esc(number) + '</td></tr>' + jobsHtml +
      '<tr><td style="' + td + ';padding-top:10px">Amount due</td><td style="' + tv + ';padding-top:8px;font-size:22px;font-weight:bold">' + esc(o.total) + '</td></tr>' +
      '<tr><td style="' + td + '">Due by</td><td style="' + tv + '">' + esc(dueDay) + '</td></tr>' +
      '</table></div>' +
      '<p style="margin:0 0 12px">Our bank details are on the invoice. Please use <b>' + esc(number) + '</b> as the payment reference, so we can match your payment.</p>' +
      '<p style="margin:0 0 12px">Any questions, just reply to this email or call us on <a href="tel:' + PHONE.replace(/\s/g, '') + '" style="color:#5C7F1E">' + esc(PHONE) + '</a>. We look forward to helping you again.</p>' +
      '<p style="margin:0">Best wishes,<br>Patryk &amp; Pawel<br>' + esc(COMPANY) + '</p></div>';
    const what = single ? 'your delivery ' + o.lines[0].ref + (o.lines[0].date ? ' on ' + o.lines[0].date : '') : o.lines.length + ' deliveries (' + period + ')';
    sendCustomerMail({ to: to, subject: 'Your invoice ' + number + ' from ' + COMPANY, htmlBody: html,
      body: 'Hi ' + first + ',\n\nThank you for choosing PRJ Logistics. Your invoice ' + number + ' for ' + what + ' is attached.\n\nAmount due: ' + o.total + '\nDue by: ' + dueDay +
        '\n\nOur bank details are on the invoice. Please use ' + number + ' as the payment reference.\n\nAny questions, just reply to this email or call us on ' + PHONE + '.\n\nBest wishes,\nPatryk & Pawel\n' + COMPANY,
      replyTo: OWNER_EMAIL, name: COMPANY, attachments: [Utilities.newBlob(bytes, 'application/pdf', name)] });
    sentTo = to;
  }
  if (d.send || d.save) {
    const sh2 = invoicesSheet();
    const vals = [number, existing ? (dateOf(existing.created) || now) : now, month, key, o.email, o.lines.map(l => l.ref).join(', '), o.total, sentTo || (existing ? existing.sentTo : '')];
    if (existing) sh2.getRange(existing.row, 1, 1, 8).setValues([vals]); else sh2.appendRow(vals.concat(['', '']));
  }
  if (d.link) {   // a web link to the PDF: opens on every phone (a PDF made inside the page does not open in the iPhone app)
    try {
      const f = getPodFolder().createFile(Utilities.newBlob(bytes, 'application/pdf', 'Invoice-' + name));
      try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
      return { ok: true, number: number, name: name, url: f.getUrl(), total: o.total, sentTo: sentTo, jobs: o.lines.length, period: period };
    } catch (e) { logError('Invoice PDF link failed: ' + e); }
  }
  return { ok: true, number: number, name: name, pdf: Utilities.base64Encode(bytes), total: o.total, sentTo: sentTo, jobs: o.lines.length, period: period };
}

/* a job marked paid (Unpaid tab, card payment): its invoice becomes Paid when every job on it is paid, and Not paid again if one is not */
function syncInvoicePaid(sh, ref) {
  ref = String(ref || '').trim().toUpperCase();
  const v = invoiceRows().find(x => x.status !== 'Void' && x.refs.indexOf(ref) >= 0);
  if (!v) return;
  const rows = sh.getDataRange().getValues(), pay = {};
  for (let i = 1; i < rows.length; i++) pay[String(rows[i][0]).trim().toUpperCase()] = String(rows[i][26]).trim();
  const allPaid = v.refs.every(rf => pay[rf] === 'Paid');
  const to = allPaid ? 'Paid' : '';
  if (to !== v.status) invoicesSheet().getRange(v.row, 9, 1, 2).setValues([[to, new Date()]]);
}

/* Invoices tab: mark an invoice paid (all its jobs become Paid), void it (its jobs can be invoiced again), or open it again */
function invoiceStatus(sh, d, by) {
  const number = String(d.number || '').trim(), to = String(d.status || '');
  if (['Paid', 'Void', ''].indexOf(to) < 0) return { ok: false, message: 'Unknown status.' };
  const v = invoiceRows().find(x => x.number === number);
  if (!v) return { ok: false, message: 'Invoice not found.' };
  if (v.status === 'Void') return { ok: false, message: 'This invoice is void. Make a new invoice for these jobs instead.' };
  if (to === '' && v.status !== 'Paid') return { ok: true };
  if (to === v.status) return { ok: true };
  if (to === 'Void' && v.status === 'Paid') return { ok: false, message: 'This invoice is marked paid. Undo "paid" first if it really has to be cancelled.' };
  const now = new Date();
  invoicesSheet().getRange(v.row, 9, 1, 2).setValues([[to, now]]);
  if (to === 'Paid' || (to === '' && v.status === 'Paid')) {
    v.refs.forEach(rf => {
      const row = findJobRow(sh, rf);
      if (!row) return;
      sh.getRange(row, 27).setValue(to === 'Paid' ? 'Paid' : 'Invoice (7 days)');
    });
  }
  return { ok: true, number: number, status: to, jobs: v.refs.length };
}

/* ---------- web push to the office phones (works on the Cloudflare server; on Google it does nothing) ---------- */
async function pushPublicKey() {
  return (await vapidKeys(RT)).pub;
}
/* "Send a test" from the bell in the admin panel: one notification to every phone that turned them on */
async function pushTest(by) {
  const P = RT.props;
  let subs = [];
  try { subs = JSON.parse(P.push_subs || '[]'); } catch (e) {}
  if (!subs.length) return { ok: true, devices: 0, sent: 0, failed: [] };
  const r = await pushAll(RT.env, { push_subs: P.push_subs, vapid_jwk: P.vapid_jwk, vapid_pub: P.vapid_pub }, '🔔 Test from PRJ', 'Notifications work on this phone. Sent by ' + (by || 'the office') + '.');
  return { ok: true, devices: r.devices, sent: r.sent, failed: r.failed };
}
function savePushSub(sub, by) {
  if (!sub || !/^https:\/\/[^\s]{10,800}$/.test(String(sub.endpoint || '')) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) return { ok: false, message: 'Notifications are not supported on this browser.' };
  let list = [];
  try { list = JSON.parse(props().getProperty('push_subs') || '[]'); } catch (e) {}
  list = list.filter(s => s.endpoint !== sub.endpoint);
  list.push({ endpoint: String(sub.endpoint), keys: { p256dh: String(sub.keys.p256dh).slice(0, 200), auth: String(sub.keys.auth).slice(0, 60) }, by: by, at: new Date().toISOString() });
  props().setProperty('push_subs', JSON.stringify(list.slice(-10)));
  return { ok: true, devices: Math.min(list.length, 10) };
}



/* ===================== diary: day-by-day work log for each driver (e.g. Tradeteam runs) =====================
   Sheet "Diary": ID | Date (yyyy-MM-dd) | Driver | Client | Job | Amount | Notes | Added | Updated | By */
function diarySheet() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('Diary');
  if (!sh) { sh = ss.insertSheet('Diary'); sh.appendRow(['ID', 'Date', 'Driver', 'Client', 'Job', 'Amount', 'Notes', 'Added', 'Updated', 'By', 'Stops', 'Weights kg', 'Miles', 'Order']); }
  if (!sh.getRange(1, 11).getValue()) sh.getRange(1, 11).setValue('Stops');
  if (!sh.getRange(1, 12).getValue()) sh.getRange(1, 12).setValue('Weights kg');
  if (!sh.getRange(1, 13).getValue()) sh.getRange(1, 13).setValue('Miles');
  if (!sh.getRange(1, 14).getValue()) sh.getRange(1, 14).setValue('Order');
  return sh;
}
function diaryRow(r) {
  const d = r[1] instanceof Date ? Utilities.formatDate(r[1], 'Europe/London', 'yyyy-MM-dd') : String(r[1] || '');
  const o = { id: String(r[0]), date: d, driver: String(r[2] || ''), client: String(r[3] || ''), job: String(r[4] || ''), amount: priceNum(r[5]), notes: String(r[6] || ''), addedAt: isoOf(r[7]), updatedAt: isoOf(r[8]), by: String(r[9] || ''),
    stops: (function () { try { const l = JSON.parse(String(r[10] || '[]')); return Array.isArray(l) ? l.map(String) : []; } catch (e) { return []; } })(),
    weights: (function () { try { const l = JSON.parse(String(r[11] || '[]')); return Array.isArray(l) ? l.map(x => Number(x) || 0) : []; } catch (e) { return []; } })() };
  o.kg = Math.round(o.weights.reduce((t, x) => t + x, 0) * 10) / 10;
  o.order = Number(r[13]) || 0;
  o.miles = (function () { try { const m = JSON.parse(String(r[12] || 'null')); return m && typeof m === 'object' ? m : null; } catch (e) { return null; } })();
  return o;
}
function diaryList(month) {
  const m = /^\d{4}-\d{2}$/.test(String(month || '')) ? String(month) : '';
  return diarySheet().getDataRange().getValues().slice(1).filter(r => r[0]).map(diaryRow)
    .filter(x => !m || x.date.slice(0, 7) === m)
    .sort(diaryOrder);
}
/* runs of a day: in the order they were dragged to, otherwise by driver and when they were added */
function diaryOrder(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const oa = a.order || 9999, ob = b.order || 9999;
  if (oa !== ob) return oa - ob;
  return (a.driver + a.addedAt).localeCompare(b.driver + b.addedAt);
}
/* drag and drop in the Diary: the runs of one day in their new order; a run dropped on another day moves to that day */
function diaryReorder(d) {
  const date = String(d.date || ''), ids = (Array.isArray(d.ids) ? d.ids : []).map(String).slice(0, 60);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !ids.length) return { ok: false, message: 'Nothing to move.' };
  const sh = diarySheet(), rows = sh.getDataRange().getValues(), map = dinvMap();
  const at = {}; for (let i = 1; i < rows.length; i++) at[String(rows[i][0])] = i;
  for (const id of ids) {
    const i = at[id]; if (i == null) return { ok: false, message: 'A run was deleted. Refresh the Diary.' };
    const was = rows[i][1] instanceof Date ? Utilities.formatDate(rows[i][1], 'Europe/London', 'yyyy-MM-dd') : String(rows[i][1]).slice(0, 10);
    if (was !== date && map[id]) return { ok: false, message: 'This run is on invoice ' + map[id] + ', so it cannot move to another day. Correct the invoice first.' };
  }
  ids.forEach((id, k) => { const i = at[id];
    const was = rows[i][1] instanceof Date ? Utilities.formatDate(rows[i][1], 'Europe/London', 'yyyy-MM-dd') : String(rows[i][1]).slice(0, 10);
    if (was !== date) sh.getRange(i + 1, 2).setValue(date);
    sh.getRange(i + 1, 14).setValue(k + 1); });
  return { ok: true, items: ids.map(id => diaryRow(sh.getRange(at[id] + 1, 1, 1, 14).getValues()[0])) };
}
async function diarySave(d, by) {
  const it = d.item || {};
  const date = String(it.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, message: 'Choose the date.' };
  const drivers = Object.keys(USERS).map(u => String(USERS[u].name));
  const driver = cleanText(it.driver, 40);
  if (drivers.indexOf(driver) < 0) return { ok: false, message: 'Choose the driver.' };
  const rawStops = (Array.isArray(it.stops) ? it.stops : []).map(x => cleanText(x, 200)), rawW = Array.isArray(it.weights) ? it.weights : [];
  const keep = rawStops.map((x, k) => k).filter(k => rawStops[k]).slice(0, 30);
  const stops = keep.map(k => rawStops[k]);
  const job = cleanText(it.job, 300) || stops.join(' → ').slice(0, 300);
  const kg = x => { const n = Math.round(parseFloat(String(x == null ? '' : x).replace(/[^\d.]/g, '')) * 10) / 10; return n > 0 && n < 100000 ? n : 0; };
  const wIn = rawW.map(kg);
  const weights = stops.length ? keep.map(k => wIn[k] || 0) : (wIn.some(Boolean) ? [wIn.reduce((t, x) => t + x, 0)] : []);
  if (!job) return { ok: false, message: 'Write the job or add a stop, e.g. Dominos Stamford Hill N16.' };
  const amount = String(it.amount == null ? '' : it.amount).trim() === '' ? '' : priceNum(it.amount);
  const vals = [safeCell(date), safeCell(driver), safeCell(cleanText(it.client, 80)), safeCell(job), amount, safeCell(cleanText(it.notes, 400))];
  const sh = diarySheet(), rows = sh.getDataRange().getValues(), now = new Date();
  const places = diaryPlaces(stops, job);
  if (it.id) {
    for (let i = 1; i < rows.length; i++) if (String(rows[i][0]) === String(it.id)) {
      let miles = String(rows[i][12] || '');
      try { const old = JSON.parse(miles || 'null'); if (!old || old.total == null || JSON.stringify(old.places || []) !== JSON.stringify(places)) miles = ''; } catch (e) { miles = ''; }
      if (!miles) miles = await diaryMilesFor(places);
      const r = [rows[i][0]].concat(vals, [rows[i][7] || now, now, by, JSON.stringify(stops), weights.some(Boolean) ? JSON.stringify(weights) : '', miles]);
      sh.getRange(i + 1, 1, 1, 13).setValues([r]);
      return { ok: true, item: diaryRow(r) };
    }
    return { ok: false, message: 'Not found. Refresh the list.' };
  }
  const r = [Utilities.getUuid().replace(/-/g, '').slice(0, 10)].concat(vals, [now, now, by, JSON.stringify(stops), weights.some(Boolean) ? JSON.stringify(weights) : '', await diaryMilesFor(places)]);
  sh.appendRow(r);
  return { ok: true, item: diaryRow(r) };
}
/* ---------- miles of a Diary run: from the Tradeteam depot through every stop in order, and back ----------
   Multi User Tradeteam C/o, Gillette Way, Reading RG2 0BS. A run with several drops (e.g. a shared first drop and
   then a second one) is counted from the depot through all its postcodes. */
const DIARY_DEPOT = { name: 'Tradeteam, Gillette Way, Reading RG2 0BS', postcode: 'RG2 0BS', p: [51.4283, -0.9628] };
function diaryPlaces(stops, job) {
  /* no stops: the job counts as a place only if it has a postcode (a training day or day rate has no miles) */
  const l = stops.length ? stops : (job && /\b[A-Z]{1,2}\d{1,2}[A-Z]?\b/i.test(job) ? [job] : []);
  return l.map(x => String(x).trim()).filter(Boolean).slice(0, 30);
}
function fullPostcode(t) { const m = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i.exec(String(t || '')); return m ? (m[1] + ' ' + m[2]).toUpperCase() : ''; }
async function diaryMilesFor(places) {
  if (!places.length) return '';
  let depot = DIARY_DEPOT.p;
  const pr = props(); let cached = null; try { cached = JSON.parse(pr.getProperty('depot_ll') || 'null'); } catch (e) {}
  if (cached && cached.length === 2) depot = cached;
  else { try { const g = await geocodeUK(DIARY_DEPOT.postcode); if (g && g.p) { depot = g.p; pr.setProperty('depot_ll', JSON.stringify(g.p)); } } catch (e) {} }
  const pts = [], approx = [];
  for (let k = 0; k < places.length; k++) {
    let g = null; try { g = await geocodeUK(places[k]); } catch (e) {}
    if (!g || !g.p) return JSON.stringify({ places: places, missing: k + 1 });
    if (!fullPostcode(places[k])) approx.push(k + 1);
    pts.push(g.p);
  }
  const legs = []; let est = false, prev = depot;
  for (let k = 0; k < pts.length; k++) {
    const m = await osrmRoute(prev, pts[k]) || { miles: milesBetween(prev, pts[k]) * 1.25, exact: false };
    if (!m.exact) est = true; legs.push(Math.round(m.miles * 10) / 10); prev = pts[k];
  }
  const b = await osrmRoute(prev, depot) || { miles: milesBetween(prev, depot) * 1.25, exact: false };
  if (!b.exact) est = true;
  const out = Math.round(legs.reduce((t, x) => t + x, 0) * 10) / 10, back = Math.round(b.miles * 10) / 10;
  return JSON.stringify({ places: places, legs: legs, out: out, back: back, total: Math.round((out + back) * 10) / 10, approx: approx, est: est });
}
/* works out miles for runs saved before miles existed (or whose postcode was not found), a few at a time */
async function diaryFillMiles(ids) {
  const sh = diarySheet(), rows = sh.getDataRange().getValues(), want = (Array.isArray(ids) ? ids : []).map(String);
  let done = 0; const items = [];
  for (let i = 1; i < rows.length && done < 4; i++) {   // a few per request: each run needs several map lookups
    if (want.length && want.indexOf(String(rows[i][0])) < 0) continue;
    const force = want.length > 0;
    let cur = null; try { cur = JSON.parse(String(rows[i][12] || 'null')); } catch (e) {}
    if (cur && cur.total != null && !force) continue;
    let stops = []; try { stops = JSON.parse(String(rows[i][10] || '[]')) || []; } catch (e) {}
    const places = diaryPlaces(stops, String(rows[i][4] || ''));
    if (!places.length) continue;
    const m = await diaryMilesFor(places);
    sh.getRange(i + 1, 13).setValue(m); rows[i][12] = m; done++; items.push(diaryRow(rows[i]));
  }
  return { ok: true, done: done, items: items };
}
function diaryDelete(id) {
  const onInv = dinvMap()[String(id)];
  if (onInv) return { ok: false, message: 'This run is on invoice ' + onInv + '. Void that invoice first.' };
  const sh = diarySheet(), rows = sh.getDataRange().getValues();
  for (let i = rows.length - 1; i >= 1; i--) if (String(rows[i][0]) === String(id)) { sh.deleteRow(i + 1); return { ok: true }; }
  return { ok: false, message: 'Not found.' };
}

/* ===================== invoices from the Diary: each driver invoices the client for his own runs =====================
   Each person keeps his own invoice details (name, address, bank, numbering) in the settings key "issuer_<Name>".
   Clients' billing details are remembered in "diary_clients". Invoices are kept in the sheet "DiaryInvoices":
   Number | Created | Driver | Client | Period | Entry IDs | Total | Status ('' / Paid / Void) | Status changed | Due */
function issuerOf(name) {
  let o = {}; try { o = JSON.parse(props().getProperty('issuer_' + name) || '{}') || {}; } catch (e) {}
  const full = (typeof FULL_NAMES !== 'undefined' && FULL_NAMES[name]) || name;
  const initials = String(full).split(/\s+/).map(w => w[0] || '').join('').toUpperCase().slice(0, 3) || 'INV';
  return { name: o.name || full, trading: o.trading || '', address: o.address || '', email: o.email || '', phone: o.phone || '', utr: o.utr || '',
    bankName: o.bankName || '', sort: o.sort || '', acc: o.acc || '', prefix: o.prefix || initials, days: Number(o.days) > 0 ? Number(o.days) : 7,
    vatNo: o.vatNo || '', vatOn: !!(o.vatOn && o.vatNo), vatNote: o.vatOn && o.vatNo ? '' : (o.vatNote != null ? o.vatNote : 'Not VAT registered - no VAT charged.'), next: Number(props().getProperty('dinv_next_' + name) || '1') };
}
function issuerSave(d, who) {
  const it = d.issuer || {};
  const sort = String(it.sort || '').replace(/\D/g, ''), acc = String(it.acc || '').replace(/\D/g, '');
  if (!cleanText(it.name, 80)) return { ok: false, message: 'Add your full name.' };
  if ((sort || acc) && (sort.length !== 6 || acc.length !== 8)) return { ok: false, message: 'Bank details: a 6-digit sort code and an 8-digit account number.' };
  if (it.email && !validEmail(it.email)) return { ok: false, message: 'Check the email address.' };
  const vd = String(it.vatNo || '').toUpperCase().replace(/^GB/, '').replace(/\D/g, '');
  if (vd && vd.length !== 9 && vd.length !== 12) return { ok: false, message: 'VAT number: GB and 9 digits, e.g. GB123456789.' };
  if (it.vatOn && !vd) return { ok: false, message: 'Add your VAT number to switch VAT on.' };
  const o = { vatNo: vd ? 'GB' + vd : '', vatOn: !!it.vatOn, name: cleanText(it.name, 80), trading: cleanText(it.trading, 80), address: String(it.address || '').replace(/\r/g, '').slice(0, 300), email: cleanText(it.email, 120),
    phone: cleanText(it.phone, 40), utr: cleanText(it.utr, 20), bankName: cleanText(it.bankName, 80), sort: sort ? sort.replace(/(\d\d)(\d\d)(\d\d)/, '$1-$2-$3') : '', acc: acc,
    prefix: cleanText(it.prefix, 6).toUpperCase().replace(/[^A-Z0-9]/g, '') || '', days: Math.max(0, Math.min(90, Math.round(Number(it.days) || 7))), vatNote: it.vatNote === undefined ? 'Not VAT registered - no VAT charged.' : cleanText(it.vatNote, 120) };
  props().setProperty('issuer_' + who, JSON.stringify(o));
  return { ok: true, issuer: issuerOf(who) };
}
/* billing details we already know (can be changed in the panel). GMT Group pays the Tradeteam runs: 30 days, invoices numbered by week ending */
const GMT_BILLING = { name: 'GMT Group Limited', address: 'The Stables\nAsh Park Business Centre\nAsh Lane\nLittle London\nTadley\nHampshire\nRG26 5FL', email: 'accounts2@gmt-transport.uk', days: 30, numbering: 'we' };
const DEFAULT_DIARY_CLIENTS = { 'gmt group limited': GMT_BILLING, 'gmt': GMT_BILLING, 'tradeteam': GMT_BILLING, 'tt': GMT_BILLING, 'fedex': GMT_BILLING };   // FedEx runs are paid by GMT too
function billTo(c) { const k = diaryClients()[String(c || '').toLowerCase()]; return k && k.name ? k.name : ''; }
function billKey(c) { return String(billTo(c) || c || '').trim().toLowerCase(); }
function diaryClients() {
  let saved = {}; try { saved = JSON.parse(props().getProperty('diary_clients') || '{}') || {}; } catch (e) {}
  return Object.assign({}, DEFAULT_DIARY_CLIENTS, saved);
}
function diaryClientSave(c) {
  const name = cleanText(c && c.name, 80);
  if (!name) return;
  let saved = {}; try { saved = JSON.parse(props().getProperty('diary_clients') || '{}') || {}; } catch (e) {}
  const key = String(c.key || name).toLowerCase();
  saved[key] = { name: cleanText(c.billName, 80) || name, address: String(c.address || '').replace(/\r/g, '').slice(0, 400), email: cleanText(c.email, 120),
    days: Math.max(0, Math.min(120, Math.round(Number(c.days) || 0))) || '', numbering: c.numbering === 'we' ? 'we' : 'seq' };
  props().setProperty('diary_clients', JSON.stringify(saved));
}
function dinvSheet() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('DiaryInvoices');
  if (!sh) { sh = ss.insertSheet('DiaryInvoices'); sh.appendRow(['Number', 'Created', 'Driver', 'Client', 'Period', 'Entry IDs', 'Total', 'Status', 'Status changed', 'Due', 'Sent to', 'Week ending', 'VAT', 'Source', 'File']); }
  return sh;
}
function dinvRows() {
  return dinvSheet().getDataRange().getValues().slice(1).filter(r => String(r[0] || '').trim()).map((r, i) => ({ row: i + 2, number: String(r[0]), created: isoOf(r[1]), driver: String(r[2] || ''),
    client: String(r[3] || ''), period: String(r[4] || ''), ids: String(r[5] || '').split(',').map(x => x.trim()).filter(Boolean), total: Number(r[6]) || 0, status: String(r[7] || ''), changed: isoOf(r[8]), due: String(r[9] || ''), sentTo: String(r[10] || ''), weekEnding: r[11] instanceof Date ? Utilities.formatDate(r[11], 'Europe/London', 'yyyy-MM-dd') : String(r[11] || ''), vat: r[12] === '' || r[12] == null ? null : Number(r[12]) || 0, source: String(r[13] || ''), file: String(r[14] || '') }));
}
function dinvMap() { const m = {}; dinvRows().forEach(v => { if (v.status !== 'Void') v.ids.forEach(id => { m[id] = v.number; }); }); return m; }

/* the PDF: the driver's own invoice (no PRJ branding) */
function buildDiaryInvoicePdf(o) {   // the PRJ Logistics invoice design, with the driver's own details
  const is = o.issuer;
  const from = [is.trading || is.name].concat(is.trading ? [is.name] : []).concat(String(is.address || '').split(/\n/).map(x => x.trim()).filter(Boolean).slice(0, 4))
    .concat([is.email, is.phone, is.vatOn ? 'VAT No: ' + is.vatNo : '', is.utr ? 'UTR: ' + is.utr : ''].filter(Boolean));
  return buildInvoicePdf({
    number: o.number, date: o.date, due: o.due, period: o.period, single: false,
    company: o.client.name, customer: '', address: String(o.client.address || '').replace(/\n+/g, ', '), email: o.client.email,
    weekEnding: o.weekEnding, terms: o.terms, vat: o.vat,
    from: from, noRef: true, noLogo: true, compact: true, headName: is.trading || is.name, headSub: is.trading ? is.name : '', vatNote: is.vatNote, contact: [is.email, is.phone].filter(Boolean).join(' or ') || is.name,
    footer: [[is.trading || is.name, is.vatOn ? 'VAT No ' + is.vatNo : '', is.utr ? 'UTR ' + is.utr : ''].filter(Boolean).join(' - '), [is.email, is.phone].filter(Boolean).join(' - ')],
    lines: o.lines.map(ln => ({ date: ln.date, ref: '', route: [ln.job].concat((ln.stops || []).map((x, k) => '  ' + (k + 1) + '. ' + x)).concat(ln.notes ? ['  ' + ln.notes] : []).join('\n'), price: ln.amount })),
    total: o.total, bankDetails: is.acc ? { name: is.bankName || is.name, sort: is.sort, acc: is.acc } : {}, bank: '',
    thanks: 'Thank you for your business. ' + o.lines.length + ' run' + (o.lines.length === 1 ? '' : 's') + ', ' + o.period + '.'
  });
}

function weekEndingOf(dates) {   // the Sunday of the week (Monday-Sunday) of the latest run
  const last = dates.slice().sort().pop(); if (!last) return '';
  const x = new Date(last + 'T12:00:00Z'); const add = (7 - x.getUTCDay()) % 7; x.setUTCDate(x.getUTCDate() + add);
  return x.toISOString().slice(0, 10);
}
function diaryInvoiceMake(d, who) {
  const all = diaryList(''), map = dinvMap(), invs = dinvRows();
  let number = String(d.number || '').trim(), ids, driver, client;
  let existing = number ? invs.find(v => v.number === number && (!d.driver || v.driver === d.driver) && v.status !== 'Void') || invs.find(v => v.number === number && (!d.driver || v.driver === d.driver)) : null;
  if (existing) {
    if (existing.status === 'Void') return { ok: false, message: 'This invoice was cancelled (void).' };
    if (existing.source === 'ext') return existing.file ? { ok: true, number: existing.number, name: existing.number.replace(/\//g, '-') + ' ' + existing.driver + '.pdf', total: priceText(existing.total), url: existing.file, saved: false, external: true } : { ok: false, message: 'This invoice was made in another program and has no PDF here.' };
    ids = existing.ids; driver = existing.driver; client = String(existing.client).split(' + ')[0];
  } else {
    number = '';
    driver = cleanText(d.driver, 40); client = cleanText(d.client, 80);
    ids = (Array.isArray(d.ids) ? d.ids : []).map(x => cleanText(x, 20)).filter(Boolean);
    if (!ids.length) return { ok: false, message: 'Tick the runs to invoice.' };
  }
  const lines = ids.map(id => all.find(x => x.id === id)).filter(Boolean).sort(diaryOrder);
  if (lines.length !== ids.length) return { ok: false, message: 'Some runs were deleted. Refresh the list.' };
  if (!existing) {
    for (const x of lines) {
      if (x.driver !== driver) return { ok: false, message: 'One invoice can only have runs of one driver.' };
      if (billKey(x.client) !== billKey(client)) return { ok: false, message: 'One invoice can only have runs paid by one company. ' + x.client + ' is billed to ' + (billTo(x.client) || x.client) + '.' };
      if (map[x.id]) return { ok: false, message: diaryDayText(x.date) + ' ' + x.job + ' is already on invoice ' + map[x.id] + '.' };
    }
    if (!client) return { ok: false, message: 'These runs have no client. Edit them and add the client first.' };
  }
  const runClients = lines.map(x => x.client).filter((c, k, a) => c && a.indexOf(c) === k), multi = runClients.length > 1;
  if (!existing && driver !== who && !d.forOther) return { ok: false, needsConfirm: true, message: 'You are making an invoice for ' + driver + ' with ' + driver + "'s invoice details. Continue?" };
  const is = issuerOf(driver);
  if (!existing && !is.acc && !d.noBank) return { ok: false, needsIssuer: true, message: driver + "'s invoice details (name, address, bank) are not set up yet." };
  const known = diaryClients()[String(client).toLowerCase()] || {};
  const cd = d.clientDetails || {};
  const cl = { name: cleanText(cd.name, 80) || known.name || client, address: cd.address != null ? String(cd.address) : (known.address || ''), email: cd.email != null ? cleanText(cd.email, 120) : (known.email || ''),
    days: Number(cd.days) > 0 ? Number(cd.days) : (Number(known.days) > 0 ? Number(known.days) : is.days), numbering: cd.numbering || known.numbering || 'seq' };
  if (d.clientDetails && (d.save || d.send)) diaryClientSave({ key: client, name: client, billName: cl.name, address: cl.address, email: cl.email, days: cl.days, numbering: cl.numbering });
  const p = props(), now = new Date();
  const days = lines.map(x => x.date).sort();
  const weIn = /^\d{4}-\d{2}-\d{2}$/.test(String(d.weekEnding || '')) ? String(d.weekEnding) : '';   // the week ending chosen on the form, else the Sunday after the last run
  const we = existing ? existing.weekEnding : (cl.numbering === 'we' ? (weIn || weekEndingOf(days)) : '');
  if (!number) {
    if (cl.numbering === 'we') {
      number = 'WE' + we.slice(8, 10) + '/' + we.slice(5, 7) + '/' + we.slice(2, 4);
      const clash = invs.find(v => v.number === number && v.driver === driver && v.status !== 'Void');
      if (clash) return { ok: false, message: driver + ' already has invoice ' + number + ' for this week. Void it first if it was wrong.' };
    } else {
      const ru = cleanText(d.reuse, 40);   // correcting a cancelled invoice: keep its running number
      if (ru && !/^WE/.test(ru) && invs.some(v => v.number === ru && v.driver === driver && v.status === 'Void') && !invs.some(v => v.number === ru && v.driver === driver && v.status !== 'Void')) number = ru;
      else { const nx = is.next; number = is.prefix + '-' + now.getFullYear() + '-' + ('00' + nx).slice(-3); if (d.save) p.setProperty('dinv_next_' + driver, String(nx + 1)); }
    }
  }
  const fmtD = x => Utilities.formatDate(x, 'Europe/London', 'd MMM yyyy');
  const tag = x => multi && x.client ? x.client + ' - ' : '';
  const dueD = existing && existing.due ? existing.due : fmtD(new Date(now.getTime() + cl.days * 86400000));
  const net = Math.round(lines.reduce((t, x) => t + (x.amount || 0), 0) * 100) / 100;
  const vatAmt = existing ? existing.vat : (is.vatOn ? Math.round(net * 0.2 * 100) / 100 : null);
  const total = Math.round((net + (vatAmt || 0)) * 100) / 100;
  const o = { vat: vatAmt != null ? { net: priceText(net), vat: priceText(vatAmt), rate: 20, no: is.vatNo } : null, number: number, date: existing ? fmtD(new Date(existing.created)) : fmtD(now), due: dueD, period: periodLabel(days), issuer: is,
    weekEnding: we ? we.slice(8, 10) + '/' + we.slice(5, 7) + '/' + we.slice(2, 4) : '', terms: cl.days + ' days',
    client: { name: cl.name, address: cl.address, email: cl.email },
    lines: lines.map(x => ({ date: fmtD(new Date(x.date + 'T12:00:00Z')), job: tag(x) + (x.job && !(x.stops.length && x.job === x.stops.join(' → ')) ? x.job : (x.stops.length + (x.stops.length === 1 ? ' stop' : ' stops'))), stops: x.stops, notes: x.notes, amount: x.amount ? priceText(x.amount) : '-' })),
    total: priceText(total) };
  const bytes = buildDiaryInvoicePdf(o), name = number.replace(/\//g, '-') + ' ' + (is.name || driver) + '.pdf';
  let row = existing ? existing.row : 0;
  if ((d.save || d.send) && !existing) { const sh2 = dinvSheet(); sh2.appendRow([number, now, driver, runClients.join(' + ') || client, o.period, ids.join(','), total, '', '', dueD, '', we, vatAmt != null ? vatAmt : '']); row = sh2.getLastRow(); }
  let sentTo = '';
  if (d.send) {
    const to = cleanText(d.to, 120) || cl.email;
    if (!validEmail(to)) return { ok: false, message: 'Add the client email to send the invoice.' };
    const html = '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#0E1726;max-width:560px">' +
      '<p>Hello,</p><p>Please find attached my invoice <b>' + esc(number) + '</b>' + (o.weekEnding ? ' (week ending ' + esc(o.weekEnding) + ')' : '') + ' for ' + lines.length + ' run' + (lines.length === 1 ? '' : 's') + ', ' + esc(o.period) + '.</p>' +
      '<p style="font-size:18px;margin:12px 0"><b>Total: ' + esc(o.total) + (o.vat ? ' (incl. VAT ' + esc(o.vat.vat) + ')' : '') + '</b><br><span style="font-size:14px;color:#5E6B7C">Payment due by ' + esc(dueD) + ' (' + esc(o.terms) + ')</span></p>' +
      '<p>Bank details are on the invoice. Please use ' + esc(number) + ' as the payment reference.</p>' +
      '<p>Kind regards,<br>' + esc(is.name) + (is.phone ? '<br>' + esc(is.phone) : '') + (is.email ? '<br>' + esc(is.email) : '') + '</p></div>';
    sendCustomerMail({ to: to, subject: 'Invoice ' + number + ' - ' + is.name, htmlBody: html, name: is.name, replyTo: is.email || OWNER_EMAIL, bcc: is.email && is.email.toLowerCase() !== to.toLowerCase() ? is.email : '',
      body: 'Hello,\n\nPlease find attached my invoice ' + number + (o.weekEnding ? ' (week ending ' + o.weekEnding + ')' : '') + ', total ' + o.total + (o.vat ? ' incl. VAT' : '') + ', due by ' + dueD + '.\n\nKind regards,\n' + is.name,
      attachments: [Utilities.newBlob(bytes, 'application/pdf', name)] });
    sentTo = to;
    if (row) dinvSheet().getRange(row, 11).setValue(to);
  }
  let url = '';
  if (d.link) { try { const f = getPodFolder().createFile(Utilities.newBlob(bytes, 'application/pdf', name)); url = f.getUrl(); } catch (e) {} }   // saved as e.g. "WE15-11-26 Patryk Forgiel.pdf"
  const res = { ok: true, number: number, name: name, total: o.total, vat: o.vat ? o.vat.vat : '', net: priceText(net), saved: !!(d.save || d.send), sentTo: sentTo };
  if (url) res.url = url; else res.pdf = Utilities.base64Encode(bytes);
  return res;
}
function diaryDayText(d) { try { return Utilities.formatDate(new Date(d + 'T12:00:00Z'), 'Europe/London', 'EEE d MMM'); } catch (e) { return d; } }
/* removes a cancelled (void) invoice from the list for good; live and paid invoices cannot be deleted */
function diaryInvoiceDelete(d) {
  const created = String(d.created || '');
  const v = dinvRows().find(x => x.number === String(d.number || '') && (!d.driver || x.driver === d.driver) && x.status === 'Void' && (!created || String(x.created) === created));
  if (!v) return { ok: false, message: 'Only a cancelled (void) invoice can be deleted.' };
  dinvSheet().deleteRow(v.row);
  return { ok: true };
}
/* an invoice made in another program (QuickBooks, a client's self-billing portal): recorded here so its runs count as invoiced and its money can be matched */
function diaryInvoiceAdd(d, who) {
  const drivers = Object.keys(USERS).map(u => String(USERS[u].name));
  const driver = cleanText(d.driver, 40) || who;
  if (drivers.indexOf(driver) < 0) return { ok: false, message: 'Choose the driver.' };
  const number = cleanText(d.number, 40), client = cleanText(d.client, 80);
  if (!number) return { ok: false, message: 'Write the invoice number.' };
  if (!client) return { ok: false, message: 'Write the client.' };
  const invs = dinvRows();
  if (invs.some(v => v.number === number && v.driver === driver && v.status !== 'Void')) return { ok: false, message: driver + ' already has invoice ' + number + '.' };
  const total = priceNum(d.total);
  if (!(total > 0)) return { ok: false, message: 'Write the invoice total (including VAT).' };
  const vat = String(d.vat == null ? '' : d.vat).trim() === '' ? '' : priceNum(d.vat);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(d.date || '')) ? String(d.date) : Utilities.formatDate(new Date(), 'Europe/London', 'yyyy-MM-dd');
  const due = /^\d{4}-\d{2}-\d{2}$/.test(String(d.due || '')) ? Utilities.formatDate(new Date(d.due + 'T12:00:00Z'), 'Europe/London', 'd MMM yyyy') : '';
  const all = diaryList(''), map = dinvMap();
  const ids = (Array.isArray(d.ids) ? d.ids : []).map(x => cleanText(x, 20)).filter(Boolean);
  const lines = ids.map(id => all.find(x => x.id === id)).filter(Boolean);
  if (lines.length !== ids.length) return { ok: false, message: 'Some runs were deleted. Refresh the list.' };
  for (const x of lines) {
    if (x.driver !== driver) return { ok: false, message: 'One invoice can only have runs of one driver.' };
    if (map[x.id]) return { ok: false, message: diaryDayText(x.date) + ' ' + x.job + ' is already on invoice ' + map[x.id] + '.' };
  }
  let url = '';
  if (d.file && d.file.b64) {
    const b64 = String(d.file.b64);
    if (b64.length > 7000000) return { ok: false, message: 'The PDF is too big (max about 5 MB).' };
    try { const name = (number.replace(/\//g, '-') + ' ' + driver + '.pdf').replace(/[^\w .-]/g, '_'); url = getPodFolder().createFile(Utilities.newBlob(Utilities.base64Decode(b64), 'application/pdf', name)).getUrl(); } catch (e) { return { ok: false, message: 'Could not save the PDF.' }; }
  }
  const days = lines.map(x => x.date).sort(), period = days.length ? periodLabel(days) : 'Other program';
  dinvSheet().appendRow([safeCell(number), new Date(date + 'T12:00:00Z'), driver, safeCell(client), period, ids.join(','), total, '', '', due, '', '', vat, 'ext', url]);
  return { ok: true, number: number, total: priceText(total), file: url };
}
function diaryInvoiceStatus(d) {
  const v = dinvRows().find(x => x.number === String(d.number || '') && (!d.driver || x.driver === d.driver) && x.status !== 'Void') || dinvRows().find(x => x.number === String(d.number || '') && (!d.driver || x.driver === d.driver));
  if (!v) return { ok: false, message: 'Invoice not found.' };
  const to = String(d.status || '');
  if (['', 'Paid', 'Void'].indexOf(to) < 0) return { ok: false, message: 'Unknown status.' };
  if (v.status === 'Void') return { ok: false, message: 'This invoice is void.' };
  dinvSheet().getRange(v.row, 8, 1, 2).setValues([[to, new Date()]]);
  return { ok: true };
}

/* ===================== brokered jobs (passed to GMT, we keep a commission): admin panel "GMT jobs" tab =====================
   Sheet "Broker": ID | Date | Customer | Email | Phone | From | To | Price | GMT cost | Status | Notes | GMT ref | Photos | Sent | Added | Updated | By | Customer ref | Partner | VAT (none/standard/flat) | GMT VAT (yes/no) | Flat rate % | Billing (us = we invoice the customer, gmt = GMT invoices the customer and we invoice GMT our share) | Our share %
   GMT books the driver on CX and pays him; what is left (price - driver, without VAT) is split: our share % of it is our invoice to GMT.
   Prices are typed without VAT. Commission: no VAT = price - GMT with VAT; standard = net - net (GMT VAT reclaimed);
   flat rate = price with VAT - flat % of it to HMRC - GMT with VAT (not reclaimed). */
const BROKER_STATUS = ['New', 'Sent to GMT', 'Collected', 'Delivered', 'Invoiced', 'Paid', 'Cancelled'];
function brokerSheet() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('Broker');
  if (!sh) { sh = ss.insertSheet('Broker'); sh.appendRow(['ID', 'Date', 'Customer', 'Email', 'Phone', 'From', 'To', 'Price', 'GMT cost', 'Status', 'Notes', 'GMT ref', 'Photos', 'Sent', 'Added', 'Updated', 'By', 'Customer ref', 'Partner', 'VAT', 'GMT VAT', 'Flat rate %', 'Billing', 'Our share %', 'GMT invoice no', 'GMT invoice net', 'GMT invoice VAT', 'Customer paid GMT', 'GMT paid us', 'GMT note', 'GMT updated', 'Driver cost from GMT', 'Job no', 'Collect at', 'Deliver by']); }
  return sh;
}
function brokerRow(r) {
  const iso = v => v instanceof Date ? v.toISOString() : String(v || '');
  const d = r[1] instanceof Date ? Utilities.formatDate(r[1], 'Europe/London', 'yyyy-MM-dd') : String(r[1] || '');
  const price = Number(r[7]) || 0, cost = Number(r[8]) || 0, r2 = n => Math.round(n * 100) / 100;
  const vat = ['none', 'standard', 'flat'].indexOf(String(r[19])) >= 0 ? String(r[19]) : 'none', costVatOn = String(r[20]) === 'yes', flat = Number(r[21]) || 0;
  const gmtInvNet = Number(r[25]) || 0, base = price;   // the invoice price is set by PRJ in the admin panel; GMT only writes the CX driver cost
  const billing = String(r[22]) === 'gmt' ? 'gmt' : 'us', share = String(r[23]) === '' ? 100 : Number(r[23]);
  let pv, cv, pg, cg, hmrc, comm, inv = 0, invVat = 0;
  if (billing === 'gmt') {   // GMT invoices our customer (price + VAT), keeps its cost, we invoice GMT the difference
    pv = r2(base * 0.2); pg = r2(base + pv); cv = 0; cg = cost;
    inv = r2((base - cost) * share / 100);   // what is left after the CX driver, split with GMT
    invVat = vat === 'none' ? 0 : r2(inv * 0.2);
    hmrc = vat === 'standard' ? invVat : vat === 'flat' ? r2((inv + invVat) * flat / 100) : 0;
    comm = vat === 'flat' ? r2(inv + invVat - hmrc) : inv;
  } else {
    pv = vat === 'none' ? 0 : r2(price * 0.2); cv = costVatOn ? r2(cost * 0.2) : 0; pg = r2(price + pv); cg = r2(cost + cv);
    hmrc = vat === 'standard' ? r2(pv - cv) : vat === 'flat' ? r2(pg * flat / 100) : 0;
    comm = vat === 'standard' ? r2(price - cost) : vat === 'flat' ? r2(pg - hmrc - cg) : r2(price - cg);
  }
  const hm = v => v instanceof Date ? Utilities.formatDate(v, 'Europe/London', 'HH:mm') : String(v || '').replace(/^'/, '');
  return { jobNo: Number(r[32]) || 0, collectAt: hm(r[33]), deliverBy: hm(r[34]), billing: billing, share: share, base: base, left: r2(base - cost), gmtShare: billing === 'gmt' ? r2(base - cost - inv) : 0,
    gmtInvNo: String(r[24] || ''), gmtInvNet: gmtInvNet, gmtInvVat: Number(r[26]) || 0, custPaid: String(r[27] || ''), paidUs: String(r[28] || ''), gmtNote: String(r[29] || ''),
    gmtUpdatedAt: r[30] instanceof Date ? r[30].toISOString() : String(r[30] || ''), costByGmt: String(r[31]) === 'yes', priceMismatch: false, invoiceGmt: inv, invoiceGmtVat: invVat, invoiceGmtGross: r2(inv + invVat), vat: vat, costVatOn: costVatOn, flatRate: flat, priceVat: pv, priceGross: pg, costVat: cv, costGross: cg, vatToHmrc: hmrc, id: String(r[0]), date: d, customer: String(r[2] || ''), email: String(r[3] || ''), phone: String(r[4] || ''), from: String(r[5] || ''), to: String(r[6] || ''),
    price: price, cost: cost, commission: comm, status: String(r[9] || 'New'), notes: String(r[10] || ''), partnerRef: String(r[11] || ''),
    photos: String(r[12] || '').split(' ').filter(Boolean), sentAt: iso(r[13]), addedAt: iso(r[14]), updatedAt: iso(r[15]), by: String(r[16] || ''), custRef: String(r[17] || ''), partner: String(r[18] || 'GMT') };
}
function brokerNextNo(rows) { return Math.max(1000, ...rows.map(r => Number(r[32]) || 0)) + 1; }
function brokerList() {
  const sh = brokerSheet(), all = sh.getDataRange().getValues(), rows = all.slice(1);
  // older jobs saved before job numbers existed get one now, oldest first
  const missing = rows.map((r, i) => ({ r: r, n: i + 2 })).filter(x => x.r[0] && !(Number(x.r[32]) > 0))
    .sort((a, b) => String(a.r[14] instanceof Date ? a.r[14].toISOString() : a.r[14]).localeCompare(String(b.r[14] instanceof Date ? b.r[14].toISOString() : b.r[14])));
  let next = brokerNextNo(rows);
  missing.forEach(x => { while (x.r.length < 33) x.r.push(''); x.r[32] = next; sh.getRange(x.n, 33).setValue(next); next++; });
  return rows.filter(r => r[0]).map(brokerRow)
    .sort((a, b) => (b.date + b.addedAt).localeCompare(a.date + a.addedAt));
}
/* customers we already know (earlier GMT jobs, regular clients, saved companies, business bookings): the "GMT jobs" form suggests them */
function brokerKnown(items) {
  const by = {}, low = s => String(s || '').trim().toLowerCase();
  const add = (o, src) => {
    const email = low(o.email), comp = String(o.company || '').trim();
    if (!email && !comp) return;
    const k = email || 'c:' + low(comp);
    const x = by[k] || (by[k] = { company: '', contact: '', email: email, phone: '', from: '', to: '', jobs: 0, src: [] });
    ['company', 'contact', 'phone', 'from', 'to'].forEach(f => { if (!x[f] && o[f]) x[f] = String(o[f]).trim(); });
    if (o.last && !x.last) x.last = o.last;
    if (o.from && o.to && o.route) {   // the same customer, the same from -> to: remembered as a route to repeat in one click
      x.routes = x.routes || [];
      const rk = low(o.from) + '|' + low(o.to), rt = x.routes.find(z => z.k === rk);
      if (rt) rt.n++; else if (x.routes.length < 12) x.routes.push(Object.assign({ k: rk, from: String(o.from).trim(), to: String(o.to).trim(), n: 1 }, o.route));
    }
    if (o.job) x.jobs++;
    if (x.src.indexOf(src) < 0) x.src.push(src);
  };
  (items || []).forEach(j => add({ company: j.customer, email: j.email, phone: j.phone, from: j.from, to: j.to, job: 1,
    route: { price: j.price, cost: j.cost, custRef: j.custRef, notes: j.notes, date: j.date },
    last: { price: j.price, cost: j.cost, vat: j.vat, costVatOn: j.costVatOn, flatRate: j.flatRate, billing: j.billing, share: j.share, date: j.date } }, 'GMT'));
  try { allClients().filter(c => !c.demo).forEach(c => add({ company: c.company || c.name, contact: c.name, email: c.email, phone: c.phone }, 'Client')); } catch (e) {}
  try { allCompanies().forEach(c => add({ company: c.company, contact: c.name, email: c.email, from: c.from }, 'Company')); } catch (e) {}
  try {
    const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
    if (sh) sh.getDataRange().getValues().slice(1).forEach(r => {
      if (String(r[27] || '') !== 'Business' || !validEmail(String(r[4] || ''))) return;
      add({ company: r[28] || r[11], contact: r[11], email: r[4], phone: r[12], from: r[8], to: r[9], job: 1 }, 'Booking');
    });
  } catch (e) {}
  return Object.keys(by).map(k => by[k]).filter(x => x.company || x.email).slice(0, 2000);
}
/* ===================== Agreements signed online (sign.html): PRJ prepares and signs in the admin panel, sends a link,
   the other company reads it, fills in its details and signs with a finger or mouse. Both get the signed PDF by email.
   The text is fixed here (one version per agreement) and a SHA-256 fingerprint of the final text goes into the PDF. ===================== */
const AGR_SHEET = 'Agreements';
const AGR_DAYS = 30;   // a signing link works for 30 days
const AGR_VERSION = 'GMT-NSA-1';
const AGR_TITLE = 'Non-Solicitation and Non-Circumvention Agreement';
const AGR_PARTY = 'Trident Professional Services Ltd';
/* {h} heading, {p} paragraph, {li} list item. {date} {prjNo} {prjAddr} {gmtNo} {gmtAddr} are filled in when signing. */
const AGR_TEXT = [
  { h: '1. Parties and background' },
  { p: 'This agreement is made on {date} between:' },
  { li: '(1) PRJ Logistics Ltd, a company registered in England and Wales (company number {prjNo}), whose registered office is at {prjAddr} ("PRJ"); and' },
  { li: '(2) Trident Professional Services Ltd, trading as GMT, a company registered in England and Wales (company number {gmtNo}), whose registered office is at {gmtAddr} ("GMT").' },
  { p: 'PRJ finds customers for same-day deliveries and passes some of those jobs to GMT. GMT arranges a driver, usually through Courier Exchange, and the margin is shared as agreed between the parties. PRJ shares its customers\' details with GMT only so that GMT can carry out those jobs. This agreement protects PRJ\'s customer relationships.' },
  { h: '2. Definitions' },
  { li: 'Introduced Customer: any person or business whose job PRJ passes to GMT, or whose details PRJ gives to GMT, at any time while this agreement is in force. This includes the customer\'s group companies and any other site or branch of the same business.' },
  { li: 'Customer Contact: any person who works for an Introduced Customer or acts on its behalf, including its staff at the collection and delivery addresses.' },
  { li: 'Restricted Period: the period while this agreement is in force and 12 months after it ends.' },
  { li: 'Restricted Services: courier, delivery, transport, haulage or logistics services of any kind.' },
  { li: 'Representatives: GMT\'s directors, employees, agents, subcontractors and any driver or carrier GMT uses for a PRJ job, including drivers booked through Courier Exchange or a similar platform.' },
  { h: '3. Non-solicitation and non-circumvention' },
  { p: '3.1 During the Restricted Period, GMT will not, directly or indirectly, and will make sure its Representatives do not:' },
  { li: '(a) contact, approach or solicit any Introduced Customer or Customer Contact to offer Restricted Services;' },
  { li: '(b) quote for, accept or carry out any Restricted Services for an Introduced Customer, except jobs passed to GMT by PRJ;' },
  { li: '(c) take any step to go around PRJ, including dealing directly with an Introduced Customer on a job or a repeat of a job that came through PRJ;' },
  { li: '(d) encourage an Introduced Customer to stop using PRJ or to reduce its business with PRJ.' },
  { p: '3.2 On PRJ jobs, GMT and its Representatives will deal with the Introduced Customer only as far as needed to collect and deliver the goods. They will not hand out business cards, leaflets or their own contact details, and will not mention GMT\'s own services or prices.' },
  { p: '3.3 GMT will tell every driver or carrier it books for a PRJ job that the customer belongs to PRJ and must not be approached. GMT is responsible for any breach by its Representatives as if it were its own.' },
  { p: '3.4 Where GMT invoices an Introduced Customer for a PRJ job, it does so only as PRJ\'s agreed delivery partner for that job. Invoicing does not make the Introduced Customer a customer of GMT, and GMT will not use the invoice or any payment details to contact the customer about anything else.' },
  { h: '4. Customer contact, confidentiality and data' },
  { p: '4.1 If an Introduced Customer contacts GMT directly, for example to book another job or ask for a price, GMT will politely refer it to PRJ and tell PRJ within one working day.' },
  { p: '4.2 GMT will keep all information about Introduced Customers confidential. This includes names, addresses, contacts, prices, routes and delivery volumes. GMT will use it only to carry out jobs passed to it by PRJ.' },
  { p: '4.3 GMT will handle any personal data it receives from PRJ in line with UK data protection law. It will not copy customer details into its own customer lists or marketing tools, and will delete them when no longer needed for the job, its records or the law.' },
  { p: '4.4 This agreement does not stop GMT working with a business that was already GMT\'s customer before PRJ introduced it, as long as GMT shows written evidence of that earlier relationship within 14 days of the introduction.' },
  { h: '5. Breach and compensation' },
  { p: '5.1 If GMT or any of its Representatives provides Restricted Services to an Introduced Customer in breach of clause 3, GMT will pay PRJ a fee equal to 25% of the price charged to that customer for every such job during the Restricted Period. The parties agree this is a genuine pre-estimate of PRJ\'s lost margin, not a penalty.' },
  { p: '5.2 GMT will give PRJ, on request, a list of all jobs it has carried out for any Introduced Customer outside PRJ during the Restricted Period, with dates and prices.' },
  { p: '5.3 Payment under clause 5.1 does not stop PRJ seeking an injunction or claiming any other loss it can show.' },
  { p: '5.4 Each restriction in this agreement is separate. If a court finds one of them too wide, it will apply with the least change needed to make it enforceable, and the rest of the agreement stays in force.' },
  { h: '6. Term, law and signatures' },
  { p: '6.1 This agreement starts on the date above and continues until either party ends it with 30 days\' written notice. Clauses 3, 4 and 5 continue for the rest of the Restricted Period after it ends.' },
  { p: '6.2 This agreement is governed by the law of England and Wales, and the courts of England and Wales have exclusive jurisdiction.' },
  { p: '6.3 Changes to this agreement are valid only if made in writing and signed by both parties.' },
  { p: '6.4 The parties agree to sign this agreement electronically. An electronic signature has the same effect as a handwritten one.' }
];
function agrSheet() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(AGR_SHEET);
  if (!sh) {
    sh = ss.insertSheet(AGR_SHEET);
    sh.appendRow(['ID', 'Created', 'Created by', 'Status', 'Version', 'PRJ company no', 'PRJ address', 'PRJ signed by', 'PRJ position', 'PRJ signature', 'PRJ signed at',
      'Sent to', 'First opened', 'Signed by', 'Position', 'Company no', 'Registered office', 'Email', 'Signature', 'Signed at', 'IP address', 'Browser', 'Fingerprint (SHA-256)', 'Link expires']);
  }
  return sh;
}
function agrFind(id) {
  id = String(id || '').trim();
  if (!/^[A-Z0-9]{6,16}$/.test(id)) return null;
  const sh = agrSheet(), rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) if (String(rows[i][0]) === id) return { sh: sh, row: i + 1, r: rows[i] };
  return null;
}
function agrIso(v) { return v instanceof Date ? v.toISOString() : String(v || ''); }   // Google Sheets turns date text into dates
function agrNo(v) { v = String(v || '').trim(); return /^\d{1,7}$/.test(v) ? ('00000000' + v).slice(-8) : v; }   // and company numbers into numbers (leading 0 lost)
function agrToken(id) { return sign('agr|' + id).slice(0, 32); }
function agrLink(id) { return SITE_URL + '/sign.html?id=' + encodeURIComponent(id) + '&t=' + agrToken(id); }
function agrWhen(iso) { iso = agrIso(iso); const t = iso ? new Date(iso) : null; return t && !isNaN(t) ? Utilities.formatDate(t, 'Europe/London', 'd MMMM yyyy, HH:mm') + ' (UK time)' : ''; }
function agrFill(r, signedIso) {
  signedIso = agrIso(signedIso);
  const day = signedIso ? Utilities.formatDate(new Date(signedIso), 'Europe/London', 'd MMMM yyyy') : '';
  const v = { date: day || '[the date GMT signs]', prjNo: agrNo(r[5]) || '____________', prjAddr: String(r[6] || '') || '____________',
    gmtNo: agrNo(r[15]) || '[filled in by GMT when signing]', gmtAddr: String(r[16] || '') || '[filled in by GMT when signing]' };
  return AGR_TEXT.map(b => { const k = b.h ? 'h' : b.li ? 'li' : 'p', o = {}; o[k] = String(b[k]).replace(/\{(\w+)\}/g, (m, n) => v[n] !== undefined ? v[n] : m); return o; });
}
function agrPlain(blocks) { return pdfAscii(AGR_TITLE + '\n' + blocks.map(b => b.h || b.li || b.p).join('\n')); }
function agrFingerprint(r) {
  const text = agrPlain(agrFill(r, r[19])) + '\nPRJ: ' + r[7] + ', ' + r[8] + ', ' + agrIso(r[10]) + '\nGMT: ' + r[13] + ', ' + r[14] + ', ' + agrIso(r[19]) +
    '\nPRJ signature: ' + toHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(r[9] || ''))) +
    '\nGMT signature: ' + toHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(r[18] || '')));
  return toHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text));
}
function agrJpeg(v) { const m = /^data:image\/jpeg;base64,([A-Za-z0-9+\/=]+)$/.exec(String(v || '')); return m && m[1].length > 200 && m[1].length < 48000 ? m[1] : ''; }   // under 50,000 characters: the most a Google Sheets cell holds
function agrSummary(r) {
  return { id: String(r[0]), created: agrIso(r[1]), createdBy: String(r[2] || ''), status: String(r[3] || ''), version: String(r[4] || ''),
    prjName: String(r[7] || ''), prjPosition: String(r[8] || ''), sentTo: String(r[11] || ''), opened: agrIso(r[12]),
    signer: String(r[13] || ''), signerPosition: String(r[14] || ''), signedAt: agrIso(r[19]), expires: agrIso(r[23]), link: agrLink(String(r[0])) };
}
/* the signed PDF: the full text, both signatures and the signing record (who, when, from which internet address, fingerprint) */
function buildAgreementPdf(r) {
  const W = 595, H = 842, M = 50, BW = W - 2 * M;
  const INK = '0.055 0.090 0.149', GREY = '0.40 0.45 0.52', WHITE = '1 1 1', GREEN = '0.467 0.718 0.169', NAVY = '0.016 0.047 0.094';
  const imgs = [];
  const addImg = b64 => { if (!b64) return null; const b = pdfBytesOf(Utilities.base64Decode(b64)), info = jpegInfo(b); if (!info) return null; imgs.push({ name: 'Im' + (imgs.length + 1), bytes: b, info: info }); return imgs[imgs.length - 1]; };
  const logo = addImg(POD_LOGO_JPG), sigP = addImg(String(r[9] || '')), sigG = addImg(String(r[18] || ''));
  const pages = [];
  let ops = null, y = 0;
  const T = (x, yy, size, bold, color, str) => ops.push('BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + color + ' rg ' + x.toFixed(1) + ' ' + (H - yy).toFixed(1) + ' Td (' + pdfStr(str) + ') Tj ET');
  const R = (x, yy, w, h, color) => ops.push(color + ' rg ' + x.toFixed(1) + ' ' + (H - yy - h).toFixed(1) + ' ' + w.toFixed(1) + ' ' + h.toFixed(1) + ' re f');
  const S = (x, yy, w, h) => ops.push('0.80 0.83 0.86 RG 0.8 w ' + x.toFixed(1) + ' ' + (H - yy - h).toFixed(1) + ' ' + w.toFixed(1) + ' ' + h.toFixed(1) + ' re S');
  const D = (img, x, yy, w, h) => ops.push('q ' + w.toFixed(1) + ' 0 0 ' + h.toFixed(1) + ' ' + x.toFixed(1) + ' ' + (H - yy - h).toFixed(1) + ' cm /' + img.name + ' Do Q');
  const newPage = () => { ops = []; pages.push(ops); R(0, 0, W, 6, GREEN); y = 52; };
  const need = h => { if (y + h > H - 60) newPage(); };
  // first page header
  ops = []; pages.push(ops);
  R(0, 0, W, 92, NAVY); R(0, 92, W, 4, GREEN);
  if (logo) D(logo, 26, 12, 68 * logo.info.w / logo.info.h, 68);
  T(W - M - 250, 44, 15, true, WHITE, 'NON-SOLICITATION AND');
  T(W - M - 250, 62, 15, true, WHITE, 'NON-CIRCUMVENTION AGREEMENT');
  T(W - M - 250, 80, 9, false, '0.79 0.83 0.88', 'Agreement ' + r[0] + ' - version ' + r[4]);
  y = 130;
  const blocks = agrFill(r, r[19]);
  blocks.forEach(b => {
    if (b.h) { need(40); y += 8; T(M, y, 12, true, INK, b.h); R(M, y + 5, 26, 2, GREEN); y += 22; return; }
    const ind = b.li ? 16 : 0, lines = pdfWrap(b.li || b.p, (BW - ind) * 1.1, 10, false);   // pdfWrap guesses letters a bit wide
    lines.forEach(l => { need(14); T(M + ind, y, 10, false, INK, l); y += 14; });
    y += 5;
  });
  // signatures
  need(200); y += 14;
  T(M, y, 12, true, INK, 'Signed electronically by the parties'); R(M, y + 5, 26, 2, GREEN); y += 24;
  const box = (x, title, name, pos, when, img) => {
    T(x, y, 8, true, GREY, title.toUpperCase());
    S(x, y + 8, 230, 84);
    if (img) { const sc = Math.min(222 / img.info.w, 76 / img.info.h); D(img, x + 4 + (222 - img.info.w * sc) / 2, y + 12 + (76 - img.info.h * sc) / 2, img.info.w * sc, img.info.h * sc); }
    T(x, y + 108, 10, true, INK, name || '-'); T(x, y + 122, 9, false, GREY, pos || ''); T(x, y + 136, 9, false, GREY, when || '');
  };
  box(M, 'PRJ Logistics Ltd', String(r[7]), String(r[8]), agrWhen(r[10]), sigP);
  box(M + 265, AGR_PARTY, String(r[13]), String(r[14]), agrWhen(r[19]), sigG);
  y += 160;
  // signing record
  need(230); y += 6;
  T(M, y, 12, true, INK, 'Signing record'); R(M, y + 5, 26, 2, GREEN); y += 22;
  const rec = [
    ['Agreement', r[0] + ' (' + AGR_TITLE + ', version ' + r[4] + ')'],
    ['Prepared and signed for PRJ', String(r[7]) + ', ' + r[8] + ' - ' + agrWhen(r[10])],
    ['Link sent to', String(r[11] || 'Link shared directly')],
    ['Link first opened', agrWhen(r[12]) || '-'],
    ['Signed for GMT', String(r[13]) + ', ' + r[14] + ' - ' + agrWhen(r[19])],
    ['Signer email', String(r[17] || '-')],
    ['Signer internet address', String(r[20] || 'not recorded')],
    ['Signer browser', String(r[21] || '-').slice(0, 160)],
    ['Fingerprint (SHA-256)', String(r[22] || '')]
  ];
  rec.forEach(x => { const lines = pdfWrap(x[1], (BW - 170) * 1.1, 9, false); need(lines.length * 12 + 6); T(M, y, 8, true, GREY, String(x[0]).toUpperCase()); lines.forEach((l, i) => T(M + 170, y + i * 12, 9, false, INK, l)); y += lines.length * 12 + 6; });
  y += 6;
  pdfWrap('The signer confirmed that they had read the agreement, agreed to it and were authorised to sign for their company. The fingerprint is calculated from the final text and both signatures; any change to them gives a different fingerprint. Under the Electronic Communications Act 2000 an electronic signature can be used as evidence in the courts of England and Wales.', BW, 8.5, false)
    .forEach(l => { need(12); T(M, y, 8.5, false, GREY, l); y += 12; });
  // footer with page numbers
  pages.forEach((p, i) => { ops = p; R(0, H - 34, W, 34, '0.96 0.97 0.95'); T(M, H - 14, 8, false, GREY, 'PRJ Logistics Ltd - ' + AGR_PARTY + ' - agreement ' + r[0] + ' - page ' + (i + 1) + ' of ' + pages.length); });
  return pdfDocument(pages, imgs, W, H);
}
function agrPdfName(r) { return 'Agreement ' + r[0] + ' PRJ Logistics - Trident signed.pdf'; }
function agrClientIp() { try { return (typeof RT !== 'undefined' && RT && RT.ip) || ''; } catch (e) { return ''; } }
function agrClientUa() { try { return (typeof RT !== 'undefined' && RT && RT.ua) || ''; } catch (e) { return ''; } }
function handleSign(d) {
  const f = agrFind(d.id);
  if (!f || String(d.t || '') !== agrToken(String(f.r[0]))) return { ok: false, message: 'This signing link is not valid. Please ask PRJ Logistics for a new one.' };
  const r = f.r, status = String(r[3]);
  if (status === 'Cancelled') return { ok: false, message: 'This agreement was withdrawn by PRJ Logistics. Please ask them for a new link.' };
  const signed = status === 'Signed';
  if (!signed && agrIso(r[23]) && new Date(agrIso(r[23])) < new Date()) return { ok: false, message: 'This signing link has expired. Please ask PRJ Logistics for a new one.' };
  if (d.action === 'sign_get') {
    if (!r[12]) { r[12] = new Date().toISOString(); f.sh.getRange(f.row, 13).setValue(r[12]); }
    return { ok: true, id: String(r[0]), title: AGR_TITLE, party: AGR_PARTY, version: String(r[4]), status: signed ? 'Signed' : 'Waiting', blocks: agrFill(r, r[19]),
      prj: { name: String(r[7]), position: String(r[8]), signedAt: agrWhen(r[10]), signature: r[9] ? 'data:image/jpeg;base64,' + r[9] : '' },
      gmt: signed ? { name: String(r[13]), position: String(r[14]), signedAt: agrWhen(r[19]), signature: r[18] ? 'data:image/jpeg;base64,' + r[18] : '' } : null,
      expires: signed ? '' : agrWhen(r[23]) };
  }
  if (d.action === 'sign_pdf') {
    if (!signed) return { ok: false, message: 'The agreement is not signed yet.' };
    return { ok: true, name: agrPdfName(r), pdf: Utilities.base64Encode(buildAgreementPdf(r)) };
  }
  if (d.action === 'sign_submit') {
    if (signed) return { ok: false, message: 'This agreement is already signed.', signed: true };
    const name = cleanText(d.name, 80), pos = cleanText(d.position, 60), no = cleanText(d.companyNo, 12).toUpperCase(), addr = cleanText(d.address, 200), email = cleanText(d.email, 120), sig = agrJpeg(d.signature);
    if (name.length < 3) return { ok: false, message: 'Type your full name.' };
    if (!pos) return { ok: false, message: 'Type your position, e.g. Director.' };
    if (!/^[A-Z0-9]{6,10}$/.test(no.replace(/\s/g, ''))) return { ok: false, message: 'Type the company number from Companies House (8 characters, e.g. 12345678).' };
    if (addr.length < 8) return { ok: false, message: 'Type the registered office address.' };
    if (!validEmail(email)) return { ok: false, message: 'Type an email address for your signed copy.' };
    if (!d.agree || !d.authorised) return { ok: false, message: 'Tick both boxes to confirm.' };
    if (!sig) return { ok: false, message: 'Draw your signature in the box.' };
    const lock = LockService.getScriptLock(); lock.waitLock(20000);
    try {
      const again = agrFind(d.id);
      if (String(again.r[3]) === 'Signed') return { ok: false, message: 'This agreement is already signed.', signed: true };
      const now = new Date().toISOString(), nr = again.r.slice();
      while (nr.length < 24) nr.push('');
      nr[3] = 'Signed'; nr[13] = safeCell(name); nr[14] = safeCell(pos); nr[15] = no.replace(/\s/g, ''); nr[16] = safeCell(addr); nr[17] = safeCell(email); nr[18] = sig; nr[19] = now;
      nr[20] = cleanText(agrClientIp(), 60); nr[21] = safeCell(cleanText(agrClientUa(), 300));
      nr[22] = agrFingerprint(nr);
      f.sh.getRange(again.row, 1, 1, 24).setValues([nr.slice(0, 24)]);
      const pdf = Utilities.newBlob(buildAgreementPdf(nr), 'application/pdf', agrPdfName(nr));
      const html = '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0E1726;max-width:560px">' +
        '<p>Hello ' + esc(name.split(' ')[0]) + ',</p><p>Thank you. The <b>' + esc(AGR_TITLE) + '</b> between PRJ Logistics Ltd and ' + esc(AGR_PARTY) + ' is now signed by both companies.</p>' +
        '<p>The signed copy is attached as a PDF. Please keep it with your records.</p><p>Kind regards,<br>PRJ Logistics Ltd<br>' + esc(OWNER_EMAIL) + '</p></div>';
      try { MailApp.sendEmail({ to: email, subject: 'Signed: ' + AGR_TITLE + ' (' + nr[0] + ')', htmlBody: html, body: 'The agreement is signed by both companies. The signed copy is attached.', name: COMPANY, replyTo: OWNER_EMAIL, attachments: [pdf] }); } catch (e) {}
      try { MailApp.sendEmail({ to: OWNER_EMAIL, subject: 'SIGNED by ' + AGR_PARTY + ': ' + AGR_TITLE + ' (' + nr[0] + ')', name: COMPANY + ' website',
        body: name + ' (' + pos + ') signed for ' + AGR_PARTY + ' on ' + agrWhen(now) + '.\nCompany number: ' + nr[15] + '\nRegistered office: ' + addr + '\nEmail: ' + email + '\nInternet address: ' + (nr[20] || '-') + '\nFingerprint: ' + nr[22] + '\n\nThe signed PDF is attached.',
        attachments: [pdf] }); } catch (e) {}
      try { notifyPhones('✍️ ' + AGR_PARTY + ' signed the agreement (' + name + ')'); } catch (e) {}
      return { ok: true };
    } finally { lock.releaseLock(); }
  }
  return { ok: false, message: 'Unknown action.' };
}
/* admin panel: prepare + sign for PRJ, list, withdraw, download */
function agrAdmin(d, by) {
  const sh = agrSheet();
  if (d.action === 'admin_agr_list') return { ok: true, items: sh.getDataRange().getValues().slice(1).filter(r => r[0]).map(agrSummary).reverse(), version: AGR_VERSION, party: AGR_PARTY };
  if (d.action === 'admin_agr_create') {
    const no = cleanText(d.prjNo, 12).replace(/\s/g, '').toUpperCase(), addr = cleanText(d.prjAddr, 200), name = cleanText(d.prjName, 80) || by, pos = cleanText(d.prjPosition, 60) || 'Director',
      email = cleanText(d.email, 120), sig = agrJpeg(d.signature);
    if (!/^[A-Z0-9]{6,10}$/.test(no)) return { ok: false, message: 'Type PRJ Logistics Ltd company number (8 characters).' };
    if (addr.length < 8) return { ok: false, message: 'Type PRJ Logistics Ltd registered office address.' };
    if (email && !validEmail(email)) return { ok: false, message: 'The email address does not look right.' };
    if (!sig) return { ok: false, message: 'Sign in the box first.' };
    const id = 'AG' + Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase(), now = new Date();
    props().setProperty('agr_prj_no', no); props().setProperty('agr_prj_addr', addr);
    const r = [id, now.toISOString(), by, 'Waiting', AGR_VERSION, no, safeCell(addr), safeCell(name), safeCell(pos), sig, now.toISOString(), safeCell(email), '', '', '', '', '', '', '', '', '', '', '', new Date(now.getTime() + AGR_DAYS * 86400000).toISOString()];
    sh.appendRow(r);
    let emailed = false;
    if (email && d.sendEmail) {
      const link = agrLink(id);
      try {
        MailApp.sendEmail({ to: email, subject: 'Please sign: ' + AGR_TITLE + ' - PRJ Logistics Ltd', name: COMPANY, replyTo: OWNER_EMAIL,
          htmlBody: '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0E1726;max-width:560px"><p>Hello,</p><p>As discussed, here is our ' + esc(AGR_TITLE) + ' between PRJ Logistics Ltd and ' + esc(AGR_PARTY) + '. It is already signed by us.</p>' +
            '<p>Please read it and sign online. It takes about 2 minutes, on a phone or a computer:</p><p><a href="' + link + '" style="display:inline-block;background:#77B72B;color:#0E1726;font-weight:bold;padding:12px 22px;border-radius:10px;text-decoration:none">Read and sign the agreement</a></p>' +
            '<p style="font-size:13px;color:#5E6B7C">The link works for ' + AGR_DAYS + ' days. When you sign, both companies get the signed PDF by email.</p><p>Kind regards,<br>' + esc(name) + '<br>PRJ Logistics Ltd</p></div>',
          body: 'Please read and sign the agreement here: ' + link });
        emailed = true;
      } catch (e) {}
    }
    return { ok: true, item: agrSummary(r), link: agrLink(id), emailed: emailed };
  }
  if (d.action === 'admin_agr_defaults') return { ok: true, prjNo: props().getProperty('agr_prj_no') || '', prjAddr: props().getProperty('agr_prj_addr') || '' };
  const f = agrFind(d.id);
  if (!f) return { ok: false, message: 'Agreement not found.' };
  if (d.action === 'admin_agr_cancel') {
    if (String(f.r[3]) === 'Signed') return { ok: false, message: 'A signed agreement cannot be withdrawn here. End it with 30 days\' written notice (clause 6.1).' };
    f.sh.getRange(f.row, 4).setValue('Cancelled');
    return { ok: true };
  }
  if (d.action === 'admin_agr_pdf') return { ok: true, name: agrPdfName(f.r), pdf: Utilities.base64Encode(buildAgreementPdf(f.r)), signed: String(f.r[3]) === 'Signed' };
  return { ok: false, message: 'Unknown action.' };
}
/* ===================== GMT partner portal (gmt.html): GMT logs in, sees the jobs they invoice, writes what the CX driver cost,
   their invoice to the customer and payments; both sides see the same split. No customer emails or phone numbers are shown. ===================== */
const PARTNER = 'gmt';
function makePartnerToken() {
  const exp = Date.now() + SESSION_DAYS * 86400000, ver = props().getProperty('ver_partner_' + PARTNER) || '1';
  const body = 'p|' + PARTNER + '|' + exp + '|' + ver;
  return body + '|' + sign(body);
}
function checkPartnerToken(key) {
  const p = String(key || '').split('|');
  if (p.length !== 5 || p[0] !== 'p' || p[1] !== PARTNER) return false;
  if (!(Number(p[2]) > Date.now()) || p[3] !== (props().getProperty('ver_partner_' + PARTNER) || '1')) return false;
  if (!props().getProperty('pw_partner_' + PARTNER)) return false;
  return sign(p.slice(0, 4).join('|')) === p[4];
}
function partnerSetPassword(d, by) {
  const pw = String(d.password || '');
  if (d.off) { props().deleteProperty('pw_partner_' + PARTNER); props().setProperty('ver_partner_' + PARTNER, String(Number(props().getProperty('ver_partner_' + PARTNER) || '1') + 1)); return { ok: true, set: false }; }
  if (pw.length < 10) return { ok: false, message: 'The password must be at least 10 characters.' };
  const salt = Utilities.getUuid();
  props().setProperty('pw_partner_' + PARTNER, salt + ':' + hashPassword(salt, pw));
  props().setProperty('ver_partner_' + PARTNER, String(Number(props().getProperty('ver_partner_' + PARTNER) || '1') + 1));
  try { logUpload('-', 'GMT portal password set by ' + by, by, 0); } catch (e) {}
  return { ok: true, set: true };
}
function partnerRow(j) {
  return { id: j.id, jobNo: j.jobNo, collectAt: j.collectAt, deliverBy: j.deliverBy, date: j.date, customer: j.customer, from: j.from, to: j.to, custRef: j.custRef, partnerRef: j.partnerRef, status: j.status, notes: j.notes,
    price: j.price, cost: j.cost, costByGmt: j.costByGmt, base: j.base, left: j.left, share: j.share,
    prjPart: Math.round(j.left * j.share) / 100, gmtPart: Math.round((j.left - Math.round(j.left * j.share) / 100) * 100) / 100,
    gmtInvNo: j.gmtInvNo, gmtInvNet: j.gmtInvNet, gmtInvVat: j.gmtInvVat, gmtNote: j.gmtNote, gmtUpdatedAt: j.gmtUpdatedAt,
    priceMismatch: j.priceMismatch, photos: j.photos, delivered: j.sentAt };
}
function handlePartner(d) {
  if (d.action === 'partner_login') {
    const cache = CacheService.getScriptCache(), fails = Number(cache.get('lf_partner') || 0);
    if (fails >= 10) return { ok: false, message: 'Too many wrong attempts. Try again in 10 minutes.' };
    const stored = props().getProperty('pw_partner_' + PARTNER), user = String(d.username || '').toLowerCase().replace(/[^a-z0-9]/g, '');   // "Trident Professional Services Ltd" -> tridentprofessionalservicesltd
    if (stored && ['tridentprofessionalservicesltd', 'tridentprofessionalservices', 'tridentltd', 'trident', PARTNER].indexOf(user) >= 0 && String(d.password || '')) {
      const salt = stored.split(':')[0];
      if (hashPassword(salt, String(d.password)) === stored.slice(salt.length + 1)) { cache.remove('lf_partner'); return { ok: true, token: makePartnerToken() }; }
    }
    cache.put('lf_partner', String(fails + 1), 600);
    return { ok: false, message: 'Wrong username or password.' };
  }
  if (!checkPartnerToken(d.key)) return { ok: false, login: true, message: 'Please log in again.' };
  if (d.action === 'partner_jobs') return { ok: true, items: brokerList().filter(j => j.billing === 'gmt').map(partnerRow) };
  if (d.action === 'partner_photo') {   // GMT adds the delivery photo; PRJ then sends it to the customer from the admin panel with one click
    const f = brokerFind(cleanText(d.id, 20));
    if (!f) return { ok: false, message: 'Job not found. Refresh the list.' };
    const job = brokerRow(f.r);
    if (job.billing !== 'gmt') return { ok: false, message: 'Job not found. Refresh the list.' };
    const pics = Array.isArray(d.photos) ? d.photos.slice(0, 6) : [];
    if (!pics.length) return { ok: false, message: 'Add a photo first.' };
    const sp = brokerSavePhotos(f, job, pics, Array.isArray(d.kinds) ? pics.map((p, i) => ['pod', 'both'].indexOf(d.kinds[i]) >= 0 ? d.kinds[i] : 'parcel') : (d.kind === 'pod' ? 'pod' : 'parcel'));
    if (sp.error) return { ok: false, message: sp.error };
    if (['New', 'Sent to GMT', 'Collected'].indexOf(job.status) >= 0) { f.sh.getRange(f.n, 10).setValue('Delivered'); f.r[9] = 'Delivered'; }
    f.sh.getRange(f.n, 16, 1, 2).setValues([[new Date(), 'GMT']]);
    try { notifyPhones('📷 GMT added the delivery photo\n' + job.customer + ' · ' + job.from.split(',')[0] + ' → ' + job.to.split(',')[0] + '\nOpen GMT jobs in the admin panel and press “Email photo to customer”.'); } catch (e) {}
    return { ok: true, item: partnerRow(brokerRow(f.r)) };
  }
  if (d.action === 'partner_save') {
    const f = brokerFind(cleanText(d.id, 20));
    if (!f) return { ok: false, message: 'Job not found. Refresh the list.' };
    const job = brokerRow(f.r);
    if (job.billing !== 'gmt') return { ok: false, message: 'Job not found. Refresh the list.' };
    const it = d.item || {}, num = v => String(v == null ? '' : v).trim() === '' ? '' : priceNum(v), day = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '';
    const cost = num(it.cost), net = '';   // GMT cannot change the invoice price
    if ((cost !== '' && cost > 100000) || (net !== '' && net > 100000)) return { ok: false, message: 'Check the amounts.' };
    const vat = num(it.invVat) === '' ? 0 : num(it.invVat);   // amounts in the portal are without VAT
    if (cost !== '') { f.sh.getRange(f.n, 9).setValue(cost); f.r[8] = cost; }
    const keep = (k, i, v) => it[k] === undefined ? (f.r[i] == null ? '' : f.r[i]) : v;   // fields not sent are kept
    const vals = [keep('invNo', 24, safeCell(cleanText(it.invNo, 40))), keep('invNet', 25, net), keep('invNet', 26, vat), keep('custPaid', 27, day(it.custPaid)), keep('paidUs', 28, day(it.paidUs)),
      keep('note', 29, safeCell(String(it.note || '').replace(/\r/g, '').trim().slice(0, 800))), new Date(), cost !== '' ? 'yes' : (f.r[31] || '')];
    f.sh.getRange(f.n, 25, 1, 8).setValues([vals]);
    vals.forEach((v, i) => { f.r[24 + i] = v; });
    const st = String(it.status || '');
    if (st && st !== job.status && ['Sent to GMT', 'Collected', 'Delivered'].indexOf(st) >= 0 && ['Invoiced', 'Paid', 'Cancelled'].indexOf(job.status) < 0) { f.sh.getRange(f.n, 10).setValue(st); f.r[9] = st; }
    f.sh.getRange(f.n, 16, 1, 2).setValues([[new Date(), 'GMT']]);
    const nj = brokerRow(f.r);
    try { notifyPhones('🤝 GMT updated a job\n' + nj.customer + ' · ' + nj.from.split(',')[0] + ' → ' + nj.to.split(',')[0] + '\nCX driver ' + priceText(nj.cost) + ' · our share ' + priceText(nj.invoiceGmtGross) + (nj.paidUs ? '\nGMT says they paid us on ' + nj.paidUs : '')); } catch (e) {}
    return { ok: true, item: partnerRow(nj) };
  }
  return { ok: false, message: 'Unknown action.' };
}
function brokerFind(id) {
  const sh = brokerSheet(), rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) if (String(rows[i][0]) === String(id)) return { sh: sh, n: i + 1, r: rows[i] };
  return null;
}
function brokerSave(d, by) {
  const it = d.item || {};
  const date = String(it.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, message: 'Choose the date.' };
  const customer = cleanText(it.customer, 100), email = cleanText(it.email, 120), from = cleanText(it.from, 200), to = cleanText(it.to, 200);
  if (!customer) return { ok: false, message: 'Write the customer.' };
  if (email && !validEmail(email)) return { ok: false, message: 'The customer email does not look right.' };
  if (!from || !to) return { ok: false, message: 'Write where from and where to.' };
  const price = String(it.price == null ? '' : it.price).trim() === '' ? 0 : priceNum(it.price), cost = String(it.cost == null ? '' : it.cost).trim() === '' ? 0 : priceNum(it.cost);
  if (price > 100000 || cost > 100000) return { ok: false, message: 'Check the prices.' };
  const status = BROKER_STATUS.indexOf(String(it.status)) >= 0 ? String(it.status) : 'New';
  const vals = [safeCell(date), safeCell(customer), safeCell(email), safeCell(cleanText(it.phone, 40)), safeCell(from), safeCell(to), price, cost, status,
    safeCell(String(it.notes || '').replace(/\r/g, '').trim().slice(0, 1000)), safeCell(cleanText(it.partnerRef, 60))];
  const vat = ['none', 'standard', 'flat'].indexOf(String(it.vat)) >= 0 ? String(it.vat) : 'none';
  const flat = vat === 'flat' ? priceNum(it.flatRate) : 0;
  if (vat === 'flat' && !(flat > 0 && flat < 30)) return { ok: false, message: 'Write the flat rate %, e.g. 16.5' };
  const share = String(it.share == null ? '' : it.share).trim() === '' ? 50 : priceNum(it.share);
  if (!(share > 0 && share <= 100)) return { ok: false, message: 'Our share must be between 1 and 100%.' };
  const vatVals = [vat, it.costVatOn ? 'yes' : 'no', flat, it.billing === 'gmt' ? 'gmt' : 'us', share];
  const hhmm = v => { const m = String(v || '').trim().match(/^(\d{1,2})[:.](\d{2})$/); return m && +m[1] < 24 && +m[2] < 60 ? ('0' + m[1]).slice(-2) + ':' + m[2] : ''; };
  const times = ["'" + hhmm(it.collectAt), "'" + hhmm(it.deliverBy)].map(x => x === "'" ? '' : x);   // kept as text, so the sheet does not turn 09:30 into a date
  const now = new Date();
  if (it.id) {
    const f = brokerFind(it.id);
    if (!f) return { ok: false, message: 'Not found. Refresh the list.' };
    const r = [f.r[0]].concat(vals, [f.r[12] || '', f.r[13] || '', f.r[14] || now, now, by, safeCell(cleanText(it.custRef, 60)), safeCell(cleanText(it.partner, 40) || 'GMT')]).concat(vatVals);
    f.sh.getRange(f.n, 1, 1, 24).setValues([r]);
    f.sh.getRange(f.n, 34, 1, 2).setValues([times]);
    const full = r.concat(f.r.slice(24)); while (full.length < 35) full.push(''); full[33] = times[0].replace(/^'/, ''); full[34] = times[1].replace(/^'/, '');
    return { ok: true, item: brokerRow(full) };
  }
  const r = [Utilities.getUuid().replace(/-/g, '').slice(0, 10)].concat(vals, ['', '', now, now, by, safeCell(cleanText(it.custRef, 60)), safeCell(cleanText(it.partner, 40) || 'GMT')]).concat(vatVals, ['', '', '', '', '', '', '', '', brokerNextNo(brokerSheet().getDataRange().getValues().slice(1))], times);
  brokerSheet().appendRow(r);
  return { ok: true, item: brokerRow(r.map(v => typeof v === 'string' ? v.replace(/^'(\d\d:\d\d)$/, '$1') : v)) };
}
function brokerStatus(d, by) {
  const f = brokerFind(cleanText(d.id, 20));
  if (!f) return { ok: false, message: 'Not found. Refresh the list.' };
  const st = String(d.status || '');
  if (BROKER_STATUS.indexOf(st) < 0) return { ok: false, message: 'Unknown status.' };
  f.sh.getRange(f.n, 10).setValue(st);
  f.sh.getRange(f.n, 16, 1, 2).setValues([[new Date(), by]]);
  f.r[9] = st;
  return { ok: true, item: brokerRow(f.r) };
}
function brokerDelete(id) {
  const f = brokerFind(cleanText(id, 20));
  if (!f) return { ok: false, message: 'Not found. Refresh the list.' };
  f.sh.deleteRow(f.n);
  return { ok: true };
}
/* new photos (JPEG, made small in the browser) are kept with the job; the email goes to the customer with them attached */
/* delivery photos of a brokered job: named BRK-<ID>-Delivered-... so they can be found again and attached to the customer's email */
function brokerPhotoRef(job) { return 'BRK-' + String(job.id).toUpperCase(); }
function brokerSavePhotos(f, job, pics, kind) {   // kind 'pod' = photo of the signed POD document, otherwise the delivered parcel
  const blobs = [], urls = job.photos.slice(), stamp = Utilities.formatDate(new Date(), 'Europe/London', 'yyyyMMdd-HHmm');
  for (let i = 0; i < pics.length; i++) {
    const b64 = String(pics[i] || '').replace(/^data:image\/\w+;base64,/, '');
    if (!/^[A-Za-z0-9+/=]+$/.test(b64)) return { error: 'Photo ' + (i + 1) + ' could not be read.' };
    if (b64.length > 4000000) return { error: 'Photo ' + (i + 1) + ' is too big.' };
    if (urls.length >= 10) return { error: 'Up to 10 photos for one job.' };
    const k = Array.isArray(kind) ? kind[i] : kind;   // one kind for all, or one per photo
    const blob = Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', brokerPhotoRef(job) + (k === 'pod' ? '-POD-' : k === 'both' ? '-BOTH-' : '-Delivered-') + stamp + '-' + (urls.length + 1) + '.jpg');
    try { const file = getPodFolder().createFile(blob); urls.push(file.getUrl() + (k === 'pod' ? '#pod' : k === 'both' ? '#both' : '')); blobs.push(blob); } catch (e) { return { error: 'Could not save the photo.' }; }
  }
  f.sh.getRange(f.n, 13).setValue(urls.join(' '));
  f.r[12] = urls.join(' ');
  return { blobs: blobs, urls: urls };
}
async function brokerPod(d, by) {
  const f = brokerFind(cleanText(d.id, 20));
  if (!f) return { ok: false, message: 'Not found. Refresh the list.' };
  const job = brokerRow(f.r), pics = Array.isArray(d.photos) ? d.photos.slice(0, 6) : [];
  let stored = [];   // photos saved before (by GMT in the partner portal, or with "Only save the photo")
  if (d.send) try { stored = (await findFiles(brokerPhotoRef(job))).slice(0, 8).map(x => x.getBlob()); } catch (e) {}
  const sp = brokerSavePhotos(f, job, pics);
  if (sp.error) return { ok: false, message: sp.error };
  const urls = sp.urls, blobs = stored.concat(sp.blobs).slice(0, 8);
  if (!d.send) { f.sh.getRange(f.n, 16, 1, 2).setValues([[new Date(), by]]); return { ok: true, item: brokerRow(f.r) }; }
  const to = cleanText(d.to || job.email, 120);
  if (!validEmail(to)) return { ok: false, message: 'Add the customer email first.' };
  if (!blobs.length && !urls.length) return { ok: false, message: 'Add a photo of the delivery first.' };
  const first = cleanText(d.name, 60);
  const note = String(d.note || '').replace(/\r/g, '').trim().slice(0, 1000);
  const recv = cleanText(d.receivedBy, 80), when = cleanText(d.when, 60);
  const refTxt = job.custRef ? ' (your ref ' + job.custRef + ')' : '';
  const rows = [['Collected from', job.from], ['Delivered to', job.to]];
  if (when) rows.push(['Delivered', when]);
  if (recv) rows.push(['Received by', recv]);
  if (job.custRef) rows.push(['Your reference', job.custRef]);
  if (job.jobNo) rows.push(['Our job no', String(job.jobNo)]);
  const table = '<table style="border-collapse:collapse;margin:12px 0;font-size:15px">' + rows.map(x => '<tr><td style="padding:4px 14px 4px 0;color:#5E6B7C;vertical-align:top">' + esc(x[0]) + '</td><td style="padding:4px 0"><b>' + esc(x[1]) + '</b></td></tr>').join('') + '</table>';
  const nPod = blobs.filter(b => /-POD-/.test(b.getName())).length, nBoth = blobs.filter(b => /-BOTH-/.test(b.getName())).length, nPar = blobs.length - nPod - nBoth;
  const what = [nBoth ? 'a photo of the delivered goods with the signed proof of delivery' : '', nPod ? 'the signed proof of delivery' : '', nPar ? (nPar > 1 ? 'photos' : 'a photo') + ' of the delivered goods' : ''].filter(Boolean).join(' and ');
  const links = !blobs.length ? '<p>Photos: ' + urls.map((u, i) => '<a href="' + esc(u) + '">photo ' + (i + 1) + '</a>').join(', ') + '</p>' : '<p>Attached to this email: ' + what + '.</p>';
  const html = '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0E1726;max-width:560px">' +
    '<h2 style="margin:0 0 8px">Your delivery is complete</h2>' + (first ? '<p>Hello ' + esc(first) + ',</p>' : '<p>Hello,</p>') +
    '<p>Your consignment' + esc(refTxt) + ' has been delivered.</p>' + table + (note ? '<p>' + esc(note).replace(/\n/g, '<br>') + '</p>' : '') + links +
    '<p>Thank you for choosing us. Questions? Reply to this email or call us on ' + esc(PHONE) + '.<br>' + COMPANY + '</p></div>';
  sendCustomerMail({
    to: to, subject: 'Delivered: ' + job.from.split(',')[0] + ' to ' + job.to.split(',')[0] + refTxt,
    htmlBody: html, body: 'Your delivery is complete.\nCollected from: ' + job.from + '\nDelivered to: ' + job.to + (recv ? '\nReceived by: ' + recv : '') + (note ? '\n\n' + note : '') + (blobs.length ? '' : '\nPhotos: ' + urls.join(' ')),
    name: COMPANY, replyTo: OWNER_EMAIL, bcc: d.copy ? OWNER_EMAIL : '', attachments: blobs
  });
  const now = new Date();
  const st = ['New', 'Sent to GMT', 'Collected'].indexOf(job.status) >= 0 ? 'Delivered' : job.status;
  f.sh.getRange(f.n, 10).setValue(st); f.sh.getRange(f.n, 14, 1, 4).setValues([[now, f.r[14] || now, now, by]]);
  f.r[9] = st; f.r[13] = now;
  if (!job.email) { f.sh.getRange(f.n, 4).setValue(safeCell(to)); f.r[3] = to; }
  return { ok: true, item: brokerRow(f.r), sentTo: to };
}

/* ===================== spending: fuel, ULEZ, charges, parking, repairs... (admin panel "Spending" tab) =====================
   Sheet "Spending": ID | Date | Who | Category | Amount | Paid | Notes | Vehicle | Added | Updated | By */
const SPEND_CATS = ['Fuel', 'ULEZ', 'Congestion Charge', 'Dart Charge', 'Parking', 'Tolls', 'Repairs & service', 'Tyres', 'Van wash', 'Equipment', 'Phone', 'Insurance', 'Other'];
function spendSheet() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('Spending');
  if (!sh) { sh = ss.insertSheet('Spending'); sh.appendRow(['ID', 'Date', 'Who', 'Category', 'Amount', 'Paid', 'Notes', 'Vehicle', 'Added', 'Updated', 'By']); }
  return sh;
}
function spendRow(r) {
  const d = r[1] instanceof Date ? Utilities.formatDate(r[1], 'Europe/London', 'yyyy-MM-dd') : String(r[1] || '');
  return { id: String(r[0]), date: d, who: String(r[2] || ''), category: String(r[3] || ''), amount: priceNum(r[4]), paid: String(r[5]) === 'yes', notes: String(r[6] || ''), vehicle: String(r[7] || ''), addedAt: isoOf(r[8]), updatedAt: isoOf(r[9]), by: String(r[10] || '') };
}
function spendList() {
  return spendSheet().getDataRange().getValues().slice(1).filter(r => r[0]).map(spendRow)
    .sort((a, b) => (a.date + a.addedAt).localeCompare(b.date + b.addedAt));
}
function spendSave(d, by) {
  const it = d.item || {};
  const date = String(it.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, message: 'Choose the date.' };
  const people = Object.keys(USERS).map(u => String(USERS[u].name));
  const who = cleanText(it.who, 40);
  if (people.indexOf(who) < 0) return { ok: false, message: 'Choose who paid.' };
  const category = cleanText(it.category, 40);
  if (!category) return { ok: false, message: 'Choose what it was for.' };
  const amount = priceNum(it.amount);
  if (!(amount > 0) || amount > 100000) return { ok: false, message: 'Enter the amount, e.g. 65.40' };
  const vals = [safeCell(date), safeCell(who), safeCell(category), amount, it.paid ? 'yes' : 'no', safeCell(cleanText(it.notes, 300)), safeCell(cleanText(it.vehicle, 20).toUpperCase())];
  const sh = spendSheet(), rows = sh.getDataRange().getValues(), now = new Date();
  if (it.id) {
    for (let i = 1; i < rows.length; i++) if (String(rows[i][0]) === String(it.id)) {
      const r = [rows[i][0]].concat(vals, [rows[i][8] || now, now, by]);
      sh.getRange(i + 1, 1, 1, 11).setValues([r]);
      return { ok: true, item: spendRow(r) };
    }
    return { ok: false, message: 'Not found. Refresh the list.' };
  }
  const r = [Utilities.getUuid().replace(/-/g, '').slice(0, 10)].concat(vals, [now, now, by]);
  sh.appendRow(r);
  return { ok: true, item: spendRow(r) };
}
function spendPaid(id, paid, by) {
  const sh = spendSheet(), rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) if (String(rows[i][0]) === String(id)) {
    sh.getRange(i + 1, 6).setValue(paid ? 'yes' : 'no'); sh.getRange(i + 1, 10, 1, 2).setValues([[new Date(), by]]);
    const r = rows[i].slice(); r[5] = paid ? 'yes' : 'no'; return { ok: true, item: spendRow(r) };
  }
  return { ok: false, message: 'Not found.' };
}
function spendDelete(id) {
  const sh = spendSheet(), rows = sh.getDataRange().getValues();
  for (let i = rows.length - 1; i >= 1; i--) if (String(rows[i][0]) === String(id)) { sh.deleteRow(i + 1); return { ok: true }; }
  return { ok: false, message: 'Not found.' };
}

/* ===================== outreach list: local businesses we email (admin panel, "Outreach" tab) =====================
   Sheet "Outreach": ID | Company | Email | Phone | Area | Type | Ltd | Status | Emailed | Follow-up | Replied | Note | Added | Updated | By
   Status: todo, emailed, followup, replied, customer, no, stop ("stop" = asked us not to contact them again: keep the row so nobody emails them again). */
const OUTREACH_SHEET = 'Outreach';
const OUTREACH_STATUS = ['todo', 'emailed', 'followup', 'replied', 'customer', 'no', 'stop'];
function outreachSheet() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(OUTREACH_SHEET);
  if (!sh) { sh = ss.insertSheet(OUTREACH_SHEET); sh.appendRow(['ID', 'Company', 'Email', 'Phone', 'Area', 'Type', 'Ltd', 'Status', 'Emailed', 'Follow-up', 'Replied', 'Note', 'Added', 'Updated', 'By']); }
  return sh;
}
function outreachRow(r) {
  return { id: String(r[0]), name: String(r[1] || ''), email: String(r[2] || ''), phone: String(r[3] || ''), area: String(r[4] || ''), sector: String(r[5] || ''),
    ltd: String(r[6]) === 'yes', status: String(r[7] || 'todo'), emailedAt: isoOf(r[8]), followupAt: isoOf(r[9]), repliedAt: isoOf(r[10]), note: String(r[11] || ''),
    addedAt: isoOf(r[12]), updatedAt: isoOf(r[13]), by: String(r[14] || ''), emails: (function () { try { return JSON.parse(String(r[15] || '[]')) || []; } catch (e) { return []; } })() };
}
function allOutreach() { return outreachSheet().getDataRange().getValues().slice(1).filter(r => r[0]).map(outreachRow); }
function outNorm(s) { return String(s || '').toLowerCase().replace(/\b(ltd|limited|llp|plc|uk|the)\b/g, '').replace(/[^a-z0-9]/g, ''); }
function outDomain(e) { const m = /@([^@\s]+)$/.exec(String(e || '').toLowerCase()); return m && !/^(gmail|googlemail|hotmail|outlook|yahoo|icloud|btinternet|live|aol|sky)\./.test(m[1]) ? m[1] : ''; }
function outreachDup(list, name, email, skipId) {
  const n = outNorm(name), em = String(email || '').trim().toLowerCase(), dm = outDomain(email);
  return list.find(x => x.id !== skipId && ((n && outNorm(x.name) === n) || (em && x.email.toLowerCase() === em) || (dm && outDomain(x.email) === dm))) || null;
}
function outreachSave(d, by) {
  const it = d.item || {};
  const name = cleanText(it.name, 120), email = cleanText(it.email, 160);
  if (!name && !it.id) return { ok: false, message: 'Add the company name.' };
  if (email && !validEmail(email)) return { ok: false, message: 'Check the email address.' };
  const sh = outreachSheet(), rows = sh.getDataRange().getValues(), list = rows.slice(1).filter(r => r[0]).map(outreachRow);
  const now = new Date();
  if (it.id) {
    if (it.name !== undefined || it.email !== undefined) {   // editing: the new name or email must not belong to another company on the list
      const cur = list.find(x => x.id === String(it.id)) || {};
      const dup = outreachDup(list, it.name !== undefined ? name : cur.name, it.email !== undefined ? email : cur.email, String(it.id));
      if (dup) return { ok: false, duplicate: true, message: dup.name + ' is already on the list with this name or email.' };
    }
    for (let i = 1; i < rows.length; i++) if (String(rows[i][0]) === String(it.id)) {
      const r = rows[i].slice(); while (r.length < 15) r.push('');
      if (it.name !== undefined && name) r[1] = safeCell(name);
      if (it.email !== undefined) r[2] = safeCell(email);
      if (it.phone !== undefined) r[3] = safeCell(cleanText(it.phone, 40));
      if (it.area !== undefined) r[4] = safeCell(cleanText(it.area, 80));
      if (it.sector !== undefined) r[5] = safeCell(cleanText(it.sector, 60));
      if (it.ltd !== undefined) r[6] = it.ltd ? 'yes' : '';
      if (it.status !== undefined) {
        const st = String(it.status);
        if (OUTREACH_STATUS.indexOf(st) < 0) return { ok: false, message: 'Unknown status.' };
        r[7] = st;
        if (st === 'emailed' && !r[8]) r[8] = now;
        if (st === 'followup' && !r[9]) r[9] = now;
        if (st === 'replied' && !r[10]) r[10] = now;
      }
      if (it.note !== undefined) r[11] = safeCell(String(it.note || '').slice(0, 400));
      r[13] = now; r[14] = by;
      sh.getRange(i + 1, 1, 1, 15).setValues([r.slice(0, 15)]);
      return { ok: true, item: outreachRow(r) };
    }
    return { ok: false, message: 'Not found. Refresh the list.' };
  }
  const dup = outreachDup(list, name, email, '');
  if (dup) return { ok: false, duplicate: true, message: dup.name + ' is already on the list.' };
  const id = Utilities.getUuid().replace(/-/g, '').slice(0, 10);
  const r = [id, safeCell(name), safeCell(email), safeCell(cleanText(it.phone, 40)), safeCell(cleanText(it.area, 80)), safeCell(cleanText(it.sector, 60)),
    it.ltd ? 'yes' : '', 'todo', '', '', '', '', now, now, by];
  sh.appendRow(r);
  return { ok: true, item: outreachRow(r) };
}
function outreachBulk(d, by) {
  const lines = Array.isArray(d.lines) ? d.lines.slice(0, 300) : [];
  const sh = outreachSheet(), list = sh.getDataRange().getValues().slice(1).filter(r => r[0]).map(outreachRow);
  let added = 0, skipped = 0;
  lines.forEach(l => {
    const name = cleanText(l && l.name, 120), email = cleanText(l && l.email, 160);
    if (!name || (email && !validEmail(email)) || outreachDup(list, name, email, '')) { skipped++; return; }
    const now = new Date(), id = Utilities.getUuid().replace(/-/g, '').slice(0, 10);
    const r = [id, safeCell(name), safeCell(email), safeCell(cleanText(l.phone, 40)), safeCell(cleanText(l.area, 40) || 'Other'), safeCell(cleanText(l.sector, 60)),
      /\b(ltd|limited|llp|plc)\b/i.test(name) ? 'yes' : '', 'todo', '', '', '', '', now, now, by];
    sh.appendRow(r); list.push(outreachRow(r)); added++;
  });
  return { ok: true, added: added, skipped: skipped };
}
/* Email to a company on the Outreach list, sent by our system from contact@ (with our logo and company details at the bottom).
   UK rules (PECR): a limited company can be emailed about our services, with an easy way to say no; a sole trader or partnership
   only with their consent, so the panel asks you to confirm when the company is not ticked as Ltd. "stop" = never email again. */
const FULL_NAMES = { Patryk: 'Patryk Forgiel', Pawel: 'Pawel Jasinski' };   // used to sign emails to companies
function outreachEmail(d, who) {
  const signers = Object.keys(USERS).map(u => String(USERS[u].name));
  if (d.signAs && signers.indexOf(String(d.signAs)) >= 0) who = String(d.signAs);   // sign as Patryk or Pawel
  const fullName = FULL_NAMES[who] || who;
  const id = cleanText(d.id, 20), subject = cleanText(d.subject, 150), body = String(d.body || '').replace(/\r/g, '').trim().slice(0, 5000);
  if (!subject || body.length < 20) return { ok: false, message: 'Write the subject and the message.' };
  const sh = outreachSheet(), rows = sh.getDataRange().getValues();
  let i = 1;
  for (; i < rows.length; i++) if (String(rows[i][0]) === id) break;
  if (i >= rows.length) return { ok: false, message: 'Not found. Refresh the list.' };
  const it = outreachRow(rows[i]);
  if (!validEmail(it.email)) return { ok: false, message: 'This company has no email address.' };
  if (it.status === 'stop' || it.status === 'no') return { ok: false, message: it.name + ' asked not to be contacted.' };
  if (!it.ltd && !d.notLtdOk) return { ok: false, needsConfirm: true, message: it.name + ' is not ticked as a Ltd company. Sole traders and partnerships can only be emailed if they agreed to it (e.g. you met them at networking). Send anyway?' };
  const cache = CacheService.getScriptCache(), dk = 'oe_' + Utilities.formatDate(new Date(), 'Europe/London', 'yyyyMMdd'), n = Number(cache.get(dk) || 0);
  if (n >= 40) return { ok: false, message: 'That is 40 emails today. Send the rest tomorrow, so our emails do not end up in spam.' };
  cache.put(dk, String(n + 1), 86400);
  const town = String(it.area || '').split(',')[0].trim();
  const fill = t => String(t).replace(/\{company\}/gi, it.name).replace(/\{me\}/gi, fullName || '').replace(/\{town\}/gi, town && town !== 'Other' ? town : 'your area');
  const txt = fill(body), subj = fill(subject);
  // plain text -> tidy email: paragraphs, "Heading:" lines in bold, "- item" lines as a bullet list, links clickable
  const link = t => t.replace(/(https?:\/\/[^\s<]+|(?:www\.)?prjlogistics\.co\.uk[^\s<]*?)(?=[.,;)]?(\s|$))/g, u => '<a href="' + (/^https?:/.test(u) ? u : 'https://' + u.replace(/^(?!www\.)/, 'www.')) + '" style="color:#3F6E10">' + u + '</a>');
  const htmlText = txt.split(/\n\s*\n/).map(block => {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    let out = '', items = [];
    const flush = () => { if (items.length) { out += '<ul style="margin:4px 0 0;padding-left:20px">' + items.map(x => '<li style="margin:3px 0">' + link(esc(x)) + '</li>').join('') + '</ul>'; items = []; } };
    lines.forEach(l => {
      const m = /^[-•*]\s+(.*)$/.exec(l);
      if (m) items.push(m[1]);
      else { flush(); out += (out ? '<br>' : '') + (/:$/.test(l) && l.length < 60 ? '<b>' + esc(l) + '</b>' : link(esc(l))); }
    });
    flush();
    return '<p style="margin:0 0 14px">' + out + '</p>';
  }).join('');
  const sign = (fullName ? '<b>' + esc(fullName) + '</b><br>Director<br>' : '') + esc(COMPANY) + '<br>' + esc(PHONE) + ' · +44 7598 888192 (WhatsApp)<br><a href="' + SITE_URL + '" style="color:#3F6E10">prjlogistics.co.uk</a>';
  const html = '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#0E1726;max-width:560px">' + htmlText +
    '<p style="margin-top:18px">' + sign + '</p>' +
    '<p style="font-size:12px;color:#8A95A3;margin-top:18px">You are receiving this because ' + esc(it.name) + ' is a local business we would like to work with. If you would rather not hear from us, just reply "stop" and we will not email you again.</p></div>';
  try {
    sendCustomerMail({ to: it.email, subject: subj, htmlBody: html, replyTo: OWNER_EMAIL, name: COMPANY,   // no copy to contact@: the sent emails are kept with the company (admin panel, "See email")
      body: txt + '\n\n' + (fullName ? fullName + '\nDirector\n' : '') + COMPANY + '\n' + PHONE + '\n' + SITE_URL + '\n\nIf you would rather not hear from us, just reply "stop" and we will not email you again.' });
  } catch (e) { logError('Outreach email failed for ' + it.name + ': ' + e); return { ok: false, message: 'The email could not be sent. Please try again later.' }; }
  const r = rows[i].slice(), now = new Date(); while (r.length < 15) r.push('');
  if (it.status === 'todo') { r[7] = 'emailed'; r[8] = now; }
  else if (it.status === 'emailed') { r[7] = 'followup'; r[9] = now; }
  r[11] = safeCell((Utilities.formatDate(now, 'Europe/London', 'd MMM') + ' email: ' + subj + (it.note ? ' | ' + it.note : '')).slice(0, 400));
  r[13] = now; r[14] = who;
  let hist = []; try { hist = JSON.parse(String(rows[i][15] || '[]')) || []; } catch (e) {}
  hist.push({ at: now.toISOString(), to: it.email, subject: subj, body: txt, by: fullName || who });
  if (!sh.getRange(1, 16).getValue()) sh.getRange(1, 16).setValue('Emails sent');
  const saved = r.slice(0, 15).concat([JSON.stringify(hist.slice(-5))]);
  sh.getRange(i + 1, 1, 1, 16).setValues([saved]);
  try { logUpload('-', 'Outreach email to ' + it.name + ': ' + subj, who, 0); } catch (e) {}
  return { ok: true, item: outreachRow(saved) };
}
/* the same email to several companies ticked on the Outreach list ({company} becomes each company's name).
   Skips companies that are not ticked as Ltd, asked not to be contacted, are already customers or replied. Stops at the daily limit. */
function outreachEmailMany(d, who) {
  const ids = Array.isArray(d.ids) ? d.ids.map(x => cleanText(x, 20)).filter(Boolean).slice(0, 20) : [];
  if (!ids.length) return { ok: false, message: 'Tick the companies first.' };
  const subject = cleanText(d.subject, 150), body = String(d.body || '').replace(/\r/g, '').trim();
  if (!subject || body.length < 20) return { ok: false, message: 'Write the subject and the message.' };
  const all = allOutreach(), results = [];
  let limit = false;
  ids.forEach(id => {
    const it = all.find(x => x.id === id);
    if (!it) { results.push({ id: id, name: '?', ok: false, reason: 'not found' }); return; }
    if (limit) { results.push({ id: id, name: it.name, ok: false, reason: 'daily limit (40) reached - send tomorrow' }); return; }
    if (it.status === 'customer' || it.status === 'replied') { results.push({ id: id, name: it.name, ok: false, reason: it.status === 'customer' ? 'already a customer' : 'already replied - write to them yourself' }); return; }
    const r = outreachEmail({ id: id, subject: subject, body: body, signAs: d.signAs }, who);
    if (r.ok) { results.push({ id: id, name: it.name, ok: true, item: r.item }); return; }
    if (/40 emails today/.test(r.message || '')) { limit = true; results.push({ id: id, name: it.name, ok: false, reason: 'daily limit (40) reached - send tomorrow' }); return; }
    results.push({ id: id, name: it.name, ok: false, reason: r.needsConfirm ? 'not ticked as Ltd' : !validEmail(it.email) ? 'no email address' : (it.status === 'stop' || it.status === 'no') ? 'asked not to be contacted' : (r.message || 'not sent') });
  });
  return { ok: true, sent: results.filter(x => x.ok).length, results: results };
}
function outreachDelete(id) {
  const sh = outreachSheet(), rows = sh.getDataRange().getValues();
  for (let i = rows.length - 1; i >= 1; i--) if (String(rows[i][0]) === String(id)) { sh.deleteRow(i + 1); return { ok: true }; }
  return { ok: false, message: 'Not found.' };
}

/* ---------- teamwork: several tasks run one after another, and each worker gets what the earlier ones produced
   (their reports, new companies, drafts) as input. Started from a team recipe or from Wiktoria's plan in the chat.
   Each step counts as one task; everything still waits for "Tak". ---------- */
function aiHandoff(fresh) {
  return fresh.map(i => {
    const d = i.data || {};
    if (i.kind === 'report') return '[report] ' + String(d.body || '').split('\n\nCzego szukał')[0].slice(0, 2500);
    if (i.kind === 'lead') return '- company: ' + i.title + ' (' + [d.sector, d.town, d.email || 'no email', d.why].filter(Boolean).join('; ') + ')';
    return '- ' + i.kind + ': ' + i.title + (d.url ? ' (' + d.url + ')' : '') + '\n' + String(d.body || d.why || '').slice(0, 1500);
  }).join('\n');
}
async function aiTeamRequest(env, ctx, origin, d) {
  const reply = o => new Response(JSON.stringify(o), { headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, CORS) });
  const steps = (Array.isArray(d.steps) ? d.steps : []).filter(s => s && AI_AGENTS[s.agent]).slice(0, 5);
  const name = cleanText(d.name, 80) || 'plan Wiktorii';
  if (!steps.length) return reply({ ok: false, message: 'Brak kroków do zrobienia.' });
  let handoff = '', team = [], done = 0, fail = '';
  for (let k = 0; k < steps.length; k++) {
    const st = steps[k], before = await inSheets(env, ctx, origin, () => aiItems().map(i => i.id));
    const dd = { key: d.key, agent: st.agent, task: Object.assign({}, st.fields || {}, { mode: st.mode, handoff: handoff.slice(-9000), teamIds: team, sit: d.sit || '' }) };
    if (st.agent === 'maks' && st.mode === 'website') dd._site = await aiFetchSite();
    const p = await inSheets(env, ctx, origin, () => aiPrepare(dd));
    if (!p || !p.ok) { fail = (p && p.message) || 'błąd'; break; }
    p.label = 'Zespół „' + name + '” ' + (k + 1) + '/' + steps.length + ': ' + p.label;
    const res = await aiCall(env, p);
    const fresh = await inSheets(env, ctx, origin, () => { aiStore(p, res); return aiItems().filter(i => before.indexOf(i.id) < 0); });
    if (!res.ok) { fail = res.message; break; }
    done++;
    team = team.concat(fresh.filter(i => i.kind === 'lead').map(i => i.id));
    handoff += '\n\n=== From ' + AI_AGENTS[st.agent] + ' (' + p.label + ') ===\n' + aiHandoff(fresh);
  }
  return reply(await inSheets(env, ctx, origin, () => {
    const au = checkAdmin(d); if (!au.ok) return { ok: false, message: au.message };
    aiLog('wiktoria', 'Zespół „' + name + '”: ' + done + ' z ' + steps.length + ' kroków' + (fail ? ' (stop: ' + fail + ')' : ', gotowe'), au.name);
    const s = aiState(); s.team = { done: done, of: steps.length, fail: fail }; if (fail && !done) { s.ok = false; s.message = fail; } return s;
  }));
}

/* ---------- chat with the office: talk to any worker; Wiktoria (office manager) plans the work and hands it out.
   Workers only PROPOSE tasks (lines "TASK: agent | mode | field=value; ..."); the owner starts each one with a click.
   Kept in the hidden setting ai_chat (last 150 messages). Its own daily limit: ai_chat_limit, default 60 messages. ---------- */
const AI_MODEF = {
  wiktoria: { brief: '', weekly: '', backlog: '', month: '', budget: '' },
  logan: { learn: 'topic', warm: '', decision: 'comp', builds: 'town', vetting: 'comp', industry: '', sector: 'sector town count', park: 'place count', new: 'sector town count', profile: 'comp', backload: 'dest count', companies: '', emails: '', brokers: 'town count', tenders: 'town', prices: 'town dest load', grants: 'town', events: 'town', seo: 'town' },
  oliwia: { inbox: 'name text', offer: 'name extra', referral: 'name extra', newsletter: 'text', one: 'extra', tpl: 'sector extra', follow: 'sector extra', reply: 'name text extra', quote: 'name text extra', partner: 'name extra', linkedin: 'sector name extra', thanks: 'name extra', winback: 'sector name extra', xmas: 'name text extra', quotewrite: 'name text extra', contract: 'name text extra', payment: 'name text', welcome: 'name extra', official: 'name text', review: 'name text', issue: 'name text extra' },
  nikodem: { calendar: '', comments: 'text', gbpfull: '', rivals: '', ig: 'topic', fb: 'topic', gbp: 'topic', reel: 'topic', week: 'topic', dotw: 'text', web: 'topic', ads: 'topic', flyer: 'topic', stats: 'text' },
  maks: { guide: 'topic', routes: '', pricing: '', forecast: '', van2: '', monthly: '', clients: '', ideas: '', plan: '', judge: 'idea', goals: '', office: '', website: 'focus' }
};
const AI_MODED = {
  learn: 'find free learning material (guides, e-books, courses) on a topic (topic = the subject)', guide: 'practical guide on a topic applied to our business and numbers (topic = the subject)',
  brief: 'morning brief: what to do today and who does what', weekly: 'Friday summary of the week and next week\'s plan', backlog: 'check for backlog: old drafts, missing follow-ups, leads without email', month: 'plan for the month as tasks per worker', budget: 'review AI usage and costs',
  warm: 'which Outreach companies are warm and the next step for each (reads the list itself)', decision: 'find who decides about deliveries at a company (comp = company)', builds: 'construction projects and developments nearby that will need deliveries', vetting: 'check a company before working for it on credit (comp = company)', industry: 'trade shows and industry events in the next 3 months',
  inbox: 'reply to an email from a customer (text = their email)', offer: 'tailored offer to one company, using Logan\'s profile of it if there is one (name = company)', referral: 'ask a happy customer for a referral', newsletter: 'monthly newsletter to customers (text = news)',
  calendar: 'UK dates and occasions to post about in the next 3 months', comments: 'replies to social media comments (text = the comments)', gbpfull: 'all texts for the Google Business Profile', rivals: 'what local couriers publish (internal only)',
  routes: 'profit by route and customer', pricing: 'are our prices right, cost per mile', forecast: 'forecast for next month', van2: 'when a second van pays off', monthly: 'monthly report for the owners',
  sector: 'find businesses in a sector and town', park: 'find businesses at a business park', new: 'find newly opened businesses', profile: 'research one company before contact', backload: 'find businesses at a delivery destination for a return load', emails: 'find email addresses (and phone, website) for 10 companies on the Outreach list that have no email yet, best-fitting first; it reads the list itself and writes what it finds straight into Outreach. No fields needed: run it several times to cover the list', companies: 'check 10 businesses on Companies House (status, Ltd, number, director); it reads the lists itself: first the office\'s own leads, then companies from the Outreach list not checked yet, and writes the result into each company\'s Outreach note. No fields needed: run it several times to cover the whole list', brokers: 'find courier brokers that use subcontractors', tenders: 'find open courier tenders', prices: 'research market prices for a route', grants: 'find grants and support', events: 'find networking events', seo: 'find business directories and search phrases',
  one: 'a personal first email to each company found by Logan in an earlier step of the same team plan (only inside a team plan, after logan sector, park, new or backload)',
  tpl: 'first-contact email template for a sector', follow: 'follow-up email template for a sector', reply: 'reply to an email from a company (text = their email)', quote: 'follow-up after a price quote (text = quote details)', partner: 'email offering us as a subcontractor to a broker', linkedin: 'LinkedIn messages for a sector', thanks: 'thank-you email asking for a Google review', winback: 'email to win back a past customer', xmas: 'Christmas email (text = holiday hours)', quotewrite: 'price quote email (text = route, load, date, price)', contract: 'offer of regular work', payment: '3 payment reminders (text = invoice no, amount, due date)', welcome: 'welcome email for a new customer', official: 'explain an official letter and reply (text = the letter)', review: 'reply to a Google review (text = the review)', issue: 'message about a problem (text = what happened)',
  ig: 'Instagram post with graphic', fb: 'Facebook post with graphic', gbp: 'Google Business update', reel: 'Reels idea', week: 'plan of 5 posts for the week', dotw: '"delivery of the week" post (text = the job, no customer data)', web: 'website page for Google', ads: 'Google and Facebook ads', flyer: 'leaflet and business card', stats: 'analyse pasted statistics (text = the stats)',
  clients: 'analyse our customers and jobs', ideas: '8 growth ideas', plan: '90-day plan', judge: 'assess an idea (idea = the idea)', goals: 'this week\'s goals for Patryk and Paweł', office: 'review what the AI office has done', website: 'audit the whole website (focus = what to look at)'
};
const AI_PEOPLE = {
  wiktoria: 'Wiktoria, the office manager. You can also do your own tasks (morning brief, weekly summary, backlog check, month plan, AI budget). You plan the work and hand it out to the team: Logan (research and finding businesses), Oliwia (emails and messages), Nikodem (marketing and graphics) and Maks (customer analysis and growth). When the owner asks for something, decide who should do it, explain the plan in a few sentences and propose the tasks',
  logan: 'Logan, the researcher who finds new business customers and information on the internet',
  oliwia: 'Oliwia, who writes emails and messages in English for the company and prepares the daily Outreach pack',
  nikodem: 'Nikodem, who does marketing: posts with graphics, website texts, ads and leaflets',
  maks: 'Maks, the business analyst who looks at customers, numbers and growth ideas'
};
function aiChatGet() { try { return JSON.parse(props().getProperty('ai_chat') || '[]') || []; } catch (e) { return []; } }
function aiChatSave(l) { props().setProperty('ai_chat', JSON.stringify(l.slice(-150))); }
function aiCatalog(only) {
  return Object.keys(AI_MODEF).filter(a => !only || a === only).map(a => a + ':\n' + Object.keys(AI_MODEF[a]).map(m => '  ' + m + ' - ' + AI_MODED[m] + (AI_MODEF[a][m] ? ' [fields: ' + AI_MODEF[a][m].split(' ').join(', ') + ']' : '')).join('\n')).join('\n');
}
function aiChatPrepare(d) {
  const auth = checkAdmin(d);
  if (!auth.ok) return { ok: false, message: auth.message };
  if (!RT.env.ANTHROPIC_API_KEY) return { ok: false, message: 'Brak klucza ANTHROPIC_API_KEY w ustawieniach Cloudflare.' };
  const to = String(d.to || ''), text = String(d.text || '').replace(/\r/g, '').trim().slice(0, 3000);
  if (!AI_PEOPLE[to]) return { ok: false, message: 'Nieznany pracownik.' };
  if (!text) return { ok: false, message: 'Napisz wiadomość.' };
  const lim = Number(props().getProperty('ai_chat_limit')) || 60, key = 'ai_c_' + Utilities.formatDate(new Date(), 'Europe/London', 'yyyy-MM-dd'), used = Number(props().getProperty(key) || 0);
  if (used >= lim) return { ok: false, message: 'Dzienny limit wiadomości (' + lim + ') wykorzystany.' };
  props().setProperty(key, String(used + 1));
  const all = aiChatGet(), past = all.filter(m => m.thread === to).slice(-12);
  all.push({ id: Utilities.getUuid().slice(0, 8), thread: to, from: 'me', by: auth.name, text: text, at: new Date().toISOString() });
  aiChatSave(all);
  const items = aiItems(), name = to.charAt(0).toUpperCase() + to.slice(1);
  let ctx = 'Today: ' + Utilities.formatDate(new Date(), 'Europe/London', 'EEEE d MMMM yyyy HH:mm') + '.\nWhere the business is now (owner\'s words): ' + (props().getProperty('ai_situation') || '(not written yet)') + '\nAI office so far: ' + aiOfficeStats(items);
  try { const o = allOutreach(), st = {}; o.forEach(x => { st[x.status] = (st[x.status] || 0) + 1; }); ctx += '\nOutreach list: ' + o.length + ' companies (' + Object.keys(st).map(k => k + ' ' + st[k]).join(', ') + '). Never emailed Ltd companies with email: ' + outDailyEligible(o, []).length + '.'; } catch (e) {}
  try { const p = outDailyGet(); if (p && p.date === outDailyToday()) ctx += ' Today\'s daily email pack has ' + p.ids.length + ' companies.'; } catch (e) {}
  if (to === 'wiktoria' || to === 'logan' || to === 'oliwia') try {   // the Outreach list itself, so they can talk about real companies
    const o = allOutreach(), unchecked = o.filter(x => !/\[CH /.test(x.note)).length;
    ctx += '\nOutreach companies (name | sector | town | Ltd | status | email? | Companies House note), ' + unchecked + ' not checked on Companies House yet:\n' +
      o.slice(0, 200).map(x => x.name + ' | ' + (x.sector || '') + ' | ' + (String(x.area || '').split(',')[0]) + ' | ' + (x.ltd ? 'Ltd' : 'not Ltd') + ' | ' + x.status + ' | ' + (validEmail(x.email) ? 'email' : 'no email') + ((/\[CH [^\]]*\]/.exec(x.note) || [''])[0] ? ' | ' + (/\[CH [^\]]*\]/.exec(x.note) || [''])[0] : '')).join('\n');
  } catch (e) {}
  if (to === 'wiktoria' || to === 'maks') ctx += '\nBusiness numbers (summary):\n' + aiSnapshot().slice(0, 7000);
  else ctx += '\nYour latest work: ' + (items.filter(i => i.agent === to && i.kind !== 'report').slice(-8).map(i => i.title + ' (' + (i.status === 'ok' ? 'approved' : 'waiting') + ')').join('; ') || 'none yet');
  const convo = past.map(m => (m.from === 'me' ? (m.by || 'Owner') : name) + ': ' + m.text).join('\n');
  const user = ctx + '\n\nConversation so far:\n' + (convo || '(none)') + '\n' + auth.name + ': ' + text + '\n\n' +
    'Reply as ' + name + ' in Polish, friendly and practical, short (under 150 words) unless asked for more. Never say a task is done or running: the owner starts tasks with a click. You cannot browse the internet in this chat: anything that needs checking or searching is done by a task, so propose the task instead of asking the owner to paste data (for example Companies House checks: logan | companies, which reads the Outreach list by itself). ' +
    'Your tasks can also run as a TEAM PLAN: in the listed order, each step gets the results of the earlier ones (for example: logan | sector, then logan | companies, then oliwia | one). Put them in a sensible order. ' + 
    'To propose tasks, add at the very end one line per task, exactly in this form:\nTASK: agent | mode | field=value; field=value\nUse at most 5 TASK lines, only these agents, modes and fields (fields in English or Polish, values without ";" or "|"):\n' + aiCatalog(to === 'wiktoria' ? null : to) + '\nDo not mention the TASK lines in your text.';
  return { ok: true, chat: true, to: to, by: auth.name, format: 'chat', maxTokens: 2500, search: false, system: 'You are ' + AI_PEOPLE[to] + ', in the AI office of this courier company:\n' + AI_FACTS, user: user };
}
function aiChatStore(p, res) {
  const all = aiChatGet(), tasks = [];
  if (!res.ok) { all.push({ id: Utilities.getUuid().slice(0, 8), thread: p.to, from: p.to, text: '(Nie mogę teraz odpowiedzieć: ' + res.message + ')', at: new Date().toISOString(), error: true }); aiChatSave(all); const st = aiState(); st.ok = false; st.message = res.message; return st; }
  const lines = String(res.out.text || '').split('\n'), keep = [];
  lines.forEach(l => {
    if (!/^\s*[-*]?\s*TASK:/i.test(l)) { keep.push(l); return; }   // every TASK line leaves the text, good or not
    const m = l.replace(/^\s*[-*]?\s*TASK:\s*/i, '').split('|').map(x => x.trim());
    const agent = String(m[0] || '').toLowerCase(), mode = String(m[1] || '').toLowerCase(), allowed = Object.prototype.hasOwnProperty.call(AI_MODEF, agent) && Object.prototype.hasOwnProperty.call(AI_MODEF[agent], mode) ? AI_MODEF[agent][mode] : undefined;
    m[3] = m.slice(2).join(' ');
    if (allowed === undefined || tasks.length >= 5 || (p.to !== 'wiktoria' && agent !== p.to)) return;   // a broken or foreign TASK line is dropped
    const fields = {};
    String(m[3] || '').split(';').forEach(kv => { const i = kv.indexOf('='); if (i < 0) return; const k = kv.slice(0, i).trim().toLowerCase(), v = kv.slice(i + 1).trim();
      if (allowed.split(' ').indexOf(k) >= 0 && v) fields[k] = k === 'count' ? String(Math.max(3, Math.min(12, Number(v) || 8))) : v.slice(0, k === 'text' ? 3000 : 300); });
    tasks.push({ agent: agent, mode: mode, fields: fields });
  });
  const text = keep.join('\n').trim() || (tasks.length ? 'Proponuję te zadania:' : '…');
  all.push({ id: Utilities.getUuid().slice(0, 8), thread: p.to, from: p.to, text: text.slice(0, 6000), tasks: tasks, at: new Date().toISOString() });
  aiChatSave(all);
  return aiState();
}
async function aiChatRequest(env, ctx, origin, d) {
  const reply = o => new Response(JSON.stringify(o), { headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, CORS) });
  const p = await inSheets(env, ctx, origin, () => aiChatPrepare(d));
  if (!p || !p.ok) return reply(p || { ok: false, message: 'Server error.' });
  const res = await aiCall(env, p);
  return reply(await inSheets(env, ctx, origin, () => aiChatStore(p, res)));
}

/* ---------- Oliwia's daily pack: Monday to Friday at 7am (ready before 7:30) she picks 10 companies from the Outreach list that were never emailed
   (Ltd, with an email address, oldest first). Nothing is sent by itself: the pack waits in the Outreach tab for "Send all",
   and the phones get a notification. Saved in the hidden setting out_daily; out_daily_off = 1 turns it off. ---------- */
function outDailyGet() { try { return JSON.parse(props().getProperty('out_daily') || 'null'); } catch (e) { return null; } }
function outDailyToday() { return Utilities.formatDate(new Date(), 'Europe/London', 'yyyy-MM-dd'); }
function outDailyEligible(all, skip) {
  return all.filter(o => o.status === 'todo' && !o.emailedAt && o.ltd && validEmail(o.email) && skip.indexOf(o.id) < 0 && !/\[CH [^\]]*(dissolved|liquidation|not found|nie znaleziono)/i.test(o.note))
    .sort((a, b) => String(a.addedAt).localeCompare(String(b.addedAt)));
}
function outDailyFollow(all, removed) {   // first follow-up 7 days after the first email; a last, short one 7 days after that
  const old = (d0, days) => d0 && Date.now() - new Date(d0).getTime() >= days * 864e5;
  const ok = o => o.ltd && validEmail(o.email) && removed.indexOf(o.id) < 0 && !/\[CH [^\]]*(dissolved|liquidation)/i.test(o.note);
  return { f1: all.filter(o => ok(o) && o.status === 'emailed' && old(o.emailedAt, 7)).slice(0, 10).map(o => o.id),
           f2: all.filter(o => ok(o) && o.status === 'followup' && old(o.followupAt, 7) && !/\[Ostatni mail/.test(o.note)).slice(0, 10).map(o => o.id) };
}
function outDailyMake() {
  const cur = outDailyGet(), removed = (cur && cur.removed) || [];
  const all = allOutreach(), free = outDailyEligible(all, removed), fu = outDailyFollow(all, removed);
  const pack = { date: outDailyToday(), ids: free.slice(0, 10).map(o => o.id), f1: fu.f1, f2: fu.f2, removed: removed.slice(-500) };
  props().setProperty('out_daily', JSON.stringify(pack));
  return { pack: pack, left: free.length - pack.ids.length };
}
function outDailyDue() {   // a weekday, 9am or later, switched on, no pack yet today
  const now = new Date(), cur = outDailyGet();
  return props().getProperty('out_daily_off') !== '1' && Utilities.formatDate(now, 'Europe/London', 'HH') >= '07' && ['Sat', 'Sun'].indexOf(Utilities.formatDate(now, 'Europe/London', 'EEE')) < 0 && !(cur && cur.date === outDailyToday());
}
function outDailyState() {
  if (outDailyDue()) outDailyMake();   // the panel was opened before the hourly timer made today's pack
  const p = outDailyGet(), all = allOutreach(), on = props().getProperty('out_daily_off') !== '1';
  const removed = (p && p.removed) || [], left = outDailyEligible(all, removed.concat(p && p.date === outDailyToday() ? p.ids : [])).length;
  if (!p || p.date !== outDailyToday()) return { ok: true, on: on, pack: null, left: left };
  const pick = ids => (ids || []).map(id => all.find(o => o.id === id)).filter(Boolean);
  return { ok: true, on: on, left: left, pack: { date: p.date, items: pick(p.ids), follow1: pick(p.f1), follow2: pick(p.f2) } };
}
function outDailyAdmin(d) {
  if (d.action === 'admin_out_daily_make') outDailyMake();
  else if (d.action === 'admin_out_daily_remove') {
    const p = outDailyGet(), id = cleanText(d.id, 20);
    if (p && id) { p.ids = p.ids.filter(x => x !== id); p.f1 = (p.f1 || []).filter(x => x !== id); p.f2 = (p.f2 || []).filter(x => x !== id); if (p.removed.indexOf(id) < 0) p.removed.push(id); props().setProperty('out_daily', JSON.stringify(p)); }
  }
  else if (d.action === 'admin_out_daily_last') {   // mark the companies that got the last follow-up, so they are not chased again
    const ids = (Array.isArray(d.ids) ? d.ids : []).map(String), sh = outreachSheet(), rows = sh.getDataRange().getValues(), tag = '[Ostatni mail ' + Utilities.formatDate(new Date(), 'Europe/London', 'dd.MM') + ']';
    for (let i = 1; i < rows.length; i++) if (ids.indexOf(String(rows[i][0])) >= 0) { const n0 = String(rows[i][11] || ''); if (!/\[Ostatni mail/.test(n0)) sh.getRange(i + 1, 12).setValue(safeCell((tag + ' ' + n0).trim().slice(0, 500))); }
  }
  else if (d.action === 'admin_out_daily_on') { if (d.on) props().deleteProperty('out_daily_off'); else props().setProperty('out_daily_off', '1'); }
  return outDailyState();
}
function outDailyCron() {   // called by the hourly Cron Trigger
  if (props().getProperty('out_daily_off') === '1') return null;
  if (!outDailyDue() || Utilities.formatDate(new Date(), 'Europe/London', 'HH') > '10') return null;
  const r = outDailyMake();
  const fuN = (r.pack.f1 || []).length + (r.pack.f2 || []).length;
  if (r.pack.ids.length || fuN) notifyPhones('📬 Oliwia: ' + r.pack.ids.length + ' nowych maili' + (fuN ? ' i ' + fuN + ' follow-upów' : '') + ' czeka na wysłanie (panel → Outreach → Paczka na dziś).' + (r.left < 20 ? ' Na liście zostało już tylko ' + r.left + ' firm do pierwszego maila.' : ''));
  else notifyPhones('📬 Oliwia: brak firm do pierwszego maila na liście Outreach. Dodaj nowe firmy (np. od Logana).');
  return r.pack.ids.length;
}

/* ---------- networking lead form (meet.html): people we meet add their own details to the Outreach list ---------- */
function handleLeadSubmit(d, out) {
  const send = o => out.setContent(JSON.stringify(o));
  try {
    if (String(d.website || '').trim()) return send({ ok: true }); // spam bot: pretend OK
    const person = cleanText(d.name, 80), company = cleanText(d.company, 120), email = cleanText(d.email, 160), phone = cleanText(d.phone, 40);
    const sends = cleanText(d.sends, 300), event = cleanText(d.event, 60) || 'Networking';
    if (!person) return send({ ok: false, message: 'Please add your name.' });
    if (!validEmail(email)) return send({ ok: false, message: 'Please check your email address.' });
    if (!d.consent) return send({ ok: false, message: 'Please tick the box so we can contact you.' });
    const cache = CacheService.getScriptCache(), day = 'ld_' + Utilities.formatDate(new Date(), 'Europe/London', 'yyyyMMdd');
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const n = Number(cache.get(day) || '0');
      if (n >= 60) return send({ ok: false, message: 'Sorry, we cannot take more details today. Please email contact@prjlogistics.co.uk.' });
      cache.put(day, String(n + 1), 86400);
      const now = new Date(), stamp = Utilities.formatDate(now, 'Europe/London', 'd MMM yyyy');
      const note = ('Met at: ' + event + ' (' + stamp + '). Contact: ' + person + (sends ? '. Sends: ' + sends : '') + '. Agreed to be contacted via the form.').slice(0, 400);
      const sh = outreachSheet(), rows = sh.getDataRange().getValues(), list = rows.slice(1).filter(r => r[0]).map(outreachRow);
      const name = company || person;
      const dup = outreachDup(list, name, email, '');
      if (dup) {
        for (let i = 1; i < rows.length; i++) if (String(rows[i][0]) === dup.id) {
          const r = rows[i].slice(); while (r.length < 15) r.push('');
          if (!r[2]) r[2] = safeCell(email);
          if (!r[3] && phone) r[3] = safeCell(phone);
          r[11] = safeCell((note + (r[11] ? ' | ' + String(r[11]) : '')).slice(0, 400));
          if (['no', 'stop'].indexOf(String(r[7])) < 0) r[7] = 'todo';
          r[13] = now; r[14] = 'Lead form';
          sh.getRange(i + 1, 1, 1, 15).setValues([r.slice(0, 15)]);
          break;
        }
      } else {
        const id = Utilities.getUuid().replace(/-/g, '').slice(0, 10);
        sh.appendRow([id, safeCell(name), safeCell(email), safeCell(phone), 'Other', 'Networking',
          /\b(ltd|limited|llp|plc)\b/i.test(company) ? 'yes' : '', 'todo', '', '', '', safeCell(note), now, now, 'Lead form']);
      }
    } finally { lock.releaseLock(); }
    notifyPhones('New networking contact: ' + person + (company ? ' (' + company + ')' : '') + '. See the Outreach tab in the admin panel.');
    return send({ ok: true });
  } catch (e) { logError('Lead form failed: ' + e); return send({ ok: false, message: 'Sorry, that did not go through. Please try again.' }); }
}


/* ---------- branded footer for every customer email: logo + slogan ----------
   The logo is stored inside the script (small PNG) and sent as an inline picture, so it shows even when the
   customer's mail app blocks remote images. */
const EMAIL_SLOGAN = 'Local. Reliable. Professional.';
// legally required company details (Companies Act trading disclosures) - shown in small print in every email
const COMPANY_LEGAL = COMPANY + ' · Registered in England and Wales, company number 14005786 · Registered office: 38 Ormonde Road, Wokingham, England, RG41 2RB';
// The whole dark band (background, logo, slogan) is ONE picture: phones in dark mode recolour backgrounds and text, but never pictures.
const EMAIL_LOGO_B64 = 'iVBORw0KGgoAAAANSUhEUgAABGAAAAE7CAMAAACloQcIAAABgFBMVEUDCxd2tir7+/wJEhuZp7oAAABplyZ7sRV2qhNteYoRGSUyO0gkKzaNmasVIxt5hZZslB7HyMs8RVLW19no6OpupyhOV2UbIy4sMzlka3WCthpDS1ZaZHFHaSRNeCRWhiWnqq60trk2ViAsRx6ItylwdHqFipFNU1oiOR2RlJnd3uBojh5ohi+StEYdMhw9YSFdkSeAjaCDqS+7vcE1Rim+wcNjboCQwSpEWije4OGaw0dxi0RkeEhheTi61IjK1rkECSBUZUF5kU6JqkSYpoOcumKKwR6quY65zJa8y6HX4Mvh7scAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAC9mY7nAAAAgHRSTlP//////wD/////////////////////////////////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJq6YHoAACAtSURBVHja7Z0JY9q4uoYJZgh4CQEbGwpJIAkQcjudtmnn3DnLPXdf////uZJXyRZgKKSkfZ4zJzVePkmAXj592hq/GGgAAOyJUUsQFwA4lcg0kBcAOJXENJAXADiVxDTQFwA4lcI0kBcAOJXENNAXADiVwjTQFwA4lcI00BcAOJXCNNAXADiVwiAwAHBageG9AIBTKEwDfQGAUykMAgMApxQY3gcAOI3CIDAAcEKB4V0AgBMpDAIDAAgMACAwAACFwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMCPgHWGlgDgaPXSjq5OgO3uxhbslAbbGY1GO01Ftm0dLDPuKNKtjWy+FwDHEZi//mv76Azb/97fzXw2a/XGE9eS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';
function brandFooterHtml() {
  // The dark band is a single picture, so it looks the same in light and dark mode on every phone.
  // Contact details and company details are normal text under it, so they stay clickable and readable.
  const link = 'color:#5C7F1E;text-decoration:underline';
  return '<div style="margin-top:28px;max-width:560px;font-family:Arial,sans-serif">' +
    '<img src="cid:prjlogo" width="560" alt="' + esc(COMPANY) + ' - ' + esc(EMAIL_SLOGAN) + '" style="display:block;border:0;outline:none;width:100%;max-width:560px;height:auto">' +
    '<div style="font-size:12px;line-height:1.6;margin-top:8px">' +
    '<a href="tel:' + PHONE.replace(/\s/g, '') + '" style="' + link + '">' + esc(PHONE) + '</a> &middot; ' +
    '<a href="mailto:' + OWNER_EMAIL + '" style="' + link + '">' + OWNER_EMAIL + '</a> &middot; ' +
    '<a href="https://www.prjlogistics.co.uk" style="' + link + '">prjlogistics.co.uk</a></div>' +
    '<div style="color:#8A94A3;font-size:11px;line-height:1.5;margin-top:4px">' + esc(COMPANY_LEGAL) + '</div>' +
    '</div>';
}
function withBrandFooter(o) {
  if (!o || !o.htmlBody) return o;
  const c = Object.assign({}, o);
  c.htmlBody = String(o.htmlBody) + brandFooterHtml();
  c.inlineImages = Object.assign({}, o.inlineImages || {}, { prjlogo: Utilities.newBlob(Utilities.base64Decode(EMAIL_LOGO_B64), 'image/png', 'prj-logistics.png') });
  c.body = String(o.body || '') + '\n\n' + COMPANY + ' - ' + EMAIL_SLOGAN + '\n' + COMPANY_LEGAL;
  return c;
}


/* ---------- busy times: confirmed jobs block collection times on the website ----------
   A confirmed job (Booked or Collected) keeps one van busy from its collection time for:
   drive collection -> delivery + drive back to Reading + BUSY_BUFFER_MIN for loading and unloading.
   The minutes are saved in column AN ("Busy (min)"). A time is shown as fully booked when CAPACITY vans are busy. */
const CAPACITY = 2;            // vans that can work at the same time
const BUSY_BUFFER_MIN = 30;    // loading + unloading
const BUSY_DEFAULT_MIN = 180;  // used when the route cannot be worked out
const BUSY_COL = 40;           // column AN

/* collection time of a job as a Date, or null when it has no clock time (e.g. "As soon as possible") */
function whenStart(whenText, created) {
  const day = jobDay(whenText, created);
  if (!day) return null;
  const hm = /(\d{1,2}):(\d{2})/.exec(String(whenText || '').replace(/\d{4}-\d{2}-\d{2}/, ''));
  if (!hm) return null;
  const z = n => ('0' + n).slice(-2);
  let off = Utilities.formatDate(new Date(day + 'T12:00:00Z'), 'Europe/London', 'XXX');
  if (off === 'Z') off = '+00:00';
  const d = new Date(day + 'T' + z(+hm[1]) + ':' + hm[2] + ':00' + off);
  return isNaN(d.getTime()) ? null : d;
}
let LAST_ROUTE_MILES = 0;   // road miles of the last job worked out by busyMinutesFor (saved in column Q "Miles")
async function busyMinutesFor(r) {
  LAST_ROUTE_MILES = 0;
  try {
    const ga = await geocodeUK(r[8]), gb = await geocodeUK(r[9]);
    if (!ga || !gb) return BUSY_DEFAULT_MIN;
    const there = await routeMiles(ga.p, gb.p, r[13]), back = await routeMiles(gb.p, LOCAL_CENTRES[0], '');
    LAST_ROUTE_MILES = there.miles || 0;
    if (!there.mins || !back.mins) return BUSY_DEFAULT_MIN;
    return Math.round(there.mins + back.mins + BUSY_BUFFER_MIN);
  } catch (e) { return BUSY_DEFAULT_MIN; }
}
async function ensureBusy(sh, row, r, force) {
  if (!force && Number(r[BUSY_COL - 1]) > 0) return Number(r[BUSY_COL - 1]);
  if (!sh.getRange(1, BUSY_COL).getValue()) sh.getRange(1, BUSY_COL).setValue('Busy (min)');
  const m = await busyMinutesFor(r);
  sh.getRange(row, BUSY_COL).setValue(m);
  if (!(Number(r[16]) > 0) && LAST_ROUTE_MILES > 0) sh.getRange(row, 17).setValue(Math.round(LAST_ROUTE_MILES));   // miles, for local / long
  return m;
}
function busyCacheKeys() {
  const keys = [];
  for (let i = -1; i < 60; i++) keys.push('busy_' + Utilities.formatDate(new Date(Date.now() + i * 86400000), 'Europe/London', 'yyyy-MM-dd'));
  return keys;
}
/* ---------- two drivers: time off, clashes, a notification to the driver who gets the job ----------
   Time off is saved in the settings as a list: {id, driver, date 'yyyy-MM-dd', from 'HH:mm' or '', to 'HH:mm' or '', note}.
   No times = the whole day. While a driver is off, one van fewer is free, so the website shows fewer collection times. */
function timeOffList() {
  let l = [];
  try { l = JSON.parse(props().getProperty('time_off') || '[]'); } catch (e) {}
  const today = Utilities.formatDate(new Date(), 'Europe/London', 'yyyy-MM-dd');
  return (Array.isArray(l) ? l : []).filter(x => x && x.date >= today).sort((a, b) => (a.date + (a.from || '')).localeCompare(b.date + (b.from || '')));
}
function timeOffSave(d, by) {
  const drivers = Object.keys(USERS).map(u => String(USERS[u].name));
  const driver = cleanText(d.driver, 60), date = String(d.date || ''), from = String(d.from || ''), to = String(d.to || '');
  if (drivers.indexOf(driver) < 0) return { ok: false, message: 'Choose who is off.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, message: 'Choose the date.' };
  if ((from || to) && !(/^\d{2}:\d{2}$/.test(from) && /^\d{2}:\d{2}$/.test(to) && from < to)) return { ok: false, message: 'Check the times (from must be before to), or leave both empty for the whole day.' };
  const days = Math.min(31, Math.max(1, Number(d.days) || 1)), l = timeOffList(), z = n => ('0' + n).slice(-2), keys = [];
  for (let k = 0; k < days; k++) {
    const dt = new Date(date + 'T12:00:00Z'); dt.setUTCDate(dt.getUTCDate() + k);
    const ds = dt.getUTCFullYear() + '-' + z(dt.getUTCMonth() + 1) + '-' + z(dt.getUTCDate());
    keys.push('busy_' + ds);
    l.push({ id: Utilities.getUuid().replace(/-/g, '').slice(0, 8), driver: driver, date: ds, from: from, to: to, note: cleanText(d.note, 80), by: by || '' });
  }
  props().setProperty('time_off', JSON.stringify(l.slice(-200)));
  try { CacheService.getScriptCache().removeAll(busyCacheKeys().concat(keys)); } catch (e) {}
  return { ok: true, timeOff: timeOffList() };
}
function timeOffDelete(id) {
  const all = timeOffList(), gone = all.find(x => x.id === String(id));
  props().setProperty('time_off', JSON.stringify(all.filter(x => x.id !== String(id))));
  try { CacheService.getScriptCache().removeAll(busyCacheKeys().concat(gone ? ['busy_' + gone.date] : [])); } catch (e) {}
  return { ok: true, timeOff: timeOffList() };
}
/* a time-off entry as [start, end] in ms */
function timeOffSpan(x) {
  let off = Utilities.formatDate(new Date(x.date + 'T12:00:00Z'), 'Europe/London', 'XXX'); if (off === 'Z') off = '+00:00';
  const a = new Date(x.date + 'T' + (x.from || '00:00') + ':00' + off).getTime(), b = x.to ? new Date(x.date + 'T' + x.to + ':00' + off).getTime() : a + 86400000;
  return [a, b];
}
function timeOffText(x) { return x.from ? x.from + '–' + x.to : 'all day'; }
/* Is this driver free for this job? Returns '' when free, or a short reason (another job at that time, or time off). */
async function driverClash(sh, row, driver, whenText) {
  if (!driver) return '';
  const rows = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), Math.min(BUSY_COL, sh.getMaxColumns())).getValues();
  const me = rows[row - 1] || [];
  const s = whenStart(whenText, me[2]);
  const nice = t => Utilities.formatDate(new Date(t), 'Europe/London', 'HH:mm');
  if (!s) {   // no clock time: only time off for the whole day can be checked
    const day = jobDay(whenText, me[2]), off = day ? timeOffList().find(x => x.driver === driver && x.date === day && !x.from) : null;
    return off ? driver + ' is off that day' + (off.note ? ' (' + off.note + ')' : '') + '.' : '';
  }
  let mins = Number(me[BUSY_COL - 1]);
  if (!(mins > 0)) { const r = me.slice(); while (r.length < BUSY_COL) r.push(''); r[13] = whenText; mins = await busyMinutesFor(r); }
  const a = s.getTime(), b = a + mins * 60000;
  let computed = 0;
  for (const x of timeOffList()) {
    if (x.driver !== driver) continue;
    const sp = timeOffSpan(x);
    if (sp[0] < b && a < sp[1]) return driver + ' is off on ' + Utilities.formatDate(new Date(sp[0]), 'Europe/London', 'EEE d MMM') + ' (' + timeOffText(x) + (x.note ? ', ' + x.note : '') + ').';
  }
  for (let i = 1; i < rows.length; i++) {
    if (i === row - 1) continue;
    const r = rows[i], st = String(r[1]).trim();
    if ((st !== 'Booked' && st !== 'Collected') || cleanText(r[10], 60) !== driver) continue;
    const s2 = whenStart(r[13], r[2]);
    if (!s2) continue;
    let m2 = Number(r[BUSY_COL - 1]);
    if (!(m2 > 0)) { if (computed < 3) { const rr = r.slice(); while (rr.length < BUSY_COL) rr.push(''); m2 = await ensureBusy(sh, i + 1, rr, true); computed++; } else m2 = BUSY_DEFAULT_MIN; }
    const a2 = s2.getTime(), b2 = a2 + m2 * 60000;
    if (a2 < b && a < b2) return driver + ' already has ' + String(r[0]).trim() + ' from ' + nice(a2) + ' until about ' + nice(b2) + ' (' + cleanText(r[8], 60) + ' → ' + cleanText(r[9], 60) + '). This job needs him ' + nice(a) + '–' + nice(b) + '.';
  }
  return '';
}
/* ---------- local and long jobs: one driver does the local work, the other the long trips ----------
   A job is "long" when the route from collection to delivery is more than LOCAL_MAX_MILES.
   Day roles (Plan tab): for each day, each driver can be set to Local, Long or Any. */
const LOCAL_MAX_MILES = 30;
function dayRolesAll() {
  let o = {};
  try { o = JSON.parse(props().getProperty('day_roles') || '{}') || {}; } catch (e) {}
  const today = Utilities.formatDate(new Date(), 'Europe/London', 'yyyy-MM-dd'), out = {};
  Object.keys(o).forEach(d => { if (d >= today) out[d] = o[d]; });
  return out;
}
function dayRoleSave(d) {
  const drivers = Object.keys(USERS).map(u => String(USERS[u].name)), date = String(d.date || ''), driver = cleanText(d.driver, 60), role = String(d.role || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || drivers.indexOf(driver) < 0 || ['', 'local', 'long'].indexOf(role) < 0) return { ok: false, message: 'Choose the day, the driver and the role.' };
  const all = dayRolesAll(), day = all[date] || {};
  if (role) day[driver] = role; else delete day[driver];
  if (Object.keys(day).length) all[date] = day; else delete all[date];
  props().setProperty('day_roles', JSON.stringify(all));
  return { ok: true, dayRoles: all };
}
/* road miles of a job (column Q); worked out and saved when missing */
async function jobMilesFor(sh, row, r) {
  const have = Number(r[16]);
  if (have > 0) return have;
  try {
    const ga = await geocodeUK(r[8]), gb = await geocodeUK(r[9]);
    if (!ga || !gb) return 0;
    const rt = await osrmRoute(ga.p, gb.p) || await routeMiles(ga.p, gb.p, '');
    const mi = Math.round(rt.miles || 0);
    if (mi > 0) sh.getRange(row, 17).setValue(mi);
    return mi;
  } catch (e) { return 0; }
}
/* warnings about local / long work for this driver and this job ('' = fine) */
async function roleWarnings(sh, row, driver, whenText) {
  const r = rowValues(sh, row, BUSY_COL), day = jobDay(whenText, r[2]);
  if (!driver || !day) return '';
  const mi = await jobMilesFor(sh, row, r);
  if (!mi) return '';
  const long = mi > LOCAL_MAX_MILES, out = [], role = (dayRolesAll()[day] || {})[driver];
  const dayName = Utilities.formatDate(new Date(day + 'T12:00:00Z'), 'Europe/London', 'EEE d MMM');
  if (role === 'local' && long) out.push(driver + ' does the local jobs on ' + dayName + ', and this is a long trip (' + mi + ' miles).');
  if (role === 'long' && !long) out.push(driver + ' does the long trips on ' + dayName + ', and this is a local job (' + mi + ' miles).');
  if (long) {   // both vans away on long trips at the same time = nobody left for local work
    const s = whenStart(whenText, r[2]);
    if (s) {
      const mins = Number(r[BUSY_COL - 1]) > 0 ? Number(r[BUSY_COL - 1]) : BUSY_DEFAULT_MIN, a = s.getTime(), b = a + mins * 60000;
      const rows = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), Math.min(BUSY_COL, sh.getMaxColumns())).getValues();
      const nice = t => Utilities.formatDate(new Date(t), 'Europe/London', 'HH:mm');
      for (let i = 1; i < rows.length; i++) {
        if (i === row - 1) continue;
        const x = rows[i], st = String(x[1]).trim(), dr = cleanText(x[10], 60);
        if ((st !== 'Booked' && st !== 'Collected') || !dr || dr === driver || !(Number(x[16]) > LOCAL_MAX_MILES)) continue;
        const s2 = whenStart(x[13], x[2]);
        if (!s2) continue;
        const a2 = s2.getTime(), b2 = a2 + (Number(x[BUSY_COL - 1]) > 0 ? Number(x[BUSY_COL - 1]) : BUSY_DEFAULT_MIN) * 60000;
        if (a2 < b && a < b2) { out.push('Both vans would be away on long trips at the same time: ' + dr + ' has ' + String(x[0]).trim() + ' (' + Number(x[16]) + ' miles, ' + nice(a2) + '–' + nice(b2) + '). Nobody would be left for local jobs.'); break; }
      }
    }
  }
  return out.join(' ');
}

/* ---------- card payments with Stripe ----------
   The secret key is kept in Cloudflare (Settings > Variables > STRIPE_SECRET_KEY, type Secret); never in this code.
   "Pay" in the booking email opens quote.html?pay=1, which asks pay_start for a Stripe Checkout page for the exact price.
   Stripe then calls /stripe-webhook (signed with STRIPE_WEBHOOK_SECRET) and the job is marked Paid automatically. */
function stripeKey() {
  return String(RT.env.STRIPE_SECRET_KEY || '');
}
function stripeVerifiedEvent() {
  return RT.stripeEvent || null;
}
async function stripePayStart(d) {
  const ref = String(d.ref || '').trim().toUpperCase(), token = String(d.t || '').trim().toLowerCase();
  const key = stripeKey();
  if (!key) return { ok: false, message: 'Card payment is not available online yet. Please call us on ' + PHONE + '.' };
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME), row = findDetailsRow(sh, ref, token);
  if (!row) return { ok: false, message: 'This payment link is no longer valid. Please contact us.' };
  const r = rowValues(sh, row, 29), st = String(r[1]).trim(), payState = String(r[26] || '');
  if (payState === 'Paid') return { ok: true, paid: true, ref: ref };
  if (/^(Invoice|Refunded)/.test(payState)) return { ok: false, message: 'This booking does not need a card payment. Questions? Call us on ' + PHONE + '.' };
  if (['Booked', 'Collected', 'Delivered'].indexOf(st) < 0) return { ok: false, message: 'We have not confirmed this booking yet. You will get the payment link in the confirmation email.' };
  const amount = Math.round(Number(String(r[18]).replace(/[^0-9.]/g, '')) * 100);
  if (!(amount >= 100)) return { ok: false, message: 'The price is not set yet. Please contact us.' };
  const short = a => cleanText(a, 200).split(',').slice(-2).join(',').trim();
  const res = await UrlFetchApp.fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'post', headers: { Authorization: 'Bearer ' + key }, muteHttpExceptions: true,
    payload: {
      mode: 'payment', 'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'gbp',
      'line_items[0][price_data][unit_amount]': String(amount),
      'line_items[0][price_data][product_data][name]': 'Delivery ' + ref + ' (' + short(r[8]) + ' to ' + short(r[9]) + ')',
      client_reference_id: ref, 'metadata[ref]': ref, 'payment_intent_data[metadata][ref]': ref,
      customer_email: validEmail(String(r[4]).trim()) ? String(r[4]).trim() : '',
      success_url: SITE_URL + '/track.html?ref=' + encodeURIComponent(ref) + '&paid=1',
      cancel_url: SITE_URL + '/quote.html?pay=1&ref=' + encodeURIComponent(ref) + '&t=' + encodeURIComponent(token) + '&back=1'
    }
  });
  let j = {};
  try { j = JSON.parse(res.getContentText()); } catch (e) {}
  if (res.getResponseCode() !== 200 || !/^https:\/\/checkout\.stripe\.com\//.test(String(j.url || ''))) {
    logError('Stripe checkout failed for ' + ref + ' (' + res.getResponseCode() + '): ' + String(res.getContentText()).slice(0, 200));
    return { ok: false, message: 'Sorry, the card payment page could not be opened. Please try again in a minute or call us on ' + PHONE + '.' };
  }
  return { ok: true, url: j.url, price: priceText(amount / 100), ref: ref };
}
/* Stripe says a payment went through: mark the job Paid and tell the office */
function stripeEventHandle() {
  const ev = stripeVerifiedEvent();
  if (!ev) return { ok: false };
  if (ev.type !== 'checkout.session.completed' && ev.type !== 'checkout.session.async_payment_succeeded') return { ok: true, ignored: true };
  const o = (ev.data && ev.data.object) || {};
  if (o.payment_status !== 'paid') return { ok: true, ignored: true };
  const ref = String((o.metadata && o.metadata.ref) || o.client_reference_id || '').trim().toUpperCase();
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME), row = findJobRow(sh, ref);
  if (!row) { logError('Stripe payment for an unknown job: ' + ref); return { ok: true }; }
  const r = rowValues(sh, row, 27);
  if (String(r[26]) === 'Paid') return { ok: true, already: true };
  ensurePayHeaders(sh);
  sh.getRange(row, 27).setValue('Paid');
  try { syncInvoicePaid(sh, String(r[0]).trim()); } catch (e) {}
  sh.getRange(row, 3).setValue(new Date());
  const paid = priceText(Number(o.amount_total || 0) / 100), expected = cleanText(r[18], 40);
  try { logUpload(ref, 'Paid by card (Stripe) ' + paid + (o.payment_intent ? ' ' + o.payment_intent : ''), 'Stripe', 0); } catch (e) {}
  notifyPhones('\uD83D\uDCB7 ' + ref + ' paid by card: ' + paid + '\n' + cleanText(r[11], 100) + (expected && expected !== paid ? '\nNote: the job price is ' + expected : ''));
  return { ok: true, paid: true };
}

/* a phone notification only for the driver who got the job (on the new server; does nothing on Google) */
function pushTo(driver, title, body) {
  const env = RT.env, P = RT.props;
  let subs = [];
  try { subs = JSON.parse(P.push_subs || '[]'); } catch (e) {}
  subs = subs.filter(s => s.by === driver);
  if (!subs.length) return 0;
  if (env.TEST_PUSH) env.TEST_PUSH.push({ to: driver, title: title, body: body });
  const snap = { push_subs: JSON.stringify(subs), vapid_jwk: P.vapid_jwk, vapid_pub: P.vapid_pub };
  RT.queue.push(async () => { await pushAll(env, snap, title, body); });
  return subs.length;
}

/* website asks: which collection times on this date are fully booked? -> { ok, blocked: [['08:00','11:15'], ...] } */
async function handleBusy(d, out) {
  const send = o => out.setContent(JSON.stringify(o));
  try {
    const date = String(d.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return send({ ok: false });
    const cache = CacheService.getScriptCache(), ck = 'busy_' + date, hit = cache.get(ck);
    if (hit) return out.setContent(hit);
    const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
    const rows = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), Math.min(BUSY_COL, sh.getMaxColumns())).getValues();
    const z = n => ('0' + n).slice(-2), tz = 'Europe/London';
    let off = Utilities.formatDate(new Date(date + 'T12:00:00Z'), tz, 'XXX'); if (off === 'Z') off = '+00:00';
    const dayStart = new Date(date + 'T00:00:00' + off).getTime(), dayEnd = dayStart + 86400000;
    const ev = []; let computed = 0;
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i], st = String(r[1]).trim();
      if (st !== 'Booked' && st !== 'Collected') continue;
      const s = whenStart(r[13], r[2]);
      if (!s || s.getTime() >= dayEnd || s.getTime() < dayStart - 86400000) continue;
      let mins = Number(r[BUSY_COL - 1]);
      if (!(mins > 0)) { if (computed < 5) { while (r.length < BUSY_COL) r.push(''); mins = await ensureBusy(sh, i + 1, r, true); computed++; } else mins = BUSY_DEFAULT_MIN; }
      const a = s.getTime(), b = a + mins * 60000;
      if (b <= dayStart) continue;
      ev.push([Math.max(a, dayStart), 1], [Math.min(b, dayEnd), -1]);
    }
    timeOffList().forEach(x => {   // a driver who is off = one van fewer
      const sp = timeOffSpan(x);
      if (sp[1] <= dayStart || sp[0] >= dayEnd) return;
      ev.push([Math.max(sp[0], dayStart), 1], [Math.min(sp[1], dayEnd), -1]);
    });
    ev.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const blocked = []; let n = 0, from = null;
    ev.forEach(e => {
      n += e[1];
      if (n >= CAPACITY && from === null) from = e[0];
      if (n < CAPACITY && from !== null) { if (e[0] > from) blocked.push([from, e[0]]); from = null; }
    });
    const hm = t => Utilities.formatDate(new Date(t), tz, 'HH:mm');
    const res = JSON.stringify({ ok: true, date: date, blocked: blocked.map(b => [hm(b[0]), b[1] >= dayEnd ? '24:00' : hm(b[1])]) });
    cache.put(ck, res, 300);
    return out.setContent(res);
  } catch (e) { logError('Busy times failed: ' + e); return send({ ok: true, blocked: [] }); }
}


/* ---------- "On my way": the driver taps it in the driver app when setting off to the collection ----------
   Saves the time in column AO ("On the way"), assigns the job to that driver if nobody has it yet,
   emails the customer (ONWAY_EMAIL) and sends a phone notification. Used as proof for the cancellation terms. */
const ONWAY_COL = 41;        // column AO
const ONWAY_EMAIL = true;    // set to false if customers should not get the "driver is on the way" email
function onWayText(v) {
  if (!v) return '';
  const d = v instanceof Date ? v : new Date(v);
  return isNaN(d.getTime()) ? '' : Utilities.formatDate(d, 'Europe/London', 'd MMM, HH:mm');
}
function handleOnWay(d, out) {
  const send = o => out.setContent(JSON.stringify(o));
  try {
    const auth = checkKey(d);
    if (!auth.ok) return send({ ok: false, message: auth.message });
    const ref = String(d.ref || '').trim().toUpperCase();
    const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    let r, row = 0;
    try {
      const refs = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
      for (let i = 1; i < refs.length; i++) if (String(refs[i][0]).trim().toUpperCase() === ref) { row = i + 1; break; }
      if (!row) return send({ ok: false, message: 'Job not found.' });
      r = rowValues(sh, row, ONWAY_COL);
      const st = String(r[1]).trim(), drv = cleanText(r[10], 60);
      if (st !== 'Booked') return send({ ok: false, message: st === 'Collected' ? 'This job is already collected.' : 'Only confirmed (Booked) jobs can be started.' });
      if (drv && drv !== auth.name) return send({ ok: false, message: 'This job belongs to ' + drv + '.' });
      if (r[ONWAY_COL - 1]) return send({ ok: true, onway: onWayText(r[ONWAY_COL - 1]), already: true });
      if (!sh.getRange(1, ONWAY_COL).getValue()) sh.getRange(1, ONWAY_COL).setValue('On the way');
      const now = new Date();
      sh.getRange(row, ONWAY_COL).setValue(now);
      sh.getRange(row, 3).setValue(now);
      if (!drv) sh.getRange(row, 11).setValue(auth.name);
      r[ONWAY_COL - 1] = now;
    } finally { lock.releaseLock(); }
    try { logUpload(ref, 'On the way', auth.name, 0); } catch (e) {}
    notifyPhones('🚐 ' + auth.name + ' is on the way to collect ' + ref + '\n' + cleanText(r[8], 200));
    const email = cleanText(r[4], 120);
    const business = String(r[27]) === 'Business' || /^Invoice/.test(String(r[26] || ''));   // business customers only hear at collection and delivery
    if (ONWAY_EMAIL && !business && validEmail(email)) {
      try { sendOnWayMail(ref, cleanText(r[11], 100), email, cleanText(r[8], 200), auth.name); } catch (e) { logError('On-the-way email failed for ' + ref + ': ' + e); }
    }
    return send({ ok: true, onway: onWayText(r[ONWAY_COL - 1]) });
  } catch (err) {
    logError('On my way failed: ' + err);
    return send({ ok: false, message: 'Could not save. Try again.' });
  }
}
function sendOnWayMail(ref, name, email, from, driver) {
  const first = String(name).split(' ')[0] || 'there';
  const link = SITE_URL + '/track.html?ref=' + encodeURIComponent(ref);
  const html =
    '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0E1726;max-width:560px">' +
    '<h2 style="margin:0 0 8px">Your driver is on the way</h2>' +
    '<p>Hello ' + esc(first) + ',</p>' +
    '<p>' + esc(driver) + ' from ' + esc(COMPANY) + ' is now on the way to collect your load for booking <b>' + esc(ref) + '</b>.</p>' +
    '<p><b>Collect from:</b> ' + esc(from) + '</p>' +
    '<p>Please make sure the load is ready and someone is there to hand it over.</p>' +
    '<p><a href="' + esc(link) + '">Track your delivery</a></p>' +
    '<p>Questions? Reply to this email or call us on ' + esc(PHONE) + '.</p>' +
    '<p>Kind regards,<br>' + esc(COMPANY) + '</p></div>';
  sendCustomerMail({ to: email, subject: 'Your driver is on the way (' + ref + ')', htmlBody: html,
    body: driver + ' from ' + COMPANY + ' is on the way to collect your load (' + ref + ') from ' + from + '. Track: ' + link, replyTo: OWNER_EMAIL, name: COMPANY });
}


/* ---------- "Arrived": the driver taps it on arrival ----------
   Booked job: arrived at the collection address (column AP). Collected job: arrived at the delivery address (column AQ).
   Proof of arrival time for the cancellation terms and for waiting time. The office gets a phone notification; no customer email. */
const ARRIVED_C_COL = 42;    // column AP
const ARRIVED_D_COL = 43;    // column AQ
const DONE_C_COL = 44;       // column AR: when the job was marked Collected (ends the waiting time at the collection)
const DONE_D_COL = 45;       // column AS: when the job was marked Delivered (ends the waiting time at the delivery)
function isoOf(v) {
  if (!v) return '';
  const d = v instanceof Date ? v : new Date(v);
  return isNaN(d.getTime()) ? '' : d.toISOString();
}
/* stamps the moment a job became Collected / Delivered (only the first time) */
function markDone(sh, row, st, at) {
  // "at" = when the driver pressed Send on the phone (photos may be uploaded later when there was no signal)
  let when = new Date();
  const t = at ? new Date(at) : null;
  if (t && !isNaN(t.getTime()) && t.getTime() <= when.getTime() + 5 * 60000 && t.getTime() > when.getTime() - 24 * 3600000) when = t;
  const col = st === 'Collected' ? DONE_C_COL : st === 'Delivered' ? DONE_D_COL : 0;
  if (!col) return;
  try {
    if (!sh.getRange(1, DONE_C_COL).getValue()) sh.getRange(1, DONE_C_COL, 1, 2).setValues([['Collected at', 'Delivered at']]);
    if (!sh.getRange(row, col).getValue()) sh.getRange(row, col).setValue(when);
  } catch (e) { logError('Done time: ' + e); }
}
function handleArrived(d, out) {
  const send = o => out.setContent(JSON.stringify(o));
  try {
    const auth = checkKey(d);
    if (!auth.ok) return send({ ok: false, message: auth.message });
    const ref = String(d.ref || '').trim().toUpperCase();
    const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    let r, row = 0, col = 0, where = '';
    try {
      const refs = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
      for (let i = 1; i < refs.length; i++) if (String(refs[i][0]).trim().toUpperCase() === ref) { row = i + 1; break; }
      if (!row) return send({ ok: false, message: 'Job not found.' });
      r = rowValues(sh, row, ARRIVED_D_COL);
      const st = String(r[1]).trim(), drv = cleanText(r[10], 60);
      if (st === 'Booked') { col = ARRIVED_C_COL; where = 'collection'; }
      else if (st === 'Collected') { col = ARRIVED_D_COL; where = 'delivery'; }
      else return send({ ok: false, message: 'This job is not in progress.' });
      if (drv && drv !== auth.name) return send({ ok: false, message: 'This job belongs to ' + drv + '.' });
      if (r[col - 1]) return send({ ok: true, where: where, arrived: onWayText(r[col - 1]), at: isoOf(r[col - 1]), already: true });
      if (!sh.getRange(1, ARRIVED_C_COL).getValue()) sh.getRange(1, ARRIVED_C_COL, 1, 2).setValues([['Arrived (collection)', 'Arrived (delivery)']]);
      const now = new Date();
      sh.getRange(row, col).setValue(now);
      sh.getRange(row, 3).setValue(now);
      if (!drv) sh.getRange(row, 11).setValue(auth.name);
      if (where === 'collection' && !r[ONWAY_COL - 1]) sh.getRange(row, ONWAY_COL).setValue(now); // arrived without tapping "On my way"
      r[col - 1] = now;
    } finally { lock.releaseLock(); }
    try { logUpload(ref, 'Arrived at ' + where, auth.name, 0); } catch (e) {}
    notifyPhones('📍 ' + auth.name + ' arrived at the ' + where + ' address for ' + ref + '\n' + cleanText(where === 'collection' ? r[8] : r[9], 200));
    return send({ ok: true, where: where, arrived: onWayText(r[col - 1]), at: isoOf(r[col - 1]) });
  } catch (err) {
    logError('Arrived failed: ' + err);
    return send({ ok: false, message: 'Could not save. Try again.' });
  }
}


/* ===================== web entry point ===================== */
const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS rows (id INTEGER PRIMARY KEY AUTOINCREMENT, sheet TEXT NOT NULL, data TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS rows_sheet ON rows (sheet, id)',
  'CREATE TABLE IF NOT EXISTS props (k TEXT PRIMARY KEY, v TEXT)',
  'CREATE TABLE IF NOT EXISTS cache (k TEXT PRIMARY KEY, v TEXT, exp INTEGER)',
  'CREATE TABLE IF NOT EXISTS photos (id TEXT NOT NULL, part INTEGER NOT NULL, ref TEXT, name TEXT, mime TEXT, size INTEGER, created TEXT, data TEXT, PRIMARY KEY (id, part))',
  'CREATE INDEX IF NOT EXISTS photos_ref ON photos (ref)'
];
let schemaReady = false;
let chain = Promise.resolve();          // one request at a time per server instance
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };

async function ensureSchema(env) {
  if (schemaReady) return;
  await env.DB.batch(SCHEMA.map(s => env.DB.prepare(s)));
  schemaReady = true;
}

/* one-time move of the data from Google (sheets + settings), protected by the SETUP_KEY secret */
async function handleImport(env, body) {
  if (!env.SETUP_KEY || String(body.setupKey || '') !== String(env.SETUP_KEY)) return { ok: false, message: 'Wrong setup key.' };
  const data = body.data || {};
  const sheets = data.sheets || {}, propsIn = data.props || {};
  const existing = await env.DB.prepare("SELECT COUNT(*) AS n FROM rows WHERE sheet = 'Deliveries'").first();
  if (existing && existing.n > 0 && !body.replace) return { ok: false, message: 'There are already jobs in the new database. Tick "replace" to overwrite them.' };
  const st = [];
  if (body.replace) st.push(env.DB.prepare("DELETE FROM rows WHERE sheet IN ('Deliveries','Reviews','Clients','Messages','Problems')"));
  let count = 0;
  Object.keys(sheets).forEach(name => {
    if (['Deliveries', 'Reviews', 'Clients', 'Messages', 'Problems'].indexOf(name) < 0) return;
    (sheets[name] || []).forEach(row => {
      const r = row.map(v => (v && typeof v === 'object' && v.$d) ? new Date(v.$d) : v);
      if (!r.some(x => x !== '' && x !== null)) return;
      st.push(env.DB.prepare('INSERT INTO rows (sheet, data) VALUES (?, ?)').bind(name, pack(r))); count++;
    });
  });
  Object.keys(propsIn).forEach(k => st.push(env.DB.prepare('INSERT INTO props (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, String(propsIn[k]))));
  for (let i = 0; i < st.length; i += 50) await env.DB.batch(st.slice(i, i + 50));
  return { ok: true, rows: count, settings: Object.keys(propsIn).length };
}

/* ===================== AI office (admin panel, "Biuro AI" tab) =====================
   Three AI helpers make drafts for the office: Logan finds local businesses (with web search), Oliwia writes
   emails for the Outreach tab, Nikodem writes marketing posts. Nothing is sent, published or added on its own:
   every result waits in the panel for "Tak" / "Nie". Uses the Anthropic API: the key lives only in the Cloudflare
   secret ANTHROPIC_API_KEY (optional AI_MODEL to choose the model). A daily limit (setting ai_daily_limit, default 25
   tasks a day for the whole office) keeps the cost under control. The API call runs between two short turns of the
   request queue, so the website and the drivers' app never wait for it.
   Sheet "AiOffice": ID | Agent | Kind | Status | Title | Data (JSON) | Added | Updated | By       (status: wait | ok) */
const AI_SHEET = 'AiOffice';
const AI_AGENTS = { logan: 'Logan', oliwia: 'Oliwia', nikodem: 'Nikodem', maks: 'Maks', wiktoria: 'Wiktoria' };
const AI_FACTS = 'PRJ Logistics Ltd: same-day van courier based in Reading and Wokingham (Berkshire, UK). We collect locally (Reading, Wokingham, Bracknell, Newbury, Maidenhead, Ascot and nearby) and deliver anywhere in the UK the same day. One van, one load, driven straight there with no stops in between. Photo of the load at collection and signed proof of delivery. One clear price before booking, no hidden extras; not VAT registered, so no VAT is added. Goods in transit and public liability insurance. Carries parcels, documents, urgent spare parts, boxes, stock and pallets up to 1,100 kg, trade materials, tools, site deliveries (kitchens, joinery, solar, office equipment). Agreed rates and invoice terms for regular business customers. Real people to call, not a call centre. Phones 07749 818335 and 07598 888192, www.prjlogistics.co.uk, contact@prjlogistics.co.uk.';
function aiSheet() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(AI_SHEET);
  if (!sh) { sh = ss.insertSheet(AI_SHEET); sh.appendRow(['ID', 'Agent', 'Kind', 'Status', 'Title', 'Data', 'Added', 'Updated', 'By']); }
  return sh;
}
function aiRow(r) {
  let data = {}; try { data = JSON.parse(String(r[5] || '{}')) || {}; } catch (e) {}
  const t = v => (v instanceof Date ? v.toISOString() : String(v || ''));
  return { id: String(r[0]), agent: String(r[1]), kind: String(r[2]), status: String(r[3]), title: String(r[4]), data: data, at: t(r[6]), updated: t(r[7]), by: String(r[8] || '') };
}
function aiItems() { return aiSheet().getDataRange().getValues().slice(1).filter(r => r[0]).map(aiRow); }   // includes the work reports (kind 'report')
function aiToday() { return 'ai_n_' + Utilities.formatDate(new Date(), 'Europe/London', 'yyyy-MM-dd'); }
function aiLimit() { const n = Number(props().getProperty('ai_daily_limit')); return n > 0 ? Math.min(n, 200) : 25; }
function aiLog(agent, text, by) {
  let l = []; try { l = JSON.parse(props().getProperty('ai_log') || '[]'); } catch (e) {}
  l.unshift({ agent: agent, text: String(text).slice(0, 200), by: by || '', at: new Date().toISOString() });
  props().setProperty('ai_log', JSON.stringify(l.slice(0, 60)));
}
function aiState() {
  let log = []; try { log = JSON.parse(props().getProperty('ai_log') || '[]'); } catch (e) {}
  return { ok: true, items: aiItems(), log: log, used: Number(props().getProperty(aiToday()) || 0), limit: aiLimit(), hasKey: !!(RT.env && RT.env.ANTHROPIC_API_KEY), sit: props().getProperty('ai_situation') || '', chat: aiChatGet() };
}
const aiNorm = s => String(s || '').toLowerCase().replace(/\b(ltd|limited|llp|plc|uk|the)\b/g, '').replace(/[^a-z0-9]/g, '');
/* Maks reads the whole public website (every page in its sitemap) before a website check */
async function aiFetchSite() {
  const base = 'https://www.prjlogistics.co.uk';
  let urls = [base + '/'];
  try {
    const r = await fetch(base + '/sitemap.xml', { signal: AbortSignal.timeout(10000) });
    if (r.ok) { const l = [...(await r.text()).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1]).filter(u => /^https:\/\/(www\.)?prjlogistics\.co\.uk\//.test(u)); if (l.length) urls = l.slice(0, 30); }
  } catch (e) {}
  const pages = await Promise.all(urls.map(async u => {
    try { const r = await fetch(u, { signal: AbortSignal.timeout(10000) }); return r.ok ? aiPageText(u, await r.text()) : 'PAGE ' + u + ' -> HTTP ' + r.status; }
    catch (e) { return 'PAGE ' + u + ' -> could not load'; }
  }));
  return { pages: urls.length, text: pages.join('\n\n').slice(0, 70000) };
}
function aiPageText(u, h) {
  const strip = x => String(x).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/\s+/g, ' ').trim();
  const pick = re => { const m = re.exec(h); return m ? strip(m[1]) : ''; };
  const title = pick(/<title[^>]*>([\s\S]*?)<\/title>/i), desc = pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i);
  const heads = [...h.matchAll(/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi)].map(m => 'H' + m[1] + ': ' + strip(m[2])).filter(x => x.length > 4).slice(0, 25);
  const imgs = (h.match(/<img\b/gi) || []).length, noAlt = (h.match(/<img\b(?![^>]*\balt=["'][^"']+)[^>]*>/gi) || []).length;
  const body = strip(h.replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' '));
  return 'PAGE ' + u + '\nTitle: ' + title + '\nMeta description: ' + (desc || '(none)') + '\nWords: ' + body.split(' ').length + ', images: ' + imgs + ' (without alt text: ' + noAlt + ')\n' + heads.join('\n') + '\nText: ' + body.slice(0, 3200);
}
/* What the business looks like, from the panel's own data, for Maks (summed up: no emails or phone numbers are sent) */
function aiSnapshot() {
  const tz = 'Europe/London', today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'), r2 = n => Math.round(n * 100) / 100;
  const since = Utilities.formatDate(new Date(Date.now() - 365 * 864e5), tz, 'yyyy-MM-dd');
  const months = {}, cust = {}, routes = {}, dows = {}, lines = [];
  const mo = m => (months[m] = months[m] || { jobs: 0, money: 0, diary: 0, gmt: 0, spend: 0 });
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  try {
    const rows = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME).getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i], st = String(r[1]).trim(); if (['Delivered', 'Booked', 'Collected'].indexOf(st) < 0) continue;
      const day = String(jobDay(r[13], r[2]) || ''); if (!day || day < since) continue;
      const v = priceNum(r[18] || r[21]), m = mo(day.slice(0, 7)); m.jobs++; m.money += v;
      const biz = invoiceBusiness(r), name = biz ? (String(r[28] || '').trim() || String(r[11] || '').trim() || 'Business (no name)') : 'Private customers';
      const c = cust[name] = cust[name] || { jobs: 0, money: 0, first: day, last: day, towns: {}, type: biz ? 'business' : 'private' };
      c.jobs++; c.money += v; if (day < c.first) c.first = day; if (day > c.last) c.last = day;
      const rt = (areaOf(r[8]) || '?') + ' -> ' + (areaOf(r[9]) || '?'), ro = routes[rt] = routes[rt] || { n: 0, money: 0, miles: 0 }; ro.n++; ro.money += v; ro.miles += Number(r[16]) || 0; c.towns[areaOf(r[9]) || '?'] = 1;
      const w = DOW[new Date(day + 'T12:00:00Z').getUTCDay()]; dows[w] = (dows[w] || 0) + 1;
    }
  } catch (e) {}
  try { diaryList('').forEach(x => { if (x.date < since) return; const m = mo(x.date.slice(0, 7)); m.diary += Number(x.amount) || 0;
    const name = (x.client || 'Diary runs') + ' (regular runs)'; const c = cust[name] = cust[name] || { jobs: 0, money: 0, first: x.date, last: x.date, towns: {}, type: 'regular runs' };
    c.jobs++; c.money += Number(x.amount) || 0; if (x.date < c.first) c.first = x.date; if (x.date > c.last) c.last = x.date; }); } catch (e) {}
  try { const sh = brokerSheet(); sh.getDataRange().getValues().slice(1).filter(r => r[0]).map(brokerRow).forEach(b => { if (!b.date || b.date < since) return; mo(b.date.slice(0, 7)).gmt += Number(b.commission) || 0;
    const name = (b.customer || 'Broker job') + ' (via ' + (b.partner || 'GMT') + ')'; const c = cust[name] = cust[name] || { jobs: 0, money: 0, first: b.date, last: b.date, towns: {}, type: 'broker' };
    c.jobs++; c.money += Number(b.commission) || 0; if (b.date < c.first) c.first = b.date; if (b.date > c.last) c.last = b.date; }); } catch (e) {}
  const spendCat = {};
  try { spendList().forEach(s => { if (s.date < since) return; mo(s.date.slice(0, 7)).spend += s.amount; spendCat[s.category || 'other'] = (spendCat[s.category || 'other'] || 0) + s.amount; }); } catch (e) {}
  lines.push('Today: ' + today + '. Data covers the last 12 months.');
  lines.push('By month (own jobs: count, £; regular runs £; broker commission £; spending £):');
  Object.keys(months).sort().forEach(k => { const m = months[k]; lines.push('  ' + k + ': ' + m.jobs + ' jobs £' + r2(m.money) + ', runs £' + r2(m.diary) + ', broker £' + r2(m.gmt) + ', spend £' + r2(m.spend)); });
  const cl = Object.keys(cust).map(k => Object.assign({ name: k }, cust[k])).sort((a, b) => b.money - a.money);
  lines.push('Customers (' + cl.length + '), by money (name | type | jobs | £ | first | last | delivery towns):');
  cl.slice(0, 60).forEach(c => lines.push('  ' + c.name + ' | ' + c.type + ' | ' + c.jobs + ' | £' + r2(c.money) + ' | ' + c.first + ' | ' + c.last + ' | ' + Object.keys(c.towns).slice(0, 6).join(', ')));
  lines.push('Top routes (jobs, £, miles): ' + Object.keys(routes).sort((a, b) => routes[b].n - routes[a].n).slice(0, 20).map(k => k + ' (' + routes[k].n + ' jobs, £' + r2(routes[k].money) + ', ' + Math.round(routes[k].miles) + ' mi)').join('; '));
  { let mi = 0, mo2 = 0; Object.keys(routes).forEach(k => { mi += routes[k].miles; mo2 += routes[k].money; }); lines.push('Own jobs total: £' + r2(mo2) + ', ' + Math.round(mi) + ' miles' + (mi ? ', £' + r2(mo2 / mi) + ' per mile' : '')); }
  lines.push('Jobs by weekday: ' + DOW.map(d => d + ' ' + (dows[d] || 0)).join(', '));
  lines.push('Spending by category (12 months): ' + Object.keys(spendCat).map(k => k + ' £' + r2(spendCat[k])).join(', '));
  try { const open = invoiceRows().filter(v => !v.status); lines.push('Unpaid invoices: ' + open.length + ', total £' + r2(open.reduce((t, v) => t + priceNum(v.total), 0)) + (open.length ? ', oldest from ' + open.map(v => v.created.slice(0, 10)).sort()[0] : '')); } catch (e) {}
  try { const o = allOutreach(); const st = {}; o.forEach(x => { st[x.status] = (st[x.status] || 0) + 1; }); lines.push('Outreach list: ' + o.length + ' companies (' + Object.keys(st).map(k => k + ' ' + st[k]).join(', ') + ')'); } catch (e) {}
  try { const rv = reviewsSheet().getDataRange().getValues().slice(1).filter(r => r[2]); lines.push('Reviews: ' + rv.length + (rv.length ? ', average ' + r2(rv.reduce((t, r) => t + (Number(r[2]) || 0), 0) / rv.length) + ' stars' : '')); } catch (e) {}
  try { const g = JSON.parse(props().getProperty('goals') || '{}'); if (g && Object.keys(g).length) lines.push('Goals set in the panel: ' + JSON.stringify(g).slice(0, 400)); } catch (e) {}
  return lines.join('\n').slice(0, 20000);
}
function aiOfficeStats(items) {
  const by = f => { const m = {}; items.forEach(i => { const k = f(i); if (k) m[k] = (m[k] || 0) + 1; }); return Object.keys(m).sort((a, b) => m[b] - m[a]).slice(0, 15).map(k => k + ': ' + m[k]).join(', ') || 'none'; };
  const L = items.filter(i => i.kind === 'lead');
  let log = []; try { log = JSON.parse(props().getProperty('ai_log') || '[]'); } catch (e) {}
  return 'Leads ' + L.length + ' (waiting ' + L.filter(i => i.status === 'wait').length + ', approved ' + L.filter(i => i.status === 'ok').length + ', added to Outreach ' + L.filter(i => i.data.added).length + ', with email ' + L.filter(i => i.data.email).length + '). Leads by sector: ' + by(i => i.kind === 'lead' && i.data.sector) +
    '. Emails by type: ' + by(i => i.kind === 'email' && String(i.data.company || '').split(' · ')[0]) + '. Posts: ' + items.filter(i => i.kind === 'post').length + '. Research: ' + by(i => i.kind === 'research' && i.data.tag) + '. Recent log: ' + (log.slice(0, 25).map(l => l.agent + ': ' + l.text).join(' | ') || 'none');
}
const AI_LEADJSON = sec => '\nReply with ONLY a JSON array: [{"name":"","email":"","phone":"","town":"","sector":"' + sec + '","website":"https://...","ltd":true,"why":"one sentence in Polish","source":"https://... where you found the details"}]';
const AI_LRULES = 'Use only businesses you can confirm exist from search results. Prefer limited companies (Ltd, LLP, PLC), because UK rules allow marketing emails to them. Email: give a generic company address (info@, sales@, office@...) ONLY if it appears in a source; never guess or build one, leave "" otherwise. Phone the same way.';
const AI_RESJSON = '\nReply with ONLY a JSON array: [{"title":"","body":"Polish","url":"https://...","source":""}]';
const AI_ONEJSON = '\n\nReply in plain text, not JSON and not in a code block: the first line is a short Polish title starting with "TITLE: ", then a blank line, then the whole report in Polish, plain language, with headings starting with "## " and lists starting with "- ".';
/* first turn: check who is asking, the limit, and build the task */
function aiPrepare(d) {
  const auth = checkAdmin(d);
  if (!auth.ok) return { ok: false, message: auth.message };
  if (!RT.env.ANTHROPIC_API_KEY) return { ok: false, message: 'Brak klucza ANTHROPIC_API_KEY w ustawieniach Cloudflare (Settings → Variables and Secrets).' };
  const agent = String(d.agent || ''); if (!AI_AGENTS[agent]) return { ok: false, message: 'Nieznany pracownik.' };
  const used = Number(props().getProperty(aiToday()) || 0);
  if (used >= aiLimit()) return { ok: false, message: 'Dzienny limit zadań (' + aiLimit() + ') wykorzystany. Jutro biuro znów pracuje.' };
  const t = d.task || {}, items = aiItems(), mode = cleanText(t.mode, 20);
  const today = Utilities.formatDate(new Date(), 'Europe/London', 'd MMMM yyyy');
  const extra = cleanText(t.extra, 400), name = cleanText(t.name, 120), text = String(t.text || '').replace(/\r/g, '').slice(0, 6000);
  const sector = cleanText(t.sector, 60) || 'local businesses', town = cleanText(t.town, 40) || 'Reading', n = Math.max(3, Math.min(12, Number(t.count) || 8));
  const need = (v, msg) => v ? null : { ok: false, message: msg };
  let user = '', search = false, label = '', meta = { mode: mode }, out = '';
  const known = items.filter(i => i.kind === 'lead').map(i => i.title);
  try { allOutreach().forEach(o => known.push(o.name)); } catch (e) {}
  const skip = '\nSkip these, already on our lists: ' + (known.slice(0, 300).join('; ') || 'none') + '.';
  const leads = (sec, tw, lab, prompt) => { search = true; out = 'leads'; meta.sector = sec; meta.town = tw; label = lab; user = prompt + ' ' + AI_LRULES + skip + AI_LEADJSON(sec); };
  const research = (tag, lab, prompt, web) => { search = !!web; out = 'research'; meta.tag = tag; label = lab; user = prompt; };
  if (agent === 'wiktoria') {   // the office manager: briefs, reviews and plans from the office's own state
    const now = Date.now(), wait = items.filter(i => i.status === 'wait' && i.kind !== 'report');
    const age = i => Math.round((now - new Date(i.at).getTime()) / 864e5);
    let usage = []; for (let k = 0; k < 30; k++) { const day = Utilities.formatDate(new Date(now - k * 864e5), 'Europe/London', 'yyyy-MM-dd'); try { const u = JSON.parse(props().getProperty('ai_u_' + day) || 'null'); if (u) usage.push(day + ': ' + u.t + ' tasks, ' + Math.round(u.tok / 1000) + 'k tokens, ' + u.s + ' searches'); } catch (e) {} }
    let outr = ''; try { const o = allOutreach(), st = {}; o.forEach(x => { st[x.status] = (st[x.status] || 0) + 1; });
      const late = o.filter(x => x.status === 'emailed' && x.emailedAt && now - new Date(x.emailedAt).getTime() > 7 * 864e5).length;
      outr = 'Outreach: ' + o.length + ' companies (' + Object.keys(st).map(k => k + ' ' + st[k]).join(', ') + '); emailed over 7 days ago with no follow-up yet: ' + late + '; never-emailed Ltd with email: ' + outDailyEligible(o, []).length + '.'; } catch (e) {}
    let pack = ''; try { const p0 = outDailyGet(); pack = p0 && p0.date === outDailyToday() ? 'Today\'s email pack: ' + p0.ids.length + ' companies.' : 'No email pack today yet.'; } catch (e) {}
    const head = 'Today is ' + today + '. Owners: Patryk and Paweł (they also drive). Where the business is (owner\'s words): ' + (props().getProperty('ai_situation') || '(not written)') +
      '\nWaiting for the owner\'s yes/no: ' + wait.length + (wait.length ? ' (' + wait.map(i => (AI_AGENTS[i.agent] || i.agent) + ': ' + i.title + ' [' + age(i) + ' days]').slice(0, 40).join('; ') + ')' : '') +
      '\n' + outr + ' ' + pack + '\nAI office: ' + aiOfficeStats(items) + '\nAI usage, last 30 days: ' + (usage.join('; ') || 'none recorded yet') + '\nBusiness numbers:\n' + aiSnapshot().slice(0, 6000) + '\n\nThe team: Logan (research), Oliwia (emails), Nikodem (marketing), Maks (analysis).\n\n';
    const W = { brief: ['Odprawa', 'odprawa poranna', 'Write today\'s short morning brief in Polish: the 3 most important things to do today and why, what each worker should do (name the exact task), what is waiting for the owner\'s yes/no and is getting old, and one quick win.'],
      weekly: ['Podsumowanie tygodnia', 'podsumowanie tygodnia', 'Write the Friday summary of this week in Polish: what the office did, what brought results (replies, customers, money if visible), what did not, and the plan for next week with tasks per worker.'],
      backlog: ['Zaległości', 'kontrola zaległości', 'Check for backlog in Polish: drafts waiting too long, companies emailed with no follow-up, leads without email, tasks that failed. For each, what to do and who does it.'],
      month: ['Plan miesiąca', 'plan miesiąca', 'Turn the goals into a plan for the coming month in Polish: 2-3 measurable goals, then week by week the exact tasks for Logan, Oliwia, Nikodem and Maks and what the owners do themselves.'],
      budget: ['Budżet AI', 'budżet AI', 'Review the AI usage above in Polish: which tasks use the most, what is worth it and what is not, and how to save money without losing results (for example fewer web searches, which tasks to run less often). Give a sensible daily and monthly limit.'] };
    const x = W[mode || 'brief']; if (!x) return { ok: false, message: 'Nieznane zadanie.' };
    research(x[0], x[1], head + x[2] + ' Be practical; only use numbers given above.' + AI_ONEJSON, 0);
  } else if (agent === 'logan') {
    const place = cleanText(t.place, 80), comp = cleanText(t.comp, 120), dest = cleanText(t.dest, 60), load = cleanText(t.load, 120);
    if (!mode || mode === 'sector') leads(sector, town, sector + ', ' + town, 'Find up to ' + n + ' REAL businesses in the "' + sector + '" sector in or near ' + town + ', Berkshire/UK, that are likely to need same-day van deliveries (to customers, sites or suppliers). In "why" (Polish) say why they would use a same-day courier.');
    else if (mode === 'park') { const e = need(place, 'Wpisz park biznesowy albo strefę.'); if (e) return e; leads('business park: ' + place, place, place, 'List up to ' + n + ' REAL businesses with offices, units or warehouses at ' + place + ' (Berkshire/UK) that are likely to need same-day van deliveries. In "why" (Polish) say why.'); }
    else if (mode === 'new') leads(sector, town, 'nowe firmy, ' + town, 'Find up to ' + n + ' businesses ("' + sector + '" or any that ship goods) that OPENED or moved into ' + town + ' and nearby (Berkshire) in roughly the 6 months before ' + today + ': new warehouses, units, showrooms, shops, workshops. In "why" (Polish) say when and what opened.');
    else if (mode === 'backload') { const e = need(dest, 'Wpisz, dokąd jedziesz.'); if (e) return e; leads('return load: ' + dest, dest, 'ładunki powrotne z ' + dest, 'Find up to ' + n + ' REAL businesses in or near ' + dest + ' that regularly send goods, parts or materials towards Berkshire, the Thames Valley or West London, or could use a same-day van returning towards Reading. In "why" (Polish) say what they might send our way.'); }
    else if (mode === 'brokers') leads('courier broker / subcontracting', town, 'brokerzy', 'Find up to ' + n + ' courier brokers, logistics companies and larger courier firms (near ' + town + ', along the M4 corridor, or UK-wide) that use self-employed owner drivers or subcontract same-day van work. In "why" (Polish) say how they work with subcontractors and how to join.');
    else if (mode === 'emails') {   // Outreach companies without an email: to contact, Ltd and best-fitting sectors first; ones already tried are skipped
      const fit = x => /kitchen|joiner|carpent|metal|fabricat|engineer|electrical|wholesal|plumb|print|solar|furniture|parts|manufactur/i.test((x.sector || '') + ' ' + x.name) ? 0 : 1;
      let O = []; try { O = allOutreach().filter(o => !validEmail(o.email) && o.status !== 'stop' && o.status !== 'no' && !/\[Email AI [^\]]*nie znaleziono \(2\)/.test(o.note) && !/\[CH [^\]]*(dissolved|liquidation)/i.test(o.note))
        .sort((a, b) => (/\[Email AI /.test(a.note) ? 1 : 0) - (/\[Email AI /.test(b.note) ? 1 : 0) || (a.status === 'todo' ? 0 : 1) - (b.status === 'todo' ? 0 : 1) || (a.ltd ? 0 : 1) - (b.ltd ? 0 : 1) || fit(a) - fit(b) || String(a.addedAt).localeCompare(String(b.addedAt))).slice(0, 10); } catch (e) {}
      if (!O.length) return { ok: false, message: 'Wszystkie firmy z Outreach mają już email albo były już szukane dwa razy.' };
      search = true; out = 'mailfind'; label = 'maile dla ' + O.length + ' firm z Outreach'; meta.oids = O.map(o => o.id);
      user = 'For each UK business below, search the web for its official website and a GENERAL contact email address (info@, sales@, office@, enquiries@ and similar) and main phone number. Use only an email that is actually shown on the company\'s own website, Companies House or another official listing; never guess or build one, leave "" if not found. Prefer generic addresses over personal ones.\nCompanies (name | sector | town):\n' +
        O.map((o, k) => (k + 1) + '. ' + o.name + ' | ' + (o.sector || '') + ' | ' + String(o.area || '').split(',')[0]).join('\n') +
        '\nReply with ONLY a JSON array, one object per company, in the same order: [{"n":1,"name":"company name only","email":"","phone":"","website":"https://...","source":"https://page where the email is shown","where":"one short sentence in Polish: where you looked"}]';
    }
    else if (mode === 'companies') {   // the office's own leads first, then companies from the Outreach list not checked yet (to contact first)
      const L = items.filter(i => i.kind === 'lead' && !i.data.ch).slice(0, 10);
      let O = []; try { O = allOutreach().filter(o => !/\[CH /.test(o.note) && o.status !== 'stop' && o.status !== 'no').sort((a, b) => (a.status === 'todo' ? 0 : 1) - (b.status === 'todo' ? 0 : 1) || String(a.addedAt).localeCompare(String(b.addedAt))).slice(0, 10 - L.length); } catch (e) {}
      if (!L.length && !O.length) return { ok: false, message: 'Brak firm do sprawdzenia: wszystkie są już sprawdzone.' };
      search = true; out = 'ch'; label = 'Companies House: ' + (L.length + O.length) + ' firm'; meta.ids = L.map(i => i.id); meta.oids = O.map(o => o.id);
      user = 'Check these UK companies on Companies House (find-and-update.company-information.service.gov.uk): ' + L.map(i => i.title).concat(O.map(o => o.name + (o.area ? ' (' + o.area + ')' : ''))).join('; ') + '. For each: status (active, dissolved, in liquidation or not found), whether it is a limited company, company number, incorporation date, and one current director\'s name only if Companies House shows it. Do not guess.\nReply with ONLY a JSON array: [{"name":"as given, without the town","status":"","ltd":true,"number":"","since":"","director":""}]';
    }
    else if (mode === 'profile') { const e = need(comp, 'Wpisz nazwę firmy.'); if (e) return e; research('Profil firmy', comp, 'Research the company "' + comp + '" (we are near Reading, Berkshire). Find: what they do, where they are, what they probably send or receive and how often, who decides about deliveries (job titles; a person\'s name only if publicly listed on their own website or company page), best public contact (generic email, phone), and one idea for how we could help them. Do not guess facts.' + AI_RESJSON, 1); }
    else if (mode === 'tenders') research('Przetarg', 'przetargi', 'Search Contracts Finder (contractsfinder.service.gov.uk) and Find a Tender for opportunities OPEN as of ' + today + ' for courier, same-day delivery, van transport or logistics services that a small van courier near ' + town + ', Berkshire could bid for (councils, NHS, schools, universities, labs). Only real, currently open notices you found. In "body" (Polish): buyer, what they need, value if given, deadline, and whether it suits a one-van business; "url": the notice.' + AI_RESJSON, 1);
    else if (mode === 'prices') { const e = need(dest, 'Wpisz, dokąd jedzie dostawa.'); if (e) return e; research('Ceny na rynku', town + ' → ' + dest, 'Research typical UK prices for a same-day dedicated van courier from ' + town + ' to ' + dest + ' for: ' + (load || 'a small van load') + '. Use published prices, online quote examples or rate guides. Give a realistic range in GBP, what changes the price (van size, waiting, out of hours, congestion or ULEZ charges), and a suggested range for a small local firm that wants to win work without underpricing. Internal research only.' + AI_RESJSON, 1); }
    else if (mode === 'grants') research('Dotacje i wsparcie', 'dotacje', 'Find grants, funding and free support available as of ' + today + ' to a small van courier business (limited company, 2 directors) in ' + town + ', Berkshire: growth hub programmes, council business support, electric van and chargepoint grants, free training, start-up loans. Only real schemes that are currently open. In "body" (Polish): what it is, who qualifies, how much, deadline, how to apply.' + AI_RESJSON, 1);
    else if (mode === 'events') research('Wydarzenie', 'spotkania', 'Find business networking events, chamber of commerce meetings, business breakfasts and trade shows in or near ' + town + ', Berkshire, in the 8 weeks after ' + today + ', where we could meet local business owners. Only real events with a date. In "body" (Polish): date, time, place, price if given, who goes there.' + AI_RESJSON, 1);
    else if (mode === 'seo') research('Widoczność w Google', 'katalogi i słowa', 'For a same-day courier in ' + town + ', Berkshire: 1) list 10-15 free or important UK business directories and local listing sites where we should add the business, with URLs; 2) list 15 search phrases local customers are likely to use (e.g. "same day courier ' + town + '") and which page of our website should target each. Base it on what you find. One item, "body" in Polish with two sections.' + AI_RESJSON, 1);
    else if (mode === 'learn') { const topic = cleanText(t.topic, 200); if (!topic) return { ok: false, message: 'Wpisz temat, np. wycenianie zleceń same-day.' };
      research('Wiedza: ' + topic, 'wiedza: ' + topic, 'Find the best FREE and trustworthy learning material in English about: "' + topic + '", for a small UK same-day van courier business (2 directors, 1 van). Look for practical guides, articles, free e-books or PDFs, official guidance (GOV.UK, HMRC, DVSA), trade bodies, courses (OpenLearn and similar) and good videos. Skip pages that only sell something. For each item: in "title" the name, in "body" (Polish) what it covers, the 3-5 most useful points from it, and how long it takes to read, in "url" the link. Order from most useful. 5-8 items.' + AI_RESJSON, 1); }
    else if (mode === 'warm') { let o = []; try { o = allOutreach(); } catch (e) {}
      research('Ciepłe firmy', 'ciepłe firmy z Outreach', 'Here is our Outreach list (name | sector | status | first email | follow-up | note):\n' + o.slice(0, 250).map(x => x.name + ' | ' + (x.sector || '') + ' | ' + x.status + ' | ' + String(x.emailedAt || '').slice(0, 10) + ' | ' + String(x.followupAt || '').slice(0, 10) + ' | ' + String(x.note || '').slice(0, 120)).join('\n') +
        '\nToday is ' + today + '. In Polish: which companies are "warm" (replied, asked something, follow-up due, good fit), ordered by chance of becoming customers, with the next step for each (call, follow-up email by Oliwia, offer) and who does it. Also list the ones to stop chasing. You cannot read the mailbox: say so if replies are not marked in the list.' + AI_ONEJSON, 0); }
    else if (mode === 'decision') { const e = need(comp, 'Wpisz nazwę firmy.'); if (e) return e; research('Osoba decyzyjna', comp, 'For the UK company "' + comp + '" (near Reading, Berkshire) find who is likely to decide about deliveries and couriers: job titles (operations, logistics, office or purchasing manager, owner), and a person\'s name ONLY if it is published on the company\'s own website, its LinkedIn company page or Companies House (directors). Give the best public way to reach them (generic email, phone, contact form). Never guess personal emails.' + AI_RESJSON, 1); }
    else if (mode === 'builds') research('Inwestycja w okolicy', 'budowy i inwestycje', 'Find construction projects, new developments, fit-outs and business park expansions in or near ' + town + ', Berkshire, started or planned around ' + today + ' (planning news, local news, council pages). For each: what, where, who builds it (main contractor if named), and which companies there might need same-day deliveries of materials or kit. Only real projects with a source.' + AI_RESJSON, 1);
    else if (mode === 'vetting') { const e = need(comp, 'Wpisz nazwę firmy.'); if (e) return e; research('Sprawdzenie firmy', comp, 'Check the UK company "' + comp + '" before we work for it on credit: Companies House status, age, filed accounts and any overdue filings, insolvency notices (The Gazette), County Court Judgments if publicly reported, and customer or supplier reviews. In "body" (Polish) give a clear risk level (niskie, średnie, wysokie) and whether to ask for payment up front.' + AI_RESJSON, 1); }
    else if (mode === 'industry') research('Wydarzenie branżowe', 'wydarzenia branżowe', 'Find trade shows, industry events and business expos in Berkshire, the Thames Valley and nearby (Reading, Newbury, Bracknell, Slough, Oxford, Basingstoke, London ExCeL / Olympia if relevant to trades) in the 3 months after ' + today + ' where companies that need couriers (trades, manufacturing, construction, events, e-commerce) exhibit or attend. Only real events with dates. In "body" (Polish): date, place, who exhibits, price to attend, and why it is worth going.' + AI_RESJSON, 1);
    else return { ok: false, message: 'Nieznane zadanie.' };
  } else if (agent === 'oliwia') {
    out = 'emails';
    const rules = 'Write in natural British English, warm and professional, no exaggeration, no invented numbers, clients or testimonials. Do not mention other courier companies. Do not add a signature or footer (our system adds them); end with "Kind regards,". Make it clear they can simply reply or call 07749 818335.';
    const plain = 'Write in natural British English, no invented facts, numbers, clients or testimonials. Do not mention other courier companies.';
    const J1 = '\nReply with ONLY JSON: {"subject":"","body":"","note":"one short Polish sentence for the owner: what this is and what to do next"}';
    const prof = name ? ((items.filter(i => i.kind === 'research' && /Profil firmy/.test(i.data.tag || '') && aiNorm(i.title).indexOf(aiNorm(name).slice(0, 8)) >= 0).slice(-1)[0] || { data: {} }).data.body || '') : '';
    const T = {
      tpl: ['Szablon', 'Write ONE first-contact email template (under 170 words) for businesses in the "' + sector + '" sector, focused on what they typically need moved and why same-day matters to them. Use {company} for the company name and {me} for the sender\'s first name (e.g. "My name is {me}, one of the directors of PRJ Logistics").'],
      follow: ['Follow-up', 'Write ONE short polite follow-up email (under 90 words) for businesses in the "' + sector + '" sector who got our first email a week ago and did not reply; refer back to it. Use {company} and {me}.'],
      reply: ['Odpowiedź', 'A business replied to our outreach email' + (name ? ' (' + name + ')' : '') + '. Their message:\n"""' + text + '"""\nWrite our reply: answer what they asked; if they want a price, ask for collection and delivery postcodes, size and weight, and timing (never guess a price); if they are not interested, thank them politely and confirm we will not email again. In "note" (Polish) say whether they are interested, asking a question or not interested, and what to do next.', 1],
      quote: ['Po wycenie', 'We sent a price quote and got no answer. Details: ' + text + (name ? '. Customer: ' + name : '') + '. Write a short friendly follow-up (under 90 words) that checks they received it, offers to adjust the date or details, and makes booking easy. No pressure, no fake urgency.', 1],
      partner: ['Podwykonawstwo', 'Write an email to ' + (name || 'a courier broker or larger courier company') + ' offering PRJ Logistics as a reliable subcontractor for same-day van work: based in Reading/Wokingham, available for UK-wide same-day jobs, pallets up to 1,100 kg, goods in transit and public liability insurance, photo and signed proof of delivery, quick replies. Ask how to get on their list of subcontractors. Use {me} for the sender\'s first name.'],
      linkedin: ['LinkedIn', 'Write a LinkedIn connection note (max 280 characters) and a follow-up message (under 110 words) for owners or logistics managers in the "' + sector + '" sector' + (name ? ' (' + name + ')' : '') + '. Friendly, not salesy, local Berkshire angle. Put the connection note in "subject" and the follow-up in "body". Use {name} for their first name.', 0, 1],
      thanks: ['Podziękowanie', 'Write a thank-you email to ' + (name || 'a customer') + ' after their first delivery with us. Thank them, ask if everything went well, kindly ask for a Google review using the placeholder {review_link}, and mention agreed rates for regular work. Under 120 words.'],
      winback: ['Powrót klienta', 'Write a friendly email to ' + (name || 'a past business customer') + ' (' + sector + ') who has not booked with us for a while. Say we would be glad to help again, remind them briefly what we do (same-day, UK-wide, one van one load, photo proof) and invite them to reply or call. No discounts or prices. Under 120 words.'],
      xmas: ['Święta', 'Write a warm Christmas and New Year email to our business customers' + (name ? ' (to ' + name + ')' : '') + ', thanking them for working with us this year.' + (text ? ' Include our holiday hours, translated into English: ' + text + '.' : ' Do not state any holiday hours.') + ' Under 130 words. Use {company} for the company name.'],
      review: ['Opinia Google', 'Write our public reply to this Google review' + (name ? ' from ' + name : '') + ':\n"""' + text + '"""\nThank them by first name if given. Positive: short and warm (under 60 words). Negative: calm, no excuses or arguing, sorry for their experience, invite them to contact us at contact@prjlogistics.co.uk or 07749 818335 to put it right (under 90 words). Never reveal job details or personal data. Put "Reply to review" in "subject".', 1, 1],
      issue: ['Trudna sytuacja', 'Write a message to ' + (name || 'the customer') + ' about this situation: ' + text + '. Be honest, calm and specific; say what we are doing and when they will hear from us next; apologise once without over-apologising; blame no one. Under 120 words.', 1],
      inbox: ['Odpowiedź klientowi', 'A customer or company wrote to us' + (name ? ' (' + name + ')' : '') + ':\n"""' + text + '"""\nWrite our reply: answer their questions clearly; if they want a price, ask only for what is missing (postcodes, size and weight, timing) and never guess a price; if it is a complaint, be calm and say what we will do. In "note" (Polish) say what they want and what the owner should check before sending.', 1],
      offer: ['Oferta dla firmy', 'Write a tailored offer email to ' + (name || 'the company') + ' based on what we know about them' + (prof ? ':\n"""' + prof.slice(0, 4000) + '"""\n' : ' (no profile yet: keep it general for their sector). ') + 'Mention what they probably send and how a same-day dedicated van helps them, suggest a first job or a trial, and offer agreed rates for regular work. No prices. Under 170 words. Use {me} for the sender\'s first name.'],
      referral: ['Polecenie', 'Write a short, warm email to ' + (name || 'a happy regular customer') + ' thanking them for their work with us and asking if they know another business that could use a reliable same-day courier. Make it easy (just reply with a name or forward this email). No pressure, no incentives unless the notes say so. Under 110 words.'],
      newsletter: ['Newsletter', 'Write a short monthly email newsletter for our business customers' + (text ? ' with this news from the owner: ' + text : '') + '. Today is ' + today + '. 3 short sections: one useful tip about sending goods (packing, timing, paperwork), one thing about us (only from the owner\'s news or our standard facts, never invented), and the seasonal reminder (for example holiday cut-off times only if given). Friendly, under 230 words. Use {company} for the company name.'],
      quotewrite: ['Wycena', 'Write a professional price quote email to ' + (name || 'the customer') + ' for this job: ' + text + '. Show the price exactly as given (we are not VAT registered, so no VAT is added), what is included (dedicated van, direct, photo at collection, signed proof of delivery, insurance), what could change it (waiting over 30 minutes, extra stops, changes to the load), and how to book. If no price is given, do not invent one: ask for the missing details instead.', 1],
      contract: ['Stała współpraca', 'Write a proposal email to ' + (name || 'a business customer') + ' for regular work with us' + (text ? ' (' + text + ')' : '') + ': agreed rates per route or per hour, one monthly invoice, priority booking, one contact person, photo and signed proof of delivery. Do not state actual prices; offer to send a rate card after a short call. Under 170 words. Use {me} for the sender\'s first name.'],
      payment: ['Płatność', 'Write 3 payment reminder emails to ' + (name || 'the customer') + ' for this unpaid invoice: ' + text + '. 1) friendly reminder, 2) firm reminder a week later, 3) final notice a week after that, saying that under the Late Payment of Commercial Debts (Interest) Act 1998 we may add statutory interest and compensation if it stays unpaid. Polite and clear, no other threats. Each under 120 words.', 1, 0, '\nReply with ONLY a JSON array of 3 objects: [{"subject":"","body":"","note":"Polish: when to send this one"}]'],
      welcome: ['Nowy klient', 'Write a welcome email to ' + (name || 'a new business customer') + ': how to book with us (email, phone or website), what we need for a booking (collection and delivery addresses with postcodes, size and weight, ready time and deadline, a contact on site), what they get (photo at collection, signed proof of delivery, one invoice), and who to call. Under 170 words.'],
      official: ['Pismo urzędowe', 'The owner received this official letter' + (name ? ' from ' + name : '') + ':\n"""' + text + '"""\nExplain it in plain Polish in "note" (what it is about, any deadline or amount, what to do; if it is about tax, say to check with an accountant). If a reply is needed, write it in clear, polite English in "body". Never invent reference numbers or facts; use placeholders like [reference].', 1, 1, '\nReply with ONLY JSON: {"subject":"","body":"the English reply, or empty if no reply is needed","note":"Polish explanation"}']
    };
    if (mode === 'one') {
      const team = (Array.isArray(t.teamIds) ? t.teamIds : []).map(String), ids0 = (Array.isArray(t.ids) ? t.ids : []).map(String), ids = ids0.length ? ids0 : team;
      const L = items.filter(i => i.kind === 'lead' && (i.status === 'ok' || team.indexOf(i.id) >= 0) && ids.indexOf(i.id) >= 0).slice(0, 8);
      if (!L.length) return { ok: false, message: 'Zaznacz firmy, do których Oliwia ma napisać.' };
      label = 'maile do ' + L.length + ' firm'; meta.tag = 'Mail do firmy';
      user = 'Write one first-contact email (under 170 words) for EACH company below, tailored to what that kind of business sends. Use {me} where the sender\'s first name goes. ' + rules + (extra ? '\nAlso: ' + extra : '') +
        '\nCompanies:\n' + L.map(i => '- ' + i.title + ' (' + (i.data.sector || '') + ', ' + (i.data.town || '') + '): ' + (i.data.why || '')).join('\n') + '\nReply with ONLY a JSON array: [{"company":"","subject":"","body":"","note":""}]';
    } else {
      const x = T[mode || 'tpl']; if (!x) return { ok: false, message: 'Nieznane zadanie.' };
      if (x[2] && !text) return { ok: false, message: 'Oliwia potrzebuje tekstu: wklej albo opisz.' };
      label = x[0] + (name ? ': ' + name : mode === 'tpl' || mode === 'follow' ? ': ' + sector : ''); meta.tag = x[0] + (name ? ' · ' + name : (mode === 'tpl' || mode === 'follow') ? ' · ' + sector : '');
      user = x[1] + '\n' + (x[3] ? plain : rules) + (extra ? '\nAlso: ' + extra : '') + (x[4] || J1);
    }
  } else if (agent === 'nikodem') {
    const topic = cleanText(t.topic, 150);
    if (['calendar', 'comments', 'gbpfull', 'rivals'].indexOf(mode) >= 0) {
      if (mode === 'comments' && !text) return { ok: false, message: 'Nikodem: wklej komentarze albo wiadomości.' };
      const R = { calendar: ['Kalendarz okazji', 'kalendarz na kwartał', 'List UK dates and occasions for the 3 months after ' + today + ' that a local B2B courier can post about (bank holidays, business deadlines like tax year end, trade and seasonal peaks, awareness days that fit). For each: date, idea for a post and a short English caption draft. In Polish except the captions.', 0],
        comments: ['Odpowiedzi na komentarze', 'odpowiedzi na komentarze', 'Here are comments or messages from our Facebook / Instagram:\n"""' + text + '"""\nWrite a reply to each in English (short, friendly, professional, no personal data, move price questions to a private message or a call). Before each reply quote the first words of the comment. Add a Polish note if any of them needs the owner\'s attention.', 0],
        gbpfull: ['Google Business', 'teksty Google Business', 'Write the full set of texts for our Google Business Profile in English: the business description (max 750 characters), a list of services with a 1-2 sentence description each (same-day courier, pallet delivery, site delivery, document courier, regular runs, return loads), 8 questions and answers customers ask, and 3 update posts. Use only our facts. Add short Polish notes where to paste each part.', 0],
        rivals: ['Przegląd konkurencji', 'przegląd konkurencji', 'Look at what local same-day and van couriers around Reading, Wokingham and Bracknell publish online (websites, Google Business posts, social media): what they promise, how they show prices, what proof they use, what content they post. In Polish: what they do well, where we are better, and 5 ideas for our own marketing. INTERNAL ONLY: we never name or mention other companies in our own posts.', 1] }[mode];
      research(R[0], R[1], R[2] + AI_ONEJSON, R[3]);
    } else if (mode === 'stats') {

      if (!text) return { ok: false, message: 'Nikodem: wklej statystyki.' };
      research('Analiza wyników', 'analiza wyników', 'The owner pasted these social media or Google statistics:\n"""' + text + '"""\nAnalyse them in Polish: what works, what does not, and 3-5 concrete steps for the coming month. Do not invent numbers that are not in the data.' + AI_ONEJSON, 0);
    } else {
      if (mode === 'dotw' && !text) return { ok: false, message: 'Nikodem: opisz zlecenie.' };
      const what = { ig: 'one Instagram post (caption + 5-10 hashtags)', fb: 'one Facebook page post', gbp: 'one Google Business Profile update (under 1,200 characters, with a call to action)', reel: 'one Instagram/Facebook Reels idea: hook for the first 2 seconds, 4-6 shots, on-screen text, caption', week: 'a 5-post plan for the coming week across Instagram, Facebook and Google Business, each with day, platform, idea and full caption',
        dotw: 'one "Delivery of the week" post for Instagram and Facebook based on this real job (never mention customer names, addresses or label details): ' + text,
        web: 'one website page for prjlogistics.co.uk to rank in Google for a local search such as "same day courier Reading" or a route such as "same-day courier Reading to London" (600-900 words, headings marked with "## ", and at the top a meta title under 60 characters and a meta description under 155 characters); use "Website" as the platform',
        photo: 'one Instagram and Facebook post built around the attached photo from our work (describe only what is visible; never read out shipping labels, addresses, number plates or faces)' + (text ? '. The owner says about it: ' + text : ''),
        ads: 'ad copy for Google Ads (5 headlines of max 30 characters, 3 descriptions of max 90 characters, 10 keywords) and one Facebook ad (primary text and headline); in "note" explain in Polish who and which areas to target and a sensible starter daily budget for a small local business; use "Ads" as the platform',
        flyer: 'the copy for an A5 leaflet to leave at business parks and trade counters (front: headline, 3 benefits, call to action; back: services, how to book, contact) plus the text for a business card; use "Leaflet" as the platform' };
      const k = what[mode] ? mode : 'ig'; out = 'posts'; meta.kind = k;
      if (k === 'photo') { const img = String(t.image || ''); if (!/^[A-Za-z0-9+/=]{100,1800000}$/.test(img)) return { ok: false, message: 'Nikodem: wybierz zdjęcie.' }; meta.images = [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img } }]; }
      label = { photo: 'post ze zdjęcia', ig: 'post Instagram', fb: 'post Facebook', gbp: 'wpis Google', reel: 'pomysł na Reels', week: 'plan tygodnia', dotw: 'dostawa tygodnia', web: 'tekst na stronę', ads: 'reklamy', flyer: 'ulotka' }[k] + (topic ? ': ' + topic : '');
      user = 'Prepare ' + what[k] + (topic ? ' about: ' + topic : '') + '. Today is ' + today + '; use the season if it fits. Audience: mainly local businesses, also private customers. Posts in English, short, confident, local (Reading, Wokingham, Berkshire). Never name other companies or brands, never invent statistics, prices, reviews or customers, never use customer names or addresses. For each post also write the text for its graphic on our branded navy and green template; every text in "graphic" MUST be in English. Explain the idea to the owner in Polish in "note".' +
        '\nReply with ONLY a JSON array of posts: [{"platform":"Instagram","day":"","title":"short Polish title","text":"the full post text ready to paste","visual":"Polish description of the photo or graphic","note":"Polish: why this works","graphic":{"headline":"max 6 words","sub":"max 14 words","badge":"1-2 words","template":"bold or split or list","icon":"van or clock or box or pallet or doc or pin or check or tree","bullets":["up to 3 short points"]}}]';
    }
  } else {   // Maks
    const sit = String(t.sit || '').replace(/\r/g, '').slice(0, 2000).trim();
    if (sit) props().setProperty('ai_situation', sit);
    const where = sit || props().getProperty('ai_situation') || '';
    const head = 'Today is ' + today + '. The owners are Patryk and Paweł (two directors who also drive). Where we are now, in the owner\'s words: ' + (where || '(not given: say at the end which facts you need)') + '\n\nOur real business data from the office panel:\n' + aiSnapshot() + '\n\nWhat our AI office has done so far: ' + aiOfficeStats(items) + '\n\n';
    const honest = ' Be honest and practical; only use numbers from the data above or that you found (say which are estimates); never invent customers or results.';
    if (mode === 'clients' || !mode) research('Analiza klientów', 'analiza klientów', head + 'Analyse our customers and jobs in Polish: top customers by jobs and by money, how often each orders, customers who ordered before but stopped (list them as candidates for a win-back email), which sectors, towns and routes bring the most, average job value, busiest days, unpaid invoices, how the months compare, and 5 concrete actions.' + honest + AI_ONEJSON, 0);
    else if (mode === 'ideas') research('Pomysł na rozwój', 'pomysły', head + 'Give 8 practical ideas to grow PRJ from where we are now, ordered by best return for the least money and risk. For each: what it is, why it fits us (refer to our data), rough cost, time to first result, and the first 3 steps for this week. Mix: more business customers, better prices and margins, repeat and contract work, partnerships, new services (regular routes, pallets, out of hours, return loads), and saving time. Use current UK market information where it helps.' + honest + '\nReply with ONLY a JSON array: [{"title":"short Polish name of the idea","body":"Polish details"}]', 1);
    else if (mode === 'plan') research('Plan na 90 dni', 'plan na 90 dni', head + 'Write a 90-day growth plan in Polish: 3 main goals with measurable targets based on our numbers, then month by month and week by week what to do, who does it (Patryk or Paweł), what it costs, and how we will know it works. Realistic for two people who also drive.' + honest + AI_ONEJSON, 0);
    else if (mode === 'judge') { const idea = cleanText(t.idea, 600); if (!idea) return { ok: false, message: 'Maks: wpisz swój pomysł.' };
      research('Ocena pomysłu', 'ocena pomysłu', head + 'The owner\'s idea: "' + idea + '". Assess it in Polish against our data: pros, cons, risks, rough costs and payback, what to check cheaply first, a simpler alternative if there is one, and a clear verdict (go, test first, or not now) with the reason. Use current UK information where it helps.' + honest + AI_ONEJSON, 1); }
    else if (mode === 'goals') research('Cele tygodnia', 'cele tygodnia', head + 'Set this week\'s goals in Polish: 3-5 for Patryk and 3-5 for Paweł, each measurable (a number and a day), split fairly, all linked to growing the business. Add one shared goal and a 5-minute Friday check-in list.' + honest + AI_ONEJSON, 0);
    else if (mode === 'website') { const site = d._site || { pages: 0, text: '' }, focus = cleanText(t.focus, 300);
      if (!site.text) return { ok: false, message: 'Maks nie mógł wczytać strony prjlogistics.co.uk. Spróbuj za chwilę.' };
      research('Analiza strony', 'analiza strony (' + site.pages + ' podstron)', head + 'Here is the text of every page of our public website prjlogistics.co.uk (from its sitemap):\n"""\n' + site.text + '\n"""\n' + (focus ? 'The owner especially wants to know: ' + focus + '\n' : '') +
        'Audit the website in Polish as a growth adviser, aiming to win more business customers: 1) first impression: is it clear in 5 seconds what we do, for whom and how to book; 2) what business buyers look for that is missing or weak (how pricing works, insurance, account and invoice terms, response time, proof such as reviews, photos and examples); 3) page by page: weak titles or meta descriptions, thin or repeated pages, missing or weak calls to action, images without alt text; 4) local search: which town, route, industry and service pages to add or improve, based on our real customers and routes above; 5) problems you can see from the text; 6) the 10 best actions ordered by impact against effort, saying for each who should do it (Nikodem for web text, Oliwia, Logan, or the owners) and quoting the exact page URL.' + honest + AI_ONEJSON, 0); }
    else if (mode === 'guide') { const topic = cleanText(t.topic, 200); if (!topic) return { ok: false, message: 'Wpisz temat.' };
      research('Poradnik: ' + topic, 'poradnik: ' + topic, head + 'Write a practical guide in Polish for Patryk and Paweł about: "' + topic + '", applied to OUR business and numbers above (not general theory): the key rules, worked examples with our real figures where possible, a simple checklist, common mistakes, and what to change starting this week. If your teammates found sources earlier, build on them and list the links at the end.' + honest + AI_ONEJSON, 1); }
    else if (['routes', 'pricing', 'forecast', 'van2', 'monthly'].indexOf(mode) >= 0) {
      const M = { routes: ['Rentowność tras', 'rentowność tras', 'Work out in Polish which routes, customers and job types earn the most and the least, using price, miles and our spending (fuel, van costs) from the data: estimated £ per mile and £ per job after costs. Say which to grow, which to price up, and which to drop.'],
        pricing: ['Ceny', 'analiza cen', 'Check our prices in Polish: our cost per mile from the spending and miles in the data, our average £ per mile and per job, and whether we are too cheap. Suggest a simple price structure (minimum charge, per mile, waiting time, out of hours, pallets) that keeps us competitive and profitable. Use current UK market information where it helps.'],
        forecast: ['Prognoza', 'prognoza na miesiąc', 'Forecast next month in Polish from the monthly history: expected jobs and money (low, likely, high), the season effect, and what would move it up (concrete tasks). Explain how you got the numbers.'],
        van2: ['Drugi van', 'drugi van: próg opłacalności', 'Work out in Polish when a second van pays off: monthly costs of a second van (lease or loan, insurance, fuel, maintenance) using current UK figures you can find, either with a self-employed driver or one of the owners, and how many jobs a week at our average price it needs to break even and to be worth the risk. Compare with our current volume.'],
        monthly: ['Raport miesięczny', 'raport miesięczny', 'Write the monthly report for Patryk and Paweł in Polish: last full month vs the month before (jobs, money, average job, top customers, new and lost customers, spending, unpaid invoices, Outreach progress, reviews), what went well, what to fix, and 3 goals for this month.'] }[mode];
      research(M[0], M[1], head + M[2] + honest + AI_ONEJSON, mode === 'pricing' || mode === 'van2' ? 1 : 0);
    }
    else if (mode === 'office') research('Ocena pracy biura', 'ocena biura', head + 'Look at what our AI office has done so far. In Polish: which sectors and tasks look most promising given our real customers, what is stuck, what to do more and less of, and the next 5 tasks to give Logan, Oliwia and Nikodem.' + honest + AI_ONEJSON, 0);
    else return { ok: false, message: 'Nieznane zadanie.' };
  }
  props().setProperty(aiToday(), String(used + 1));
  const role = { wiktoria: 'You are Wiktoria, the office manager who plans and checks the work', logan: 'You are Logan, lead researcher', oliwia: 'You are Oliwia, who writes emails and messages', nikodem: 'You are Nikodem, marketing', maks: 'You are Maks, business analyst and growth adviser' }[agent];
  const handoff = String(t.handoff || '').trim();
  if (handoff) user = 'This is one step of a team task. Work done by your teammates in the earlier steps (use it as your input; if it lists companies or customers, work on those):\n"""' + handoff.slice(-9000) + '\n"""\n\n' + user;
  const format = user.indexOf(AI_ONEJSON) >= 0 ? 'text' : 'json';
  const images = meta.images; delete meta.images;
  return { ok: true, agent: agent, by: auth.name, label: label, meta: meta, out: out, format: format, search: search, images: images, system: role + ' for this courier company:\n' + AI_FACTS + (format === 'text' ? '\nAnswer in the plain-text format asked for.' : '\nAnswer with the JSON asked for and nothing else.'), user: user };
}
/* JSON out of a model's reply: the whole reply, a ```json block, or the first balanced [...] / {...} that parses;
   raw line breaks inside strings are escaped first (a common reason a long answer does not parse) */
function aiJson(text) {
  const fix = s => { let o = '', inS = false, esc = false; for (const ch of s) { if (inS) { if (esc) { esc = false; o += ch; continue; } if (ch === '\\') { esc = true; o += ch; continue; } if (ch === '"') inS = false; else if (ch === '\n') { o += '\\n'; continue; } else if (ch === '\r') continue; else if (ch === '\t') { o += '\\t'; continue; } } else if (ch === '"') inS = true; o += ch; } return o; };
  const tryP = s => { try { return JSON.parse(s); } catch (e) { try { return JSON.parse(fix(s)); } catch (e2) { return undefined; } } };
  let v = tryP(text.trim()); if (v !== undefined) return v;
  const f = /```(?:json)?\s*([\s\S]*?)```/.exec(text); if (f) { v = tryP(f[1].trim()); if (v !== undefined) return v; }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]; if (c !== '[' && c !== '{') continue;
    let depth = 0, inS = false, esc = false;
    for (let k = i; k < text.length; k++) {
      const ch = text[k];
      if (inS) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inS = false; continue; }
      if (ch === '"') inS = true; else if (ch === '[' || ch === '{') depth++; else if (ch === ']' || ch === '}') { depth--; if (depth === 0) { v = tryP(text.slice(i, k + 1)); if (v && typeof v === 'object' && (!Array.isArray(v) || v.some(x => x && typeof x === 'object'))) return v; break; } }
    }
  }
  return undefined;
}
/* the call to Claude (outside the request queue); web search when the task needs it */
async function aiCall(env, p) {
  const body = { model: env.AI_MODEL || 'claude-sonnet-5-5', max_tokens: p.maxTokens || 16000, system: p.system, messages: [{ role: 'user', content: p.images ? p.images.concat([{ type: 'text', text: p.user }]) : p.user }] };
  if (p.search) body.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 6, user_location: { type: 'approximate', city: 'Reading', region: 'England', country: 'GB', timezone: 'Europe/London' } }];
  let text = '', stop = '';
  const trace = { queries: [], urls: [], inTok: 0, outTok: 0, searches: 0 }; p.trace = trace;
  for (let round = 0; round < 3; round++) {
    let r;
    try {
      r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(240000) });
    } catch (e) { return { ok: false, message: 'Claude nie odpowiedział na czas. Spróbuj jeszcze raz.' }; }
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) {
      const why = j && j.error && j.error.message ? j.error.message : 'HTTP ' + r.status;
      await logDirect(env, 'AI office: ' + why);
      return { ok: false, message: r.status === 401 ? 'Klucz ANTHROPIC_API_KEY jest nieprawidłowy.' : r.status === 429 || r.status === 529 ? 'Claude jest teraz zajęty. Spróbuj za chwilę.' : 'Błąd Claude: ' + String(why).slice(0, 160) };
    }
    text = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    stop = j.stop_reason;
    (j.content || []).forEach(b => {   // what was searched and which pages came back, for the work report
      if (b.type === 'server_tool_use' && b.input && b.input.query) trace.queries.push(String(b.input.query).slice(0, 160));
      if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) b.content.forEach(r => { if (r && r.url && trace.urls.indexOf(r.url) < 0) trace.urls.push(String(r.url).slice(0, 200)); });
    });
    if (j.usage) { trace.inTok += j.usage.input_tokens || 0; trace.outTok += j.usage.output_tokens || 0; trace.searches += (j.usage.server_tool_use && j.usage.server_tool_use.web_search_requests) || 0; }
    trace.kinds = (j.content || []).map(b => b.type).join(',');
    if (!text.trim() && stop !== 'pause_turn' && !trace.retried) {   // nothing written (e.g. it ran out of room while thinking): ask once more, shorter
      trace.retried = true; const u0 = body.messages[0];
      body.messages = [Array.isArray(u0.content) ? { role: 'user', content: u0.content.concat([{ type: 'text', text: '\n\nWrite the answer now, in the format asked, and keep it under 1,500 words.' }]) } : { role: 'user', content: u0.content + '\n\nWrite the answer now, in the format asked, and keep it under 1,500 words.' }];
      continue;
    }
    if (stop !== 'pause_turn') break;
    body.messages = [body.messages[0], { role: 'assistant', content: j.content }];
  }
  if (p.format === 'chat') return text.trim() ? { ok: true, out: { text: text.trim() } } : { ok: false, message: 'Pusta odpowiedź. Spróbuj jeszcze raz.' };
  if (p.format === 'text') {   // long reports come as plain text: "TITLE: ..." then the report
    const m = /^\s*\**\s*TITLE:\s*\**\s*(.+)$/im.exec(text);
    let title = m ? m[1].replace(/\*+/g, '').trim() : '', body2 = (m ? text.slice(m.index + m[0].length) : text).replace(/^\s+/, '').replace(/\s+$/, '');
    if (!body2 && text.trim()) body2 = text.trim();
    if (!body2) { await logDirect(env, 'AI office: empty report (' + stop + ', ' + (trace.kinds || '') + ')'); return { ok: false, message: stop === 'refusal' ? 'Claude odmówił tego zadania.' : stop === 'max_tokens' ? 'Zadanie było za duże, Claude nie zdążył napisać raportu. Spróbuj z węższym tematem.' : 'Claude nie zwrócił raportu (' + (stop || 'brak powodu') + '). Spróbuj jeszcze raz.' }; }
    if (stop === 'max_tokens') body2 += '\n\n(Raport został ucięty, bo był bardzo długi.)';
    return { ok: true, out: { title: title.slice(0, 200), body: body2 } };
  }
  const out = aiJson(text);
  if (out === undefined) {
    await logDirect(env, 'AI office: unreadable reply (' + stop + ', ' + text.length + ' chars): ' + text.slice(0, 300).replace(/\s+/g, ' '));
    return { ok: false, message: stop === 'max_tokens' ? 'Odpowiedź była za długa. Spróbuj o mniej naraz (np. mniej firm).' : 'Odpowiedź była nieczytelna. Spróbuj jeszcze raz.' };
  }
  return { ok: true, out: out };
}
/* second turn: save the drafts as "waiting for you" */
/* every task leaves a work report: what was asked, what was searched, which pages were read, what came out, how much it used */
function aiStore(p, res) {
  const rep = [], out = aiStoreInner(p, res, rep), t = p.trace || { queries: [], urls: [], inTok: 0, outTok: 0, searches: 0 };
  try {
    const items = (out && out.items) || [];
    if (!rep.length && res.ok) { const fresh = items.filter(i => i.status === 'wait' && i.kind !== 'report').slice(-(out.added || 0)); rep.push((out.added || 0) ? 'Wyniki (' + out.added + ', czekają na ciebie):\n' + fresh.map(i => '• ' + i.title).join('\n') : 'Brak nowych wyników.'); }
    if (!res.ok) rep.push('❌ Błąd: ' + res.message);
    const body = rep.join('\n') +
      (t.queries.length ? '\n\nCzego szukał w internecie (' + t.queries.length + '):\n' + t.queries.map(q => '🔎 ' + q).join('\n') : (p.search ? '\n\nNie użył wyszukiwarki.' : '')) +
      (t.urls.length ? '\n\nPrzejrzane strony (' + t.urls.length + '):\n' + t.urls.slice(0, 40).join('\n') : '') +
      '\n\nZużycie: ' + Math.round((t.inTok + t.outTok) / 100) / 10 + ' tys. tokenów' + (t.searches ? ', wyszukiwań: ' + t.searches : '') + '.';
    try { const uk = 'ai_u_' + Utilities.formatDate(new Date(), 'Europe/London', 'yyyy-MM-dd'), u = JSON.parse(props().getProperty(uk) || '{"t":0,"tok":0,"s":0}'); u.t++; u.tok += t.inTok + t.outTok; u.s += t.searches; props().setProperty(uk, JSON.stringify(u)); } catch (e) {}
    const sh = aiSheet(), now = new Date();
    sh.appendRow([Utilities.getUuid().replace(/-/g, '').slice(0, 12), p.agent, 'report', 'ok', safeCell(String(p.label || p.meta.tag || 'zadanie').slice(0, 200)), JSON.stringify({ body: body.slice(0, 15000), ok: !!res.ok }), now, now, p.by]);
    const rows = sh.getDataRange().getValues(), reps = [];   // keep the last 40 reports
    for (let i = 1; i < rows.length; i++) if (String(rows[i][2]) === 'report') reps.push(i);
    for (let k = reps.length - 41; k >= 0; k--) sh.deleteRow(reps[k] + 1);
    if (out && out.items) { const st = aiState(); Object.keys(out).forEach(k => { if (k !== 'items' && k !== 'log') st[k] = out[k]; }); return st; }
  } catch (e) { logError('AI report: ' + e); }
  return out;
}
function aiStoreInner(p, res, rep) {
  if (!res.ok) { aiLog(p.agent, 'Błąd: ' + res.message, p.by); return { ok: false, message: res.message }; }
  const sh = aiSheet(), items = aiItems(), list = (Array.isArray(res.out) ? res.out : [res.out]).filter(o => o && typeof o === 'object'), now = new Date();
  let n = 0;
  const add = (kind, title, data) => { sh.appendRow([Utilities.getUuid().replace(/-/g, '').slice(0, 12), p.agent, kind, 'wait', safeCell(String(title || '').slice(0, 300)), JSON.stringify(data), now, now, p.by]); n++; };
  const url = u => /^https:\/\/[^\s"<>]+$/.test(String(u || '')) ? String(u).slice(0, 300) : '';
  if (p.out === 'leads') {
    const seen = items.filter(i => i.kind === 'lead').map(i => aiNorm(i.title));
    try { allOutreach().forEach(o => seen.push(aiNorm(o.name))); } catch (e) {}
    list.forEach(o => {
      if (!o.name) return; const k = aiNorm(o.name); if (!k || seen.indexOf(k) >= 0) return; seen.push(k);
      rep.push('• ' + o.name + (validEmail(String(o.email || '')) ? ' · ' + o.email : ' · bez maila') + (o.source ? '\n   źródło: ' + String(o.source).slice(0, 150) : ''));
      add('lead', o.name, { email: validEmail(String(o.email || '')) ? String(o.email).slice(0, 160) : '', phone: cleanText(o.phone, 40), town: cleanText(o.town, 40) || p.meta.town, sector: cleanText(o.sector, 60) || p.meta.sector,
        website: url(o.website), source: url(o.source), ltd: !!o.ltd || /\b(ltd|limited|llp|plc)\b/i.test(String(o.name)), why: cleanText(o.why, 300) });
    });
    aiLog(p.agent, 'Znalazł ' + n + ' firm: ' + p.label, p.by);
    rep.unshift('Nowe firmy (czekają na ciebie): ' + n + (list.length > n ? '. Pominięte, bo już są na listach: ' + (list.filter(o => o && o.name).length - n) : '') + '.');
  } else if (p.out === 'mailfind') {   // write found emails / phones straight into the Outreach list, with the source in the note
    const osh = outreachSheet(), orows = osh.getDataRange().getValues(), seen = {}, day = Utilities.formatDate(now, 'Europe/London', 'dd.MM');
    const byN = {}; list.forEach(o => { if (!o) return; if (o.name) seen[aiNorm(String(o.name).split('|')[0])] = o; if (Number(o.n)) byN[Number(o.n)] = o; });
    let found = 0;
    for (let i = 1; i < orows.length; i++) {
      const id = String(orows[i][0]), pos = (p.meta.oids || []).indexOf(id); if (pos < 0) continue;
      const o = seen[aiNorm(orows[i][1])] || (byN[pos + 1] && aiNorm(String(byN[pos + 1].name || '').split('|')[0]).slice(0, 6) === aiNorm(orows[i][1]).slice(0, 6) ? byN[pos + 1] : null) || {}, em = String(o.email || '').trim(), ok = validEmail(em) && !validEmail(String(orows[i][2] || ''));
      if (ok) { osh.getRange(i + 1, 3).setValue(em.slice(0, 160)); found++; }
      const ph = cleanText(o.phone, 40); if (ph && !String(orows[i][3] || '').trim()) osh.getRange(i + 1, 4).setValue(safeCell(ph));
      const src = /^https:\/\//.test(String(o.source || '')) ? String(o.source).slice(0, 150) : /^https:\/\//.test(String(o.website || '')) ? String(o.website).slice(0, 150) : '';
      const tag = '[Email AI ' + day + ': ' + (ok ? 'znaleziony' + (src ? ', źródło ' + src : '') : /\[Email AI [^\]]*nie znaleziono/.test(String(orows[i][11] || '')) ? 'nie znaleziono (2)' : 'nie znaleziono') + ']', note = String(orows[i][11] || '').replace(/\s*\[Email AI [^\]]*\]/g, '').trim();
      osh.getRange(i + 1, 12).setValue(safeCell((tag + (note ? ' ' + note : '')).slice(0, 500))); osh.getRange(i + 1, 14).setValue(now); n++;
      rep.push((ok ? '✅ ' : '❌ ') + orows[i][1] + (ok ? ' → ' + em : ' → nie znaleziono maila') + (ph ? ' · tel. ' + ph : '') + (src ? '\n   źródło: ' + src : '') + (o.where ? '\n   ' + cleanText(o.where, 200) : ''));
    }
    aiLog('logan', 'Maile do Outreach: znalazł ' + found + ' z ' + n, p.by);
    rep.unshift('Znalezione maile: ' + found + ' z ' + n + '. Znalezione są już wpisane w Outreach.');
    const st0 = aiState(); st0.added = found; st0.mailFound = found; return st0;
  } else if (p.out === 'ch') {
    const rows = sh.getDataRange().getValues(), osh = outreachSheet(), orows = osh.getDataRange().getValues(), done = {};
    const chText = o => [o.status, o.number ? 'nr ' + o.number : '', o.since ? 'od ' + o.since : '', o.director ? 'dyrektor: ' + o.director : ''].filter(Boolean).map(x => cleanText(x, 60)).join(' · ') || 'nie znaleziono';
    list.forEach(o => {
      if (!o.name) return; const key = aiNorm(String(o.name).replace(/\s*\([^)]*\)\s*$/, ''));
      for (let i = 1; i < rows.length; i++) {   // the office's leads
        const it = aiRow(rows[i]); if (it.kind !== 'lead' || (p.meta.ids || []).indexOf(it.id) < 0 || aiNorm(it.title) !== key || done[it.id]) continue;
        it.data.ch = chText(o); if (typeof o.ltd === 'boolean') it.data.ltd = o.ltd;
        sh.getRange(i + 1, 6).setValue(JSON.stringify(it.data)); sh.getRange(i + 1, 8).setValue(now); n++; done[it.id] = 1; break;
      }
      for (let i = 1; i < orows.length; i++) {   // the Outreach list: the result goes into the note as [CH date: ...], and Ltd is set from it
        const id = String(orows[i][0]); if ((p.meta.oids || []).indexOf(id) < 0 || aiNorm(orows[i][1]) !== key || done[id]) continue;
        const tag = '[CH ' + Utilities.formatDate(now, 'Europe/London', 'dd.MM') + ': ' + chText(o) + ']', note = String(orows[i][11] || '').replace(/\s*\[CH [^\]]*\]/g, '').trim();
        osh.getRange(i + 1, 12).setValue(safeCell((tag + (note ? ' ' + note : '')).slice(0, 500)));
        if (typeof o.ltd === 'boolean') osh.getRange(i + 1, 7).setValue(o.ltd ? 'yes' : '');
        osh.getRange(i + 1, 14).setValue(now); n++; done[id] = 1; break;
      }
      rep.push('• ' + o.name + ': ' + chText(o) + (typeof o.ltd === 'boolean' ? (o.ltd ? ' · Ltd' : ' · nie Ltd') : ''));
    });
    aiLog('logan', 'Companies House: sprawdzono ' + n + ((p.meta.oids || []).length ? ' (w tym z listy Outreach)' : ''), p.by);
  } else if (p.out === 'emails') {
    let review = ''; try { review = props().getProperty('google_review_url') || ''; } catch (e) {}
    list.forEach(o => { if (!o.body && !o.note) return;
      let body = String(o.body || '').replace(/\r/g, '').slice(0, 6000); if (review) body = body.split('{review_link}').join(review);
      add('email', cleanText(o.subject, 300) || p.meta.tag || 'Mail', { company: cleanText(o.company, 120) || p.meta.tag || '', body: body, note: cleanText(o.note, 1500), mode: p.meta.mode }); });
    aiLog('oliwia', 'Napisała ' + n + ' (' + p.label + ')', p.by);
  } else if (p.out === 'posts') {
    const g = o => { const x = o.graphic && typeof o.graphic === 'object' ? o.graphic : null; return x ? { headline: cleanText(x.headline, 80), sub: cleanText(x.sub, 140), badge: cleanText(x.badge, 24), template: cleanText(x.template, 10), icon: cleanText(x.icon, 10), bullets: (Array.isArray(x.bullets) ? x.bullets : []).slice(0, 3).map(b => cleanText(b, 40)) } : null; };
    list.forEach(o => { if (o.text) add('post', cleanText(o.title || o.platform, 120) || 'Post', { platform: cleanText(o.platform, 40), day: cleanText(o.day, 40), body: String(o.text).slice(0, 8000), visual: cleanText(o.visual, 600), note: cleanText(o.note, 1500), graphic: g(o) }); });
    aiLog('nikodem', 'Przygotował ' + n + ' (' + p.label + ')', p.by);
  } else {
    list.forEach(o => { if (o.body) add('research', cleanText(o.title, 200) || p.meta.tag, { tag: p.meta.tag, body: String(o.body).slice(0, 12000), url: url(o.url), source: url(o.source) }); });
    aiLog(p.agent, p.meta.tag + ': ' + n, p.by);
  }
  const st = aiState(); st.added = n; return st;
}
/* yes / no / edit, and approved businesses into the Outreach list */
function aiAdmin(d, by) {
  if (d.action === 'admin_ai') return aiState();
  if (d.action === 'admin_ai_chatclear') { const t = String(d.thread || ''); aiChatSave(aiChatGet().filter(m => m.thread !== t)); return aiState(); }
  const sh = aiSheet(), rows = sh.getDataRange().getValues();
  if (d.action === 'admin_ai_outreach') {
    const lines = [], idx = [];
    for (let i = 1; i < rows.length; i++) { const it = aiRow(rows[i]); if (it.kind === 'lead' && it.status === 'ok' && !it.data.added) { lines.push({ name: it.title, email: it.data.email, phone: it.data.phone, area: it.data.town, sector: it.data.sector }); idx.push(i); } }
    if (!lines.length) return { ok: false, message: 'Brak zatwierdzonych firm do dodania.' };
    const r = outreachBulk({ lines: lines }, by);
    idx.forEach(i => { const it = aiRow(rows[i]); it.data.added = true; sh.getRange(i + 1, 6).setValue(JSON.stringify(it.data)); sh.getRange(i + 1, 8).setValue(new Date()); });
    aiLog('logan', 'Dodano do Outreach: ' + r.added + (r.skipped ? ', pominięto ' + r.skipped : ''), by);
    const st = aiState(); st.outreach = r; return st;
  }
  const ids = (Array.isArray(d.ids) ? d.ids : [d.id]).map(x => cleanText(x, 20)).filter(Boolean);
  if (!ids.length) return { ok: false, message: 'Nic nie wybrano.' };
  for (let i = rows.length - 1; i >= 1; i--) {
    if (ids.indexOf(String(rows[i][0])) < 0) continue;
    const it = aiRow(rows[i]);
    if (d.action === 'admin_ai_no') { sh.deleteRow(i + 1); if (it.status === 'wait') aiLog(it.agent, 'Odrzucone: ' + it.title, by); }
    else if (d.action === 'admin_ai_ok') { sh.getRange(i + 1, 4).setValue('ok'); sh.getRange(i + 1, 8).setValue(new Date()); aiLog(it.agent, 'Zatwierdzone: ' + it.title, by); }
    else if (d.action === 'admin_ai_edit') {
      if (it.kind === 'lead') { it.data.why = cleanText(d.why, 300); ['email', 'phone'].forEach(k => { if (d[k] !== undefined) it.data[k] = k === 'email' ? (validEmail(String(d.email || '')) ? String(d.email) : '') : cleanText(d.phone, 40); }); }
      else it.data.body = String(d.body || '').replace(/\r/g, '').slice(0, 5000);
      if (d.title) sh.getRange(i + 1, 5).setValue(safeCell(cleanText(d.title, 150)));
      sh.getRange(i + 1, 6).setValue(JSON.stringify(it.data)); sh.getRange(i + 1, 8).setValue(new Date());
    }
  }
  return aiState();
}
async function inSheets(env, ctx, origin, fn) {
  const rt = new Runtime(env, ctx, origin);
  let res;
  const run = async () => { RT = rt; await rt.preload(); res = fn(); await rt.flush(); };
  const p = chain.then(run, run); chain = p.catch(() => {}); await p;
  return res;
}
async function aiRunRequest(env, ctx, origin, d) {
  const reply = o => new Response(JSON.stringify(o), { headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, CORS) });
  if (d) { delete d._site; if (d.agent === 'maks' && d.task && d.task.mode === 'website') d._site = await aiFetchSite(); }   // only the server fills this
  const p = await inSheets(env, ctx, origin, () => aiPrepare(d));
  if (!p || !p.ok) return reply(p || { ok: false, message: 'Server error.' });
  const res = await aiCall(env, p);
  return reply(await inSheets(env, ctx, origin, () => aiStore(p, res)));
}

async function servePhoto(env, id) {
  if (!/^[0-9a-f]{32}$/.test(id)) return new Response('Not found', { status: 404 });
  const res = await env.DB.prepare('SELECT mime, name, data FROM photos WHERE id = ? ORDER BY part').bind(id).all();
  const parts = res.results || [];
  if (!parts.length) return new Response('Not found', { status: 404 });
  const bytes = b64ToBytes(parts.map(p => p.data).join(''));
  const h = { 'Content-Type': parts[0].mime || 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*' }, nm = String(parts[0].name || '');
  if (nm) h['Content-Disposition'] = 'inline; filename="' + nm.replace(/[^\x20-\x7e]|["\\]/g, '_') + '"; filename*=UTF-8\'\'' + encodeURIComponent(nm);   // "Save" keeps the name, e.g. WE15-11-26 Patryk Forgiel.pdf
  return new Response(bytes, { headers: h });
}

/* Stripe-Signature: t=timestamp,v1=hex(HMAC-SHA256(secret, t + '.' + body)); not older than 5 minutes */
async function verifyStripe(env, body, header) {
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !header) return null;
  const parts = {}; header.split(',').forEach(x => { const i = x.indexOf('='); if (i > 0) { const k = x.slice(0, i).trim(); (parts[k] = parts[k] || []).push(x.slice(i + 1).trim()); } });
  const t = (parts.t || [])[0];
  if (!t || Math.abs(Date.now() / 1000 - Number(t)) > 300) return null;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(t + '.' + body)))).map(b => ('0' + b.toString(16)).slice(-2)).join('');
  if (!(parts.v1 || []).some(v => v.length === sig.length && v === sig)) return null;
  try { return JSON.parse(body); } catch (e) { return null; }
}
async function handle(request, env, ctx) {
  const url = new URL(request.url);
  if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
  await ensureSchema(env);
  const ph = /^\/photo\/([0-9a-f]+)$/.exec(url.pathname);
  if (ph && request.method === 'GET') return servePhoto(env, ph[1]);
  if (url.pathname === '/health') return new Response(JSON.stringify({ ok: true }), { headers: Object.assign({ 'Content-Type': 'application/json' }, CORS) });

  let text = '';
  if (request.method === 'POST') text = await request.text();
  /* Stripe calls this when a card payment went through; the event is used only if its signature is right */
  let stripeEvent = null;
  if (url.pathname === '/stripe-webhook') {
    if (request.method !== 'POST') return new Response('ok');
    stripeEvent = await verifyStripe(env, text, request.headers.get('Stripe-Signature') || '');
    if (!stripeEvent) { await logDirect(env, 'Stripe webhook refused (bad or missing signature)'); return new Response('bad signature', { status: 400 }); }
    text = JSON.stringify({ action: 'stripe_event' });
  }
  if (request.method === 'POST') {
    let d = null; try { d = JSON.parse(text); } catch (e) {}
    if (d && d.action === 'admin_ai_run') return aiRunRequest(env, ctx, url.origin, d);   // AI office: the Claude call runs outside the request queue
    if (d && d.action === 'admin_ai_chat') return aiChatRequest(env, ctx, url.origin, d);
    if (d && d.action === 'admin_ai_team') return aiTeamRequest(env, ctx, url.origin, d);   // a team plan: steps one after another   // chat with the AI office, also outside the queue
    if (d && d.action === 'migrate_import') {
      const r = await handleImport(env, d);
      return new Response(JSON.stringify(r), { headers: Object.assign({ 'Content-Type': 'application/json' }, CORS) });
    }
  }
  const rt = new Runtime(env, ctx, url.origin);
  let out;
  const run = async () => {
    RT = rt;
    rt.stripeEvent = stripeEvent;
    rt.ip = request.headers.get('CF-Connecting-IP') || ''; rt.ua = request.headers.get('User-Agent') || '';   // kept with an online signature
    await rt.preload();
    if (request.method === 'POST') out = await doPost({ postData: { contents: text } });
    else {
      const parameter = {}; url.searchParams.forEach((v, k) => { parameter[k] = v; });
      out = await doGet({ parameter: parameter });
    }
    await rt.flush();
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  await p;
  const jobs = rt.queue.slice();
  if (jobs.length) {
    const drain = (async () => { for (const j of jobs) { try { await j(); } catch (e) { await logDirect(env, 'Background task failed: ' + e); } } })();
    if (ctx && ctx.waitUntil) ctx.waitUntil(drain); else await drain;
  }
  return new Response(out && out.c !== undefined ? out.c : '{}', { headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, CORS) });
}

/* every night (Cloudflare Cron Trigger): delete personal data we no longer need */
async function nightly(env, ctx, cron) {
  await ensureSchema(env);
  const rt = new Runtime(env, ctx, String(env.PUBLIC_URL || '').replace(/\/$/, ''));
  let out = {};
  // the Cron Trigger can run every hour ("0 * * * *"): clean-up once a night at 3am, review requests during the day
  const hour = Number(formatDate(new Date(), 'Europe/London', 'HH'));
  const run = async () => {
    RT = rt; await rt.preload();
    if (hour === 3 || !cron || cron === '0 3 * * *') out = await cleanUpOldData();
    out.reviews = autoReviewRequests();
    try { out.outDaily = outDailyCron(); } catch (e) { logError('Daily outreach pack failed: ' + e); }
    await rt.flush();
    for (const j of rt.queue.splice(0)) { try { await j(); } catch (e) { await logDirect(env, 'Background task failed: ' + e); } }
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  await p;
  return out;
}

export default {
  async scheduled(event, env, ctx) {
    try {
      return await nightly(env, ctx, event && event.cron);
    } catch (e) { try { await logDirect(env, 'Nightly clean-up failed: ' + (e && e.stack || e)); } catch (x) {} }
  },
  async fetch(request, env, ctx) {
    try { return await handle(request, env, ctx); }
    catch (e) {
      try { await logDirect(env, 'Server error: ' + (e && e.stack || e)); } catch (x) {}
      return new Response(JSON.stringify({ ok: false, message: 'Server error. Please try again.' }), { status: 500, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS) });
    }
  }
};
