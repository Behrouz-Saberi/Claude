'use strict';
/*
 * Interaction checks (open/close, before/after screenshots).
 * Read-only: nothing is typed into forms, nothing is submitted, nothing is added to a cart.
 * Every routine returns a plain result object and never throws.
 */

const MENU_TOGGLES = [
  '.elementor-menu-toggle', '.jet-mobile-menu__toggle', '.jet-hamburger-panel__toggle', '.elementskit-menu-hamburger', '.ekit-menu-nav-link.ekit-menu-toggler',
  'button.menu-toggle', '.menu-toggle', '.mobile-menu-toggle', '.mobile-nav-toggle', '.navbar-toggler', '.hamburger', '.offcanvas-toggle',
  '[data-toggle="offcanvas"]', '.wd-tools-element.wd-header-mobile-nav a', '.elementor-widget-n-menu .e-n-menu-toggle',
  'button[aria-label*="menu" i]', 'a[aria-label*="menu" i]', '[aria-label*="منو"]'
];
const CLOSE_BUTTONS = [
  '.pswp__button--close', '.dialog-close-button', '.elementor-lightbox .dialog-close-button', '.fancybox__button--close', '.carousel__button.is-close',
  '.fancybox-button--close', '.gclose', '.mfp-close', '.lg-close', '.jet-mobile-menu__back', '.elementor-menu-toggle.elementor-active',
  '.e-n-menu-toggle[aria-expanded="true"]', '[aria-label*="close" i]', '[aria-label*="بستن"]', '.close-button', '.btn-close', '.close'
];
// An inline <a> around an image is only one text line tall, so the image inside it is the click target
// (the click bubbles to the link's lightbox handler). Anchors are kept as a fallback.
const GALLERY_TRIGGERS = [
  '.woocommerce-product-gallery__trigger', '.woocommerce-product-gallery__image a img', 'a[data-elementor-open-lightbox="yes"] img', 'a[data-elementor-open-lightbox="default"] img',
  '.elementor-widget-image-gallery a img', '.elementor-widget-image-carousel a img', '.elementor-widget-gallery a img', '.elementor-widget-woocommerce-product-images a img',
  '[data-fancybox] img', '.glightbox img', '[data-lightbox] img', '[data-fancybox]', '.glightbox', '[data-lightbox]',
  'a[href*="/wp-content/uploads/"] img', 'a[href$=".jpg"] img', 'a[href$=".jpeg"] img', 'a[href$=".png"] img', 'a[href$=".webp"] img', 'a[href$=".svg"] img',
  '.woocommerce-product-gallery__image a', 'a[data-elementor-open-lightbox="yes"]'
];
const LIGHTBOX_OPEN = [
  '.pswp--open', '.elementor-lightbox', '.dialog-lightbox-widget', '.fancybox__container', '.fancybox-container', '.glightbox-container',
  '.mfp-ready', '.lg-outer.lg-visible', '.lg-container.lg-show', '.lightbox.open', '[role="dialog"][aria-modal="true"]'
];
const SWATCHES = [
  '.variable-items-wrapper .variable-item', '.cfvsw-swatches-option', '.tawcvs-swatches .swatch', '.jet-woo-swatches__item', '.wd-swatch',
  '[class*="swatch"]:not([class*="wrapper"]):not([class*="swatches"])', '.color-swatch', '[class*="color-item"]', '[data-color]', '.product-colors a', '[class*="colors"] li'
];
const SEARCH_TOGGLES = [
  '.elementor-search-form__toggle', '.elementor-widget-search .e-search-submit', '.search-toggle', '.header-search-toggle', '.jet-search-toggle',
  'button[aria-label*="search" i]', 'a[aria-label*="search" i]', '[aria-label*="جستجو"]', '[aria-label*="جست‌وجو"]', '[class*="search"] [class*="toggle"]', '[class*="search-icon"]'
];
const POPUPS = ['.elementor-popup-modal', '.dialog-widget.dialog-lightbox-widget', '.pum-overlay.pum-active', '.modal.show', '.popup.active', '.popup.open', '[role="dialog"][aria-modal="true"]', '.cky-consent-container', '.cookie-notice-container', '#cookie-notice'];

