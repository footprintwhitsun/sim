'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { hasPostgres, pgQuery } = require('./db');
const { IS_VERCEL, LOCAL_DATA_DIR, getKvConfig, kvCommand } = require('./auth');

const CONSULTATIONS_FILE = path.join(LOCAL_DATA_DIR, 'consultations.json');
const VALID_STATUSES = new Set(['new', 'in_review', 'scheduled', 'closed']);
const MAX_STORED = 5000;

function ensureDir() {
  if (!fs.existsSync(LOCAL_DATA_DIR)) fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
}

function getStorageMode() {
  if (hasPostgres()) return 'postgres';
  if (getKvConfig()) return 'kv';
  if (IS_VERCEL) return 'ephemeral';
  return 'file';
}

function rowToConsultation(r) {
  return {
    id: r.id,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : undefined,
    name: r.name,
    email: r.email,
    phone: r.phone || '',
    office: r.office || 'Either / Cross-border',
    location: r.location || '',
    area: r.area || 'General',
    attorney: r.attorney || '',
    message: r.message,
    status: r.status || 'new',
    notes: r.notes || ''
  };
}

async function loadConsultations() {
  if (hasPostgres()) {
    const { rows } = await pgQuery(
      `SELECT id, created_at, updated_at, name, email, phone, office, location, area, attorney, message, status, notes
       FROM public.consultations
       ORDER BY created_at DESC
       LIMIT $1`,
      [MAX_STORED]
    );
    return rows.map(rowToConsultation);
  }
  if (getKvConfig()) {
    const raw = await kvCommand(['GET', 'jwc:consultations']);
    if (!raw) return [];
    try {
      const list = JSON.parse(raw);
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }
  ensureDir();
  if (!fs.existsSync(CONSULTATIONS_FILE)) {
    fs.writeFileSync(CONSULTATIONS_FILE, '[]');
    return [];
  }
  try {
    const list = JSON.parse(fs.readFileSync(CONSULTATIONS_FILE, 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function saveConsultations(list) {
  if (hasPostgres()) {
    for (const item of list) {
      await pgQuery(
        `INSERT INTO public.consultations
           (id, created_at, updated_at, name, email, phone, office, location, area, attorney, message, status, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (id) DO UPDATE
           SET status = EXCLUDED.status,
               notes = EXCLUDED.notes,
               updated_at = EXCLUDED.updated_at`,
        [
          item.id,
          item.createdAt || new Date().toISOString(),
          item.updatedAt || item.createdAt || new Date().toISOString(),
          item.name,
          item.email,
          item.phone || '',
          item.office || 'Either / Cross-border',
          item.location || '',
          item.area || 'General',
          item.attorney || '',
          item.message,
          item.status || 'new',
          item.notes || ''
        ]
      );
    }
    return;
  }
  if (getKvConfig()) {
    await kvCommand(['SET', 'jwc:consultations', JSON.stringify(list)]);
    return;
  }
  ensureDir();
  const tmp = CONSULTATIONS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
  fs.renameSync(tmp, CONSULTATIONS_FILE);
}

async function createConsultation(item) {
  if (hasPostgres()) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const id = attempt === 0 && item.id ? item.id : makeRefId();
      try {
        const { rows } = await pgQuery(
          `INSERT INTO public.consultations
             (id, created_at, updated_at, name, email, phone, office, location, area, attorney, message, status, notes)
           VALUES ($1, $2, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           RETURNING id, created_at, updated_at, name, email, phone, office, location, area, attorney, message, status, notes`,
          [
            id,
            item.createdAt || new Date().toISOString(),
            item.name,
            item.email,
            item.phone || '',
            item.office || 'Either / Cross-border',
            item.location || '',
            item.area || 'General',
            item.attorney || '',
            item.message,
            item.status || 'new',
            item.notes || ''
          ]
        );
        return rowToConsultation(rows[0]);
      } catch (err) {
        if (err && err.code === '23505' && attempt < 2) continue;
        throw err;
      }
    }
  }

  const list = await loadConsultations();
  const created = {
    ...item,
    id: item.id || makeRefId(),
    createdAt: item.createdAt || new Date().toISOString()
  };
  list.unshift(created);
  if (list.length > MAX_STORED) list.length = MAX_STORED;
  await saveConsultations(list);
  return created;
}

async function updateConsultation(id, patch) {
  if (hasPostgres()) {
    const nextStatus = patch.status !== undefined ? patch.status : null;
    const nextNotes = patch.notes !== undefined ? patch.notes : null;
    const { rows } = await pgQuery(
      `UPDATE public.consultations
       SET status = COALESCE($1, status),
           notes = COALESCE($2, notes),
           updated_at = NOW()
       WHERE id = $3
       RETURNING id, created_at, updated_at, name, email, phone, office, location, area, attorney, message, status, notes`,
      [nextStatus, nextNotes, id]
    );
    return rows.length ? rowToConsultation(rows[0]) : null;
  }

  const list = await loadConsultations();
  const idx = list.findIndex(c => c.id === id);
  if (idx === -1) return null;
  if (patch.status !== undefined) list[idx].status = patch.status;
  if (patch.notes !== undefined) list[idx].notes = patch.notes;
  list[idx].updatedAt = new Date().toISOString();
  await saveConsultations(list);
  return list[idx];
}

async function deleteConsultation(id) {
  if (hasPostgres()) {
    const { rowCount } = await pgQuery('DELETE FROM public.consultations WHERE id = $1', [id]);
    return rowCount > 0;
  }

  const list = await loadConsultations();
  const idx = list.findIndex(c => c.id === id);
  if (idx === -1) return false;
  list.splice(idx, 1);
  await saveConsultations(list);
  return true;
}

function cleanStr(v, max = 500) {
  return String(v ?? '').trim().slice(0, max);
}

function makeRefId() {
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  const yr = new Date().getFullYear().toString().slice(-2);
  return `CJC-${yr}${rand}`;
}

function csvCell(v) {
  let s = String(v ?? '').replace(/\r?\n/g, ' ');
  // Neutralize spreadsheet formula injection (Excel / Google Sheets)
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(list) {
  const header = ['Reference', 'Date', 'Status', 'Name', 'Email', 'Phone', 'Preferred Office', 'Location', 'Practice Area', 'Preferred Attorney', 'Message', 'Internal Notes'];
  const rows = list.map(c => [
    c.id, c.createdAt, c.status, c.name, c.email, c.phone || '', c.office, c.location || '', c.area, c.attorney || '', c.message, c.notes || ''
  ].map(csvCell).join(','));
  return [header.join(','), ...rows].join('\n');
}

async function readJsonBody(req, maxBytes = 64 * 1024) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(JSON.stringify(data));
}

module.exports = {
  VALID_STATUSES,
  getStorageMode,
  loadConsultations,
  saveConsultations,
  createConsultation,
  updateConsultation,
  deleteConsultation,
  cleanStr,
  makeRefId,
  toCsv,
  readJsonBody,
  sendJson
};
