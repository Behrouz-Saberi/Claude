#!/usr/bin/env node
'use strict';
/*
 * Sarodi visual / responsive QA runner — READ-ONLY.
 * Opens public pages only. Never logs in, never submits a form, never adds to cart,
 * never changes the site. See README.md for usage.
 */
const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('playwright');
const M = require('./lib/measure');
const I = require('./lib/interact');
const { discover, templateOf, safeDecode } = require('./lib/discover');
const { deriveIssues, groupIssues } = require('./lib/issues');
const { writeReports } = require('./lib/report');

// ---------- config ----------
function parseArgs(argv) { const a = {}; for (let i = 0; i < argv.length; i++) { const k = argv[i]; if (!k.startsWith('--')) continue; const key = k.slice(2); const nx = argv[i + 1]; if (nx === undefined || nx.startsWith('--')) a[key] = true; else { a[key] = nx; i++; } } return a; }
const A = parseArgs(process.argv.slice(2));
if (A.help) { console.log(fs.readFileSync(path.join(__dirname, 'README.md'), 'utf8')); process.exit(0); }
const CFG = {
  base: A.base || 'https://sarodi.co/new/',
  out: path.resolve(A.out || 'out'),
  channel: A.channel || 'auto',
  proxy: A.proxy || null,
  maxPages: +(A['max-pages'] || 250),
  budgetMin: +(A['budget-min'] || 180),
  concurrency: Math.max(1, +(A.concurrency || 2)),
  qrCsv: A['qr-csv'] || (fs.existsSync(path.join(__dirname, 'sarodi-qr-list.csv')) ? path.join(__dirname, 'sarodi-qr-list.csv') : null),
  searchTerm: A['search-term'] || 'روما',
  noResultTerm: A['no-result-term'] || 'qazxqv',
  reference: A.reference || 'product/planet/',
  jamaye: A['jamaye-match'] || 'جامایع|jamaye|soap|liquid',
  fresh: !!A.fresh,
  headed: !!A.headed,
  sweep: A['no-sweep'] ? false : true,
  maxIssueClips: +(A['max-clips'] || 8)
};
if (!CFG.base.endsWith('/')) CFG.base += '/';
const VIEWPORTS = {
  360: { width: 360, height: 780, mobile: true },
  390: { width: 390, height: 844, mobile: true },
  768: { width: 768, height: 1024, mobile: true },
  1024: { width: 1024, height: 768, mobile: false },
  1440: { width: 1440, height: 900, mobile: false }
};
const BASE_WIDTHS = [390, 1440], EXTRA_WIDTHS = [360, 768, 1024];
const SWEEP_MOBILE = [320, 340, 360, 375, 390, 412, 430, 480, 540, 600, 640, 700, 720, 767, 768];
const SWEEP_DESKTOP = [769, 800, 880, 960, 1000, 1023, 1024, 1025, 1100, 1180, 1200, 1280, 1366, 1440, 1600, 1920];
const MOBILE_UA = devices['Pixel 7'].userAgent;
const DESKTOP_UA = devices['Desktop Chrome'].userAgent;

