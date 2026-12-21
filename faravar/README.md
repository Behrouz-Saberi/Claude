# فرآور

نظام ثبت سرمایه، فرآیند و ارزش هلدینگ، بر پایهٔ «درخواست پیشنهاد فنی و اجرای نظام فرآور، ورژن ۸».
هیچ رکوردی پاک یا بازنویسی نمی‌شود: هر تغییر نسخهٔ تازه می‌سازد و ابطال به تأیید نفر دوم نیاز دارد.

- سند طراحی: [`docs/superpowers/specs/2026-12-21-faravar-design.md`](../docs/superpowers/specs/2026-12-21-faravar-design.md)
- backend: FastAPI و PostgreSQL 16 در `backend/`
- frontend: React و Vite در `frontend/`

## راه‌اندازی

به یک سرور لینوکس با Docker Compose نسخهٔ ۲ نیاز دارید.

```bash
cp .env.example .env
```

سه مقدار نخست `.env` را پر کنید؛ هر کدام را جدا بسازید:

```bash
openssl rand -hex 32
```

```bash
docker compose up -d --build --wait
```

نخستین مدیر را بسازید. رمز پرسیده می‌شود و باید دست‌کم ۱۰ نویسه باشد:

```bash
docker compose run --rm migrate faravar create-admin --username admin --full-name "نام و نام خانوادگی"
```

نام هلدینگ به‌طور پیش‌فرض «هلدینگ ایمن‌زی هوشمند» است؛ با `--holding` نام دیگری بدهید.

### HTTPS

سرویس روی `127.0.0.1:8080` گوش می‌دهد. یک reverse proxy با گواهی TLS جلوی آن بگذارید (Nginx، Caddy یا Traefik).
مرورگر کوکی نشست را فقط روی HTTPS می‌فرستد. برای آزمایش بدون HTTPS، `COOKIE_SECURE=false` بگذارید؛ در محیط واقعی این کار را نکنید.

### سروری که به Docker Hub دسترسی ندارد

یا در `.env` آینه‌ها را تنظیم کنید (`IMAGE_PREFIX`، `PIP_INDEX_URL`، `NPM_REGISTRY`)، یا تصویرها را روی دستگاهی که دسترسی دارد بسازید و ببرید:

```bash
docker compose build && docker compose pull db
```

```bash
docker save faravar-api faravar-web postgres:16-alpine | gzip > faravar-images.tar.gz
```

روی سرور:

```bash
gunzip -c faravar-images.tar.gz | docker load
```

```bash
docker compose up -d --no-build --wait
```

سامانه هنگام کار به هیچ سرویس بیرونی وصل نمی‌شود؛ قلم فارسی هم همراه آن است.

## نخستین گام‌ها در سامانه

1. مدیریت ← شرکت‌ها: شرکت‌های تابعه را بسازید.
2. موجودیت‌ها: برای هر کاربر، شناسنامهٔ شخص ثبت کنید.
3. مدیریت ← کاربران: حساب بسازید، به شناسنامه وصل کنید و نقش بدهید.
4. در شناسنامهٔ مدیر هر شرکت، رابطهٔ «اختیار» ثبت کنید. نقش، دسترسی به صفحه‌ها را تعیین می‌کند و تصمیم‌ها بدون سند اختیار پذیرفته نمی‌شوند.
5. ورود از فایل: کالاها، BOM و ایستگاه‌ها را از ERP بیاورید. نخست «بررسی فایل» را بزنید.
6. مدیریت ← قواعد باز RFP: تصمیم هلدینگ دربارهٔ هر قاعده را ثبت کنید.

## پشتیبان و بازیابی

```bash
./backup.sh
```

پایگاه داده و فایل‌های گواه در `backups/<زمان>/` نوشته می‌شوند. این پوشه را روزانه به دستگاه دیگری ببرید؛ محتوای آن محرمانه است. نمونهٔ cron:

```
0 2 * * * /opt/faravar/backup.sh >> /var/log/faravar-backup.log 2>&1
```

بازیابی، همهٔ دادهٔ کنونی را با پشتیبان جایگزین می‌کند:

```bash
./restore.sh backups/20260101-020000
```

درستی زنجیرهٔ ممیزی:

```bash
docker compose run --rm migrate faravar check-audit
```

## توسعه

PostgreSQL 16 باید نصب باشد؛ آزمون‌ها cluster موقت خود را می‌سازند.

```bash
cd backend && python3 -m venv .venv && .venv/bin/pip install -c constraints.txt -e '.[dev]' && .venv/bin/pytest -n4
```

```bash
cd frontend && npm ci && npm test && npm run build && npx playwright test
```

سرور موقت با پایگاه دادهٔ خالی (کاربر `admin`، رمز `faravar-local-only`):

```bash
cd backend && .venv/bin/python -m tests.stack 8000
```

```bash
cd frontend && npm run dev
```

مستند API به‌شکل OpenAPI روی `/api/openapi.json` است و در Postman یا هر ابزار مشابه باز می‌شود. صفحهٔ Swagger فعال نیست، چون از CDN خارجی بارگذاری می‌شود.