async function firstVisible(page, selectors, { maxY = Infinity, minSize = 4 } = {}) {
  for (const s of selectors) {
    let loc; try { loc = page.locator(s); } catch { continue; }
    const n = await loc.count().catch(() => 0);
    for (let i = 0; i < Math.min(n, 6); i++) {
      const el = loc.nth(i);
      if (!(await el.isVisible().catch(() => false))) continue;
      const box = await el.boundingBox().catch(() => null);
      if (!box || box.width < minSize || box.height < minSize || box.y > maxY) continue;
      return { selector: s, index: i, el, box };
    }
  }
  return null;
}
async function anyVisible(page, selectors) {
  for (const s of selectors) {
    const loc = page.locator(s); const n = await loc.count().catch(() => 0);
    for (let i = 0; i < Math.min(n, 4); i++) if (await loc.nth(i).isVisible().catch(() => false)) return s;
  }
  return null;
}
/** Indexes of the links that are on screen and not covered (hit-test at their centre). Compared as sets,
 *  so a menu panel that covers other links still counts as "opened". */
const visibleLinks = (page) => page.evaluate(() => { const vw = innerWidth, vh = innerHeight; const out = []; const all = document.querySelectorAll('a[href]'); for (let k = 0; k < all.length; k++) { const a = all[k]; const r = a.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) continue; const cs = getComputedStyle(a); if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) < 0.05) continue; const p = document.elementFromPoint(Math.min(vw - 1, Math.max(0, r.left + r.width / 2)), Math.min(vh - 1, Math.max(0, r.top + r.height / 2))); if (p && (a === p || a.contains(p) || p.contains(a))) out.push(k); } return out; }).catch(() => []);
const newlyVisible = (before, after) => { const b = new Set(before); return after.filter(k => !b.has(k)).length; };
const scrollState = (page) => page.evaluate(() => ({ y: Math.round(scrollY), bodyOverflow: getComputedStyle(document.body).overflow, htmlOverflow: getComputedStyle(document.documentElement).overflow, overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth })).catch(() => null);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/** Mobile (or desktop hover) menu */
async function testMenu(page, shot, mobile) {
  const res = { tested: true };
  try {
    await page.evaluate(() => window.scrollTo(0, 0)); await sleep(400);
    if (!mobile) {
      const parent = await firstVisible(page, ['nav .menu-item-has-children > a', '.elementor-nav-menu--main .menu-item-has-children > a', '.e-n-menu-item:has(.e-n-menu-content) .e-n-menu-title', 'header li:has(ul) > a'], { maxY: 300 });
      if (!parent) return { tested: false, reason: 'no desktop dropdown found' };
      res.trigger = parent.selector;
      res.before = await shot('menu-hover-before', { viewport: true });
      await parent.el.hover().catch(() => {}); await sleep(700);
      res.after = await shot('menu-hover-open', { viewport: true });
      res.state = await scrollState(page);
      return res;
    }
    const t = await firstVisible(page, MENU_TOGGLES, { maxY: 260 });
    if (!t) return { tested: false, reason: 'no visible menu toggle in the header area (selectors tried: ' + MENU_TOGGLES.length + ')' };
    res.toggle = t.selector; res.toggleSize = Math.round(t.box.width) + 'x' + Math.round(t.box.height);
    const expanded = () => t.el.getAttribute('aria-expanded').catch(() => null);
    const before = await visibleLinks(page);
    res.stateBefore = await scrollState(page);
    res.before = await shot('menu-1-before', { viewport: true });
    await t.el.click({ timeout: 5000 }).catch(e => { res.clickError = e.message.slice(0, 160); });
    await sleep(1000);
    const open = await visibleLinks(page);
    res.ariaExpandedOpen = await expanded();
    res.open = await shot('menu-2-open', { viewport: true });
    res.opened = newlyVisible(before, open) >= 3 || res.ariaExpandedOpen === 'true';
    res.linksVisible = { before: before.length, open: open.length, newlyVisible: newlyVisible(before, open) };
    res.stateOpen = await scrollState(page);
    // close: close button → same toggle → Escape
    let method = null;
    const cb = await firstVisible(page, CLOSE_BUTTONS);
    if (cb) { await cb.el.click({ timeout: 4000 }).catch(() => {}); method = 'close-button:' + cb.selector; }
    else if (await t.el.isVisible().catch(() => false)) { await t.el.click({ timeout: 4000 }).catch(() => {}); method = 'toggle-again'; }
    else { await page.keyboard.press('Escape'); method = 'escape'; }
    await sleep(900);
    let after = await visibleLinks(page);
    if (newlyVisible(before, after) > 2) { await page.keyboard.press('Escape'); await sleep(700); after = await visibleLinks(page); method += '+escape'; }
    res.ariaExpandedAfter = await expanded();
    res.closed = newlyVisible(before, after) <= 2 && res.ariaExpandedAfter !== 'true';
    res.closeMethod = method; res.linksVisible.afterClose = after.length; res.linksVisible.stillNew = newlyVisible(before, after);
    res.after = await shot('menu-3-closed', { viewport: true });
    res.stateAfter = await scrollState(page);
  } catch (e) { res.error = e.message.slice(0, 200); }
  return res;
}