const OUT = CFG.out, SHOTS = path.join(OUT, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const log = (...m) => { const line = `[${new Date().toISOString().slice(11, 19)}] ` + m.join(' '); console.log(line); fs.appendFileSync(path.join(OUT, 'run.log'), line + '\n'); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const T0 = Date.now();
const overBudget = () => (Date.now() - T0) / 60000 > CFG.budgetMin;

// ---------- browser ----------
let browser, browserInfo = '';
async function launch() {
  const args = CFG.proxy ? [] : ['--no-proxy-server']; // ignore the OS/VPN proxy unless --proxy is given
  const opts = { headless: !CFG.headed, args, proxy: CFG.proxy ? { server: CFG.proxy } : undefined };
  const order = CFG.channel === 'auto' ? (process.platform === 'win32' ? ['msedge', 'chrome', null] : ['chrome', 'msedge', null]) : [CFG.channel === 'bundled' ? null : CFG.channel];
  let lastErr;
  for (const ch of order) {
    try { const b = await chromium.launch(Object.assign({}, opts, ch ? { channel: ch } : {})); browserInfo = `${ch || 'playwright-chromium'} ${b.version()}`; return b; }
    catch (e) { lastErr = e; }
  }
  throw new Error('Could not launch a browser. Install Edge/Chrome or run: npx playwright install chromium\n' + (lastErr && lastErr.message));
}
const contexts = new Map();
async function contextFor(width) {
  if (contexts.has(width)) return contexts.get(width);
  const vp = VIEWPORTS[width] || { width, height: width < 1024 ? 800 : 900, mobile: width < 1024 };
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.mobile ? 2 : 1, isMobile: vp.mobile, hasTouch: vp.mobile,
    userAgent: vp.mobile ? MOBILE_UA : DESKTOP_UA, locale: 'fa-IR', timezoneId: 'Asia/Tehran', ignoreHTTPSErrors: false,
    extraHTTPHeaders: { 'Accept-Language': 'fa-IR,fa;q=0.9,en;q=0.5' }
  });
  await ctx.addInitScript(M.INIT_SCRIPT);
  // safety net: never let a POST/PUT/DELETE leave the browser (no form submission, no cart, no comment)
  await ctx.route('**/*', (route) => { const m = route.request().method(); if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return route.continue(); if (/admin-ajax\.php|wc-ajax=|wp-json/.test(route.request().url()) && !/add_to_cart|checkout|comment|contact|submit|form/i.test((route.request().postData() || '') + route.request().url())) return route.continue(); return route.abort('blockedbyclient'); });
  contexts.set(width, ctx);
  return ctx;
}

// ---------- helpers ----------
let pageSeq = 0; const pageIds = new Map();
const BASE_PATH = safeDecode(new URL(CFG.base).pathname);
const pid = (url) => {
  if (!pageIds.has(url)) {
    const u = new URL(url); const rel = safeDecode(u.pathname).startsWith(BASE_PATH) ? safeDecode(u.pathname).slice(BASE_PATH.length) : safeDecode(u.pathname);
    let slug = rel.split('/').filter(Boolean).pop() || 'home';
    if (u.searchParams.has('s')) slug = 'search-' + (u.searchParams.get('s') || 'empty');
    const ascii = slug.toLowerCase().replace(/[^a-z0-9-]+/g, '').replace(/-+$/, '').slice(0, 30);
    pageIds.set(url, 'p' + String(++pageSeq).padStart(3, '0') + '_' + (ascii || 'page'));
  }
  return pageIds.get(url);
};
function shooter(page, prefix) {
  return async (name, o = {}) => {
    const file = `${prefix}_${name}.${o.png ? 'png' : 'jpg'}`;
    const opts = { path: path.join(SHOTS, file), type: o.png ? 'png' : 'jpeg', timeout: 30000 };
    if (!o.png) opts.quality = 72;
    if (o.full) opts.fullPage = true;
    if (o.clip) { opts.clip = o.clip; if (o.fullClip) opts.fullPage = true; }
    try { await page.screenshot(opts); return 'shots/' + file; } catch (e) { return 'ERROR ' + e.message.slice(0, 80); }
  };
}
async function autoScroll(page) {
  await page.evaluate(async () => {
    const step = Math.round(innerHeight * 0.8); let last = -1;
    for (let i = 0; i < 60; i++) { window.scrollBy(0, step); await new Promise(r => setTimeout(r, 220)); if (Math.abs(scrollY - last) < 2) break; last = scrollY; }
  }).catch(() => {});
}
async function waitImages(page, ms) {
  await page.evaluate((ms) => new Promise(res => { const t0 = Date.now(); const tick = () => { const pending = [...document.images].filter(i => !i.complete && i.loading !== 'lazy'); if (!pending.length || Date.now() - t0 > ms) return res(pending.length); setTimeout(tick, 250); }; tick(); }), ms).catch(() => {});
}
async function wafCheck(page, title) {
  if (/arvan|just a moment|checking your browser|access denied|attention required|ddos/i.test(title || '')) return true;
  const w = await page.evaluate(() => ({ len: document.documentElement.outerHTML.length, links: document.links.length, text: ((document.body && document.body.innerText) || '').slice(0, 2000) })).catch(() => null);
  return !!w && w.len < 20000 && w.links < 5 && /arvancloud|checking your browser|ddos protection|در حال بررسی مرورگر|لطفا صبر کنید/i.test(w.text);
}

