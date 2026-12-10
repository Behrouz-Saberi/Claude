'use strict';
/*
 * URL discovery: sitemaps + header/footer links (rendered in a browser) + crawl of internal links.
 * Read-only GET requests only.
 */
const { request } = require('playwright');

const TRACKING = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid', '_ga'];
const FILE_EXT = /\.(jpe?g|png|gif|webp|avif|svg|ico|pdf|zip|rar|docx?|xlsx?|pptx?|mp4|webm|mp3|css|js|json|xml|txt|woff2?|ttf|eot)$/i;

const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const decodeEntities = (s) => s.replace(/&amp;/g, '&').replace(/&#0?38;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

function templateOf(bodyClass) {
  const c = ' ' + (bodyClass || '') + ' ';
  if (/ error404 /.test(c)) return '404';
  if (/ search-no-results /.test(c)) return 'search-empty';
  if (/ search-results /.test(c) || / search /.test(c)) return 'search';
  if (/ home /.test(c)) return 'home';
  if (/ single-product /.test(c)) return 'product';
  if (/ tax-product_cat /.test(c)) return 'product-category';
  if (/ tax-product_tag /.test(c)) return 'product-tag';
  if (/ post-type-archive-product /.test(c) || / woocommerce-shop /.test(c)) return 'shop';
  if (/ woocommerce-cart /.test(c)) return 'cart';
  if (/ woocommerce-checkout /.test(c)) return 'checkout';
  if (/ woocommerce-account /.test(c)) return 'account';
  if (/ single-post /.test(c)) return 'post';
  if (/ blog /.test(c)) return 'blog';
  if (/ category /.test(c) || / tag /.test(c) || / author /.test(c) || / archive /.test(c) || / date /.test(c)) return 'archive';
  if (/ page /.test(c) || / page-id-\d+ /.test(c) || / page-template/.test(c)) return 'page';
  if (/ single /.test(c) || / attachment /.test(c)) return 'single-other';
  return 'unknown';
}

function skipReason(u) {
  const p = safeDecode(u.pathname).toLowerCase();
  const q = u.search.toLowerCase();
  if (/\/wp-admin|\/wp-login\.php/.test(p)) return 'needs_login (wp-admin/login)';
  if (/\/checkout|تسویه-حساب|\/order-received/.test(p)) return 'transactional (checkout) — not tested by policy';
  if (/add-to-cart=|add_to_wishlist|remove_item|action=|_wpnonce|replytocom=|wc-ajax=|customize_changeset/.test(q)) return 'action_url (would change state) — not opened';
  if (/\/feed\/?$|\/wp-json|xmlrpc\.php|\/comments\/feed|\/trackback\/?$|\/embed\/?$/.test(p)) return 'non_html (feed/api/embed)';
  if (FILE_EXT.test(p)) return 'file (not a page)';
  if (/orderby=|filter_|min_price=|max_price=|rating_filter=|paged=|product_view=|per_page=/.test(q)) return 'listing_variant (sort/filter query) — base listing tested';
  return null;
}

async function discover(CFG, deps) {
  const { newContextFor, log, desktopUA } = deps;
  const base = new URL(CFG.base);
  const basePath = safeDecode(base.pathname);
  const api = await request.newContext({ userAgent: desktopUA, extraHTTPHeaders: { 'Accept-Language': 'fa-IR,fa;q=0.9,en;q=0.5' }, proxy: CFG.proxy ? { server: CFG.proxy } : undefined, timeout: 30000, ignoreHTTPSErrors: false });

  const known = new Map(), skipped = new Map(), external = new Map(), outside = new Map();
  const inScope = (u) => u.origin === base.origin && safeDecode(u.pathname).startsWith(basePath);
  function add(raw, via, referrer) {
    let u; try { u = new URL(raw, referrer || CFG.base); } catch { return null; }
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = ''; for (const t of TRACKING) u.searchParams.delete(t);
    const key = u.toString();
    const note = (map, extra) => { const e = map.get(key); if (e) { if (!e.via.includes(via)) e.via.push(via); } else map.set(key, Object.assign({ url: key, via: [via], referrer: referrer || null }, extra || {})); };
    if (u.hostname.replace(/^www\./, '') !== base.hostname.replace(/^www\./, '')) { note(external); return null; }
    if (!inScope(u)) { note(outside, { reason: 'same domain but outside ' + basePath }); return null; }
    const r = skipReason(u); if (r) { note(skipped, { reason: r }); return null; }
    if (known.has(key)) { const e = known.get(key); if (!e.via.includes(via)) e.via.push(via); return null; }
    known.set(key, { url: key, via: [via], referrer: referrer || null });
    return key;
  }

  // 1. sitemaps
  const sitemaps = [];
  const smQueue = ['sitemap_index.xml', 'wp-sitemap.xml', 'sitemap.xml', 'product-sitemap.xml', 'page-sitemap.xml', 'post-sitemap.xml', 'product_cat-sitemap.xml', 'category-sitemap.xml'].map(p => new URL(p, CFG.base).toString());
  const smSeen = new Set();
  while (smQueue.length && smSeen.size < 40) {
    const sm = smQueue.shift(); if (smSeen.has(sm)) continue; smSeen.add(sm);
    try {
      const r = await api.get(sm, { maxRedirects: 5, failOnStatusCode: false });
      const txt = r.ok() ? await r.text() : '';
      const finalUrl = r.url();
      if (finalUrl !== sm) smSeen.add(finalUrl);
      const isIndex = /<sitemapindex/i.test(txt);
      const locs = [...txt.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)\s*(?:\]\]>)?\s*<\/loc>/gi)].map(m => decodeEntities(m[1]));
      sitemaps.push({ url: sm, status: r.status(), finalUrl, type: isIndex ? 'index' : (locs.length ? 'urlset' : 'none'), count: locs.length });
      if (isIndex) { for (const l of locs) if (!smSeen.has(l)) smQueue.push(l); }
      else { const name = safeDecode(new URL(sm).pathname.split('/').pop()); for (const l of locs) add(l, 'sitemap:' + name, null); }
    } catch (e) { sitemaps.push({ url: sm, error: e.message.slice(0, 160) }); }
  }
  log(`sitemaps: ${sitemaps.filter(s => s.count).length} with URLs, ${known.size} in-scope URLs`);

  // 2. rendered header / footer / home links at desktop and mobile
  const nav = { header: new Set(), footer: new Set(), searchForm: null };
  add(CFG.base, 'start', null);
  for (const w of [1440, 390]) {
    const ctx = await newContextFor(w); const page = await ctx.newPage();
    try {
      await page.goto(CFG.base, { waitUntil: 'load', timeout: 60000 });
      await page.waitForTimeout(2000);
      const links = await page.evaluate(() => {
        const pick = (roots) => roots.flatMap(r => [...r.querySelectorAll('a[href]')].map(a => ({ href: a.href, text: (a.innerText || a.getAttribute('aria-label') || a.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 60) })));
        const hdr = [...document.querySelectorAll('header, [data-elementor-type="header"], .site-header, #masthead, nav, .elementor-nav-menu--dropdown, .jet-mobile-menu')];
        const ftr = [...document.querySelectorAll('footer, [data-elementor-type="footer"], .site-footer, #colophon')];
        const sf = document.querySelector('form[role="search"], form.search-form, form.elementor-search-form, form.woocommerce-product-search') || [...document.querySelectorAll('form')].find(f => f.querySelector('input[name="s"]'));
        return { header: pick(hdr), footer: pick(ftr), all: pick([document.body]), search: sf ? { action: sf.getAttribute('action') || location.href, hidden: [...sf.querySelectorAll('input[type="hidden"]')].map(i => [i.name, i.value]) } : null };
      });
      for (const l of links.header) { add(l.href, 'header', CFG.base); nav.header.add(l.href + ' | ' + l.text); }
      for (const l of links.footer) { add(l.href, 'footer', CFG.base); nav.footer.add(l.href + ' | ' + l.text); }
      for (const l of links.all) add(l.href, 'home-link', CFG.base);
      if (links.search && !nav.searchForm) nav.searchForm = links.search;
    } catch (e) { log(`home render at ${w}px failed: ${e.message.slice(0, 120)}`); }
    await page.close().catch(() => {});
  }

  // 3. crawl
  const info = new Map();
  const queue = [...known.keys()];
  let fetched = 0;
  while (queue.length && fetched < CFG.maxPages) {
    const url = queue.shift();
    if (info.has(url)) continue;
    fetched++;
    try {
      const r = await api.get(url, { maxRedirects: 10, failOnStatusCode: false });
      const h = r.headers(); const ct = h['content-type'] || '';
      const entry = { status: r.status(), finalUrl: r.url(), contentType: ct.split(';')[0], xRobotsTag: h['x-robots-tag'] || null, server: h['server'] || null };
      info.set(url, entry);
      if (entry.finalUrl !== url) { const k = add(entry.finalUrl, 'redirect-target', url); if (k) queue.push(k); }
      if (!/text\/html/.test(ct)) continue;
      const html = await r.text();
      entry.robotsMeta = ((html.match(/<meta[^>]+name=["']robots["'][^>]*>/i) || [])[0] || '').replace(/\s+/g, ' ').slice(0, 160) || null;
      entry.canonical = ((html.match(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i) || [])[1]) || null;
      entry.bodyClass = ((html.match(/<body[^>]*class=["']([^"']*)["']/i) || [])[1]) || '';
      entry.title = ((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim().slice(0, 120);
      entry.template = templateOf(entry.bodyClass);
      entry.wafSuspect = /arvancloud|checking your browser|cf-challenge|just a moment|ddos protection/i.test(html.slice(0, 6000)) && html.length < 20000;
      for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1/gis)) { const k = add(decodeEntities(m[2]), 'link', entry.finalUrl); if (k) queue.push(k); }
    } catch (e) { info.set(url, { status: 'fetch_error', error: e.message.slice(0, 160) }); }
    if (fetched % 20 === 0) log(`crawl: ${fetched} fetched, ${queue.length} queued, ${known.size} known`);
  }

  // 4. special URLs
  const special = {};
  const sf = nav.searchForm;
  const mkSearch = (term) => { let u; try { u = new URL((sf && sf.action) || CFG.base, CFG.base); } catch { u = new URL(CFG.base); } if (!inScope(u)) u = new URL(CFG.base); u.search = ''; u.searchParams.set('s', term); if (sf) for (const [k, v] of sf.hidden) if (k && k !== 's') u.searchParams.set(k, v); return u.toString(); };
  special.search = mkSearch(CFG.searchTerm);
  special.searchEmpty = mkSearch(CFG.noResultTerm);
  special.notFound = new URL('qa-visual-check-404-' + Math.random().toString(36).slice(2, 8) + '/', CFG.base).toString();

  const pages = [];
  for (const [url, k] of known) {
    const i = info.get(url) || { status: 'not_fetched (crawl cap reached)' };
    pages.push(Object.assign({}, k, i, { testable: i.status === 200 && /text\/html/.test(i.contentType || '') && i.finalUrl === url }));
  }
  await api.dispose();
  return { base: CFG.base, at: new Date().toISOString(), sitemaps, pages, skipped: [...skipped.values()], outsideScope: [...outside.values()], external: [...external.values()], navigation: { header: [...nav.header], footer: [...nav.footer], searchForm: nav.searchForm }, special, crawlCapReached: queue.length > 0 };
}

module.exports = { discover, templateOf, safeDecode };
