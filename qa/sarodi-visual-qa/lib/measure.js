'use strict';
/*
 * Browser-side measurement code. Everything here runs inside the page.
 * INIT_SCRIPT is injected into every document before any site script runs:
 * it records layout shifts / LCP and exposes helpers on window.__qaU.
 * The exported functions are passed to page.evaluate(); they must stay
 * self-contained (no closures over Node variables).
 */

const INIT_SCRIPT = `(() => {
  if (window.__qaInit) return; window.__qaInit = true;
  const U = {};
  U.cheapVis = (el) => {
    if (!el || el.nodeType !== 1 || !el.isConnected) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
    const r = el.getBoundingClientRect();
    return r.width >= 1 && r.height >= 1;
  };
  U.isVis = (el) => {
    if (!U.cheapVis(el)) return false;
    let op = 1;
    for (let a = el; a && a.nodeType === 1; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.display === 'none') return false;
      op *= parseFloat(s.opacity || '1');
      if (op < 0.05) return false;
    }
    return true;
  };
  U.sel = (el) => {
    if (!el || el.nodeType !== 1) return '';
    const parts = [];
    let cur = el, depth = 0;
    while (cur && cur.nodeType === 1 && cur !== document.documentElement && depth < 4) {
      if (cur.id && !/^[0-9]/.test(cur.id)) { parts.unshift('#' + CSS.escape(cur.id)); break; }
      let p = cur.tagName.toLowerCase();
      const cls = [...cur.classList].filter(c => c.length < 40).slice(0, 2);
      if (cls.length) p += '.' + cls.map(c => CSS.escape(c)).join('.');
      const par = cur.parentElement;
      if (par) {
        const same = [...par.children].filter(k => k.tagName === cur.tagName);
        if (same.length > 1) p += ':nth-of-type(' + (same.indexOf(cur) + 1) + ')';
      }
      parts.unshift(p);
      cur = cur.parentElement; depth++;
    }
    return parts.join(' > ');
  };
  U.meta = (el) => {
    const e = el.closest ? el.closest('[data-id]') : null;
    const txt = ((el.innerText || el.getAttribute('alt') || el.getAttribute('aria-label') || '') + '').trim().replace(/\\s+/g, ' ');
    return {
      selector: U.sel(el),
      elementorId: e ? e.getAttribute('data-id') : null,
      widget: e ? (e.getAttribute('data-widget_type') || e.getAttribute('data-element_type')) : null,
      tag: el.tagName.toLowerCase(),
      text: txt.slice(0, 80)
    };
  };
  U.abs = (r) => ({ x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) });
  U.fa = /[\\u0600-\\u06FF]/;
  U.directText = (el) => { let t = ''; for (const n of el.childNodes) if (n.nodeType === 3) t += n.nodeValue; return t.replace(/\\s+/g, ' ').trim(); };
  U.sliderRe = /swiper|slick|carousel|slider|owl-|splide|flickity|marquee|ticker|glide|keen-slider|n2-ss|rev_slider/i;
  U.inSlider = (el, depth) => { let d = 0; for (let a = el; a && a.nodeType === 1 && d < (depth || 8); a = a.parentElement, d++) { if (U.sliderRe.test(a.className && a.className.baseVal === undefined ? a.className : '')) return true; } return false; };
  U.fixedAncestor = (el) => { for (let a = el; a && a.nodeType === 1; a = a.parentElement) { const p = getComputedStyle(a).position; if (p === 'fixed' || p === 'sticky') return a; } return null; };
  window.__qaU = U;
  window.__qa = { cls: 0, maxShift: 0, shifts: [], lcp: null };
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        if (e.hadRecentInput) continue;
        window.__qa.cls += e.value;
        window.__qa.maxShift = Math.max(window.__qa.maxShift, e.value);
        if (window.__qa.shifts.length < 15) {
          window.__qa.shifts.push({
            value: +e.value.toFixed(4), t: Math.round(e.startTime),
            sources: (e.sources || []).slice(0, 3).map(s => (s.node && s.node.nodeType === 1) ? Object.assign(U.meta(s.node), {
              fromY: s.previousRect ? Math.round(s.previousRect.y) : null, toY: s.currentRect ? Math.round(s.currentRect.y) : null,
              fromH: s.previousRect ? Math.round(s.previousRect.height) : null, toH: s.currentRect ? Math.round(s.currentRect.height) : null
            }) : null).filter(Boolean)
          });
        }
      }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch (e) {}
  try {
    new PerformanceObserver((l) => {
      const es = l.getEntries(); const e = es[es.length - 1];
      if (e) window.__qa.lcp = { t: Math.round(e.startTime), size: e.size, url: (e.url || '').slice(0, 200), el: (e.element && e.element.nodeType === 1) ? U.meta(e.element) : null };
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch (e) {}
})();`;

