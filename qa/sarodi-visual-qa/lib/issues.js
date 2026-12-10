'use strict';
/*
 * Turns raw measurements into candidate issues.
 * auto_severity is a first guess (P0 blocks use, P1 serious layout break, P2 minor visual);
 * needs_confirm=true marks heuristics that must be checked on the screenshot before reporting.
 */

const pct = (x) => Math.round(x * 100);

function deriveIssues(rec) {
  const out = [];
  const mobile = rec.width < 1024;
  const tpl = rec.template || 'unknown';
  const push = (check, sev, title, el, extra) => out.push(Object.assign({
    check, auto_severity: sev, title_fa: title,
    selector: el ? el.selector || '' : '', elementor_id: el ? el.elementorId || '' : '', widget: el ? el.widget || '' : '', element_text: el ? el.text || '' : '',
    box: el && el.box ? el.box : null, needs_confirm: false
  }, extra || {}));

  if (rec.status === 'load_error') { push('load_error', 'P0', 'صفحه بارگذاری نشد: ' + (rec.error || '').slice(0, 100)); return out; }
  if (rec.status === 'blocked') return out;
  if (rec.http >= 400 && !(rec.expectStatus && rec.http === rec.expectStatus)) push('http_error', 'P0', `پاسخ HTTP ${rec.http}`);
  if (rec.expectStatus === 404 && rec.http !== 404) push('http_404_expected', 'P1', `صفحهٔ ناموجود کد ${rec.http} برگرداند (انتظار 404)`);
  if (rec.selfReload) push('self_reload', 'P1', `صفحه پس از بار نخست خودبه‌خود دوباره بارگذاری شد (${rec.navigations} ناوبری، navType=${rec.m ? rec.m.navType : '?'})`);

  const m = rec.m; if (!m) return out;
  if (!m.viewportMeta) push('no_viewport_meta', 'P1', 'متای viewport وجود ندارد');
  if ((m.html.dir || '').toLowerCase() !== 'rtl' && m.html.bodyDirection !== 'rtl') push('not_rtl', 'P1', `جهت صفحه RTL نیست (dir=${m.html.dir}, body=${m.html.bodyDirection})`);

  // overflow
  const offs = (m.overflowOffenders || []).filter(o => !o.fullyOutside || o.outLeft > 0);
  if (m.overflowX > 1 && !m.rootClipsX) {
    const o = offs[0];
    push('h_overflow', 'P1', `اسکرول افقی ناخواسته: عرض سند ${m.scrollW}px در viewport ${m.vw}px (${m.overflowX}px اضافه)${m.layoutViewportExpanded ? '؛ در موبایل صفحه کوچک‌نمایی/جابه‌جا می‌شود و عناصر ثابت تمام‌عرض نمی‌مانند' : ''}`, o, { detail: offs.slice(0, 4).map(x => `${x.selector} [${x.elementorId || '-'}] out L${x.outLeft}/R${x.outRight}`).join(' ; ') });
  } else if (offs.length) {
    for (const o of offs.slice(0, 3)) push('content_cut_edge', m.rootClipsX ? 'P2' : 'P1', `عنصر از لبهٔ صفحه بیرون زده/بریده شده (چپ ${o.outLeft}px، راست ${o.outRight}px)`, o, { needs_confirm: true });
  }

  for (const t of (m.textCut || []).filter(t => !t.intentional).slice(0, 6)) {
    const strong = /^(h1|h2|h3|button|a)$/.test(t.tag) || t.cutPx > 8;
    push('text_cut', strong ? 'P1' : 'P2', `برش متن (${t.kind}، ${t.cutPx}px)`, t, { needs_confirm: t.kind !== 'self-horizontal' && t.cutPx <= 4 });
  }
  for (const o of (m.textOverlap || []).slice(0, 5)) push('text_overlap', 'P1', `هم‌پوشانی دو متن (${pct(o.ratio)}%): «${o.a.text.slice(0, 25)}» و «${o.b.text.slice(0, 25)}»`, Object.assign({}, o.a, { box: o.box }), { detail: o.b.selector });

  // images
  const I = m.images || {};
  const important = (i) => /product|gallery|wp-post-image|attachment-woocommerce|elementor-widget-image/.test(i.selector) || i.rendered.w >= 300;
  const where = (i) => i.offscreen ? ' (اسلاید/تصویر بیرون از قاب فعلی)' : '';
  for (const i of (I.broken || []).slice(0, 5)) push('img_broken', 'P1', 'تصویر بارگذاری نشد', i, { detail: i.src });
  for (const i of (I.distorted || []).slice(0, 5)) push('img_distorted', important(i) ? 'P1' : 'P2', `تصویر کش آمده/فشرده؛ اختلاف نسبت ابعاد ${pct(i.distortion)}%${where(i)}`, i, { detail: `natural ${i.natural.w}x${i.natural.h} → rendered ${i.rendered.w}x${i.rendered.h}; ${i.src}` });
  for (const i of (I.upscaled || []).slice(0, 6)) push('img_upscaled', important(i) ? 'P1' : 'P2', `تصویر کم‌وضوح: بزرگ‌تر از اندازهٔ واقعی نمایش داده می‌شود (چگالی ${i.density})${where(i)}`, i, { detail: `natural ${i.natural.w}x${i.natural.h} → rendered ${i.rendered.w}x${i.rendered.h} @${m.dpr}x; ${i.src}` });
  if (['product', 'product-category', 'home', 'shop'].includes(tpl)) for (const i of (I.soft || []).filter(important).slice(0, 4)) push('img_soft', 'P2', `وضوح تصویر برای نمایشگر ${m.dpr}x کافی نیست (چگالی ${i.density})`, i, { detail: i.src, needs_confirm: true });
  for (const i of (I.heavyCrop || []).slice(0, 4)) push('img_crop', 'P2', `بخش زیادی از تصویر با object-fit:cover بریده شده (${pct(i.cropLost)}%)${where(i)}`, i, { detail: i.src, needs_confirm: true });

  // fixed / sticky
  for (const f of [rec.fixedTop, rec.fixedMid].filter(Boolean)) {
    if (mobile && f.totalCoverage > 0.2) push('fixed_coverage', f.totalCoverage > 0.3 ? 'P1' : 'P2', `عناصر ثابت/چسبان ${pct(f.totalCoverage)}% از صفحهٔ موبایل را می‌پوشانند (scrollY=${f.scrollY})`, f.items[0] ? Object.assign({}, f.items[0], { box: null }) : null, { detail: f.items.map(x => `${x.selector} ${x.position} ${x.rect.h}px`).join(' ; ') });
    for (const o of (f.overlaps || []).slice(0, 2)) push('fixed_overlap', 'P2', 'دو عنصر ثابت روی هم افتاده‌اند', { selector: o.a }, { detail: `${o.a} ⨯ ${o.b} (${o.area}px²)`, needs_confirm: true });
  }

  // layout shift
  const cls = rec.clsBeforeScroll ? rec.clsBeforeScroll.cls : null;
  if (cls !== null && cls > 0.1) {
    const src = rec.clsBeforeScroll.shifts.flatMap(s => s.sources).sort((a, b) => Math.abs((b.toY || 0) - (b.fromY || 0)) - Math.abs((a.toY || 0) - (a.fromY || 0)))[0];
    push('cls', cls > 0.25 ? 'P1' : 'P2', `تغییر چیدمان پس از بارگذاری؛ CLS آزمایشگاهی ≈ ${cls.toFixed(3)}`, src || null, { detail: rec.clsBeforeScroll.shifts.slice(0, 4).map(s => `${s.value}@${s.t}ms: ` + s.sources.map(x => `${x.selector} y${x.fromY}→${x.toY} h${x.fromH}→${x.toH}`).join(', ')).join(' ; ') });
  }
  if (rec.firstPositions && rec.settledPositions) {
    for (const k of ['header', 'h1', 'slider', 'firstImg']) {
      const a = rec.firstPositions[k], b = rec.settledPositions[k];
      if (a && b && (Math.abs(a.y - b.y) > 80 || Math.abs(a.h - b.h) > 120)) push('landmark_shift', 'P2', `جابه‌جایی ${k} بین بار اول و حالت نهایی: y ${a.y}→${b.y}، ارتفاع ${a.h}→${b.h}`, { selector: b.selector }, { needs_confirm: true });
    }
  }

  // fonts
  for (const g of (m.fonts && m.fonts.glyphs) || []) {
    const generic = /^(serif|sans-serif|monospace|system-ui|-apple-system|tahoma|arial|segoe ui|times new roman|inherit)$/i.test(g.family);
    if (!generic && !g.webFontLoaded && (m.fonts.faces || []).some(f => f.family === g.family)) push('font_not_loaded', 'P1', `فونت وب «${g.family}» تعریف شده اما بارگذاری نشد`);
    if (!generic && g.webFontLoaded && g.missingGlyphs.length) {
      const core = g.missingGlyphs.filter(c => 'پچژگکیۀ'.includes(c));
      push('glyph_missing', core.length ? 'P1' : 'P2', `نویسه‌های «${g.missingGlyphs.join(' ')}» در فونت «${g.family}» نیست و با فونت جایگزین نمایش داده می‌شود`);
    }
  }
  const P = m.persian || {};
  for (const e of (P.splitLetters || []).slice(0, 3)) push('fa_split_letters', 'P1', 'حروف فارسی در spanهای جدا قرار گرفته‌اند؛ اتصال حروف می‌شکند', e);
  for (const e of (P.letterSpacing || []).slice(0, 3)) push('fa_letter_spacing', 'P1', `letter-spacing=${e.letterSpacing} روی متن فارسی؛ حروف از هم جدا دیده می‌شوند`, e, { needs_confirm: true });
  for (const e of (P.ltr || []).slice(0, 3)) push('fa_ltr', 'P2', 'متن فارسی در جهت LTR رندر می‌شود (ترتیب علائم/اعداد به‌هم می‌ریزد)', e);
  for (const e of (P.alignLeft || []).slice(0, 3)) push('fa_align_left', 'P2', 'متن فارسی چپ‌چین است', e);
  for (const e of (P.breakAll || []).slice(0, 2)) push('fa_break_all', 'P2', 'word-break:break-all روی متن فارسی؛ کلمه وسط می‌شکند', e, { needs_confirm: true });
  if (m.arabicYeKaf && m.arabicYeKaf.count > 0) push('arabic_ye_kaf', 'P2', `ی/ک عربی در متن صفحه (${m.arabicYeKaf.count} نویسه)`, null, { detail: m.arabicYeKaf.examples.join(' | ') });

  if (mobile) {
    if ((m.smallText || []).length >= 3) push('small_text', 'P2', `${m.smallText.length}+ متن ریزتر از ۱۲px در موبایل`, m.smallText[0], { detail: m.smallText.slice(0, 5).map(s => `${s.selector} ${s.fontSize}px «${s.text.slice(0, 20)}»`).join(' ; ') });
    if ((m.smallTapTargets || []).length >= 3) push('small_tap', 'P2', `${m.smallTapTargets.length}+ لینک/دکمه کوچک‌تر از ۳۲×۳۲ در موبایل`, m.smallTapTargets[0], { detail: m.smallTapTargets.slice(0, 6).map(s => `${s.selector} ${s.size}`).join(' ; '), needs_confirm: true });
  }
  for (const g of (m.bigGaps || []).slice(0, 3)) push('big_gap', 'P2', `فضای خالی غیرعادی ${g.gapPx}px (${g.where})`, g, { needs_confirm: true });

  // interactions
  const X = rec.interactions || {};
  if (X.menu && X.menu.tested) {
    if (X.menu.toggle && X.menu.opened === false) push('menu_no_open', 'P0', 'منوی موبایل با لمس دکمه باز نمی‌شود', { selector: X.menu.toggle }, { shot_before: X.menu.before, shot_after: X.menu.open });
    if (X.menu.opened && X.menu.closed === false) push('menu_no_close', 'P1', 'منوی موبایل بسته نمی‌شود', { selector: X.menu.toggle }, { shot_before: X.menu.open, shot_after: X.menu.after, detail: X.menu.closeMethod });
    if (X.menu.stateOpen && X.menu.stateOpen.overflowX > Math.max(1, X.menu.stateBefore ? X.menu.stateBefore.overflowX : 0)) push('menu_overflow', 'P1', `با باز شدن منو اسکرول افقی ${X.menu.stateOpen.overflowX}px ایجاد می‌شود`, { selector: X.menu.toggle }, { shot_after: X.menu.open });
    if (X.menu.stateAfter && X.menu.closed && /hidden/.test(X.menu.stateAfter.bodyOverflow + X.menu.stateAfter.htmlOverflow)) push('menu_scroll_lock', 'P1', 'پس از بستن منو، اسکرول صفحه قفل می‌ماند (overflow:hidden)', { selector: 'body' }, { shot_after: X.menu.after });
  }
  if (X.gallery && X.gallery.tested) {
    if (X.gallery.navigatedTo) push('gallery_navigates', 'P1', 'لمس تصویر محصول به‌جای باز کردن گالری، فایل تصویر را باز می‌کند', { selector: X.gallery.trigger }, { detail: X.gallery.navigatedTo, shot_before: X.gallery.before });
    else if (X.gallery.opened === false) push('gallery_no_open', 'P1', 'گالری/لایت‌باکس محصول باز نمی‌شود', { selector: X.gallery.trigger }, { shot_before: X.gallery.before, shot_after: X.gallery.open, needs_confirm: true });
    if (X.gallery.opened && X.gallery.closed === false) push('gallery_no_close', 'P1', 'گالری محصول با Escape/دکمهٔ بستن بسته نمی‌شود', { selector: X.gallery.lightbox }, { shot_before: X.gallery.open, shot_after: X.gallery.after });
    if (X.gallery.lightboxImage && X.gallery.lightboxImage.fitsViewport === false) push('gallery_overflow', 'P2', 'تصویر داخل گالری از قاب صفحه بیرون می‌زند', { selector: X.gallery.lightbox }, { shot_after: X.gallery.open });
    if (X.gallery.lightboxImage && X.gallery.lightboxImage.density !== null && X.gallery.lightboxImage.density < 1) push('gallery_lowres', 'P1', `تصویر بزرگ‌شده در گالری کم‌وضوح است (${X.gallery.lightboxImage.natural} در ${X.gallery.lightboxImage.rendered})`, { selector: X.gallery.lightbox }, { shot_after: X.gallery.open });
    if (X.gallery.closed && X.gallery.scrollWorksAfterClose === false) push('gallery_scroll_lock', 'P1', 'پس از بستن گالری، صفحه اسکرول نمی‌شود', { selector: 'body' }, { shot_after: X.gallery.after });
  }
  if (X.swatches && X.swatches.tested && !X.swatches.error && !X.swatches.navigatedTo) {
    if (!X.swatches.imageChanged && !X.swatches.selectedAfter) push('swatch_no_feedback', 'P2', 'انتخاب رنگ نه تصویر را عوض می‌کند و نه وضعیت انتخاب‌شده را نشان می‌دهد', { selector: X.swatches.selector }, { shot_before: X.swatches.before, shot_after: X.swatches.after, needs_confirm: true });
  }
  if (X.video && X.video.tested && !X.video.error) {
    if (X.video.ratio && Math.abs(X.video.ratio - 16 / 9) > 0.12 && Math.abs(X.video.ratio - 9 / 16) > 0.08) push('video_ratio', 'P2', `نسبت قاب ویدئو ${X.video.ratio} است (۱۶:۹ = 1.778)`, { selector: X.video.selector }, { shot_before: X.video.before, needs_confirm: true });
    if (X.video.cover && !X.video.cover.overlayImage && !X.video.cover.poster && /video/.test(X.video.selector)) push('video_no_cover', 'P2', 'ویدئوی نصب کاور (poster) ندارد', { selector: X.video.selector }, { shot_before: X.video.before, needs_confirm: true });
    if (X.video.playback && X.video.playback.error) push('video_error', 'P1', `خطای پخش ویدئو (code ${X.video.playback.error})`, { selector: X.video.selector }, { shot_after: X.video.after });
  }
  if (X.forms && X.forms.tested) for (const f of X.forms.forms || []) {
    if (!f.visibleFocus) push('form_no_focus', 'P2', 'فیلد فرم هنگام Focus تغییر ظاهری ندارد', { selector: 'form:nth-of-type(' + (f.index + 1) + ')' }, { shot_before: f.shots[0], shot_after: f.shots[1], needs_confirm: true });
    if (mobile && f.fields.some(x => parseFloat(x.fontSize) < 16)) push('form_zoom', 'P2', 'فونت فیلد فرم زیر ۱۶px است؛ iOS هنگام لمس صفحه را زوم می‌کند', { selector: 'form' }, { shot_after: f.shots[1] });
  }
  if (X.popup && X.popup.found && mobile && X.popup.closeSize && X.popup.closeSize.split('x').some(v => +v < 32)) push('popup_small_close', 'P2', `دکمهٔ بستن پاپ‌آپ در موبایل کوچک است (${X.popup.closeSize}px)`, { selector: X.popup.closeButton }, { shot_before: X.popup.shot });
  if (X.swatches && X.swatches.navigatedTo) push('swatch_navigates', 'P2', 'انتخاب رنگ به صفحهٔ دیگری می‌رود (رنگ‌ها لینک صفحهٔ جدا هستند)', { selector: X.swatches.selector }, { detail: X.swatches.navigatedTo, shot_before: X.swatches.before, shot_after: X.swatches.after, needs_confirm: true });
  if (X.popup && X.popup.found && X.popup.closed === false) push('popup_no_close', 'P1', 'پاپ‌آپ روی محتوا می‌ماند و بسته نمی‌شود', { selector: X.popup.selector }, { shot_before: X.popup.shot, shot_after: X.popup.after });
  if (X.slider && X.slider.tested && X.slider.heightStable === false) push('slider_height', 'P2', `ارتفاع اسلایدر هنگام چرخش تغییر می‌کند (${X.slider.heights.join('→')}px)`, { selector: X.slider.selector }, { shot_before: X.slider.t0, shot_after: X.slider.t1 });

  const C = rec.cards;
  if (C) for (const row of C.rows) {
    if (row.count < 2) continue;
    if (row.overflowRight > 1 || row.overflowLeft > 1) push('cards_overflow', 'P1', `ردیف کارت‌ها از صفحه بیرون زده (چپ ${row.overflowLeft}px، راست ${row.overflowRight}px)`, { selector: C.selector, box: { x: 0, y: row.top, w: rec.width, h: 40 } });
    if (row.cardHeightSpread > 8) push('cards_height', 'P2', `کارت‌های یک ردیف هم‌ارتفاع نیستند (اختلاف ${row.cardHeightSpread}px)`, { selector: C.selector, box: { x: 0, y: row.top, w: rec.width, h: 40 } }, { needs_confirm: true });
    if (row.imgHeightSpread > 4) push('cards_img_height', 'P2', `ارتفاع تصویر کارت‌های یک ردیف یکسان نیست (اختلاف ${row.imgHeightSpread}px)`, { selector: C.selector, box: { x: 0, y: row.top, w: rec.width, h: 40 } });
    if (row.gapSpread > 4) push('cards_gap', 'P2', `فاصلهٔ افقی کارت‌ها نامنظم است (${row.gaps.join(', ')}px)`, { selector: C.selector, box: { x: 0, y: row.top, w: rec.width, h: 40 } });
  }
  if (C && C.lowRes.length) push('cards_lowres', 'P2', `${C.lowRes.length} تصویر کارت با وضوح کمتر از اندازهٔ نمایش`, { selector: C.selector }, { detail: C.lowRes.map(x => `${x.title}: ${x.density}`).join(' ; ') });

  const PO = rec.outline;
  if (PO && PO.featuresSpecsSameSection) push('features_specs_merged', 'P2', '«ویژگی‌ها» و «مشخصات فنی» در یک بخش قرار گرفته‌اند', null, { needs_confirm: true });
  if (PO && PO.alternation && !PO.alternation.alternates && !mobile) push('alternation_broken', 'P2', `چینش یکی‌درمیان تصویر و متن رعایت نشده (${PO.alternation.sequence.join(' → ')})`, null, { needs_confirm: true });

  return out;
}

function groupIssues(all) {
  const groups = new Map();
  for (const i of all) {
    const target = i.elementor_id || (i.selector || '').replace(/:nth-of-type\(\d+\)/g, '').replace(/\.(postid|page-id|elementor-\d+)-?\d*/g, '');
    const key = [i.check, target, i.width].join('|');
    if (!groups.has(key)) groups.set(key, { key, check: i.check, width: i.width, auto_severity: i.auto_severity, title_fa: i.title_fa, selector: i.selector, elementor_id: i.elementor_id, widget: i.widget, needs_confirm: i.needs_confirm, items: [] });
    const g = groups.get(key);
    g.items.push(i);
    if (i.auto_severity < g.auto_severity) g.auto_severity = i.auto_severity;
  }
  return [...groups.values()].map(g => Object.assign(g, { pages: [...new Set(g.items.map(i => i.url))], templates: [...new Set(g.items.map(i => i.template))], shared: new Set(g.items.map(i => i.url)).size > 1 }))
    .sort((a, b) => a.auto_severity.localeCompare(b.auto_severity) || b.pages.length - a.pages.length);
}

module.exports = { deriveIssues, groupIssues };
