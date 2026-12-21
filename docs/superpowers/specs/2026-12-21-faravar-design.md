# طراحی سامانهٔ فرآور — MVP فاز نخست

- **تاریخ:** ۳۰ آذر ۱۴۰۵ (2026-12-21)
- **مبنا:** «درخواست پیشنهاد فنی و اجرای نظام فرآور — ورژن ۸» (RFP-V8، ۱۰ صفحه)
- **کارفرما:** هلدینگ ایمنزی هوشمند؛ بهره‌بردار اول: ایمن‌آب اسپادانا
- **روش انتخاب‌شده:** FastAPI + PostgreSQL 16 + React (Vite، RTL)
- **محل کد:** پوشهٔ `faravar/` در همین ریپو

---

## ۱. هدف و چرایی

هلدینگ ایمنزی یک «منبع حقیقت واحد» می‌خواهد که در آن:

- هر سرمایه (از ۱۱ طبقهٔ کلان) و هر فرآیند یک **شناسهٔ پایدار UUIDv4** بگیرد که با تغییر شرکت، نقش، مالکیت یا وضعیت عوض نشود.
- تاریخچه **هرگز پاک نشود**؛ اصلاح فقط با «ابطال مستند» (VOD) انجام شود.
- هر رخداد دو زمان داشته باشد: زمان اعتبار در جهان واقعی (`valid_time`) و زمان آگاهی سامانه (`transaction_time`)، تا بتوان پرسید «در تاریخ X، با دانسته‌های تاریخ Y، وضعیت چه بود؟».
- مسیر ارزش از **آورده تا پایاب** (۸ گام) قابل رهگیری باشد و ارزش خالص (NVA) بدون دوباره‌شماری سنجیده شود.
- تمرکز هلدینگ در **لایهٔ آرایش** اعمال و پایش شود (AX-24).

این نسخه برای **کار واقعی تیم ایمن‌آب روی دادهٔ واقعی** است (پاسخ کارفرما)، نه نمونهٔ نمایشی. پس سخت‌گیری روی قیود داده، امنیت و استقرار on-prem در اولویت است.

---

## ۲. اهداف، غیرهدف‌ها، ضدهدف‌ها

### اهداف MVP

1. پیاده‌سازی ۲۴ جدول مرجع فصل ۸ در PostgreSQL، با اعمال ۲۵ اصل AX تا حد ممکن **در خود پایگاه داده** (trigger، constraint، RLS) و بقیه در لایهٔ سرویس.
2. REST API کامل با OpenAPI برای همهٔ عملیات ثبت، پرس‌وجو، سفر در زمان و گزارش.
3. رابط وب فارسی RTL برای ثبت و مرور موجودیت‌ها، تاکسونومی، فرآیندها و اجراها، گردش کار ۸ گام، آرایش، ارزش و پاداش، مداخلات، ابزارهای تحلیل و گراف فرگشت.
4. چندشرکتی واقعی: جداسازی دادهٔ شرکت‌ها با Row-Level Security، دید کامل برای کاربران هلدینگ.
5. آزمون خودکار برای هر سناریوی AC که RFP رفتارش را مشخص کرده است، و آزمون جداگانه برای هر اصل AX.
6. استقرار on-prem با Docker Compose، بدون وابستگی به سرویس خارجی در زمان اجرا.

### غیرهدف‌ها (در این فاز ساخته نمی‌شود)

- ERP، حسابداری، حقوق و دستمزد (RFP بند ۱-۲ صریحاً می‌گوید «نه ساخت ERP کامل»).
- اتصال زنده به یک ERP/MES/OPC مشخص؛ فقط **رابط adapter** و ورود فایل CSV/JSON ساخته می‌شود، چون ERP مقصد در RFP نامشخص است.
- GraphQL؛ RFP «REST/GraphQL» گفته است و REST در این فاز کافی است. GraphQL بعداً روی همان لایهٔ سرویس اضافه می‌شود.
- پرداخت واقعی کوین ایمنزی؛ فقط ثبت و محاسبهٔ پاداش به‌عنوان واحد حساب.
- اپ موبایل، قابلیت‌های AI.

### ضدهدف‌ها (اگر رخ دهد، شکست است حتی اگر کار کند)

- هر مسیری — حتی برای مدیر سیستم یا از طریق خود پایگاه داده با نقش برنامه — که بتواند رکورد مرجع را **حذف یا بی‌ردپا بازنویسی** کند.
- ساختن «گونهٔ سوم» هستی‌شناختی برای آرایش (نقض AX-19).
- عدد ساختگی: هر مقدار ناشناخته باید صریحاً «نامعلوم» ثبت شود، نه صفر یا تخمین پنهان.
- قاعدهٔ کسب‌وکاری که RFP تعریف نکرده و ما **حدس زده و بی‌صدا** اعمال کرده باشیم.

---

## ۳. قیود

- **استقرار در ایران:** سرور داخلی (on-prem یا ابر داخلی). هیچ CDN، فونت، IdP یا SaaS خارجی در زمان اجرا. فونت Vazirmatn روی خود سرور. ساخت image ممکن است روی سرور ایرانی به proxy برای pip/npm نیاز داشته باشد؛ پس image‌ها قابل ساخت در جای دیگر و انتقال با `docker save` باشند.
- **تقویم و زبان:** نمایش تاریخ شمسی (با میلادی در tooltip)، منطقهٔ زمانی `Asia/Tehran`، ذخیره به‌صورت `timestamptz` (UTC). یکسان‌سازی ورودی: `ي→ی`، `ك→ک`، ارقام فارسی/عربی → لاتین، پیش از جست‌وجو و تطبیق. رقم فارسی در متن UI، رقم لاتین در شناسه‌ها و کدها.
- **پول:** ریال (`IRR`) با `numeric(20,0)`. هر مقدار پولی تاریخ‌دار است (زمان اعتبار).
- **اصول AX-01 تا AX-25** قید سخت‌اند؛ جدول بخش ۷.
- **۲۴ جدول مرجع:** مدل دادهٔ مرجع دقیقاً همان ۲۴ جدول فصل ۸ است. جداول سیستمی (شرکت، کاربر، نقش، تنظیم قواعد) جزو مدل مرجع حساب نمی‌شوند. خروجی ابزارهای تحلیل **جدول جدید نمی‌سازد** (بند ۸-۲).