/** Product gallery lightbox open/close */
async function testGallery(page, shot) {
  const res = { tested: true };
  try {
    const t = await firstVisible(page, GALLERY_TRIGGERS, { minSize: 30 });
    if (!t) return { tested: false, reason: 'no gallery/lightbox trigger found' };
    res.trigger = t.selector;
    await t.el.scrollIntoViewIfNeeded().catch(() => {}); await sleep(500);
    res.before = await shot('gallery-1-before', { viewport: true });
    const urlBefore = page.url();
    await t.el.click({ timeout: 5000 }).catch(e => { res.clickError = e.message.slice(0, 160); });
    await sleep(1400);
    if (page.url() !== urlBefore) { res.navigatedTo = page.url(); res.opened = false; res.note = 'click navigated to the image file instead of opening a lightbox'; await page.goBack().catch(() => {}); await sleep(1500); return res; }
    res.lightbox = await anyVisible(page, LIGHTBOX_OPEN);
    res.opened = !!res.lightbox;
    res.open = await shot('gallery-2-open', { viewport: true });
    if (res.opened) {
      res.lightboxImage = await page.evaluate((sels) => {
        const root = sels.map(s => document.querySelector(s)).find(Boolean); if (!root) return null;
        const imgs = [...root.querySelectorAll('img')].filter(i => { const r = i.getBoundingClientRect(); return r.width > 50 && r.right > 0 && r.left < innerWidth; });
        const i = imgs[0]; if (!i) return null; const r = i.getBoundingClientRect();
        const vv = window.visualViewport; const vx = vv ? vv.offsetLeft : 0, vy = vv ? vv.offsetTop : 0, vw = vv ? vv.width : innerWidth, vh = vv ? vv.height : innerHeight;
        return { rendered: Math.round(r.width) + 'x' + Math.round(r.height), natural: i.naturalWidth + 'x' + i.naturalHeight, density: i.naturalWidth ? +(i.naturalWidth / r.width).toFixed(2) : null, fitsViewport: r.left >= vx - 1 && r.right <= vx + vw + 1 && r.top >= vy - 1 && r.bottom <= vy + vh + 1 };
      }, LIGHTBOX_OPEN).catch(() => null);
      await page.keyboard.press('ArrowLeft').catch(() => {}); await sleep(700);
      res.next = await shot('gallery-3-next', { viewport: true });
      await page.keyboard.press('Escape'); await sleep(900);
      let still = await anyVisible(page, LIGHTBOX_OPEN);
      res.closeMethod = 'escape';
      if (still) { const cb = await firstVisible(page, CLOSE_BUTTONS); if (cb) { await cb.el.click({ timeout: 4000 }).catch(() => {}); res.closeMethod = 'close-button:' + cb.selector; await sleep(900); still = await anyVisible(page, LIGHTBOX_OPEN); } }
      res.closed = !still;
      res.after = await shot('gallery-4-closed', { viewport: true });
      res.stateAfter = await scrollState(page);
      if (res.stateAfter) { const y0 = res.stateAfter.y; await page.mouse.wheel(0, 300); await sleep(400); const s2 = await scrollState(page); res.scrollWorksAfterClose = s2 ? s2.y !== y0 : null; }
    }
  } catch (e) { res.error = e.message.slice(0, 200); }
  return res;
}