/** Positions of landmark elements; compared between first paint and settled state. */
function keyPositions() {
  const U = window.__qaU; if (!U) return {};
  const pick = {
    header: 'header, [data-elementor-type="header"], .site-header, #masthead',
    h1: 'h1',
    slider: '.swiper, .slick-slider, .elementor-slides-wrapper, .owl-carousel, .splide, .n2-section-smartslider, rev-slider, .rev_slider_wrapper',
    firstImg: 'main img, #content img, .site-content img, .elementor-location-single img, .elementor img',
    footer: 'footer, [data-elementor-type="footer"], .site-footer'
  };
  const out = {};
  for (const [k, s] of Object.entries(pick)) {
    const el = [...document.querySelectorAll(s)].find(e => U.cheapVis(e));
    if (el) { const r = el.getBoundingClientRect(); out[k] = { y: Math.round(r.top + window.scrollY), h: Math.round(r.height), w: Math.round(r.width), selector: U.sel(el) }; }
  }
  out.docH = document.documentElement.scrollHeight;
  return out;
}

/** Fixed / sticky elements currently on screen. */
function measureFixed() {
  const U = window.__qaU; const vv = window.visualViewport;
  const vx = vv ? vv.offsetLeft : 0, vy = vv ? vv.offsetTop : 0;
  const vw = vv ? vv.width : document.documentElement.clientWidth, vh = vv ? vv.height : window.innerHeight;
  const list = [];
  for (const el of document.body.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
    if (!U.isVis(el)) continue;
    const r = el.getBoundingClientRect();
    const ix = Math.max(0, Math.min(r.right, vx + vw) - Math.max(r.left, vx));
    const iy = Math.max(0, Math.min(r.bottom, vy + vh) - Math.max(r.top, vy));
    if (ix * iy < 1) continue;
    let nested = false; for (let a = el.parentElement; a; a = a.parentElement) { const p = getComputedStyle(a).position; if (p === 'fixed' || p === 'sticky') { nested = true; break; } }
    if (nested) continue;
    list.push({ ...U.meta(el), position: cs.position, zIndex: cs.zIndex, rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }, coverage: +((ix * iy) / (vw * vh)).toFixed(3) });
  }
  const overlaps = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i].rect, b = list[j].rect;
    const ox = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
    const oy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    if (ox * oy > 64) overlaps.push({ a: list[i].selector, b: list[j].selector, area: Math.round(ox * oy) });
  }
  return { scrollY: Math.round(window.scrollY), items: list.slice(0, 15), totalCoverage: +Math.min(1, list.reduce((s, x) => s + x.coverage, 0)).toFixed(3), overlaps: overlaps.slice(0, 10) };
}

/** Fast overflow check used by the breakpoint sweep. */
function quickOverflow() {
  const U = window.__qaU; const de = document.documentElement; const vw = de.clientWidth;
  const sx = window.scrollX;
  const res = { vw, scrollW: de.scrollWidth, overflowX: de.scrollWidth - vw, layoutViewportW: window.innerWidth, top: null };
  if (res.overflowX > 1 || true) {
    let best = null;
    for (const el of document.body.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const out = Math.max(r.right + sx - vw, -(r.left + sx));
      if (out <= 1) continue;
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed' || cs.display === 'none' || cs.visibility === 'hidden') continue;
      let clipped = false;
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const s = getComputedStyle(a);
        if (s.position === 'fixed') { clipped = true; break; }
        if (s.overflowX !== 'visible') { const ar = a.getBoundingClientRect(); if (ar.left + sx >= -1 && ar.right + sx <= vw + 1) { clipped = true; break; } }
      }
      if (clipped) continue;
      if (!best || out > best.out) best = { out: Math.round(out), ...U.meta(el) };
    }
    res.top = best;
  }
  return res;
}