// ---------- one URL at one width ----------
const interactionDone = new Set();
async function testPageView(job) {
  const { url, width } = job;
  const vp = VIEWPORTS[width]; const ctx = await contextFor(width);
  const page = await ctx.newPage(); page.setDefaultTimeout(20000);
  const prefix = `${pid(url)}_${width}`; const shot = shooter(page, prefix);
  const rec = { url, width, kind: job.kind || 'page', expectStatus: job.expectStatus || null, isReference: !!job.isReference, startedAt: new Date().toISOString(), status: 'ok', shots: {}, console: [], failedRequests: [], navigations: 0, interactions: {} };
  page.on('console', m => { if (m.type() === 'error' && rec.console.length < 20) rec.console.push(m.text().slice(0, 240)); });
  page.on('pageerror', e => { if (rec.console.length < 20) rec.console.push('pageerror: ' + String(e.message).slice(0, 240)); });
  page.on('requestfailed', r => { if (rec.failedRequests.length < 25 && r.failure() && r.failure().errorText !== 'net::ERR_ABORTED') rec.failedRequests.push({ url: r.url().slice(0, 180), error: r.failure().errorText }); });
  page.on('response', r => { if (r.status() >= 400 && rec.failedRequests.length < 25 && r.url() !== url) rec.failedRequests.push({ url: r.url().slice(0, 180), status: r.status() }); });
  page.on('domcontentloaded', () => { rec.navigations++; }); // cross-document loads only (not pushState/hash)
  try {
    let resp;
    try { resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }); }
    catch (e) { rec.status = 'load_error'; rec.error = e.message.split('\n')[0].slice(0, 200); rec.shots.error = await shot('0-error', {}); return rec; }
    rec.http = resp ? resp.status() : null; rec.finalUrl = page.url();
    rec.xRobotsTag = resp ? (resp.headers()['x-robots-tag'] || null) : null;
    await sleep(250);
    rec.shots.first = await shot('1-first-load', {});
    rec.firstPositions = await page.evaluate(M.keyPositions).catch(() => null);
    await page.waitForLoadState('load', { timeout: 45000 }).catch(() => { rec.loadTimeout = true; });
    await page.evaluate(() => document.fonts.ready.then(() => true)).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
    await waitImages(page, 8000);
    await sleep(1500);
    const title = await page.title().catch(() => '');
    if (await wafCheck(page, title)) { rec.status = 'blocked'; rec.shots.blocked = await shot('0-blocked', {}); rec.title = title; return rec; }
    rec.clsBeforeScroll = await page.evaluate(() => window.__qa ? { cls: +window.__qa.cls.toFixed(4), maxShift: +window.__qa.maxShift.toFixed(4), shifts: window.__qa.shifts, lcp: window.__qa.lcp } : null).catch(() => null);
    rec.settledPositions = await page.evaluate(M.keyPositions).catch(() => null);
    rec.shots.settled = await shot('2-settled', {});
    const bodyClass = await page.evaluate(() => document.body.className).catch(() => '');
    rec.template = job.template || templateOf(bodyClass);
    rec.interactions.popup = await I.handlePopups(page, shot); // popups are reported on their own, then closed
    rec.fixedTop = await page.evaluate(M.measureFixed).catch(() => null);

    await autoScroll(page);
    await page.evaluate(() => window.scrollTo(0, Math.round(document.documentElement.scrollHeight / 2))).catch(() => {});
    await sleep(700);
    rec.fixedMid = await page.evaluate(M.measureFixed).catch(() => null);
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
    await sleep(900); await waitImages(page, 6000);

    rec.m = await page.evaluate(M.measurePage, { mobile: vp.mobile }).catch(e => { rec.measureError = e.message.slice(0, 200); return null; });
    rec.selfReload = rec.navigations > 1 || (rec.m && rec.m.navType === 'reload');
    if (['product-category', 'shop', 'blog', 'archive', 'product-tag', 'search', 'home'].includes(rec.template)) rec.cards = await page.evaluate(M.measureCards).catch(() => null);
    if (rec.template === 'product') rec.outline = await page.evaluate(M.productOutline).catch(() => null);

    // full page + annotated
    const navBefore = rec.navigations;
    rec.shots.full = await shot('3-full', { full: true });
    if (rec.navigations !== navBefore) { rec.reloadOnFullPageShot = true; await page.waitForLoadState('load').catch(() => {}); await sleep(1500); }
    rec.issues = deriveIssues(rec).map((x, k) => Object.assign(x, { local: k + 1 }));
    const boxed = rec.issues.filter(x => x.box && x.box.w > 0 && x.box.h > 0);
    if (boxed.length) {
      await page.evaluate(M.annotate, boxed.map(x => Object.assign({}, x.box, { label: `#${x.local} ${x.check}` }))).catch(() => {});
      rec.shots.annotated = await shot('4-annotated', { full: true });
      let n = 0;
      for (const x of boxed) {
        if (n++ >= CFG.maxIssueClips) break;
        const pad = 40;
        const clip = { x: Math.max(0, x.box.x - pad), y: Math.max(0, x.box.y - pad), width: Math.min(Math.max(x.box.w + pad * 2, 200), vp.width + 400), height: Math.min(Math.max(x.box.h + pad * 2, 120), 1800) };
        x.shot_clip = await shot(`5-issue${x.local}-${x.check}`, { clip, fullClip: true, png: true });
      }
      await page.evaluate(M.clearAnnotation).catch(() => {});
    }
    for (const x of rec.issues) { if (x.box) x.shot_annotated = rec.shots.annotated || ''; x.shot_full = rec.shots.full; }

    // interactions (each family once per template+width, gallery/swatch/video for every product)
    const once = (k) => { const key = `${k}|${rec.template}|${width}`; if (interactionDone.has(key)) return false; interactionDone.add(key); return true; };
    if (vp.mobile && once('menu')) rec.interactions.menu = await I.testMenu(page, shot, true);
    if (!vp.mobile && width === 1440 && once('menu-desktop')) rec.interactions.menu = await I.testMenu(page, shot, false);
    if (rec.template === 'home' && once('search-ui')) rec.interactions.searchUi = await I.testSearchUi(page, shot);
    if (rec.template === 'home') rec.interactions.slider = await I.testSlider(page, shot);
    if (rec.template === 'product') {
      rec.interactions.gallery = await I.testGallery(page, shot);
      rec.interactions.swatches = await I.testSwatches(page, shot);
      rec.interactions.video = await I.testVideo(page, shot);
    }
    if (rec.template === 'product-category' && vp.mobile) rec.interactions.swatches = await I.testSwatches(page, shot);
    if (rec.m && rec.m.forms.some(f => !f.isSearch)) rec.interactions.forms = await I.testForms(page, shot);
    // add the issues that come from the interaction results
    const known = new Set(rec.issues.map(x => x.check + '|' + x.selector + '|' + x.title_fa));
    for (const x of deriveIssues(rec)) if (!known.has(x.check + '|' + x.selector + '|' + x.title_fa)) rec.issues.push(Object.assign(x, { local: rec.issues.length + 1, shot_full: rec.shots.full }));
  } catch (e) {
    rec.status = rec.status === 'ok' ? 'partial' : rec.status; rec.error = (rec.error ? rec.error + ' | ' : '') + e.message.split('\n')[0].slice(0, 200);
  } finally {
    if (!rec.issues) rec.issues = deriveIssues(rec).map((x, k) => Object.assign(x, { local: k + 1 }));
    rec.finishedAt = new Date().toISOString();
    await page.close().catch(() => {});
  }
  return rec;
}