/** Colour swatches: click the 2nd swatch, compare main image + selected state */
async function testSwatches(page, shot) {
  const res = { tested: true };
  try {
    let found = null;
    for (const s of SWATCHES) {
      const loc = page.locator(s); const n = await loc.count().catch(() => 0);
      if (n < 2) continue;
      const vis = [];
      for (let i = 0; i < Math.min(n, 12); i++) { const el = loc.nth(i); if (await el.isVisible().catch(() => false)) { const b = await el.boundingBox().catch(() => null); if (b && b.width >= 8 && b.width <= 140 && b.height >= 8 && b.height <= 140) vis.push({ el, b }); } }
      if (vis.length >= 2) { found = { s, vis }; break; }
    }
    if (!found) return { tested: false, reason: 'no colour swatches found' };
    res.selector = found.s; res.count = found.vis.length;
    res.swatches = await page.locator(found.s).evaluateAll(els => els.slice(0, 12).map(e => { const cs = getComputedStyle(e); const inner = e.querySelector('span, i, div') || e; const ics = getComputedStyle(inner); return { label: (e.getAttribute('title') || e.getAttribute('aria-label') || e.getAttribute('data-title') || e.getAttribute('data-value') || e.getAttribute('data-color') || e.innerText || '').trim().slice(0, 40), bg: ics.backgroundColor !== 'rgba(0, 0, 0, 0)' ? ics.backgroundColor : cs.backgroundColor, bgImage: (ics.backgroundImage || cs.backgroundImage || '').slice(0, 120), selected: /selected|active|current|checked/.test(e.className) || e.getAttribute('aria-checked') === 'true' || e.getAttribute('aria-pressed') === 'true' }; })).catch(() => []);
    // images to watch: everything on screen around the swatch + the largest image of the first screens (main product photo)
    const imageState = () => page.evaluate(() => {
      const vh = innerHeight, vw = innerWidth; const st = {}; let big = null;
      const all = [...document.images];
      all.forEach((i, k) => {
        const r = i.getBoundingClientRect(); if (r.width < 40 || r.height < 40) return;
        const onScreen = r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
        const absTop = r.top + scrollY;
        if (absTop < vh * 1.5 && (!big || r.width * r.height > big.a)) big = { k, a: r.width * r.height };
        if (onScreen) st[k] = i.currentSrc || i.src;
      });
      if (big) st[big.k] = all[big.k].currentSrc || all[big.k].src;
      return { st, main: big ? (all[big.k].currentSrc || all[big.k].src) : null };
    }).catch(() => ({ st: {}, main: null }));
    const target = found.vis[1];
    await target.el.scrollIntoViewIfNeeded().catch(() => {}); await sleep(400);
    const s0 = await imageState();
    res.imgBefore = s0.main;
    res.before = await shot('swatch-1-before', { viewport: true });
    const urlBefore = page.url();
    await target.el.click({ timeout: 4000 }).catch(e => { res.clickError = e.message.slice(0, 160); });
    await sleep(1300);
    if (page.url() !== urlBefore) { // swatch is a link to another product/variant page
      res.navigatedTo = page.url(); res.after = await shot('swatch-2-after', { viewport: true });
      await page.goBack().catch(() => {}); await sleep(1500); return res;
    }
    const s1 = await imageState();
    res.imgAfter = s1.main;
    res.after = await shot('swatch-2-after', { viewport: true });
    res.changedImages = Object.keys(s0.st).filter(k => s1.st[k] !== undefined && s1.st[k] !== s0.st[k]).map(k => ({ from: String(s0.st[k]).slice(-70), to: String(s1.st[k]).slice(-70) }));
    res.imageChanged = res.changedImages.length > 0;
    res.selectedAfter = await target.el.evaluate(e => /selected|active|current|checked/.test(e.className) || e.getAttribute('aria-checked') === 'true' || e.getAttribute('aria-pressed') === 'true').catch(() => null);
  } catch (e) { res.error = e.message.slice(0, 200); }
  return res;
}

