'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const consultationsHandler = require('./api/consultations');
const loginHandler = require('./api/admin/login');
const logoutHandler = require('./api/admin/logout');
const meHandler = require('./api/admin/me');
const passwordHandler = require('./api/admin/password');
const listConsultationsHandler = require('./api/admin/consultations');
const itemConsultationHandler = require('./api/admin/consultations/[id]');
const exportHandler = require('./api/admin/export');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const ROOT = __dirname;
const STATIC_FILES = [
  path.join(__dirname, 'index.html'),
  path.join(__dirname, 'admin.html'),
  path.join(__dirname, 'settings.js'),
  path.join(__dirname, 'favicon.ico'),
  path.join(__dirname, 'favicon.png'),
  path.join(__dirname, 'favicon.svg'),
  path.join(__dirname, 'apple-touch-icon.png'),
  path.join(__dirname, 'site.webmanifest')
];
try {
  for (const f of STATIC_FILES) fs.statSync(f);
  fs.readdirSync(path.join(__dirname, 'images'));
  fs.readdirSync(path.join(__dirname, 'assets'));
  fs.readdirSync(path.join(__dirname, 'logo'));
} catch {}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

function serveStatic(res, pathname) {
  // Clean URL redirects: never show .html in the browser bar
  if (pathname === '/index.html') {
    res.writeHead(301, { Location: '/' });
    return res.end();
  }
  if (pathname.endsWith('.html')) {
    res.writeHead(301, { Location: pathname.slice(0, -5) || '/' });
    return res.end();
  }

  let rel = pathname === '/' ? 'index.html' : pathname === '/admin' || pathname === '/admin/' ? 'admin.html' : pathname.replace(/^\/+/, '');
  try {
    rel = decodeURIComponent(rel);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Bad request');
  }

  // Never expose dotfiles, dependencies, server code, api/, lib/, or data/
  if (
    rel.startsWith('.') ||
    rel.startsWith('node_modules/') || rel === 'node_modules' ||
    rel.startsWith('data/') || rel === 'data' ||
    rel.startsWith('lib/') || rel === 'lib' ||
    rel.startsWith('api/') || rel === 'api' ||
    rel === 'server.js' || rel === 'vercel.json' || rel === 'package.json' || rel === 'package-lock.json' ||
    rel.includes('..')
  ) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }

  let fullPath = path.resolve(ROOT, rel);
  if (!fullPath.startsWith(ROOT + path.sep) && fullPath !== ROOT) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }

  fs.stat(fullPath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'strict-origin-when-cross-origin'
    });
    fs.createReadStream(fullPath).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (pathname === '/api/consultations') return consultationsHandler(req, res);
  if (pathname === '/api/admin/login') return loginHandler(req, res);
  if (pathname === '/api/admin/logout') return logoutHandler(req, res);
  if (pathname === '/api/admin/me') return meHandler(req, res);
  if (pathname === '/api/admin/password') return passwordHandler(req, res);
  if (pathname === '/api/admin/consultations') return listConsultationsHandler(req, res);
  if (pathname === '/api/admin/consultations.csv' || pathname === '/api/admin/export') return exportHandler(req, res);

  const itemMatch = pathname.match(/^\/api\/admin\/consultations\/([A-Za-z0-9-]+)$/);
  if (itemMatch) {
    req.query = { id: itemMatch[1] };
    return itemConsultationHandler(req, res);
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    return serveStatic(res, pathname);
  }

  res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Method not allowed');
});

if (!process.env.VERCEL && require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`CJ Chambers running at http://${HOST}:${PORT}`);
    console.log(`Admin portal: http://${HOST}:${PORT}/admin`);
  });
}

module.exports = server;