// ---------- breakpoint sweep ----------
async function sweep(url, template) {
  const res = { url, template, points: [] };
  for (const [ctxW, widths] of [[390, SWEEP_MOBILE], [1440, SWEEP_DESKTOP]]) {
    const ctx = await contextFor(ctxW); const page = await ctx.newPage();
    let navs = 0; page.on('domcontentloaded', () => { navs++; });
    try {
      await page.setViewportSize({ width: widths[0], height: ctxW === 390 ? 800 : 900 });
      await page.goto(url, { waitUntil: 'load', timeout: 60000 }); await sleep(1500);
      for (const w of widths) {
        const n0 = navs;
        try {
          await page.setViewportSize({ width: w, height: ctxW === 390 ? 800 : 900 }); await sleep(600);
          if (navs !== n0) { await page.waitForLoadState('load').catch(() => {}); await sleep(1200); }
          const q = await page.evaluate(M.quickOverflow);
          res.points.push({ width: w, overflowX: q.overflowX, top: q.overflowX > 1 ? q.top : null, reloaded: navs !== n0 });
        } catch (e) { res.points.push({ width: w, error: e.message.slice(0, 120), reloaded: navs !== n0 }); }
      }
    } catch (e) { res.points.push({ width: ctxW, error: 'load: ' + e.message.slice(0, 120) }); }
    await page.close().catch(() => {});
  }
  return res;
}