/** Installation video: cover, ratio, play click (paused again afterwards) */
async function testVideo(page, shot) {
  const res = { tested: true };
  try {
    const t = await firstVisible(page, ['.elementor-custom-embed-image-overlay', '.e-hosted-video video', 'video', '.elementor-widget-video', 'iframe[src*="aparat"]', 'iframe[data-src*="aparat"]', 'iframe[src*="youtube"]', '[class*="video"] [class*="play"]'], { minSize: 40 });
    if (!t) return { tested: false, reason: 'no video element found' };
    res.selector = t.selector; res.size = Math.round(t.box.width) + 'x' + Math.round(t.box.height); res.ratio = +(t.box.width / t.box.height).toFixed(3);
    await t.el.scrollIntoViewIfNeeded().catch(() => {}); await sleep(600);
    res.cover = await page.evaluate(() => { const ov = document.querySelector('.elementor-custom-embed-image-overlay'); const v = document.querySelector('video'); return { overlayImage: ov ? (getComputedStyle(ov).backgroundImage.slice(0, 160) || (ov.querySelector('img') || {}).src || null) : null, poster: v ? v.getAttribute('poster') : null, videoSrc: v ? (v.currentSrc || v.src || '').slice(0, 160) : null }; }).catch(() => null);
    res.before = await shot('video-1-cover', { viewport: true });
    const b = await t.el.boundingBox();
    if (b) await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2).catch(() => {});
    await sleep(3000);
    res.after = await shot('video-2-after-play', { viewport: true });
    res.playback = await page.evaluate(() => { const v = [...document.querySelectorAll('video')].find(x => x.getBoundingClientRect().width > 50); if (!v) { const f = document.querySelector('iframe[src*="aparat"], iframe[src*="youtube"]'); return f ? { iframe: true, src: f.src.slice(0, 160) } : null; } const st = { paused: v.paused, currentTime: +v.currentTime.toFixed(2), readyState: v.readyState, error: v.error ? v.error.code : null }; try { v.pause(); } catch (e) {} return st; }).catch(() => null);
  } catch (e) { res.error = e.message.slice(0, 200); }
  return res;
}