---

## ۴. رویکردها

| رویکرد | خلاصه | مزیت | هزینه | وضعیت |
|---|---|---|---|---|
| **A** | FastAPI + PostgreSQL 16 + React (Vite) | قیود اصلی در خود DB؛ گراف با recursive CTE؛ هم‌خوان با مهارت Python کارفرما؛ استقرار سبک on-prem | پنل مدیریت ۲۴ جدول باید ساخته شود | **انتخاب کارفرما** |
| B | Django + DRF + Django Admin | پنل مدیریت آماده، auth پخته | Admin بر پایهٔ ویرایش/حذف است و با مدل insert-only و VOD می‌جنگد؛ مزیت سرعت از بین می‌رود | رد شد |
| C | PostgreSQL + Neo4j | گراف بومی | دو منبع حقیقت (نقض AX-14)؛ بار نگهداری on-prem | پیش از مقایسه حذف شد |

---

## ۵. معماری کلان

```
مرورگر (React RTL، Cytoscape.js، dayjs-jalali)
        │  HTTPS، cookie httpOnly (JWT)
        ▼
nginx  ──  فایل‌های ایستای React  +  reverse proxy برای /api
        ▼
FastAPI (Python 3.12+)
  ├─ لایهٔ API (Pydantic v2، OpenAPI)
  ├─ لایهٔ سرویس (قواعد AX، گردش کار، NVA، دسترسی ABAC)
  ├─ لایهٔ داده (SQLAlchemy 2 Core + psycopg 3؛ SQL صریح، بدون ORM)
  └─ adapterهای ادغام (CSV/JSON اکنون؛ ERP/MES/OPC بعداً)
        ▼
PostgreSQL 16
  ├─ ۲۴ جدول مرجع insert-only + نماهای «جاری»
  ├─ trigger: منع UPDATE/DELETE، نوشتن audit_log زنجیره‌ای
  ├─ RLS: جداسازی شرکت‌ها و سطح محرمانگی
  └─ توابع سفر در زمان و پیمایش گراف (recursive CTE)
```

چرا SQLAlchemy Core و نه ORM: مدل insert-only است و ORM فرض ویرایش درجا دارد. SQL صریح، کنترل کامل بر نسخه‌سازی و همزمانی می‌دهد.

نقش‌های پایگاه داده: `faravar_owner` (مالک schema، فقط برای migration) و `faravar_app` (برنامه). `faravar_app` روی جداول مرجع **فقط مجوز SELECT و INSERT** دارد؛ UPDATE و DELETE نه از راه GRANT ممکن است و نه از راه trigger. RLS روی `faravar_app` اعمال می‌شود.

---

## ۶. مدل داده

### ۶-۱. الگوی مشترک دوزمانه و insert-only

هر جدول مرجع (جز `audit_log`) این ستون‌ها را دارد؛ در `evidence` ستون‌های محتوا تغییرناپذیرند و نسخهٔ تازه فقط برای ابطال است:

| ستون | نوع | معنا |
|---|---|---|
| `row_id` | `bigint identity` PK | شناسهٔ ردیف نسخه |
| `id` | `uuid` | شناسهٔ منطقی پایدار؛ برای `entity` همان ENT (UUIDv4 با `gen_random_uuid()`) |
| `version` | `int` | شمارهٔ نسخه؛ `UNIQUE(id, version)` |
| `valid_from` / `valid_to` | `timestamptz` | محور اول زمان (اعتبار در جهان واقعی)؛ `valid_to` تهی = باز |
| `tx_at` | `timestamptz` | محور دوم زمان (ثبت در سامانه) = `clock_timestamp()`؛ کاربر نمی‌تواند تعیینش کند |
| `record_status` | `text` | `active` یا `voided` |
| `company_id` | `uuid` | فقط در جداول شرکت‌محور؛ تهی = سطح هلدینگ |
| `recorded_by` | `uuid` | کاربر ثبت‌کننده |
| `change_request_id` | `uuid` | ارجاع به درخواست تغییر/ابطال، اگر نسخه حاصل آن است |

**قاعدهٔ نسخه:** هر تغییر = INSERT نسخهٔ جدید با `version = قبلی + 1`. هیچ UPDATE و DELETE‌ای وجود ندارد (trigger `forbid_mutation` روی همهٔ جداول مرجع). `tx_to` ذخیره نمی‌شود؛ از نسخهٔ بعدی مشتق می‌شود.

- **نمای جاری** `v_<table>`: آخرین نسخهٔ هر `id` که `voided` نیست.
- **سفر در زمان** `<table>_as_of(known_at, valid_at)`: از میان نسخه‌هایی که `tx_at <= known_at` و `valid_from <= valid_at` دارند، بالاترین نسخه برداشته می‌شود؛ اگر `valid_to` آن گذشته باشد یا آخرین نسخهٔ شناخته‌شدهٔ رکورد `voided` باشد، نتیجه‌ای ندارد. (قاعدهٔ اولیه مقدار دورهٔ پیشین را پس از ثبت مقدار تازه گم می‌کرد؛ هنگام نوشتن برنامه اصلاح شد.)
- **همزمانی خوش‌بینانه:** درخواست تغییر `expected_version` می‌فرستد؛ اگر نسخهٔ جاری چیز دیگری باشد، `UNIQUE(id, version)` درج دوم را رد می‌کند و API خطای 409 برمی‌گرداند.

### ۶-۲. ۲۴ جدول مرجع

ستون‌های مشترک بالا تکرار نشده‌اند.

