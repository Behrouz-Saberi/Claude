'use strict';
/* Self-test: runs the QA runner against the local mock site and checks that the planted defects are found. */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { start } = require('./serve');

(async () => {
  const server = await start(8099);
  const out = path.join(__dirname, 'out');
  // async spawn: the mock server lives in this process and must keep serving while the runner works
  const r = await new Promise((resolve) => { const c = spawn(process.execPath, [path.join(__dirname, '..', 'run.js'), '--base', 'http://127.0.0.1:8099/new/', '--out', out, '--fresh', '--channel', process.env.QA_CHANNEL || 'bundled', '--qr-csv', path.join(__dirname, 'qr-test.csv'), '--budget-min', '15', '--concurrency', '2'], { stdio: 'inherit' }); c.on('exit', (status) => resolve({ status })); });
  server.close();
  if (r.status !== 0) { console.error('runner exited with', r.status); process.exit(1); }
  const { issues } = JSON.parse(fs.readFileSync(path.join(out, 'issues.json'), 'utf8'));
  const results = fs.readFileSync(path.join(out, 'results.jsonl'), 'utf8').split('\n').filter(Boolean).map(JSON.parse);
  const disc = JSON.parse(fs.readFileSync(path.join(out, 'discovery.json'), 'utf8'));
  const has = (check, urlPart, width) => issues.some(i => i.check === check && i.url.includes(urlPart) && (!width || i.width === width));
  const rec = (urlPart, w) => results.find(x => (urlPart.startsWith('http') ? x.url === urlPart : x.url.includes(urlPart)) && x.width === w) || { interactions: {} };
  const checks = [
    ['home 390 horizontal overflow', has('h_overflow', '/new/', 390)],
    ['overflow culprit is the 120vw block, not the header', (() => { const r = rec('http://127.0.0.1:8099/new/', 390); const o = (r.m && r.m.overflowOffenders) || []; return o.length > 0 && o.every(x => !/header|footer/.test(x.selector)) && o.some(x => x.elementorId === 'ovf0001' || /div\.wide|\.wide/.test(x.selector) || x.descendants >= 0 && x.outLeft > 0); })()],
    ['home split Persian letters', has('fa_split_letters', '/new/')],
    ['home Arabic ye/kaf', has('arabic_ye_kaf', '/new/')],
    ['home Persian LTR', has('fa_ltr', '/new/')],
    ['home upscaled image', has('img_upscaled', '/new/')],
    ['web font failed', issues.some(i => i.check === 'font_not_loaded')],
    ['popup detected and closed', (rec('http://127.0.0.1:8099/new/', 390).interactions || {}).popup && rec('http://127.0.0.1:8099/new/', 390).interactions.popup.found && rec('http://127.0.0.1:8099/new/', 390).interactions.popup.closed],
    ['mobile menu opens and closes', (() => { const m = results.map(x => (x.interactions || {}).menu).find(m => m && m.toggle); return !!(m && m.opened && m.closed); })()],
    ['planet gallery opens and closes', (() => { const g = rec('product/planet', 390).interactions.gallery; return !!(g && g.opened && g.closed); })()],
    ['planet swatch changes image', (() => { const s = rec('product/planet', 390).interactions.swatches; return !!(s && s.imageChanged && s.selectedAfter); })()],
    ['planet video found', (() => { const v = rec('product/planet', 390).interactions.video; return !!(v && v.tested); })()],
    ['no false menu_no_open', !issues.some(i => i.check === 'menu_no_open')],
    ['no false menu_overflow', !issues.some(i => i.check === 'menu_overflow')],
    ['popup small close button flagged', has('popup_small_close', '/new/', 390)],
    ['annotated home 390 not widened by overlay', (() => { const r = rec('http://127.0.0.1:8099/new/', 390); const f = path.join(out, r.shots.annotated || ''); if (!fs.existsSync(f)) return false; const b = fs.readFileSync(f); for (let i = 2; i < b.length - 9; i++) { if (b[i] === 0xFF && (b[i + 1] === 0xC0 || b[i + 1] === 0xC2)) { const w = b.readUInt16BE(i + 7); return w <= (390 + r.m.overflowX) * 2 + 2; } } return false; })()],
    ['roma features+specs merged', has('features_specs_merged', 'product/roma')],
    ['roma clipped heading', has('text_cut', 'product/roma')],
    ['roma gallery navigates to image file', has('gallery_navigates', 'product/roma')],
    ['contact form focus checked', !!(rec('contact', 390).interactions.forms && rec('contact', 390).interactions.forms.tested)],
    ['404 page tested with 404 status', results.some(x => x.kind === '404' && x.http === 404 && x.template === '404')],
    ['search empty template', results.some(x => x.kind === 'search-empty' && x.template === 'search-empty')],
    ['wp-login skipped', disc.skipped.some(s => /wp-login/.test(s.url))],
    ['add-to-cart skipped', disc.skipped.some(s => /add-to-cart/.test(s.url))],
    ['external link recorded', disc.external.some(s => /sarodi\.co\/product\/Planet/.test(s.url))],
    ['extra widths run', results.some(x => x.width === 360) && results.some(x => x.width === 768) && results.some(x => x.width === 1024)],
    ['coverage.csv written', fs.existsSync(path.join(out, 'coverage.csv'))],
    ['qr check written', fs.existsSync(path.join(out, 'qr_check.csv'))],
    ['annotated screenshot exists', results.some(x => x.shots && x.shots.annotated && fs.existsSync(path.join(out, x.shots.annotated)))]
  ];
  let fail = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) fail++; }
  console.log(fail ? `${fail} check(s) failed` : 'all checks passed');
  process.exit(fail ? 1 : 0);
})();