// ---------- QR list ----------
function readCsv(file) {
  const txt = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < txt.length; i++) { const c = txt[i]; if (q) { if (c === '"' && txt[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(x => x !== '')) rows.push(row); row = []; } else cur += c; }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const head = rows.shift(); return rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
async function checkQr(rows) {
  const out = []; const ctx = await contextFor(390);
  for (const r of rows) {
    const page = await ctx.newPage(); const o = { row: r.row, scope: r.scope, source_url: r.source_url };
    try {
      const resp = await page.goto(r.source_url, { waitUntil: 'load', timeout: 60000 }); await sleep(1500);
      const chain = []; let req = resp ? resp.request() : null; while (req && req.redirectedFrom()) { req = req.redirectedFrom(); chain.unshift(req.url()); }
      o.http_status = resp ? resp.status() : ''; o.redirect_chain = chain.map(safeDecode).join(' → '); o.final_url = safeDecode(page.url()); o.title = await page.title();
      o.robots_meta = await page.evaluate(() => [...document.querySelectorAll('meta[name="robots"]')].map(m => m.content).join(' ; ')).catch(() => '');
      const f = `qr_${String(r.row).padStart(2, '0')}_390.jpg`; await page.screenshot({ path: path.join(SHOTS, f), type: 'jpeg', quality: 72 }); o.screenshot = 'shots/' + f;
    } catch (e) { o.error = e.message.split('\n')[0].slice(0, 160); }
    await page.close().catch(() => {}); out.push(o); log(`QR ${r.row}: ${o.http_status || o.error} ${o.final_url || ''}`);
  }
  return out;
}

// ---------- main ----------
(async () => {
  log(`Sarodi visual QA — base ${CFG.base} — out ${OUT}`);
  browser = await launch(); log('browser: ' + browserInfo);

  const discFile = path.join(OUT, 'discovery.json');
  let disc;
  if (!CFG.fresh && fs.existsSync(discFile)) { disc = JSON.parse(fs.readFileSync(discFile, 'utf8')); log('discovery: reused ' + discFile); }
  else { disc = await discover(CFG, { newContextFor: contextFor, log, desktopUA: DESKTOP_UA }); fs.writeFileSync(discFile, JSON.stringify(disc, null, 1)); }
  log(`discovery: ${disc.pages.length} in-scope, ${disc.pages.filter(p => p.testable).length} testable, ${disc.skipped.length} skipped, ${disc.outsideScope.length} outside /new/, ${disc.external.length} external`);

  const resFile = path.join(OUT, 'results.jsonl');
  if (CFG.fresh && fs.existsSync(resFile)) fs.unlinkSync(resFile);
  const results = fs.existsSync(resFile) ? fs.readFileSync(resFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  const done = new Set(results.map(r => r.url + '|' + r.width));
  for (const r of results) pid(r.url);

  // ordered job list
  const prio = ['home', 'product', 'product-category', 'shop', 'page', 'blog', 'post', 'archive', 'product-tag', 'account', 'cart', 'single-other', 'unknown'];
  const refUrl = new URL(CFG.reference, CFG.base).toString();
  const testable = disc.pages.filter(p => p.testable).sort((a, b) => (a.url === refUrl ? -1 : b.url === refUrl ? 1 : 0) || prio.indexOf(a.template || 'unknown') - prio.indexOf(b.template || 'unknown') || (b.via.includes('header') - a.via.includes('header')));
  disc.extraJobs = [
    { url: disc.special.search, kind: 'search', template: null },
    { url: disc.special.searchEmpty, kind: 'search-empty', template: null },
    { url: disc.special.notFound, kind: '404', template: null, expectStatus: 404 }
  ];
  const pageJobs = testable.map(p => ({ url: p.url, template: p.template && p.template !== 'unknown' ? p.template : null, isReference: p.url === refUrl })).concat(disc.extraJobs);
  const queue = [];
  for (const w of BASE_WIDTHS) for (const j of pageJobs) queue.push(Object.assign({}, j, { width: w }));
  // run 390 & 1440 interleaved per URL so a budget stop still leaves complete pairs
  queue.sort((a, b) => pageJobs.findIndex(j => j.url === a.url) - pageJobs.findIndex(j => j.url === b.url) || a.width - b.width);

  let budgetHit = false; const remaining = [];
  async function runQueue(q, label) {
    let i = 0; const total = q.length;
    const worker = async () => {
      while (i < q.length) {
        const job = q[i++];
        if (done.has(job.url + '|' + job.width)) continue;
        if (overBudget()) { budgetHit = true; remaining.push(job); continue; }
        const t = Date.now();
        const rec = await testPageView(job);
        results.push(rec); done.add(job.url + '|' + job.width);
        fs.appendFileSync(resFile, JSON.stringify(rec) + '\n');
        log(`${label} ${results.length} [${job.width}] ${rec.status} http=${rec.http} ${rec.template || ''} issues=${(rec.issues || []).length} ${((Date.now() - t) / 1000).toFixed(0)}s ${safeDecode(job.url)}`);
      }
    };
    await Promise.all(Array.from({ length: CFG.concurrency }, worker));
    void total;
  }
  await runQueue(queue, 'A');

  // extra widths, in priority order so a budget stop loses the least important work:
  // B1 template samples (+ Planet reference, + jamaye category) → breakpoint sweep → QR list → B2 other pages with P0/P1 or overflow
  const samples = new Map();
  for (const r of results) if (r.template && !samples.has(r.template) && r.status === 'ok') samples.set(r.template, r.url);
  if (results.some(r => r.url === refUrl)) samples.set('product', refUrl);
  const jam = results.find(r => r.template === 'product-category' && new RegExp(CFG.jamaye, 'i').test(safeDecode(r.url) + ' ' + ((r.m && r.m.title) || '')));
  if (jam) samples.set('product-category', jam.url);
  const jobsFor = (urls) => urls.flatMap(u => EXTRA_WIDTHS.map(w => Object.assign({}, pageJobs.find(j => j.url === u) || { url: u }, { width: w })));
  const sampleUrls = [...new Set(samples.values())];
  log(`phase B1: ${sampleUrls.length} template samples × ${EXTRA_WIDTHS.join('/')}`);
  await runQueue(jobsFor(sampleUrls), 'B1');

  // breakpoint sweep on samples (cached for resume)
  const sweepFile = path.join(OUT, 'sweeps.json');
  const sweeps = (!CFG.fresh && fs.existsSync(sweepFile)) ? JSON.parse(fs.readFileSync(sweepFile, 'utf8')) : [];
  const skippedSteps = [];
  if (CFG.sweep) {
    for (const [tpl, u] of samples) {
      if (['404', 'search-empty'].includes(tpl) || sweeps.some(x => x.url === u)) continue;
      if (overBudget()) { budgetHit = true; skippedSteps.push('sweep ' + tpl + ' ' + u); continue; }
      log(`sweep ${tpl}: ${safeDecode(u)}`); sweeps.push(await sweep(u, tpl));
      fs.writeFileSync(sweepFile, JSON.stringify(sweeps, null, 1));
    }
  }

  // QR list (cached for resume)
  const qrFile = path.join(OUT, 'qr.json');
  let qr = (!CFG.fresh && fs.existsSync(qrFile)) ? JSON.parse(fs.readFileSync(qrFile, 'utf8')) : [];
  if (!qr.length && CFG.qrCsv && fs.existsSync(CFG.qrCsv)) {
    if (overBudget()) { budgetHit = true; skippedSteps.push('QR list ' + CFG.qrCsv); }
    else { log('QR list: ' + CFG.qrCsv); qr = await checkQr(readCsv(CFG.qrCsv)); fs.writeFileSync(qrFile, JSON.stringify(qr, null, 1)); }
  }

  // B2: every other page with a P0/P1 (not needing confirmation) or a horizontal overflow, worst first
  const score = (u) => results.filter(r => r.url === u).reduce((s, r) => s + (r.issues || []).reduce((t, i) => t + (i.auto_severity === 'P0' ? 100 : i.auto_severity === 'P1' && !i.needs_confirm ? 10 : 0), 0) + (r.m && r.m.overflowX > 1 ? 10 : 0), 0);
  const problemUrls = [...new Set(results.map(r => r.url))].filter(u => !sampleUrls.includes(u) && score(u) > 0).sort((a, b) => score(b) - score(a));
  log(`phase B2: ${problemUrls.length} problem pages × ${EXTRA_WIDTHS.join('/')}`);
  await runQueue(jobsFor(problemUrls), 'B2');

  // issues & reports
  const issues = [];
  for (const r of results) for (const x of (r.issues || [])) issues.push(Object.assign({}, x, { url: r.url, width: r.width, template: r.template || '' }));
  for (const s of sweeps) {
    const bad = s.points.filter(p => p.overflowX > 1);
    const tested = new Set([...BASE_WIDTHS, ...EXTRA_WIDTHS]);
    const onlyNear = bad.filter(p => !tested.has(p.width));
    if (onlyNear.length && onlyNear.length === bad.length) issues.push({ url: s.url, width: onlyNear[0].width, template: s.template, check: 'h_overflow_breakpoint', auto_severity: 'P2', needs_confirm: true, title_fa: `اسکرول افقی فقط در عرض‌های ${onlyNear.map(p => p.width).join('، ')}px`, selector: onlyNear[0].top ? onlyNear[0].top.selector : '', elementor_id: onlyNear[0].top ? onlyNear[0].top.elementorId : '', detail: onlyNear.map(p => `${p.width}:${p.overflowX}px`).join(' ') });
    const rel = s.points.filter(p => p.reloaded);
    if (rel.length) issues.push({ url: s.url, width: rel[0].width, template: s.template, check: 'reload_on_resize', auto_severity: 'P1', needs_confirm: false, title_fa: `صفحه با تغییر عرض پنجره دوباره بارگذاری می‌شود (در ${rel.map(p => p.width).join('، ')}px)`, selector: '', elementor_id: '', detail: '' });
  }
  issues.forEach((x, k) => { x.issue_id = 'A-' + String(k + 1).padStart(4, '0'); });
  const groups = groupIssues(issues);
  groups.forEach((g, k) => { g.group_id = 'G-' + String(k + 1).padStart(3, '0'); for (const it of g.items) it.group_id = g.group_id; });
  fs.writeFileSync(path.join(OUT, 'issues.json'), JSON.stringify({ issues, groups: groups.map(g => Object.assign({}, g, { items: g.items.map(i => i.issue_id) })) }, null, 1));
  writeReports(OUT, { disc, results, issues, groups, sweeps, qr, widthsAll: [360, 390, 768, 1024, 1440], startedAt: new Date(T0).toISOString(), budgetHit, remaining, skippedSteps, browserInfo });
  log(`done in ${((Date.now() - T0) / 60000).toFixed(1)} min — page-views ${results.length}, candidate issues ${issues.length}, groups ${groups.length}${budgetHit ? ' — BUDGET REACHED, see skipped.csv' : ''}`);
  log(`Now zip the folder "${OUT}" and upload it to the Claude session.`);
  await browser.close();
})().catch(async (e) => { log('FATAL ' + (e.stack || e.message)); try { await browser.close(); } catch {} process.exit(1); });