| # | جدول | مفهوم RFP | ستون‌های کلیدی | قیود مهم |
|---|---|---|---|---|
| 1 | `entity` | ENT | `ontological_kind` (`capital`\|`process`)، `display_name`، `name_normalized` | بدون `company_id` (AX-01)؛ هیچ معنایی در شناسه |
| 2 | `taxonomy_concept` | TAX | `code`، `name_fa`، `name_en`، `level` (`class`\|`subclass`\|`type`)، `definition` | تغییر معنا = نسخهٔ جدید (AX-18)؛ تصویب از راه `change_request` |
| 3 | `taxonomy_edge` | درخت TAX | `parent_concept_id`، `child_concept_id`، `edge_type` (`is_a`) | DAG، بدون حلقه |
| 4 | `classification_link` | TCL | `entity_id`، `concept_id`، `evidence_id` | فقط برای `entity` از نوع `capital` (بند ۲-۲) |
| 5 | `relation` | REL | `relation_type`، `subject_entity_id`، `object_entity_id`، `role_label`، `rights` jsonb، `quantity`، `unit` | هر نوع، اعتبارسنجی مستقل خود را دارد (بند ۴-۳)؛ پایان/تعلیق = نسخهٔ جدید با ارجاع به RCH |
| 6 | `attribute_claim` | ویژگی | `entity_id`، `attribute_key`، `value` jsonb، `unit`، `value_state` (`known`\|`unknown`\|`not_applicable`)، `sensitivity` (0–3)، `legal_basis`، `evidence_id` | `sensitivity >= 2` ⇒ `legal_basis` اجباری (AX-12) |
| 7 | `capability` | CAP | `code`، `name_fa`، `scale`، `unit`، `method`، `domain`، `applies_to_kind` | تعریف عمومی، مستقل از مصداق |
| 8 | `observation` | OBS | `subject_entity_id`، `subject_run_id`، `capability_id`/`attribute_key`، `value`، `unit`، `method`، `source`، `reliability` (A–D)، `purpose`، `event_id`، `evidence_id` | مشاهدهٔ متعارض هرگز ادغام یا حذف نمی‌شود (AX-08، بند ۲-۳) |
| 9 | `capability_state` | CST | `subject_entity_id`، `capability_id`، `state_kind` (`potential`\|`performance`\|`vrio`)، `value`، `acceptance_rule`، `observation_ids` uuid[] | باید دست‌کم به یک OBS ارجاع دهد (AX-14) |
| 10 | `process_def` | PRC | `process_entity_id`، `level` (۶ سطح)، `box_type` (`processing`\|`link`)، `fundamental_actions` smallint[]، `name`، `inputs_spec`، `outputs_spec`، `control_points` jsonb، `nominal_capacity`، `unit` | `box_type` دقیقاً یکی از دو مقدار (AX-15)؛ بدون کد TAX |
| 11 | `process_run` | RUN | `process_def_id` + `process_def_version`، `branch_id`، `value_case_id`، `run_status`، `started_at`، `ended_at` | فقط روی PRC سطح «ایستگاه» (AX-21) |
| 12 | `participation` | گماردن سرمایه | `run_id`، `entity_id`، `role` (`input`\|`output`\|`resource`\|`operator`\|`energy`\|`tool`\|`knowledge`)، `document_kind` (`receipt`\|`issue`)، `quantity`، `unit`، `value_amount`، `value_state`، `depreciation_amount`، `accepted` | رسید و حواله فقط در RUN |
| 13 | `branch` | BRN | `entity_id`، `label`، `parent_branch_id`، `context` jsonb | نما است، نه هویت مستقل (AX-07) |
| 14 | `lineage` | LIN | `source_entity_id`، `output_entity_id`، `run_id`، `lineage_type` (`made_from`\|`derived_from`\|`split_from`\|`merged_into`)، `quantity` | ستانده باید ENT متفاوت از مبدأ باشد (AX-10) |
| 15 | `effect` | EFF | `value_case_id`، `run_id`، `beneficiary_entity_id`، `effect_kind`، `polarity` (+1\|−1)، `swot_quadrant`، `value_concept`، `amount`، `baseline_from`، `baseline_to`، `boundary_key`، `origin` (`internal`\|`external`)، `acceptance_status`، `attribution` jsonb | اثر پذیرفته ⇒ ذی‌نفع + baseline + گواه اجباری (AX-16)؛ `external` بدون گواه معتبر ارزش داخلی حساب نمی‌شود (AX-09) |
| 16 | `evidence` | گواه | `kind`، `title`، `uri`، `sha256`، `source`، `captured_at` | تغییرناپذیر؛ اصلاح فقط با VOD |
| 17 | `audit_log` | ممیزی | `seq`، `at`، `actor_user_id`، `company_id`، `action`، `table_name`، `row_id`، `payload` jsonb، `prev_hash`، `hash` | append-only با زنجیرهٔ hash؛ تلاش‌های دسترسی غیرمجاز هم ثبت می‌شود |
| 18 | `change_request` | VOD، RCH، INT، تصویب TAX | `kind`، `target_table`، `target_id`، `target_version`، `reason`، `payload`، `requested_by`، `approved_by`، `approval_status`، `authority_relation_id`، `intervention_type`، `intervention_depth`، `converted_to_process_def_id` | هر تصمیم به اختیار معتبر در تاریخ تصمیم پیوند دارد (AX-17) |
| 19 | `event` | EVE | `event_kind`، `pestel_factor` (`P`\|`E`\|`S`\|`T`\|`En`\|`L`)، `title`، `description`، `severity` | رخداد بیرونی؛ اثرش بر هر سرمایه به‌صورت OBS با `purpose='environment'` ثبت می‌شود |
| 20 | `intake` | گام ۱: آورده | `intake_kind`، `title`، `description`، `submitted_by_entity_id`، `received_at` | — |
| 21 | `triage_decision` | گام ۲: گزینش | `intake_id`، `decision` (`accept`\|`reject`\|`defer`\|`merge`)، `reason`، `authority_relation_id` | — |
| 22 | `allocation` | گام ۴ + طرح آرایش | `value_case_id`، `entity_id`، `process_entity_id`، `planned_quantity`، `unit`، `is_external`، `authority_relation_id` | هشدار تداخل اگر جمع تخصیص‌ها از پتانسیل بیشتر شود (AC-44) |
| 23 | `value_case` | گام ۳/۷ + آرایش | `case_kind` (`initiative`\|`arrangement`)، `intake_id`، `title`، `workflow_step` (1–8)، `lifecycle_stage` (1–5)، `dimensions` jsonb (۸ بُعد)، `bsc` jsonb (۴ منظر) | — |
| 24 | `reward_record` | گام ۸: پاداش | `value_case_id`، `effect_id`، `recipient_entity_id`، `coin_amount`، `basis`، `authority_relation_id` | جدا از نشان ارزش (بند ۷-۳) |

