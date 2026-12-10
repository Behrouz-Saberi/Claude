'use strict';
const fs = require('fs');
const path = require('path');
const { safeDecode } = require('./discover');

const esc = (v) => { if (v === null || v === undefined) return ''; const s = typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function writeCsv(file, rows, cols) {
  const lines = [cols.join(',')];
  for (const r of rows) lines.push(cols.map(c => esc(r[c])).join(','));
  fs.writeFileSync(file, '﻿' + lines.join('\r\n') + '\r\n'); // BOM so Excel shows Persian correctly
}

function writeReports(OUT, ctx) {
  const { disc, results, issues, groups, sweeps, qr, widthsAll, startedAt, budgetHit, remaining, skippedSteps } = ctx;
  const byUrl = new Map();
  for (const r of results) { if (!byUrl.has(r.url)) byUrl.set(r.url, []); byUrl.get(r.url).push(r); }
  const issueCount = (url, w) => issues.filter(i => i.url === url && i.width === w);
  const cell = (url, w) => {
    const r = (byUrl.get(url) || []).find(x => x.width === w);
    if (!r) return 'not_tested';
    if (r.status === 'load_error') return 'load_error';
    if (r.status === 'blocked') return 'blocked (WAF/challenge)';
    const is = issueCount(url, w);
    if (!is.length) return 'no_auto_issue';
    const c = (s) => is.filter(i => i.auto_severity === s).length;
    return `issues:${is.length} (P0:${c('P0')} P1:${c('P1')} P2:${c('P2')})`;
  };

  // coverage
  const cov = [];
  const testedUrls = new Set(results.map(r => r.url));
  const pageRows = disc.pages.concat((disc.extraJobs || []).map(j => ({ url: j.url, via: [j.kind], status: '-', testable: true })));
  for (const p of pageRows) {
    const r0 = (byUrl.get(p.url) || [])[0] || {};
    const row = { url: safeDecode(p.url), template: r0.template || p.template || '', discovered_via: (p.via || []).join(' + '), referrer: p.referrer ? safeDecode(p.referrer) : '',
      http_status: r0.http || p.status, final_url: p.finalUrl && p.finalUrl !== p.url ? safeDecode(p.finalUrl) : '', robots_meta: (r0.m && r0.m.robotsMeta.join(' ; ')) || p.robotsMeta || '', x_robots_tag: p.xRobotsTag || '', title: (r0.m && r0.m.title) || p.title || '' };
    if (!p.testable) row.coverage_note = p.finalUrl && p.finalUrl !== p.url ? 'redirect — tested via target' : `not testable (status ${p.status})`;
    else if (!testedUrls.has(p.url)) row.coverage_note = budgetHit ? 'NOT TESTED — run budget reached' : 'NOT TESTED';
    for (const w of widthsAll) row['w' + w] = p.testable ? cell(p.url, w) : 'n/a';
    row.issues_total = issues.filter(i => i.url === p.url).length;
    cov.push(row);
  }
  writeCsv(path.join(OUT, 'coverage.csv'), cov, ['url', 'template', 'discovered_via', 'referrer', 'http_status', 'final_url', 'robots_meta', 'x_robots_tag', 'title', ...widthsAll.map(w => 'w' + w), 'issues_total', 'coverage_note']);

  writeCsv(path.join(OUT, 'skipped.csv'), [
    ...disc.skipped.map(s => ({ url: safeDecode(s.url), category: 'skipped', reason: s.reason, via: s.via.join(' + '), referrer: s.referrer ? safeDecode(s.referrer) : '' })),
    ...disc.outsideScope.map(s => ({ url: safeDecode(s.url), category: 'outside /new/', reason: s.reason, via: s.via.join(' + '), referrer: s.referrer ? safeDecode(s.referrer) : '' })),
    ...(remaining || []).map(j => ({ url: safeDecode(j.url), category: 'not_tested_budget', reason: `width ${j.width} not run (budget)`, via: '', referrer: '' }))
  ], ['url', 'category', 'reason', 'via', 'referrer']);
  writeCsv(path.join(OUT, 'external_links.csv'), disc.external.map(s => ({ url: safeDecode(s.url), via: s.via.join(' + '), referrer: s.referrer ? safeDecode(s.referrer) : '' })), ['url', 'via', 'referrer']);

  writeCsv(path.join(OUT, 'issues.csv'), issues.map(i => Object.assign({}, i, { url: safeDecode(i.url), box: i.box ? `${i.box.x},${i.box.y},${i.box.w}x${i.box.h}` : '' })),
    ['issue_id', 'group_id', 'url', 'template', 'width', 'check', 'auto_severity', 'needs_confirm', 'title_fa', 'selector', 'elementor_id', 'widget', 'element_text', 'detail', 'box', 'shot_annotated', 'shot_clip', 'shot_before', 'shot_after', 'shot_full']);
  writeCsv(path.join(OUT, 'issues_grouped.csv'), groups.map(g => ({ group_id: g.group_id, check: g.check, width: g.width, auto_severity: g.auto_severity, needs_confirm: g.needs_confirm, title_fa: g.title_fa, selector: g.selector, elementor_id: g.elementor_id, widget: g.widget, shared_template_issue: g.shared, pages_count: g.pages.length, templates: g.templates.join(' '), pages: g.pages.map(safeDecode).join(' \n'), example_shot: (g.items.find(i => i.shot_clip || i.shot_annotated || i.shot_after) || {}).shot_clip || (g.items.find(i => i.shot_annotated) || {}).shot_annotated || (g.items.find(i => i.shot_after) || {}).shot_after || '' })),
    ['group_id', 'check', 'width', 'auto_severity', 'needs_confirm', 'title_fa', 'selector', 'elementor_id', 'widget', 'shared_template_issue', 'pages_count', 'templates', 'pages', 'example_shot']);

  // product structure vs reference
  const prods = results.filter(r => r.outline);
  const ref = prods.find(r => r.isReference && r.width === 1440) || prods.find(r => r.isReference);
  writeCsv(path.join(OUT, 'product_structure.csv'), prods.map(r => ({ url: safeDecode(r.url), width: r.width, is_reference: !!r.isReference, signature: r.outline.signature, same_as_reference: ref ? (r.outline.signature === ((prods.find(x => x.isReference && x.width === r.width) || ref).outline.signature)) : '', features: r.outline.features, specs: r.outline.specs, features_specs_same_section: r.outline.featuresSpecsSameSection, alternation: r.outline.alternation ? r.outline.alternation.sequence.join('>') + (r.outline.alternation.alternates ? ' (ok)' : ' (BROKEN)') : '', has_video: r.outline.hasVideo, headings: r.outline.headings.map(h => h.tag + ':' + h.text).join(' | ') })),
    ['url', 'width', 'is_reference', 'same_as_reference', 'signature', 'features', 'specs', 'features_specs_same_section', 'alternation', 'has_video', 'headings']);

  writeCsv(path.join(OUT, 'breakpoint_sweep.csv'), sweeps.flatMap(s => s.points.map(p => ({ url: safeDecode(s.url), template: s.template, width: p.width, overflow_px: p.overflowX, offender: p.top ? `${p.top.selector} [${p.top.elementorId || '-'}] out ${p.top.out}px` : '', reloaded: p.reloaded || false, error: p.error || '' }))), ['url', 'template', 'width', 'overflow_px', 'offender', 'reloaded', 'error']);
  if (qr && qr.length) writeCsv(path.join(OUT, 'qr_check.csv'), qr, ['row', 'scope', 'source_url', 'http_status', 'redirect_chain', 'final_url', 'title', 'robots_meta', 'screenshot', 'error']);

  // summary
  const sev = (s) => issues.filter(i => i.auto_severity === s).length;
  const testable = disc.pages.filter(p => p.testable).length;
  const md = [];
  md.push(`# Sarodi visual QA — raw run summary`, '', `- base: ${disc.base}`, `- started: ${startedAt}  finished: ${new Date().toISOString()}`, `- browser: ${ctx.browserInfo}`, `- emulation: Chromium device emulation (mobile widths use an Android Chrome UA, touch, DPR 2; desktop DPR 1). NOT a real-device test.`,
    `- discovered in-scope URLs: ${disc.pages.length} (testable 200/HTML: ${testable}); skipped: ${disc.skipped.length}; same-domain outside /new/: ${disc.outsideScope.length}; external: ${disc.external.length}`,
    `- page-views run: ${results.length}; budget reached: ${budgetHit ? 'YES — see skipped.csv (not_tested_budget)' : 'no'}${(skippedSteps || []).length ? '; steps skipped for budget: ' + skippedSteps.join(' ; ') : ''}`,
    `- candidate issues: ${issues.length} (P0 ${sev('P0')}, P1 ${sev('P1')}, P2 ${sev('P2')}); groups: ${groups.length}; shared across pages: ${groups.filter(g => g.shared).length}`,
    `- sitemaps: ` + disc.sitemaps.map(s => `${safeDecode(s.url)} → ${s.status || s.error}${s.count ? ' (' + s.count + ')' : ''}`).join(' ; '), '',
    `Candidate issues are automatic; items with needs_confirm=true must be confirmed on the screenshots before reporting.`, '');
  md.push('## Top groups', '');
  for (const g of groups.slice(0, 40)) md.push(`- ${g.group_id} [${g.auto_severity}${g.needs_confirm ? ', confirm' : ''}] w${g.width} ${g.check}: ${g.title_fa} — ${g.pages.length} page(s) — ${g.elementor_id || g.selector}`);
  fs.writeFileSync(path.join(OUT, 'summary.md'), md.join('\n') + '\n');
}

module.exports = { writeCsv, writeReports };