/** Focus state of the first field of each non-search form. Nothing is typed or submitted. */
async function testForms(page, shot) {
  const res = { tested: true, forms: [] };
  try {
    const n = await page.locator('form').count();
    for (let i = 0; i < Math.min(n, 3); i++) {
      const f = page.locator('form').nth(i);
      if (!(await f.isVisible().catch(() => false))) continue;
      const isSearch = await f.evaluate(x => !!x.querySelector('input[name="s"], input[type="search"]') || x.getAttribute('role') === 'search').catch(() => true);
      if (isSearch) continue;
      const field = f.locator('input:not([type=hidden]):not([type=submit]):not([type=checkbox]):not([type=radio]), textarea, select').first();
      if (!(await field.isVisible().catch(() => false))) continue;
      await field.scrollIntoViewIfNeeded().catch(() => {}); await sleep(300);
      const styleOf = () => field.evaluate(e => { const c = getComputedStyle(e); return { outline: c.outlineStyle + ' ' + c.outlineWidth + ' ' + c.outlineColor, boxShadow: c.boxShadow, border: c.borderColor + ' ' + c.borderWidth, bg: c.backgroundColor, fontSize: c.fontSize }; }).catch(() => null);
      const before = await styleOf();
      const b = await f.boundingBox();
      const clip = b ? { x: b.x, y: Math.max(0, b.y), width: Math.min(b.width, 2000), height: Math.min(b.height, 1600) } : null;
      const s1 = await shot(`form${i}-1-before`, { viewport: true });
      await field.focus().catch(() => {}); await page.keyboard.press('Tab').catch(() => {}); await page.keyboard.press('Shift+Tab').catch(() => {});
      await sleep(400);
      const after = await styleOf();
      const s2 = await shot(`form${i}-2-focus`, { viewport: true });
      await page.evaluate(() => document.activeElement && document.activeElement.blur()).catch(() => {});
      const fields = await f.evaluate(x => [...x.querySelectorAll('input:not([type=hidden]), textarea, select')].map(e => ({ type: e.type || e.tagName.toLowerCase(), hasLabel: !!(e.id && document.querySelector(`label[for="${CSS.escape(e.id)}"]`)) || !!e.closest('label') || !!e.getAttribute('aria-label'), placeholder: (e.getAttribute('placeholder') || '').slice(0, 40), fontSize: getComputedStyle(e).fontSize })).slice(0, 12)).catch(() => []);
      const visibleFocus = !!(before && after) && (before.outline !== after.outline || before.boxShadow !== after.boxShadow || before.border !== after.border || before.bg !== after.bg);
      res.forms.push({ index: i, fields, visibleFocus, before, after, shots: [s1, s2], clip });
    }
    if (!res.forms.length) return { tested: false, reason: 'no non-search form' };
  } catch (e) { res.error = e.message.slice(0, 200); }
  return res;
}

/** Header search UI (no submission; results are tested via ?s= URLs) */
async function testSearchUi(page, shot) {
  const res = { tested: true };
  try {
    await page.evaluate(() => window.scrollTo(0, 0)); await sleep(300);
    const inputVisible = await page.locator('input[name="s"], input[type="search"]').first().isVisible().catch(() => false);
    if (inputVisible) { res.inlineInput = true; res.before = await shot('search-1-inline', { viewport: true }); return res; }
    const t = await firstVisible(page, SEARCH_TOGGLES, { maxY: 260 });
    if (!t) return { tested: false, reason: 'no search input or toggle visible in header' };
    res.toggle = t.selector;
    res.before = await shot('search-1-before', { viewport: true });
    await t.el.click({ timeout: 4000 }).catch(e => { res.clickError = e.message.slice(0, 160); });
    await sleep(900);
    res.inputVisibleAfter = await page.locator('input[name="s"], input[type="search"]').first().isVisible().catch(() => false);
    res.open = await shot('search-2-open', { viewport: true });
    await page.keyboard.press('Escape'); await sleep(600);
    res.after = await shot('search-3-closed', { viewport: true });
  } catch (e) { res.error = e.message.slice(0, 200); }
  return res;
}