### ۶-۳. نگاشت مفاهیمی که جدول اختصاصی ندارند

RFP برای این مفاهیم کد تعریف کرده، اما جدول اختصاصی در فهرست ۲۴گانه ندارد. نگاشت پیشنهادی (تصمیم سازنده):

| مفهوم | محل نگهداری |
|---|---|
| CST (وضعیت پذیرفته‌شده) | `capability_state` |
| RCH (تغییر/خاتمهٔ رابطه) | `change_request` با `kind='relation_change'` + نسخهٔ جدید `relation` که `valid_to` یا وضعیت را تغییر می‌دهد |
| VOD (ابطال مستند) | `change_request` با `kind='void'` (دلیل، متصدی، تأییدکننده، ارجاع به ردیف قبلی) + نسخهٔ جدید هدف با `record_status='voided'` |
| INT (مداخله) | `change_request` با `kind='intervention'`، `intervention_type`، `intervention_depth` و هدف RUN یا PRC |
| آرایش | `value_case` با `case_kind='arrangement'` (طرح = `allocation`، اجرا = `participation` در RUNهای متصل). آرایش ENT نمی‌گیرد، پس گونهٔ سوم ساخته نمی‌شود (AX-19) |
| سلسله‌مراتب فرآیند (۶ سطح + انجیر معابد) | `relation` با `relation_type='part_of'` بین ENTهای فرآیندی. DAG است و یک زیرشاخه می‌تواند چند والد داشته باشد (AX-22) |
| اختیار (AX-17) | `relation` با `relation_type='authority_grant'` بین شخص و دامنه (شرکت/فرآیند/آرایش) با زمان اعتبار |
| BOM | `relation` با `relation_type='bom_component'` + `quantity`/`unit` |
| جایگاه (Location) | `relation` با `relation_type='located_at'`؛ تغییرش هویت ایستگاه را عوض نمی‌کند |
| نوترون و پروتون (لایهٔ اسناد دانشی) | `evidence` متصل به PRC سطح گام اتمیک |
| سرمایهٔ ترکیبی | `entity` با TCL به طبقهٔ ۱۱ + اجزا با `relation` از نوع `part_of`؛ ۶ شرط در `rule_config` (بخش ۱۷) |

**قیود تکمیلی:**
- `entity.ontological_kind` در نسخه‌های بعدی تغییرناپذیر است (trigger).
- فایل‌های `evidence` در volume جداگانهٔ سرور (`/data/evidence`) با نام برابر `sha256` ذخیره و فقط از راه API با کنترل دسترسی ارائه می‌شوند.
- در VOD، تأییدکننده باید شخصی غیر از درخواست‌کننده باشد (کنترل چهارچشمی).

### ۶-۴. جداول سیستمی (خارج از مدل مرجع)

- `company`: شرکت‌های هلدینگ با زمان ورود/خروج (نسخه‌دار؛ شرکت حذف نمی‌شود).
- `app_user`: کاربر محلی (رمز با argon2)، پیوند به ENT شخص، `clearance` (0–3).
- `user_company_role`: نقش کاربر در هر شرکت.
- `rule_config`: قواعد قابل‌تنظیم و نسخه‌دار برای بندهایی که RFP تعریف نکرده (بخش ۱۷).

---

## ۷. اعمال اصول AX

| اصل | سازوکار | لایه |
|---|---|---|
| AX-01 | `gen_random_uuid()`؛ `entity` ستون شرکت/نقش ندارد؛ شناسه هرگز تجزیه نمی‌شود | DB |
| AX-02 | ارزش/کیفیت فقط در `observation` و `capability_state`؛ `entity` هیچ ستون ارزشی ندارد | DB |
| AX-03 | ردهبندی فقط از راه `classification_link`؛ تبار در `lineage` جداست | DB |
| AX-04 | trigger `forbid_mutation` + نبود GRANT برای UPDATE/DELETE؛ اصلاح فقط با VOD | DB |
| AX-05 | `valid_from/valid_to` از کاربر، `tx_at` فقط از DB | DB |
| AX-06 | هر رابطه ردیف مستقل؛ چند REL همزمان مجاز؛ پایان هر کدام مستقل | DB + سرویس |
| AX-07 | `branch` چندتایی برای یک ENT؛ بدون تکرار ENT | DB |
| AX-08 | OBSهای متعارض حفظ می‌شوند؛ API آن‌ها را «تعارض» علامت می‌زند | سرویس + UI |
| AX-09 | `effect.origin='external'` بدون گواه پذیرفته‌شده در NVA داخلی شمرده نمی‌شود | سرویس |
| AX-10 | `lineage.output_entity_id` باید ENT تازه باشد؛ تعمیر/آموزش = OBS یا CST، نه ENT جدید | DB + سرویس |
| AX-11 | پذیرش اثر به گواه و قاعده نیاز دارد؛ همزمانی زمانی هیچ اثری را خودکار نمی‌سازد | سرویس |
| AX-12 | `sensitivity` + `legal_basis` + RLS بر پایهٔ `clearance` | DB |
| AX-13 | افزودن طبقه/قابلیت/فرآیند = INSERT؛ هیچ شناسهٔ قبلی تغییر نمی‌کند | DB |
| AX-14 | هر CST به OBS ارجاع دارد | DB + سرویس |
| AX-15 | `CHECK (box_type IN ('processing','link'))` + `NOT NULL` | DB |
| AX-16 | اثر پذیرفته ⇒ ذی‌نفع، baseline و گواه؛ گزارش گروه هر `boundary_key` را یک بار می‌شمارد | DB + سرویس |
| AX-17 | تصمیم‌ها `authority_relation_id` دارند؛ سرویس بررسی می‌کند اختیار در تاریخ تصمیم معتبر بوده | سرویس |
| AX-18 | `name_fa` در TAX/CAP نسخه‌دار؛ واژه‌نامهٔ واحد UI در `fa.json` | DB + UI |
| AX-19 | آرایش = `value_case`، نه ENT | مدل |
| AX-20 | تفصیل کالا در لایه‌های همان ENT: شناسنامه، نقشهٔ فنی، نقشهٔ فرآیند، BOM، بهای تمام‌شدهٔ ایستگاه | مدل + UI |
| AX-21 | ۶ سطح در `process_def.level`؛ RUN فقط روی «ایستگاه» | DB |
| AX-22 | `part_of` به‌صورت DAG (چند والد مجاز، حلقه ممنوع) | DB + سرویس |
| AX-23 | گزارش‌ها خلق ارزش نهایی را فقط به مسیر بستهٔ فرآوری نسبت می‌دهند؛ بستهٔ پیوندی تنها در مسیر فرآوری سهم می‌گیرد | سرویس |
| AX-24 | داشبورد BSC و راهبری در لایهٔ آرایش | UI + سرویس |
| AX-25 | `capability_state` با `potential` و `performance`؛ مقایسه هم در شناسنامهٔ سرمایه و هم در فرآیند | سرویس + UI |

