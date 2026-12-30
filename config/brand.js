// Server name from .env. Restart the server after changing it.
const fs = require('fs');
const path = require('path');
const ejs = require('ejs');
const express = require('express');

// Only letters, numbers, space and - _ . are kept, so the name is safe inside HTML and JS.
const clean = (v) => String(v || '').replace(/[^\p{L}\p{M}\p{N} ._-]/gu, '').trim().slice(0, 32);
const serverName = clean(process.env.SERVER_NAME) || 'Castle Hunt';
const shortName = clean(process.env.SERVER_SHORT_NAME) || serverName;
const tagline = clean(process.env.SERVER_TAGLINE) || 'Guild dashboard and control room';

// Skips code identifiers such as window.HyperCity.Dropdown
const OLD = /(?<![.\w$])(Arise To Light|HyperCity|HYPERCITY|ATL Command)(?![\w$]|\.\w)/g;
const rebrand = (text) => text.replace(OLD, () => serverName);

function install() {
  // Official EJS hook: applies to every view and include
  ejs.fileLoader = (file) => rebrand(fs.readFileSync(file, 'utf8'));
}

function router(publicDir) {
  const r = express.Router();
  r.get('/app/config', (req, res) => res.set('Cache-Control', 'no-store').json({
    app: 'atl-dashboard', apiVersion: 1, serverName, shortName, tagline,
  }));
  r.get('/manifest.json', (req, res) => {
    const m = JSON.parse(fs.readFileSync(path.join(publicDir, 'manifest.json'), 'utf8'));
    res.json({ ...m, name: serverName, short_name: shortName });
  });
  r.get(['/offline.html', '/js/*.js'], (req, res, next) => {
    const file = path.join(publicDir, path.normalize(req.path));
    if (!file.startsWith(publicDir) || !fs.existsSync(file)) return next();
    res.type(path.extname(file)).set('Cache-Control', 'no-cache').send(rebrand(fs.readFileSync(file, 'utf8')));
  });
  return r;
}

module.exports = { serverName, shortName, tagline, install, router };
