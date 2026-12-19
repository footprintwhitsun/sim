'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { hasPostgres, pgQuery } = require('./db');

const SESSION_TTL_SEC = 24 * 60 * 60;
const DEFAULT_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@cjchambers.com').trim().toLowerCase();
const DEFAULT_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'JwcAdmin2026!';
const IS_VERCEL = Boolean(process.env.VERCEL);

const LOCAL_DATA_DIR = IS_VERCEL ? '/tmp/jwc-chambers-data' : path.join(__dirname, '..', 'data');
const ADMIN_FILE = path.join(LOCAL_DATA_DIR, 'admin.json');

const localBuckets = new Map();

function getKvConfig() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
  return url && token ? { url: url.replace(/\/+$/, ''), token } : null;
}

async function kvCommand(args) {
  const cfg = getKvConfig();
  if (!cfg) return null;
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(args)
  });
  if (!res.ok) throw new Error(`KV error (${res.status})`);
  const data = await res.json();
  return data.result;
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim().slice(0, 64);
  return (req.socket && req.socket.remoteAddress) || 'local';
}

async function checkRateLimit(scope, ip, limit = 10, windowSec = 900) {
  const key = `jwc:rl:${scope}:${ip}`;
  if (hasPostgres()) {
    try {
      const { rows } = await pgQuery(
        `INSERT INTO public.rate_limits (key, count, reset_at)
         VALUES ($1, 1, NOW() + ($2::int * INTERVAL '1 second'))
         ON CONFLICT (key) DO UPDATE
           SET count = CASE
                 WHEN public.rate_limits.reset_at <= NOW() THEN 1
                 ELSE public.rate_limits.count + 1
               END,
               reset_at = CASE
                 WHEN public.rate_limits.reset_at <= NOW() THEN NOW() + ($2::int * INTERVAL '1 second')
                 ELSE public.rate_limits.reset_at
               END
         RETURNING count`,
        [key, windowSec]
      );
      if (Math.random() < 0.05) {
        pgQuery('DELETE FROM public.rate_limits WHERE reset_at <= NOW()').catch(() => {});
      }
      return Number(rows[0]?.count || 1) <= limit;
    } catch {
      return true;
    }
  }
  if (getKvConfig()) {
    try {
      const count = Number(await kvCommand(['INCR', key]));
      if (count === 1) await kvCommand(['EXPIRE', key, String(windowSec)]);
      return count <= limit;
    } catch {
      return true;
    }
  }
  const now = Date.now();
  const entry = localBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    localBuckets.set(key, { count: 1, resetAt: now + windowSec * 1000 });
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}

function verifySameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (!host) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host === host;
  } catch {
    return false;
  }
}

function ensureDir() {
  if (!fs.existsSync(LOCAL_DATA_DIR)) fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, salt, expectedHash) {
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

async function loadAdmin() {
  if (hasPostgres()) {
    const { rows } = await pgQuery(
      'SELECT email, salt, hash, updated_at FROM public.admin_users WHERE id = 1'
    );
    if (rows.length > 0) {
      return {
        email: rows[0].email,
        salt: rows[0].salt,
        hash: rows[0].hash,
        updatedAt: rows[0].updated_at ? new Date(rows[0].updated_at).toISOString() : undefined
      };
    }
    const { salt, hash } = hashPassword(DEFAULT_ADMIN_PASSWORD);
    const nowIso = new Date().toISOString();
    const ins = await pgQuery(
      `INSERT INTO public.admin_users (id, email, salt, hash, updated_at)
       VALUES (1, $1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET email = public.admin_users.email
       RETURNING email, salt, hash, updated_at`,
      [DEFAULT_ADMIN_EMAIL, salt, hash, nowIso]
    );
    const r = ins.rows[0];
    return {
      email: r.email,
      salt: r.salt,
      hash: r.hash,
      updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : nowIso
    };
  }

  if (getKvConfig()) {
    const raw = await kvCommand(['GET', 'jwc:admin']);
    if (raw) {
      try { return JSON.parse(raw); } catch {}
    }
    const { salt, hash } = hashPassword(DEFAULT_ADMIN_PASSWORD);
    const admin = { email: DEFAULT_ADMIN_EMAIL, salt, hash, updatedAt: new Date().toISOString() };
    await kvCommand(['SET', 'jwc:admin', JSON.stringify(admin)]);
    return admin;
  }

  ensureDir();
  if (!fs.existsSync(ADMIN_FILE)) {
    const { salt, hash } = hashPassword(DEFAULT_ADMIN_PASSWORD);
    const admin = { email: DEFAULT_ADMIN_EMAIL, salt, hash, updatedAt: new Date().toISOString() };
    fs.writeFileSync(ADMIN_FILE, JSON.stringify(admin, null, 2));
    return admin;
  }
  return JSON.parse(fs.readFileSync(ADMIN_FILE, 'utf8'));
}

async function saveAdmin(admin) {
  if (hasPostgres()) {
    await pgQuery(
      `INSERT INTO public.admin_users (id, email, salt, hash, updated_at)
       VALUES (1, $1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE
         SET email = EXCLUDED.email,
             salt = EXCLUDED.salt,
             hash = EXCLUDED.hash,
             updated_at = EXCLUDED.updated_at`,
      [admin.email, admin.salt, admin.hash, admin.updatedAt || new Date().toISOString()]
    );
    return;
  }
  if (getKvConfig()) {
    await kvCommand(['SET', 'jwc:admin', JSON.stringify(admin)]);
    return;
  }
  ensureDir();
  fs.writeFileSync(ADMIN_FILE, JSON.stringify(admin, null, 2));
}

function getSecret(admin) {
  return process.env.AUTH_SECRET || crypto.createHash('sha256').update(`jwc:${admin.email}:${admin.salt}:${admin.hash}`).digest('hex');
}

function signSession(admin) {
  const payload = Buffer.from(JSON.stringify({
    email: admin.email,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SEC
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', getSecret(admin)).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1) {
      const k = part.slice(0, idx).trim();
      const rawVal = part.slice(idx + 1).trim();
      try {
        out[k] = decodeURIComponent(rawVal);
      } catch {
        out[k] = rawVal;
      }
    }
  }
  return out;
}

async function getSession(req) {
  const token = parseCookies(req).jwc_session;
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const admin = await loadAdmin();
  const expected = crypto.createHmac('sha256', getSecret(admin)).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || Math.floor(Date.now() / 1000) > data.exp) return null;
    if (data.email !== admin.email) return null;
    return data;
  } catch {
    return null;
  }
}

function sessionCookieHeader(token, clear = false) {
  const secure = IS_VERCEL ? '; Secure' : '';
  if (clear) {
    return `jwc_session=; HttpOnly; SameSite=Lax; Path=/${secure}; Max-Age=0`;
  }
  return `jwc_session=${token}; HttpOnly; SameSite=Lax; Path=/${secure}; Max-Age=${SESSION_TTL_SEC}`;
}

module.exports = {
  IS_VERCEL,
  LOCAL_DATA_DIR,
  getKvConfig,
  kvCommand,
  getClientIp,
  checkRateLimit,
  verifySameOrigin,
  hashPassword,
  verifyPassword,
  loadAdmin,
  saveAdmin,
  signSession,
  getSession,
  sessionCookieHeader
};