---

## ۸. چندشرکتی و دسترسی

- **شناسه مستقل از شرکت:** `entity` در کل هلدینگ دیده می‌شود (رجیستری مشترک). داده‌های شرکت‌محور (`relation`، `branch`، `process_run`، `participation`، `attribute_claim`، `value_case` و …) `company_id` دارند.
- **RLS:** در هر تراکنش، API متغیرهای `app.user_id`، `app.company_ids`، `app.is_holding` و `app.clearance` را تنظیم می‌کند. Policyها: ردیف دیده می‌شود اگر سطح هلدینگ باشد، یا شرکتش در فهرست کاربر باشد، یا کاربر هلدینگی باشد. برای `attribute_claim` شرط `sensitivity <= clearance` هم هست.
- **RBAC:** نقش‌های `holding_admin`، `company_admin`، `registrar` (ثبت‌کننده)، `approver` (تأییدکننده)، `analyst`، `viewer`.
- **ABAC:** شرکت، سطح محرمانگی و اختیار مستند (AX-17) در لحظهٔ تصمیم.
- **احراز هویت:** کاربر محلی، رمز argon2، JWT در cookie از نوع httpOnly و SameSite=Strict. اتصال به Active Directory/LDAP برای بعد.
- **تلاش غیرمجاز:** هر 403 در `audit_log` با `action='access_denied'` ثبت می‌شود (AC-24).

---

## ۹. سفر در زمان و گراف

- همهٔ endpointهای خواندن، `known_at` و `valid_at` اختیاری می‌پذیرند (پیش‌فرض: اکنون).
- UI یک نوار زمانی دوگانه دارد: «در جهان واقعی در تاریخ…» و «با دانسته‌های تاریخ…» (نمایش متمایز `at_known` در AC-04).
- پیمایش گراف (تبار، شاخه، سلسله‌مراتب فرآیند) با recursive CTE روی برش دوزمانه.

---

## ۱۰. فرآیندها

- **۶ سطح** (AX-21):
  1. `processing_system`: سیستم فرآوری
  2. `production_system`: سیستم تولید
  3. `opc`: OPC تولید
  4. `station`: ایستگاه (مولکول)
  5. `operation`: عملیات (OP)
  6. `atomic_step`: گام اتمیک (اتم)

  لایهٔ نوترون و پروتون فقط سند دانشی است (`evidence`).
- هر سطح یک ENT از نوع `process` است و تعریف نسخه‌دارش در `process_def` نگه داشته می‌شود. والد/فرزند با `part_of`: سطح فرزند باید پایین‌تر از والد باشد، چند والد مجاز است و حلقه ممنوع.
- **بسته‌ها:** `box_type` را ثبت‌کننده صریحاً اعلام می‌کند و ۱۰ کنش بنیادین هم ثبت می‌شود. قاعدهٔ «تعیین نوع بسته از برآیند کنش‌ها» در RFP تعریف نشده است؛ پس در `rule_config` می‌ماند و تا تعریف کارفرما **غیرفعال** است (بخش ۱۷).
- **RUN** فقط روی PRC سطح ایستگاه. ورودی‌ها و خروجی‌ها در `participation` با `document_kind` رسید/حواله ثبت می‌شوند. قطعهٔ تازه از مادهٔ اولیه ⇒ ENT جدید + LIN (AX-10).
- **نمونهٔ ایمن‌آب (AX-20):** صفحهٔ «شناسنامهٔ کالا» برای یک ENT محصول، ۵ زبانه دارد:
  1. شناسنامه (`attribute_claim`)
  2. نقشهٔ فنی (`evidence` + `relation`)
  3. نقشهٔ فرآیند تأمین (OPC متصل)
  4. BOM (`bom_component`)
  5. بهای تمام‌شدهٔ ریز ایستگاه (از RUNها)

  همهٔ این‌ها بدون تعریف ۵ مفهوم مجزا است.

---

## ۱۱. گردش کار آورده تا پایاب (۸ گام)

