'use strict';
/*
 * Mock WordPress-like RTL site used only to self-test the runner (node test/selftest.js).
 * It contains deliberate defects so the detectors can be verified.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const head = (title, extraCss = '') => `<!doctype html><html dir="rtl" lang="fa-IR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${title}</title>
<style>
@font-face{font-family:"QaMissingFont";src:url(/new/fonts/missing.woff2) format("woff2");}
body{margin:0;font-family:"QaMissingFont",Tahoma,sans-serif;line-height:1.8}
header{display:flex;justify-content:space-between;align-items:center;padding:10px 16px;background:#123;color:#fff;position:sticky;top:0;z-index:10}
header a{color:#fff}.menu-toggle{display:none;width:44px;height:44px}
nav.main{display:flex;gap:16px}
@media (max-width:1023px){.menu-toggle{display:block}nav.main{display:none;position:fixed;top:64px;right:0;left:0;background:#123;flex-direction:column;padding:16px}nav.main.open{display:flex}}
section{padding:24px 16px}.row{display:flex;gap:16px;align-items:center}.row.rev{flex-direction:row-reverse}
@media (max-width:767px){.row,.row.rev{flex-direction:column}}
footer{background:#222;color:#eee;padding:24px}footer a{color:#9cf;font-size:10px;margin:0 2px}
${extraCss}
</style></head>`;
const header = `<header data-elementor-type="header"><a href="/new/">سارودی</a><button class="menu-toggle" aria-label="منو">☰</button>
<nav class="main"><a href="/new/">خانه</a><a href="/new/product-category/jamaye/">جامایع</a><a href="/new/product/planet/">پلنت</a><a href="/new/product/roma/">روما</a><a href="/new/contact/">تماس</a><a href="https://sarodi.co/product/Planet">نسخهٔ قدیم</a></nav>
<form role="search" action="/new/"><input type="search" name="s" placeholder="جست‌وجو"><input type="hidden" name="post_type" value="product"></form></header>
<script>document.querySelector('.menu-toggle').onclick=()=>document.querySelector('nav.main').classList.toggle('open');</script>`;
const footer = `<footer data-elementor-type="footer"><a href="/new/about/">درباره ما</a><a href="/new/contact/">تماس با ما</a><a href="/new/mag/">مجله</a><a href="/new/wp-login.php">ورود</a><a href="/new/?add-to-cart=12">افزودن</a><a href="https://instagram.com/sarodi.co">اینستاگرام</a></footer></body></html>`;

const pages = {
  '/new/': () => head('خانه — سارودی', '.wide{width:120vw;height:40px;background:#f99}.split span{display:inline-block}') + `<body class="home page-template-default page page-id-2">${header}
<div class="swiper" style="overflow:hidden;height:300px"><div class="swiper-wrapper" style="display:flex"><img src="/new/img/wide.svg" style="width:100vw;height:300px;object-fit:cover" alt=""><img src="/new/img/wide.svg" style="width:100vw;height:300px" alt=""></div></div>
<section class="elementor-top-section" data-id="abc1234"><h1>فلاش‌تانک‌های سارودی</h1><p>متن فارسی با يای عربي و كاف عربي برای تست.</p><div class="wide" data-id="ovf0001"></div>
<div class="split"><span>پ</span><span>ل</span><span>ن</span><span>ت</span><span>ا</span></div>
<img src="/new/img/small.svg" style="width:360px;height:360px" alt="کوچک">
<p style="direction:ltr;text-align:left">این متن فارسی اشتباهاً چپ‌چین و LTR است و باید گزارش شود.</p></section>
<div class="elementor-popup-modal" style="position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;z-index:99"><div style="background:#fff;padding:30px">پیشنهاد ویژهٔ نمایشگاه <button class="dialog-close-button" aria-label="بستن" onclick="this.closest('.elementor-popup-modal').remove()">×</button></div></div>
${footer}`,
  '/new/product/planet/': () => head('پلنت', '.lb{display:none;position:fixed;inset:0;background:#000c;z-index:50}.lb.on{display:block}.lb img{width:90vw;height:auto;margin:5vh auto;display:block}[data-color]{display:inline-block;width:32px;height:32px;border-radius:50%;cursor:pointer}[data-color].selected{outline:3px solid #000}') + `<body class="product-template-default single single-product postid-5 woocommerce">${header}
<div data-elementor-type="product">
<section class="e-con e-parent" data-id="hero001"><h1>فلاش‌تانک پلنت</h1><a href="/new/img/prod.svg" data-elementor-open-lightbox="yes"><img id="main" class="wp-post-image" src="/new/img/prod.svg" style="width:300px;height:300px" alt="پلنت"></a><img src="/new/img/prod.svg" style="width:60px"><img src="/new/img/prod.svg" style="width:60px"><img src="/new/img/prod.svg" style="width:60px"><img src="/new/img/prod.svg" style="width:61px">
<div class="colors"><span data-color="white" title="سفید" style="background:#fff;border:1px solid #ccc" class="selected"></span><span data-color="black" title="مشکی" style="background:#000"></span><span data-color="cream" title="کرم" style="background:#f5e6c8"></span></div></section>
<section class="e-con e-parent" data-id="mt00001"><div class="row"><img src="/new/img/prod2.svg" style="width:300px;height:300px" alt=""><div><h2>نصب آسان</h2><p>متن توضیحی بلند برای بخش تصویر و متن که باید یکی‌درمیان چیده شود و طول کافی داشته باشد.</p></div></div></section>
<section class="e-con e-parent" data-id="mt00002"><div class="row rev"><img src="/new/img/prod2.svg" style="width:300px;height:300px" alt=""><div><h2>مصرف کم آب</h2><p>متن توضیحی بلند برای بخش تصویر و متن که باید یکی‌درمیان چیده شود و طول کافی داشته باشد.</p></div></div></section>
<section class="e-con e-parent" data-id="vid0001"><h2>ویدئوی نصب</h2><video src="/new/none.mp4" poster="/new/img/wide.svg" style="width:100%;max-width:640px;aspect-ratio:16/9" controls></video></section>
<section class="e-con e-parent" data-id="feat001"><h2>ویژگی‌ها</h2><ul><li>دو زمانه</li><li>بی‌صدا</li></ul></section>
<section class="e-con e-parent" data-id="spec001"><h2>مشخصات فنی</h2><table><tr><td>حجم</td><td>۶ لیتر</td></tr></table></section></div>
<div class="lb elementor-lightbox"><button class="dialog-close-button" aria-label="close" style="position:absolute;top:10px;left:10px;width:44px;height:44px">×</button><img src="/new/img/prod.svg"></div>
<script>document.querySelector('[data-elementor-open-lightbox]').onclick=(e)=>{e.preventDefault();document.querySelector('.lb').classList.add('on');document.body.style.overflow='hidden'};
const close=()=>{document.querySelector('.lb').classList.remove('on');document.body.style.overflow=''};document.querySelector('.lb .dialog-close-button').onclick=close;document.addEventListener('keydown',e=>{if(e.key==='Escape')close()});
document.querySelectorAll('[data-color]').forEach(s=>s.onclick=()=>{document.querySelectorAll('[data-color]').forEach(x=>x.classList.remove('selected'));s.classList.add('selected');document.getElementById('main').src='/new/img/prod2.svg?'+s.dataset.color});</script>
${footer}`,
  '/new/product/roma/': () => head('روما', 'h2.cut{height:18px;overflow:hidden;font-size:22px;line-height:30px}') + `<body class="single single-product postid-6 woocommerce">${header}
<div data-elementor-type="product"><section class="e-con e-parent" data-id="hero002"><h1>جادستمال روما</h1><a href="/new/img/prod.svg"><img class="wp-post-image" src="/new/img/prod.svg" style="width:340px;height:200px" alt="روما"></a></section>
<section class="e-con e-parent" data-id="fs00001"><h2 class="cut">ویژگی‌ها و مزایای جادستمال روما</h2><ul><li>استیل</li></ul><h3>مشخصات فنی</h3><table><tr><td>جنس</td><td>استیل</td></tr></table></section></div>
${footer}`,
  '/new/product-category/jamaye/': () => head('جامایع', 'ul.products{display:flex;flex-wrap:wrap;gap:16px;list-style:none;padding:16px}li.product{width:calc(50% - 8px);background:#f4f4f4}li.product img{width:100%}@media(min-width:1024px){li.product{width:calc(25% - 12px)}}') + `<body class="archive tax-product_cat term-jamaye woocommerce">${header}
<h1>جامایع</h1><ul class="products">
<li class="product"><a href="/new/product/planet/"><img src="/new/img/prod.svg" alt=""><h2 class="woocommerce-loop-product__title">جامایع ایما</h2></a></li>
<li class="product"><a href="/new/product/roma/"><img src="/new/img/tall.svg" alt=""><h2 class="woocommerce-loop-product__title">جامایع های‌سینک با عنوان طولانی‌تر از بقیه</h2></a></li>
<li class="product"><a href="/new/product/planet/"><img src="/new/img/prod2.svg" alt=""><h2 class="woocommerce-loop-product__title">جامایع زیما</h2></a></li>
<li class="product"><a href="/new/product/planet/"><img src="/new/img/prod.svg" alt=""><h2 class="woocommerce-loop-product__title">جامایع کاسپین</h2></a></li></ul>
${footer}`,
  '/new/contact/': () => head('تماس', 'input,textarea{font-size:14px;border:1px solid #ccc;outline:none}') + `<body class="page-template-default page page-id-12">${header}
<section class="elementor-top-section" data-id="cnt0001"><h1>تماس با ما</h1><form class="elementor-form" action="/new/wp-admin/admin-ajax.php" method="post"><label for="n">نام</label><input id="n" name="name"><textarea name="msg" placeholder="پیام"></textarea><button type="submit">ارسال</button></form></section>
${footer}`,
  '/new/about/': () => head('درباره ما') + `<body class="page-template-default page page-id-14">${header}<section class="elementor-top-section" data-id="abt0001" style="min-height:2400px"><h1>درباره ما</h1><p>گروه طراحی و تولیدی ایمن‌آب.</p></section>${footer}`,
};
const searchPage = (term) => head('جست‌وجو') + `<body class="search ${term === 'qazxqv' ? 'search-no-results' : 'search-results'}">${header}<h1>نتایج «${term}»</h1>${term === 'qazxqv' ? '<p>چیزی پیدا نشد.</p>' : '<ul class="products"><li class="product"><a href="/new/product/roma/"><img src="/new/img/prod.svg" style="width:150px">روما</a></li><li class="product"><a href="/new/product/planet/"><img src="/new/img/prod.svg" style="width:150px">پلنت</a></li></ul>'}${footer}`;
const notFound = () => head('یافت نشد') + `<body class="error404">${header}<h1>۴۰۴</h1><p>صفحه پیدا نشد.</p>${footer}`;

const sitemapIndex = (host) => `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>http://${host}/new/page-sitemap.xml</loc></sitemap><sitemap><loc>http://${host}/new/product-sitemap.xml</loc></sitemap></sitemapindex>`;
const urlset = (host, paths) => `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map(p => `<url><loc>http://${host}${p}</loc></url>`).join('')}</urlset>`;

function start(port = 8099) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, `http://${req.headers.host}`);
    const host = req.headers.host;
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end('read-only mock'); }
    if (u.pathname === '/new/sitemap_index.xml') { res.writeHead(200, { 'content-type': 'application/xml' }); return res.end(sitemapIndex(host)); }
    if (u.pathname === '/new/page-sitemap.xml') { res.writeHead(200, { 'content-type': 'application/xml' }); return res.end(urlset(host, ['/new/', '/new/contact/', '/new/about/'])); }
    if (u.pathname === '/new/product-sitemap.xml') { res.writeHead(200, { 'content-type': 'application/xml' }); return res.end(urlset(host, ['/new/product/planet/', '/new/product/roma/'])); }
    if (u.pathname.startsWith('/new/img/')) { const f = path.join(__dirname, 'mock', u.pathname); if (fs.existsSync(f)) { res.writeHead(200, { 'content-type': 'image/svg+xml' }); return fs.createReadStream(f).pipe(res); } }
    if (u.pathname === '/new/' && u.searchParams.has('s')) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(searchPage(u.searchParams.get('s'))); }
    if (u.pathname === '/new/product/Planet') { res.writeHead(301, { location: '/new/product/planet/' }); return res.end(); }
    const p = pages[u.pathname];
    if (p) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(p()); }
    res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' }); res.end(notFound());
  });
  return new Promise(r => server.listen(port, '127.0.0.1', () => r(server)));
}
module.exports = { start };
if (require.main === module) start(+(process.argv[2] || 8099)).then(() => console.log('mock on http://127.0.0.1:' + (process.argv[2] || 8099) + '/new/'));
