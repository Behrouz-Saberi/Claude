SET search_path = faravar, public;
INSERT INTO app_user (id, username, full_name, password_hash, is_active)
VALUES ('00000000-0000-4000-8000-000000000001', 'system', 'سامانه', '!', false);
SELECT set_config('app.user_id', '00000000-0000-4000-8000-000000000001', true),
       set_config('app.is_holding', 'true', true);

DO $$
DECLARE c record; s text; i int; class_id uuid; sub_id uuid;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    (1, 'مالی و اقتصادی', 'Financial', ARRAY['وجه نقد','سپرده','سهام','اوراق مالی','مطالبات و اعتبارات']),
    (2, 'انسانی', 'Human', ARRAY['اشخاص حقیقی','گروه‌ها و تیم‌های انسانی']),
    (3, 'مادی و فیزیکی', 'Physical', ARRAY['مواد اولیه','قطعات','محصولات','ماشین‌آلات','قالب‌ها','تجهیزات','ساختمان‌ها']),
    (4, 'طبیعی و محیطی', 'Natural', ARRAY['آب','زمین','منابع معدنی و زیستی','شرایط اقلیمی','خدمات اکوسیستم','زمان (پنجره‌های مستقل)']),
    (5, 'انرژی', 'Energy', ARRAY['انرژی الکتریکی','انرژی حرارتی','انرژی مکانیکی','انرژی شیمیایی','انرژی ذخیره‌شده','انرژی تجدیدپذیر']),
    (6, 'دانشی و فکری', 'Intellectual', ARRAY['داده‌ها','شواهد','دانش فنی','نقشه‌ها','مدل‌ها','استانداردها','الگوریتم‌ها','درس‌آموخته‌ها']),
    (7, 'فناورانه و دیجیتال', 'Digital', ARRAY['نرم‌افزارها (ERP، MES، PLM)','هوش مصنوعی','پلتفرم‌ها','پایگاه داده','زیرساخت دیجیتال']),
    (8, 'ارتباطی', 'Relational', ARRAY['روابط مشتری','شبکهٔ توزیع و تأمین‌کننده','شراکت تجاری-علمی','همکاری پایدار']),
    (9, 'حقوقی، مالکیتی و اختیارات', 'Legal', ARRAY['حقوق مالکیت','مجوزها','اختراعات','علائم تجاری','تعهدات و اختیارات بین‌شرکتی','حق رزرو اسلات']),
    (10, 'هویتی - اعتباری', 'Reputational', ARRAY['برند','نام تجاری','هویت بصری (لوگو)','شهرت بازار','اعتماد مصرف‌کننده']),
    (11, 'سرمایهٔ ترکیبی', 'Composite', ARRAY['راهکارها و محصولات یکپارچه','سامانه‌های سایبر-فیزیکی','زنجیره‌های هم‌بسته','مدل‌های یکپارچهٔ کسب‌وکار'])
  ) v(n, fa, en, subs) LOOP
    INSERT INTO taxonomy_concept (code, name_fa, name_en, level, valid_from)
      VALUES ('C' || lpad(c.n::text, 2, '0'), c.fa, c.en, 'class', '2026-03-21+03:30') RETURNING id INTO class_id;
    i := 0;
    FOREACH s IN ARRAY c.subs LOOP
      i := i + 1;
      INSERT INTO taxonomy_concept (code, name_fa, level, valid_from)
        VALUES (format('C%s.%s', lpad(c.n::text, 2, '0'), lpad(i::text, 2, '0')), s, 'subclass', '2026-03-21+03:30')
        RETURNING id INTO sub_id;
      INSERT INTO taxonomy_edge (parent_concept_id, child_concept_id, valid_from) VALUES (class_id, sub_id, '2026-03-21+03:30');
    END LOOP;
  END LOOP;
END $$;

-- Points the RFP leaves open. Nothing here is guessed: "undefined" means the holding has to decide.
INSERT INTO rule_config (key, title, rfp_section, value, status) VALUES
 ('box_type_rule', 'قاعدهٔ تعیین نوع بسته از روی ۱۰ کنش', '۵-۲', '{"effect": "نوع بسته را ثبت‌کننده اعلام می‌کند"}', 'undefined'),
 ('composite_conditions', 'شش شرط سرمایهٔ ترکیبی', '۴-۴', '{"conditions": ["شرط ۱","شرط ۲","شرط ۳","شرط ۴","شرط ۵","شرط ۶"]}', 'undefined'),
 ('arrangement_stages', 'نام پنج مرحلهٔ چرخهٔ عمر آرایش', '۵-۶', '{"names": ["مرحلهٔ ۱","مرحلهٔ ۲","مرحلهٔ ۳","مرحلهٔ ۴","مرحلهٔ ۵"]}', 'undefined'),
 ('value_concept_formulas', 'فرمول مفاهیم ارزش، جز NVA', '۷-۱', '{"effect": "فقط برچسب‌گذاری می‌شود"}', 'undefined'),
 ('cp_meaning', 'معنای CP', '۶-۳', '{"assumed": "Control Point"}', 'undefined'),
 ('acceptance_details', 'جزئیات تک‌تک ۴۶ سناریوی پذیرش', '۹-۲', '{}', 'undefined'),
 ('integration_targets', 'ERP، MES و منبع OPC مقصد', '۱-۲، ۸-۳', '{"available": "CSV/JSON"}', 'undefined'),
 ('coin_rule', 'قاعدهٔ تبدیل ارزش به کوین ایمنزی', '۷-۴', '{"effect": "مقدار کوین دستی ثبت می‌شود"}', 'undefined'),
 ('depreciation_rates', 'نرخ پایهٔ استهلاک و ضرایب محیطی', '۳-۵، ۴-۴', '{"effect": "استهلاک دستی وارد می‌شود"}', 'undefined'),
 ('login_method', 'روش ورود کاربران', NULL, '{"current": "local"}', 'undefined');