| گام | نام | ثبت در |
|---|---|---|
| 1 | دریافت آورده | `intake` |
| 2 | گزینش آغازین | `triage_decision` |
| 3 | غناسنجی و طرح انگاره (PESTEL/SWOT) | `value_case` + `event`/`observation` + `effect` (SWOT) |
| 4 | فراخوان و راهبری | `allocation` |
| 5 | فرآوری یا پیوند | `process_run` + `participation` |
| 6 | پذیرش و غناسنجی پسین | `participation.accepted` + `observation`/`capability_state` |
| 7 | سنجش اثر و ارزش (NVA) | `effect` + محاسبهٔ NVA |
| 8 | پاداش و یادگیری | `reward_record` + `evidence` (درس‌آموخته) |

`value_case.workflow_step` با نسخهٔ جدید جلو می‌رود و هر انتقال به اختیار معتبر نیاز دارد. UI به شکل تابلوی کانبان ۸ستونه است.

---

## ۱۲. ارزش، NVA و پاداش

- **فرمول RFP (بند ۷-۲):** `NVA = (ΣVout + Gprocess) − (ΣVin + Dprocess)`
  - `ΣVin`: جمع `value_amount` ورودی‌های RUNهای پرونده
  - `ΣVout`: جمع `value_amount` خروجی‌های **پذیرفته‌شده**
  - `Gprocess`: جمع `effect`های پذیرفته با `effect_kind='process_gain'`
  - `Dprocess`: جمع `depreciation_amount`

  اگر هر جزء `unknown` باشد، NVA «ناقص» گزارش می‌شود، نه عدد.
- **استهلاک وابسته به محیط:** `depreciation_amount` را کاربر وارد می‌کند، یا با قاعدهٔ قابل‌تنظیم «نرخ پایه × مصرف × ضریب محیطی» محاسبه می‌شود. ضریب محیطی از OBS با `purpose='environment'` که به EVE (PESTEL) پیوند دارد می‌آید. نرخ‌ها دادهٔ کارفرماست؛ پیش‌فرض نداریم.
- **منع دوباره‌شماری (AX-16):** گزارش گروه، اثرهای پذیرفته را بر پایهٔ `boundary_key` یکتا می‌کند و پرچم «منع دوباره‌شماری» را نمایش می‌دهد.
- **شش مفهوم ارزش:** آفریده، ویژه/افزایشی، سرشتی، توارثی، ناب، شایستهٔ پاداش. در `effect.value_concept` برچسب می‌خورند. فرمولی جز NVA در RFP نیست، پس محاسبه‌ای برایشان ساخته نمی‌شود (بخش ۱۷).
- **کوین ایمنزی:** `reward_record` جدا از نشان ارزش. مقدار کوین را تأییدکننده با اختیار معتبر ثبت می‌کند؛ قاعدهٔ تبدیل ارزش به کوین در RFP نیست (بخش ۱۷).
- **پتانسیل در برابر کارنامه (AX-25):** نمودار مقایسه در شناسنامهٔ سرمایه و در صفحهٔ فرآیند.

---

## ۱۳. مداخلات کنترلی

- **دو محور:** نوع (`process` پیش‌بینی‌پذیر / `project` پیش‌بینی‌ناپذیر) × سطح عمق (۱ برنامه‌ریزی راهبردی، ۲ کنترل راهبردی، ۳ کنترل مالی) = ۶ ترکیب.
- **هدف:** RUN یا PRC، با گواه و اختیار.
- **تبدیل پراجکتی به پراسسی:** مداخلهٔ پراجکتی با `converted_to_process_def_id` به نسخهٔ جدید PRC (نقطهٔ کنترل جدید) پیوند می‌خورد. برچسب تاریخی «پراجکتی» حفظ می‌شود (AC-40).
- **گزارش روند:** سهم مداخلات پراجکتی به پراسسی در بازه‌های زمانی (AC-41).

---

## ۱۴. ابزارهای تحلیل و گراف فرگشت

بدون جدول جدید (بند ۸-۲):

| ابزار | ورودی کاربر | ذخیره |
|---|---|---|
| PESTEL | رخداد بیرونی + عامل + سرمایه‌های اثرپذیر | `event` + `observation(purpose='environment')` |
| SWOT | نقاط قوت/ضعف/فرصت/تهدید در یک پرونده یا آرایش | `effect` با `swot_quadrant` و `polarity` (ریسک مثبت و منفی متقارن) |
| BSC | اهداف و شاخص‌های ۴ منظر | `value_case.bsc` + محاسبه از RUN و NVA |
| VRIO | ۴ پاسخ ارزش/کمیابی/تقلیدناپذیری/سازمان‌دهی | `observation(purpose='vrio')` + `capability_state(state_kind='vrio')` با نتیجهٔ پایدار/موقت/برابری |
| گراف فرگشت | انتخاب ENT و برش زمانی | پیمایش `lineage`، `branch`، `process_run`، `observation` |

گراف فرگشت ۳ لایهٔ نمایشی دارد:
- **رهگیری:** مسیر تاریخی
- **پیدایش:** ENTهای تازه از LIN
- **ابهام:** OBSهای متعارض و ادعاهای پذیرفته‌نشده

خروجی هر ابزار با برچسب دوزمانه ثبت و در گراف نمایش داده می‌شود.

---

## ۱۵. سطح API (REST، `/api/v1`)