/** Popups / modals visible after load; try to close them so later shots show the page. */
async function handlePopups(page, shot) {
  const res = { found: false };
  try {
    const sel = await anyVisible(page, POPUPS);
    const big = await page.evaluate(() => { const vw = innerWidth, vh = innerHeight; for (const el of document.body.querySelectorAll('*')) { const cs = getComputedStyle(el); if (cs.position !== 'fixed' || cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.1) continue; const r = el.getBoundingClientRect(); const cov = (Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0))) / (vw * vh); if (cov > 0.45 && !el.matches('header, [data-elementor-type="header"], .site-header') && (el.innerText || '').trim().length > 0) return window.__qaU ? window.__qaU.sel(el) : el.tagName; } return null; }).catch(() => null);
    if (!sel && !big) return res;
    res.found = true; res.selector = sel || big;
    res.shot = await shot('popup-1-visible', { viewport: true });
    const cb = await firstVisible(page, CLOSE_BUTTONS);
    if (cb) { res.closeButton = cb.selector; res.closeSize = Math.round(cb.box.width) + 'x' + Math.round(cb.box.height); await cb.el.click({ timeout: 3000 }).catch(() => {}); }
    else await page.keyboard.press('Escape');
    await sleep(800);
    res.closed = !(await anyVisible(page, POPUPS));
    res.after = await shot('popup-2-after-close', { viewport: true });
  } catch (e) { res.error = e.message.slice(0, 200); }
  return res;
}

/** Hero slider: timed captures + height stability */
async function testSlider(page, shot) {
  const res = { tested: true };
  try {
    await page.evaluate(() => window.scrollTo(0, 0)); await sleep(300);
    const t = await firstVisible(page, ['.elementor-slides-wrapper', '.swiper', '.slick-slider', '.owl-carousel', '.splide', '.n2-section-smartslider', '.rev_slider_wrapper', '[class*="slider"]'], { maxY: 1200, minSize: 120 });
    if (!t) return { tested: false, reason: 'no slider in the first screens' };
    res.selector = t.selector;
    const heights = [];
    for (let k = 0; k < 3; k++) {
      const b = await t.el.boundingBox().catch(() => null);
      if (b) heights.push(Math.round(b.height));
      res['t' + k] = await shot(`slider-${k}-t${k * 3}s`, { clip: b ? { x: 0, y: Math.max(0, b.y), width: b.width + b.x, height: Math.min(b.height, 2000) } : null, viewport: !b });
      await sleep(3000);
    }
    res.heights = heights; res.heightStable = heights.length > 1 && Math.max(...heights) - Math.min(...heights) <= 2;
    res.slides = await t.el.evaluate(el => [...el.querySelectorAll('img')].slice(0, 8).map(i => { const r = i.getBoundingClientRect(); return { src: (i.currentSrc || i.src || '').slice(0, 160), natural: i.naturalWidth + 'x' + i.naturalHeight, rendered: Math.round(r.width) + 'x' + Math.round(r.height), alt: i.getAttribute('alt') }; })).catch(() => []);
    res.bgSlides = await t.el.evaluate(el => [...el.querySelectorAll('[style*="background-image"], .swiper-slide-bg')].slice(0, 6).map(e => { const r = e.getBoundingClientRect(); return { bg: getComputedStyle(e).backgroundImage.slice(0, 160), size: getComputedStyle(e).backgroundSize, rendered: Math.round(r.width) + 'x' + Math.round(r.height) }; })).catch(() => []);
    res.controls = await t.el.evaluate(el => [...el.querySelectorAll('.swiper-button-next, .swiper-button-prev, .slick-arrow, .swiper-pagination-bullet, .slick-dots button, .elementor-swiper-button')].slice(0, 8).map(c => { const r = c.getBoundingClientRect(); return { cls: (c.className || '').toString().slice(0, 60), size: Math.round(r.width) + 'x' + Math.round(r.height) }; })).catch(() => []);
  } catch (e) { res.error = e.message.slice(0, 200); }
  return res;
}

module.exports = { testMenu, testGallery, testSwatches, testVideo, testForms, testSearchUi, handlePopups, testSlider };