/** Main static measurement of a settled page. opt = { mobile:boolean } */
function measurePage(opt) {
  const U = window.__qaU;
  const de = document.documentElement, body = document.body;
  const vw = de.clientWidth, vh = window.innerHeight;
  const sx = window.scrollX; // rect + scrollX = document coordinates; the page's own width is [0, vw] in RTL and LTR
  const vv = window.visualViewport;
  const res = { vw, vh, dpr: window.devicePixelRatio, scrollW: de.scrollWidth, docH: de.scrollHeight, layoutViewportW: window.innerWidth, visualViewport: vv ? { w: Math.round(vv.width), offsetLeft: Math.round(vv.offsetLeft), pageLeft: Math.round(vv.pageLeft), scale: +vv.scale.toFixed(3) } : null };
  res.layoutViewportExpanded = window.innerWidth > vw + 1; // mobile Chrome widens the layout viewport when content overflows
  const csH = getComputedStyle(de), csB = getComputedStyle(body);
  res.html = { dir: de.getAttribute('dir'), lang: de.getAttribute('lang'), bodyDirection: csB.direction };
  const vm = document.querySelector('meta[name="viewport"]');
  res.viewportMeta = vm ? vm.getAttribute('content') : null;
  res.robotsMeta = [...document.querySelectorAll('meta[name="robots"], meta[name="googlebot"]')].map(m => m.getAttribute('name') + ': ' + m.getAttribute('content'));
  const can = document.querySelector('link[rel="canonical"]'); res.canonical = can ? can.href : null;
  res.title = document.title;
  res.bodyClass = body.className;
  res.h1 = [...document.querySelectorAll('h1')].filter(h => U.cheapVis(h)).map(h => h.innerText.trim().replace(/\s+/g, ' ').slice(0, 100));
  res.rootClipsX = ['hidden', 'clip'].includes(csH.overflowX) || ['hidden', 'clip'].includes(csB.overflowX);
  res.overflowX = res.scrollW - vw;
  try { const nav = performance.getEntriesByType('navigation')[0]; res.navType = nav ? nav.type : null; } catch (e) { res.navType = null; }

  const all = [...body.querySelectorAll('*')].filter(el => !(el instanceof SVGElement) || el.tagName.toLowerCase() === 'svg');
  res.elementCount = all.length;

  // ---- 1. horizontal overflow offenders ----
  const offenders = [];
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const outR = r.right + sx - vw, outL = -(r.left + sx);
    if (outR <= 1 && outL <= 1) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') continue;
    let clipped = false;
    for (let a = el.parentElement; a && a !== body && a !== de; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.position === 'fixed') { clipped = true; break; }
      if (s.overflowX !== 'visible' || (s.contain || '').includes('paint')) { const ar = a.getBoundingClientRect(); if (ar.left + sx >= -1 && ar.right + sx <= vw + 1) { clipped = true; break; } }
    }
    if (clipped || !U.isVis(el)) continue;
    offenders.push({ el, outR: Math.round(outR), outL: Math.round(outL), r });
  }
  const offSet = new Set(offenders.map(o => o.el));
  res.overflowOffenders = offenders.filter(o => { for (let a = o.el.parentElement; a; a = a.parentElement) if (offSet.has(a)) return false; return true; })
    .slice(0, 12).map(o => Object.assign(U.meta(o.el), {
      outRight: Math.max(0, o.outR), outLeft: Math.max(0, o.outL), width: Math.round(o.r.width),
      fullyOutside: o.r.right + sx <= 0 || o.r.left + sx >= vw, box: U.abs(o.r),
      descendants: offenders.filter(x => x.el !== o.el && o.el.contains(x.el)).length
    }));

  // ---- 2. text elements ----
  const textEls = [];
  for (const el of all) {
    const t = U.directText(el);
    if (t.length < 2) continue;
    if (!U.cheapVis(el)) continue;
    textEls.push(el);
  }
  res.textElementCount = textEls.length;

  // 2a. partially clipped text (by an overflow:hidden ancestor or itself)
  const textCut = [];
  for (const el of textEls) {
    if (textCut.length >= 15) break;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if ((cs.clip && cs.clip !== 'auto') || r.width <= 2 || r.height <= 2) continue; // screen-reader-only
    if (['hidden', 'clip'].includes(cs.overflowY) && el.scrollHeight > el.clientHeight + 2) {
      const intentional = cs.textOverflow === 'ellipsis' || (cs.webkitLineClamp && cs.webkitLineClamp !== 'none');
      textCut.push(Object.assign(U.meta(el), { kind: 'self-vertical', cutPx: el.scrollHeight - el.clientHeight, intentional, box: U.abs(r) }));
      continue;
    }
    if (['hidden', 'clip'].includes(cs.overflowX) && el.scrollWidth > el.clientWidth + 2) {
      const intentional = cs.textOverflow === 'ellipsis';
      textCut.push(Object.assign(U.meta(el), { kind: 'self-horizontal', cutPx: el.scrollWidth - el.clientWidth, intentional, box: U.abs(r) }));
      continue;
    }
    let d = 0;
    for (let a = el.parentElement; a && a !== body && d < 6; a = a.parentElement, d++) {
      const s = getComputedStyle(a);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      if (U.sliderRe.test(typeof a.className === 'string' ? a.className : '')) break;
      const ar = a.getBoundingClientRect();
      if (ar.width <= 2 || ar.height <= 2) break;
      const top = Math.max(r.top, ar.top), bot = Math.min(r.bottom, ar.bottom);
      const left = Math.max(r.left, ar.left), right = Math.min(r.right, ar.right);
      const visH = bot - top, visW = right - left;
      if (visH <= 0 || visW <= 0) break; // fully hidden: probably intentional (accordion, slide)
      const cutH = r.height - visH, cutW = r.width - visW;
      if (cutH > 2 || cutW > 2) {
        if (U.isVis(el)) textCut.push(Object.assign(U.meta(el), { kind: 'by-ancestor', clipper: U.sel(a), cutPx: Math.round(Math.max(cutH, cutW)), visibleFraction: +((visH * visW) / (r.width * r.height)).toFixed(2), intentional: false, box: U.abs(r) }));
      }
      break;
    }
  }
  res.textCut = textCut;

  // 2b. text-on-text overlap
  const boxes = textEls.filter(el => !U.fixedAncestor(el)).map(el => ({ el, r: el.getBoundingClientRect() })).filter(b => b.r.width > 4 && b.r.height > 4).slice(0, 1500);
  boxes.sort((a, b) => a.r.top - b.r.top);
  const overlaps = [];
  for (let i = 0; i < boxes.length && overlaps.length < 10; i++) {
    const A = boxes[i];
    for (let j = i + 1; j < boxes.length; j++) {
      const B = boxes[j];
      if (B.r.top >= A.r.bottom) break;
      if (A.el.contains(B.el) || B.el.contains(A.el)) continue;
      const ox = Math.min(A.r.right, B.r.right) - Math.max(A.r.left, B.r.left);
      const oy = Math.min(A.r.bottom, B.r.bottom) - Math.max(A.r.top, B.r.top);
      if (ox <= 2 || oy <= 2) continue;
      const area = ox * oy, minA = Math.min(A.r.width * A.r.height, B.r.width * B.r.height);
      if (area / minA < 0.3) continue;
      if (!U.isVis(A.el) || !U.isVis(B.el)) continue;
      if (U.inSlider(A.el) && U.inSlider(B.el)) continue;
      overlaps.push({ a: U.meta(A.el), b: U.meta(B.el), ratio: +(area / minA).toFixed(2), box: U.abs(A.r) });
      if (overlaps.length >= 10) break;
    }
  }
  res.textOverlap = overlaps;

  // ---- 3. images ----
  const imgs = [];
  for (const img of document.images) {
    const r = img.getBoundingClientRect();
    if (r.width < 24 || r.height < 24) continue;
    if (!U.cheapVis(img)) continue;
    const cs = getComputedStyle(img);
    const nw = img.naturalWidth, nh = img.naturalHeight;
    const offscreen = r.right + sx <= 0 || r.left + sx >= vw;
    const o = { ...U.meta(img), src: (img.currentSrc || img.src || '').slice(0, 220), alt: img.getAttribute('alt'), rendered: { w: Math.round(r.width), h: Math.round(r.height) }, natural: { w: nw, h: nh }, objectFit: cs.objectFit, complete: img.complete, inSlider: U.inSlider(img), offscreen, box: offscreen ? null : U.abs(r) };
    o.broken = img.complete && nw === 0 && !!(img.currentSrc || img.src);
    o.notLoaded = !img.complete;
    if (nw > 0 && nh > 0) {
      const rn = nw / nh, rr = r.width / r.height;
      o.ratioNatural = +rn.toFixed(3); o.ratioRendered = +rr.toFixed(3);
      if (cs.objectFit === 'fill' || cs.objectFit === '') o.distortion = +(Math.abs(rn - rr) / rn).toFixed(3);
      if (cs.objectFit === 'cover') o.cropLost = +(1 - Math.min(rn / rr, rr / rn)).toFixed(3);
      let shownW = r.width;
      if (cs.objectFit === 'cover') shownW = Math.max(r.width, r.height * rn);
      else if (cs.objectFit === 'contain' || cs.objectFit === 'scale-down') shownW = Math.min(r.width, r.height * rn);
      o.density = +(nw / shownW).toFixed(2); // natural px per CSS px; needs >= dpr for sharp
    }
    imgs.push(o);
  }
  res.images = { count: imgs.length, broken: imgs.filter(i => i.broken), notLoaded: imgs.filter(i => i.notLoaded).length,
    distorted: imgs.filter(i => (i.distortion || 0) > 0.06),
    upscaled: imgs.filter(i => i.density !== undefined && i.density < 1 && i.rendered.w >= 80),
    soft: imgs.filter(i => i.density !== undefined && i.density >= 1 && i.density < Math.min(window.devicePixelRatio, 2) * 0.75 && i.rendered.w >= 120),
    heavyCrop: imgs.filter(i => (i.cropLost || 0) > 0.3 && i.rendered.w >= 80),
    all: imgs.slice(0, 60).map(i => ({ selector: i.selector, src: i.src, rendered: i.rendered, natural: i.natural, density: i.density, objectFit: i.objectFit, inSlider: i.inSlider })) };

  // ---- 4. fonts & glyph coverage ----
  const fontOf = (s) => { const e = document.querySelector(s); if (!e) return null; const c = getComputedStyle(e); return { family: c.fontFamily, size: c.fontSize, lineHeight: c.lineHeight, weight: c.fontWeight }; };
  res.fonts = {
    computed: { body: fontOf('body'), h1: fontOf('h1'), h2: fontOf('h2'), p: fontOf('p'), navLink: fontOf('nav a, header a'), button: fontOf('button, .elementor-button, .button'), input: fontOf('input:not([type=hidden])'), price: fontOf('.price, .woocommerce-Price-amount') },
    faces: [...document.fonts].map(f => ({ family: f.family.replace(/["']/g, ''), weight: f.weight, style: f.style, status: f.status })).slice(0, 40)
  };
  const fams = new Set();
  for (const k of Object.keys(res.fonts.computed)) { const v = res.fonts.computed[k]; if (v) fams.add(v.family.split(',')[0].trim().replace(/["']/g, '')); }
  const ctx = document.createElement('canvas').getContext('2d');
  const chars = ['پ', 'چ', 'ژ', 'گ', 'ک', 'ی', 'ۀ', '۰', '۱', '۲', '۴', '۵', '۶', '۹', '٬', '«', '»', '؟'];
  res.fonts.glyphs = [...fams].map(fam => {
    const loaded = [...document.fonts].some(f => f.family.replace(/["']/g, '') === fam && f.status === 'loaded');
    const missing = chars.filter(ch => { ctx.font = `40px "${fam}", monospace`; const a = ctx.measureText(ch).width; ctx.font = `40px "${fam}", serif`; const b = ctx.measureText(ch).width; return Math.abs(a - b) > 0.5; });
    return { family: fam, webFontLoaded: loaded, missingGlyphs: missing };
  });

  // ---- 5. Persian text rendering risks ----
  const pz = { ltr: [], alignLeft: [], letterSpacing: [], breakAll: [], splitLetters: [] };
  for (const el of textEls) {
    const t = U.directText(el);
    if (!U.fa.test(t)) continue;
    const cs = getComputedStyle(el);
    const faRatio = (t.match(/[؀-ۿ]/g) || []).length / t.replace(/\s/g, '').length;
    if (cs.direction === 'ltr' && faRatio > 0.5 && pz.ltr.length < 10) pz.ltr.push(Object.assign(U.meta(el), { box: U.abs(el.getBoundingClientRect()) }));
    if (cs.textAlign === 'left' && faRatio > 0.5 && t.length > 25 && pz.alignLeft.length < 10) pz.alignLeft.push(Object.assign(U.meta(el), { box: U.abs(el.getBoundingClientRect()) }));
    const ls = parseFloat(cs.letterSpacing);
    if (!isNaN(ls) && ls > 0.3 && pz.letterSpacing.length < 10) pz.letterSpacing.push(Object.assign(U.meta(el), { letterSpacing: cs.letterSpacing, box: U.abs(el.getBoundingClientRect()) }));
    if (cs.wordBreak === 'break-all' && pz.breakAll.length < 10) pz.breakAll.push(Object.assign(U.meta(el), { box: U.abs(el.getBoundingClientRect()) }));
  }
  for (const el of all) {
    if (pz.splitLetters.length >= 10) break;
    const kids = el.children; if (kids.length < 4) continue;
    let single = 0; for (const k of kids) { const tx = (k.textContent || '').trim(); if (tx.length === 1 && U.fa.test(tx)) single++; }
    if (single >= 4 && single / kids.length > 0.6 && U.cheapVis(el)) pz.splitLetters.push(Object.assign(U.meta(el), { box: U.abs(el.getBoundingClientRect()) }));
  }
  res.persian = pz;
  const bodyText = body.innerText || '';
  const arab = []; const re = /\S*[يك]\S*/g; let m;
  while ((m = re.exec(bodyText)) && arab.length < 8) arab.push(m[0].slice(0, 30));
  res.arabicYeKaf = { count: (bodyText.match(/[يك]/g) || []).length, examples: arab };

  // ---- 6. small text & tap targets (mobile) ----
  if (opt && opt.mobile) {
    const small = [];
    for (const el of textEls) { const fs = parseFloat(getComputedStyle(el).fontSize); if (fs < 12 && U.isVis(el)) { small.push(Object.assign(U.meta(el), { fontSize: fs, box: U.abs(el.getBoundingClientRect()) })); if (small.length >= 12) break; } }
    res.smallText = small;
    const taps = [];
    for (const el of body.querySelectorAll('a[href], button, [role="button"], input:not([type=hidden]), select, summary')) {
      if (taps.length >= 15) break;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || (r.width >= 32 && r.height >= 32)) continue;
      const p = el.parentElement; if (p && /^(P|LI|SPAN|TD)$/.test(p.tagName) && U.directText(p).length > 20) continue; // inline link in prose
      if (!U.isVis(el)) continue;
      taps.push(Object.assign(U.meta(el), { size: Math.round(r.width) + 'x' + Math.round(r.height), box: U.abs(r) }));
    }
    res.smallTapTargets = taps;
  }

  // ---- 7. abnormal vertical gaps inside sections ----
  const gaps = [];
  const sections = [...body.querySelectorAll('.elementor-top-section, .e-con.e-parent, .elementor-section:not(.elementor-inner-section), main > section, main > div, .site-content > *, .wp-block-group, .wp-block-cover')]
    .filter(s => U.cheapVis(s) && !U.fixedAncestor(s));
  const contentSel = 'img, video, iframe, svg, canvas, input, textarea, select, button, table';
  for (const s of sections) {
    if (gaps.length >= 8) break;
    const sr = s.getBoundingClientRect();
    if (sr.height < vh * 0.6) continue;
    const items = [];
    for (const c of s.querySelectorAll(contentSel)) { if (!U.cheapVis(c)) continue; const r = c.getBoundingClientRect(); if (r.width > 8 && r.height > 8) items.push([r.top, r.bottom]); }
    for (const c of s.querySelectorAll('*')) { if (U.directText(c).length >= 2 && U.cheapVis(c)) { const r = c.getBoundingClientRect(); items.push([r.top, r.bottom]); } }
    if (!items.length) { gaps.push(Object.assign(U.meta(s), { gapPx: Math.round(sr.height), where: 'empty-section', box: U.abs(sr) })); continue; }
    items.sort((a, b) => a[0] - b[0]);
    let cursor = sr.top, maxGap = 0, at = null;
    for (const [t, b] of items) { if (t - cursor > maxGap) { maxGap = t - cursor; at = cursor; } cursor = Math.max(cursor, b); }
    if (sr.bottom - cursor > maxGap) { maxGap = sr.bottom - cursor; at = cursor; }
    const limit = Math.max(vh * 0.6, 360);
    if (maxGap > limit) gaps.push(Object.assign(U.meta(s), { gapPx: Math.round(maxGap), where: 'inside', box: { x: Math.round(sr.left + window.scrollX), y: Math.round(at + window.scrollY), w: Math.round(sr.width), h: Math.round(maxGap) } }));
  }
  res.bigGaps = gaps;

  // ---- 8. forms / interactive inventory ----
  res.forms = [...document.forms].filter(f => U.cheapVis(f)).map(f => ({ selector: U.sel(f), isSearch: !!f.querySelector('input[name="s"], input[type="search"]') || f.getAttribute('role') === 'search', fields: f.querySelectorAll('input:not([type=hidden]), textarea, select').length, action: (f.getAttribute('action') || '').slice(0, 120) }));
  res.videos = [...document.querySelectorAll('video, iframe[src*="aparat"], iframe[src*="youtube"], iframe[src*="youtu.be"], iframe[src*="vimeo"], iframe[data-src*="aparat"], .elementor-widget-video, .e-hosted-video')].filter(v => U.cheapVis(v)).slice(0, 6).map(v => { const r = v.getBoundingClientRect(); return Object.assign(U.meta(v), { ratio: +(r.width / r.height).toFixed(3), rect: { w: Math.round(r.width), h: Math.round(r.height) }, box: U.abs(r), poster: v.tagName === 'VIDEO' ? (v.getAttribute('poster') || null) : null, src: (v.getAttribute('src') || v.getAttribute('data-src') || (v.querySelector && v.querySelector('source') ? v.querySelector('source').src : '') || '').slice(0, 200) }); });
  return res;
}

/** Repeated card grids (category/archive pages): alignment and image consistency. */
function measureCards() {
  const U = window.__qaU; const vw = document.documentElement.clientWidth; const sx = window.scrollX;
  const cands = ['ul.products > li.product', '.products > .product', '.elementor-loop-container > .e-loop-item', '.elementor-posts-container > article', '.jet-woo-products__item', '.jet-listing-grid__item', '.product-grid-item', '[class*="product-card"]', '.elementor-widget-wc-archive-products li.product', '.elementor-portfolio-item', '.wp-block-post', '.elementor-grid > *'];
  let best = null;
  for (const s of cands) {
    const els = [...document.querySelectorAll(s)].filter(e => U.cheapVis(e) && !U.fixedAncestor(e));
    if (els.length >= 2 && (!best || els.length > best.els.length)) best = { s, els };
  }
  if (!best) {
    // fallback: parent whose >=3 visible children share a class and each contains an image + link
    let found = null;
    for (const p of document.querySelectorAll('main *, .elementor *')) {
      const kids = [...p.children].filter(k => U.cheapVis(k) && k.querySelector('img') && k.querySelector('a[href]'));
      if (kids.length >= 3 && kids[0].className && kids.every(k => k.className === kids[0].className)) { if (!found || kids.length > found.els.length) found = { s: U.sel(p) + ' > *', els: kids }; }
    }
    best = found;
  }
  if (!best) return null;
  const items = best.els.slice(0, 60).map(e => {
    const r = e.getBoundingClientRect(); const img = e.querySelector('img'); const ir = img ? img.getBoundingClientRect() : null;
    const title = e.querySelector('h2, h3, h4, .woocommerce-loop-product__title, .elementor-post__title, [class*="title"]');
    return { r, box: U.abs(r), img: img ? { w: Math.round(ir.width), h: Math.round(ir.height), nw: img.naturalWidth, nh: img.naturalHeight, fit: getComputedStyle(img).objectFit, density: img.naturalWidth && ir.width ? +(img.naturalWidth / ir.width).toFixed(2) : null, src: (img.currentSrc || img.src || '').slice(0, 160) } : null,
      title: title ? title.innerText.trim().slice(0, 60) : '', titleLines: title ? Math.round(title.getBoundingClientRect().height / (parseFloat(getComputedStyle(title).lineHeight) || 20)) : 0,
      hasColorSlider: !!e.querySelector('.swiper, .slick-slider, [class*="swatch"], [class*="color"]') };
  });
  const rows = [];
  for (const it of items) { let row = rows.find(rw => Math.abs(rw.top - it.r.top) <= 6); if (!row) { row = { top: it.r.top, items: [] }; rows.push(row); } row.items.push(it); }
  const rowReport = rows.map(rw => {
    const hs = rw.items.map(i => i.r.height), ih = rw.items.filter(i => i.img).map(i => i.img.h);
    const xs = rw.items.map(i => i.r).sort((a, b) => a.left - b.left); const gapsX = []; for (let k = 1; k < xs.length; k++) gapsX.push(Math.round(xs[k].left - xs[k - 1].right));
    return { count: rw.items.length, top: Math.round(rw.top + window.scrollY), cardHeightSpread: Math.round(Math.max(...hs) - Math.min(...hs)), imgHeightSpread: ih.length ? Math.round(Math.max(...ih) - Math.min(...ih)) : 0, gapSpread: gapsX.length ? Math.max(...gapsX) - Math.min(...gapsX) : 0, gaps: gapsX, overflowRight: Math.round(Math.max(...rw.items.map(i => i.r.right + sx)) - vw), overflowLeft: Math.round(-Math.min(...rw.items.map(i => i.r.left + sx))) };
  });
  const ratios = items.filter(i => i.img && i.img.nh).map(i => i.img.nw / i.img.nh);
  return { selector: best.s, count: best.els.length, rows: rowReport,
    naturalRatioSpread: ratios.length ? +(Math.max(...ratios) - Math.min(...ratios)).toFixed(3) : 0,
    lowRes: items.filter(i => i.img && i.img.density !== null && i.img.density < 1).map(i => ({ title: i.title, density: i.img.density, src: i.img.src })).slice(0, 10),
    items: items.map(i => ({ title: i.title, box: i.box, img: i.img, titleLines: i.titleLines, hasColorSlider: i.hasColorSlider })) };
}

/** Product page outline for comparison with the Planet reference. */
function productOutline() {
  const U = window.__qaU; const vw = document.documentElement.clientWidth;
  const inChrome = (el) => !!el.closest('header, footer, [data-elementor-type="header"], [data-elementor-type="footer"], .site-header, .site-footer, nav');
  const headings = [...document.querySelectorAll('h1, h2, h3, h4')].filter(h => U.cheapVis(h) && !inChrome(h)).map(h => ({ tag: h.tagName.toLowerCase(), text: h.innerText.trim().replace(/\s+/g, ' ').slice(0, 70), y: Math.round(h.getBoundingClientRect().top + window.scrollY) }));
  let secs = [...document.querySelectorAll('.elementor-location-single .elementor-top-section, .elementor-location-single .e-con.e-parent, [data-elementor-type="product"] > * , [data-elementor-type="single-product"] > *, [data-elementor-type="wp-post"] .e-con.e-parent, [data-elementor-type="wp-post"] .elementor-top-section')].filter(s => U.cheapVis(s));
  if (secs.length < 2) secs = [...document.querySelectorAll('main .e-con.e-parent, main .elementor-top-section, .elementor-top-section, .e-con.e-parent, .product > *, main > section, article > section')].filter(s => U.cheapVis(s) && !inChrome(s));
  const seen = new Set(); secs = secs.filter(s => { for (const o of seen) if (o.contains(s)) return false; seen.add(s); return true; });
  const classify = (s) => {
    const r = s.getBoundingClientRect();
    const imgs = [...s.querySelectorAll('img')].filter(i => U.cheapVis(i) && i.getBoundingClientRect().width > 60);
    const vids = s.querySelectorAll('video, iframe[src*="aparat"], iframe[data-src*="aparat"], iframe[src*="youtube"], .elementor-widget-video, .e-hosted-video').length;
    const txt = (s.innerText || '').trim();
    const heads = [...s.querySelectorAll('h1,h2,h3,h4')].map(h => h.innerText.trim().slice(0, 40));
    const isGallery = !!s.querySelector('.woocommerce-product-gallery, .elementor-widget-image-gallery, .elementor-widget-image-carousel, .swiper, .flex-control-thumbs') || imgs.length >= 4;
    const isSpecs = !!s.querySelector('table, dl, .woocommerce-product-attributes, .shop_attributes') || /مشخصات/.test(heads.join(' '));
    const isFeatures = /ویژگی/.test(heads.join(' '));
    let type = 'text', side = null;
    if (vids) type = 'video';
    else if (isGallery && s.querySelector('h1')) type = 'hero-gallery';
    else if (isGallery) type = 'gallery';
    else if (isSpecs && !isFeatures) type = 'specs';
    else if (isFeatures && !isSpecs) type = 'features';
    else if (isFeatures && isSpecs) type = 'features+specs';
    else if (imgs.length && txt.length > 60) {
      type = 'media-text';
      const ir = imgs[0].getBoundingClientRect();
      const tEl = [...s.querySelectorAll('p, h2, h3, li')].find(t => U.cheapVis(t) && !t.contains(imgs[0]));
      if (tEl) { const tr = tEl.getBoundingClientRect(); if (Math.abs((ir.left + ir.width / 2) - (tr.left + tr.width / 2)) > vw * 0.15) side = (ir.left + ir.width / 2) > (tr.left + tr.width / 2) ? 'img-right' : 'img-left'; else side = ir.top < tr.top ? 'img-top' : 'img-bottom'; }
    } else if (imgs.length) type = 'image';
    return { type, side, y: Math.round(r.top + window.scrollY), h: Math.round(r.height), headings: heads.slice(0, 3), selector: U.sel(s), elementorId: s.getAttribute('data-id') };
  };
  const sections = secs.map(classify).filter(s => s.h > 30);
  const featH = headings.find(h => /ویژگی/.test(h.text)), specH = headings.find(h => /مشخصات/.test(h.text));
  let sameSection = null;
  if (featH && specH) { const sF = sections.find(s => featH.y >= s.y && featH.y < s.y + s.h), sS = sections.find(s => specH.y >= s.y && specH.y < s.y + s.h); sameSection = !!(sF && sS && sF === sS); }
  const mt = sections.filter(s => s.type === 'media-text' && s.side);
  let alternation = null;
  if (mt.length >= 2) { let ok = true; for (let i = 1; i < mt.length; i++) if (mt[i].side === mt[i - 1].side && /left|right/.test(mt[i].side)) ok = false; alternation = { sequence: mt.map(s => s.side), alternates: ok }; }
  return { headings: headings.slice(0, 30), sections, features: !!featH, specs: !!specH, featuresSpecsSameSection: sameSection, alternation, hasVideo: sections.some(s => s.type === 'video'), signature: sections.map(s => s.type + (s.side ? ':' + s.side : '')).join(' | ') };
}

/** Draw numbered red boxes for the annotated screenshot.
 *  The overlay root covers exactly the page's existing scrollable area and clips its children,
 *  so boxes for off-screen elements can never widen the page (which would distort the screenshot). */
function annotate(boxes) {
  const old = document.getElementById('__qa_overlay'); if (old) old.remove();
  const de = document.documentElement, vw = de.clientWidth;
  const rtl = getComputedStyle(de).direction === 'rtl' || getComputedStyle(document.body).direction === 'rtl';
  const sw = de.scrollWidth, sh = de.scrollHeight;
  const rootLeft = rtl ? -(sw - vw) : 0;
  const root = document.createElement('div');
  root.id = '__qa_overlay';
  root.style.cssText = `position:absolute;top:0;left:${rootLeft}px;width:${sw}px;height:${sh}px;overflow:hidden;z-index:2147483647;pointer-events:none;direction:ltr;`;
  let drawn = 0;
  for (const b of boxes) {
    const x = b.x - rootLeft;
    if (x + b.w < 0 || x > sw || b.y > sh) continue; // outside the real page: nothing to point at
    const d = document.createElement('div');
    d.style.cssText = `position:absolute;left:${x}px;top:${b.y}px;width:${Math.max(b.w, 6)}px;height:${Math.max(b.h, 6)}px;border:3px solid #e00;box-shadow:0 0 0 2px #fff;box-sizing:border-box;`;
    const l = document.createElement('div');
    l.textContent = b.label;
    const anchorRight = (b.x + b.w / 2) > vw / 2; // RTL content hugs the right edge: keep the label inside the page
    l.style.cssText = `position:absolute;top:${b.y >= 22 ? -22 : 0}px;${anchorRight ? 'right' : 'left'}:-3px;background:#e00;color:#fff;font:bold 13px/20px Arial,sans-serif;padding:0 6px;white-space:nowrap;`;
    d.appendChild(l); root.appendChild(d); drawn++;
  }
  document.documentElement.appendChild(root); // child of <html>: positioned against the initial containing block
  return drawn;
}
function clearAnnotation() { const o = document.getElementById('__qa_overlay'); if (o) o.remove(); }

module.exports = { INIT_SCRIPT, keyPositions, measureFixed, quickOverflow, measurePage, measureCards, productOutline, annotate, clearAnnotation };