| حوزه | endpointها |
|---|---|
| احراز هویت | `POST /auth/login`، `POST /auth/logout`، `GET /auth/me` |
| موجودیت‌ها | `POST /entities` (با بررسی تکراری)، `GET /entities`، `GET /entities/{id}`، `GET /entities/{id}/history`، `GET /entities/{id}/profile` (۳ سطح)، `GET /entities/{id}/graph` |
| تاکسونومی | `GET /taxonomy/tree`، `POST /taxonomy/concepts` (از راه تصویب)، `POST /classifications` |
| روابط و ویژگی‌ها | `POST /relations`، `POST /relations/{id}/changes`، `POST /entities/{id}/attributes` |
| سنجش | `/capabilities`، `/observations`، `/capability-states`، `GET /entities/{id}/conflicts` |
| فرآیند | `/process-defs`، `GET /process-tree`، `/runs`، `/runs/{id}/participations`، `/lineage`، `/branches` |
| گردش کار | `/intakes`، `/triage`، `/value-cases`، `/allocations`، `/effects`، `/rewards` |
| کنترل | `POST /void`، `/change-requests`، `/interventions`، `GET /reports/interventions/trend` |
| تحلیل | `/analysis/pestel`، `/analysis/swot`، `/analysis/bsc`، `/analysis/vrio`، `GET /analysis/evolution-graph` |
| گزارش | `/reports/nva`، `/reports/group-effects`، `/reports/potential-vs-performance`، `/reports/arrangement-plan-vs-actual` |
| ادغام | `POST /integration/import` (CSV/JSON کالا، BOM، ایستگاه) |
| مدیریت | `/admin/companies`، `/admin/users`، `/admin/rules`، `GET /audit` |

همهٔ پاسخ‌ها خطای یکنواخت دارند: `{code, message_fa, detail}`.

---

## ۱۶. رابط کاربری (React RTL)

**صفحه‌ها:**
- ورود
- داشبورد آرایش (BSC)
- موجودیت‌ها: فهرست، ثبت، شناسنامهٔ ۳سطحی، و ۵ زبانهٔ کالا برای محصولات
- تاکسونومی سرمایه (درخت ۱۱ طبقه)
- درخت فرآیند انجیر معابد (Cytoscape، DAG)
- تعریف بسته و اجراها (رسید/حواله)
- تابلوی گردش کار ۸ گام
- آرایش‌ها (طرح در برابر اجرا، هشدار تداخل ظرفیت)
- ارزش و NVA، اثرها، پاداش
- ماتریس ۶ خانهٔ مداخلات و نمودار روند
- PESTEL، SWOT، VRIO
- گراف فرگشت با نوار سفر در زمان
- درخواست‌های تغییر/ابطال
- ممیزی
- مدیریت شرکت‌ها، کاربران و قواعد

**پشتهٔ فنی:** TypeScript، React Router، TanStack Query، Cytoscape.js، dayjs + jalaliday، Vazirmatn از روی سرور (npm). کامپوننت‌ها سبک و بدون کتابخانهٔ UI سنگین؛ طراحی با skillهای طراحی موجود در ریپو.

**قاعدهٔ UI:** هیچ دکمهٔ «حذف» وجود ندارد. «ابطال مستند» با فرم دلیل، تأییدکننده و گواه.

---

## ۱۷. ورودی‌هایی که فقط کارفرما می‌تواند بدهد

هیچ‌کدام معماری را تغییر نمی‌دهد؛ همه در `rule_config` یا دادهٔ پایه جای دارند. تا تعیین تکلیف، **پیش‌فرض بی‌طرف** اعمال می‌شود و برچسب «نیاز به تصمیم کارفرما» در UI نمایش داده می‌شود.

| # | موضوع | بند RFP | پیش‌فرض تا تصمیم کارفرما |
|---|---|---|---|
| 1 | قاعدهٔ تعیین نوع بسته از ۱۰ کنش | ۵-۲ | `box_type` اعلامی اجباری؛ قاعدهٔ خودکار غیرفعال |
| 2 | ۶ شرط سرمایهٔ ترکیبی | ۴-۴ | ثبت سرمایهٔ ترکیبی با چک‌لیست ۶ خانهٔ بی‌عنوان و تأیید دستی |
| 3 | نام ۵ مرحلهٔ چرخهٔ عمر آرایش | ۵-۶ | «مرحلهٔ ۱» تا «مرحلهٔ ۵» |
| 4 | فرمول ۵ مفهوم ارزش غیر از NVA | ۷-۱ | فقط برچسب‌گذاری، بدون محاسبه |
| 5 | معنای «CP» | ۶-۳ | فرض موقت «Control Point» = `process_def.control_points` |
| 6 | جزئیات تک‌تک ۴۶ سناریوی AC | ۹-۲ | آزمون بر پایهٔ رفتار گروهی که RFP نوشته (بخش ۱۸) |
| 7 | ERP، MES و منبع OPC مقصد | ۱-۲، ۸-۳ | adapter عمومی + ورود CSV/JSON |
| 8 | قاعدهٔ تبدیل ارزش به کوین | ۷-۴ | ثبت دستی مقدار کوین با تأیید |
| 9 | نرخ پایهٔ استهلاک و ضرایب محیطی | ۳-۵، ۴-۴ | ورود دستی؛ بدون نرخ پیش‌فرض |
| 10 | سرور استقرار و روش ورود (محلی یا AD) | — | Docker Compose عمومی؛ کاربر محلی |

---

## ۱۸. آزمون پذیرش

**آزمون‌ها روی PostgreSQL 16 واقعی اجرا می‌شوند** (نه SQLite)، چون trigger و RLS بخشی از رفتار مورد آزمون‌اند. ابزار: pytest.

**نام‌گذاری:**
- `test_ac_XX_*`: سناریوهای پذیرش
- `test_ax_XX_*`: هر اصل AX دست‌کم یک آزمون منفی دارد (تلاش برای نقض ⇒ رد)

| AC | رفتار مورد آزمون (از جدول ۹-۲) |
|---|---|
| 01 | ثبت یکتا؛ ENT با UUIDv4 |
| 02 | تغییر سمت ⇒ ENT ثابت، REL قبلی خاتمه، REL جدید |
| 03 | همزمانی دو شاخه (BRN) روی یک ENT |
| 04 | برش زمانی دوزمانه؛ نمایش متمایز `at_known` |
| 05 | دو OBS متعارض هر دو حفظ و علامت تعارض |
| 06–15 | قابلیت (ارزشیابی هویت را تغییر نمی‌دهد)، انتقال شرکت، تبار تولید (ENT جدید + LIN)، انرژی، رابطهٔ تأمین‌کننده، ادعای اثر با پرچم منع دوباره‌شماری |
| 16–24 | رویداد محیطی، تغییر عنوان TAX (نسخهٔ جدید)، VOD، منع حذف فیزیکی، گزارش ردِ تطبیق تکراری، کنترل همزمانی (409)، عدم تصادم UUIDv4، ثبت تلاش دسترسی غیرمجاز |
| 25–37 | یکپارچه‌سازی شواهد، رد گونهٔ سوم بسته، شمارش یک‌بارهٔ اثر هم‌مرز، تفکیک نشان ارزش از پاداش، ثبت پیوستهٔ چرخهٔ ۸ گام |
| 38 | پذیرش هر ۶ ترکیب نوع × سطح مداخله |
| 39 | احراز اختیار در تاریخ تصمیم |
| 40 | تبدیل پراجکتی به پراسسی با حفظ برچسب تاریخی |
| 41 | گزارش روند و بازتولید دقیق سهم مداخلات |
| 42 | تغییر نقش بدون ENT تکراری |
| 43 | مقایسهٔ طرح و اجرای آرایش (پیش و پس) |
| 44 | هشدار تداخل `allocation` |
| 45 | برون‌سپاری با رعایت مرز اختیار |
| 46 | تفکیک دادهٔ نامعلوم |

برای گروه‌های ۰۶–۱۵، ۱۶–۲۴ و ۲۵–۳۷، RFP شمارهٔ هر سناریو را جدا نکرده است. هر موضوعِ نام‌برده یک آزمون می‌گیرد و شماره‌گذاری دقیق پس از دریافت جزئیات از کارفرما اصلاح می‌شود.

**Frontend:**
- Vitest برای تاریخ شمسی و یکسان‌سازی متن
- Playwright برای چند مسیر اصلی: ثبت موجودیت، ابطال، سفر در زمان

---

## ۱۹. استقرار

- `docker-compose.yml` با سه سرویس: `db` (postgres:16)، `api` (uvicorn)، `web` (nginx + build React).
- متغیرهای محیطی در `.env` (نمونه در `.env.example`، بدون مقدار واقعی).
- migration با Alembic؛ seed اولیه: ۱۱ طبقهٔ کلان و زیرسرمایه‌های مصوب جدول ۴-۱، ۱۰ کنش بنیادین، ۶ سطح فرآیند.
- **دادهٔ نمایشی** فقط با پرچم `--demo` و با برچسب صریح «نمونهٔ آزمایشی»؛ هرگز در پایگاه دادهٔ عملیاتی.
- پشتیبان‌گیری: `pg_dump` زمان‌بندی‌شده (مستند در README).
- ساخت آفلاین: `docker save`/`docker load` برای سرورهایی که به registry دسترسی ندارند.

---

## ۲۰. تصمیم‌های سازنده (برای بازبینی کارفرما)

1. نسخه‌سازی **کاملاً insert-only** (حتی `tx_to` هم UPDATE نمی‌شود)؛ زمان پایان تراکنش از نسخهٔ بعدی مشتق می‌شود.
2. آرایش = `value_case` با `case_kind='arrangement'`؛ طرح = `allocation`، اجرا = `participation`.
3. RCH، VOD و INT در `change_request` با `kind` جدا.
4. سلسله‌مراتب فرآیند، اختیار، BOM و جایگاه همه در `relation` با نوع مستقل.
5. `entity` بدون `company_id`؛ رجیستری در کل هلدینگ دیده می‌شود، داده‌های شرکت‌محور با RLS جدا می‌شوند.
6. REST در این فاز، GraphQL بعداً.
7. ورود با کاربر محلی؛ AD بعداً.
8. پول به ریال، `numeric(20,0)`.
9. تشخیص تکراری هنگام ثبت: نام یکسان‌شده + ویژگی‌های شناسه‌ای (کد ملی، سریال، کد کالا). ثبت‌کننده برای ثبت «جدید» باید دلیل بدهد و ثبت در `audit_log` می‌رود.
10. کنترل چهارچشمی در VOD: درخواست‌کننده و تأییدکننده نباید یک نفر باشند.
11. فایل‌های گواه روی دیسک سرور با نام `sha256`، نه داخل پایگاه داده.

---

## ۲۱. واگذار به سازنده

- انتخاب‌های جزئی کتابخانه، ساختار پوشه‌های داخلی، شاخص‌گذاری (index) و بهینه‌سازی پرس‌وجو.
- جزئیات بصری UI در چارچوب RTL، Vazirmatn و قاعدهٔ «بدون دکمهٔ حذف».
- ساختار fixtureهای آزمون.

---

## ۲۲. فازبندی پیاده‌سازی

| فاز | محتوا | خروجی قابل آزمون |
|---|---|---|
| ۱ | پایهٔ DB: ۲۴ جدول، trigger، RLS، نماهای جاری، سفر در زمان، seed | `test_ax_*` پایه سبز |
| ۲ | API هسته: احراز هویت، موجودیت، تاکسونومی، رابطه، ویژگی، مشاهده/وضعیت، VOD/RCH | AC-01 تا AC-24 |
| ۳ | فرآیندها: PRC، درخت انجیر معابد، RUN، رسید/حواله، LIN، BRN | AC-06 تا AC-15 (بخش تبار) و AC-25 تا AC-37 (بخش بسته) |
| ۴ | ارزش و گردش کار: intake تا reward، NVA، مداخلات، آرایش | AC-25 تا AC-46 |
| ۵ | ابزارهای تحلیل و گراف فرگشت | آزمون‌های تحلیل |
| ۶ | Frontend | Vitest + Playwright |
| ۷ | استقرار و مستندات | `docker compose up` سالم |

**برآورد واقع‌بینانه:** فاز ۱ تا ۴ هستهٔ قابل اتکاست و باید اول کامل شود. فاز ۵ و ۶ بزرگ‌ترین حجم UI را دارند. اگر کار در یک جلسه تمام نشود، مرز توقف پس از هر فاز است و هر فاز جداگانه commit و قابل اجرا می‌ماند.
