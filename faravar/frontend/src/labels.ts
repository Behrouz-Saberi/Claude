/** Every code the API speaks, in the words the staff use. */
export const L: Record<string, Record<string, string>> = {
  kind: { capital: "سرمایه", process: "فرآیند" },
  relation: {
    shareholder: "سهام‌دار", ceo: "مدیرعامل", consultant: "مشاور", competitor: "رقیب", supplier: "تأمین‌کننده", customer: "مشتری",
    employment: "سمت و اشتغال", partner: "شریک", part_of: "جزئی از", owns: "مالکیت", bom_component: "جزء BOM", authority_grant: "اختیار",
    located_at: "محل استقرار", produced_by: "مسیر تولید", knowledge_doc: "سند دانشی", other: "سایر",
  },
  level: {
    processing_system: "سیستم فرآوری", production_system: "سیستم تولید", opc: "OPC", station: "ایستگاه", operation: "عملیات", atomic_step: "گام اتمیک",
  },
  box: { processing: "فرآوری", link: "پیوندی" },
  run: { planned: "برنامه‌ریزی‌شده", running: "در جریان", done: "پایان‌یافته", cancelled: "لغوشده" },
  role: { input: "ورودی", output: "ستانده", resource: "دستگاه و منبع", operator: "اپراتور", energy: "انرژی", tool: "ابزار", knowledge: "دانش" },
  doc: { receipt: "رسید", issue: "حواله" },
  state: { known: "معلوم", unknown: "نامعلوم", not_applicable: "بی‌مورد" },
  intake: { idea: "ایده", capital: "سرمایه", request: "درخواست", problem: "مسئله" },
  triage: { accept: "پذیرش", reject: "رد", defer: "تعویق", merge: "ادغام" },
  effect: {
    value_created: "ارزش ایجادشده", process_gain: "خودافزایی فرآیند", shortfall_cost: "زیان کمبود", opportunity: "فرصت", threat: "تهدید",
    strength: "قوت", weakness: "ضعف",
  },
  acceptance: { claimed: "در انتظار تصمیم", accepted: "پذیرفته", rejected: "ردشده" },
  concept: { created: "ایجادشده", added: "افزوده", intrinsic: "ذاتی", inherited: "موروثی", net: "خالص", reward_worthy: "درخور پاداش" },
  change: { void: "ابطال", relation_change: "تغییر رابطه", taxonomy_change: "تغییر طبقه", intervention: "مداخله" },
  approval: { pending: "در انتظار تأیید", approved: "تأییدشده", rejected: "ردشده" },
  intervention: { process: "پراسسی", project: "پراجکتی" },
  depth: { 1: "برنامه‌ریزی راهبردی", 2: "کنترل راهبردی", 3: "کنترل مالی" },
  reliability: { A: "بسیار معتبر", B: "معتبر", C: "نیازمند بررسی", D: "کم‌اعتبار" },
  purpose: { measurement: "اندازه‌گیری", valuation: "ارزش‌گذاری", vrio: "VRIO", environment: "محیطی", depreciation: "استهلاک" },
  statekind: { potential: "پتانسیل", performance: "کارکرد", vrio: "VRIO" },
  lineage: { made_from: "ساخته‌شده از", derived_from: "برگرفته از", split_from: "جداشده از", merged_into: "ادغام در" },
  pestel: { P: "سیاسی", E: "اقتصادی", S: "اجتماعی", T: "فناورانه", En: "محیطی", L: "حقوقی" },
  swot: { S: "قوت‌ها", W: "ضعف‌ها", O: "فرصت‌ها", T: "تهدیدها" },
  vrio: { disadvantage: "ضعف رقابتی", parity: "برابری رقابتی", temporary: "مزیت موقت", sustained: "مزیت پایدار" },
  roles: {
    holding_admin: "مدیر هلدینگ", company_admin: "مدیر شرکت", registrar: "ثبت‌کننده", approver: "تأییدکننده", analyst: "تحلیلگر", viewer: "بیننده",
  },
  authority: {
    "*": "همهٔ تصمیم‌ها", void: "ابطال", taxonomy: "تغییر طبقه‌بندی", triage: "گزینش آورده", lead: "راهبری پرونده و آرایش", allocate: "تخصیص سرمایه",
    outsource: "برون‌سپاری", accept_effect: "پذیرش اثر", reward: "پاداش", intervene: "مداخله",
  },
  evidence: {
    document: "سند", measurement: "اندازه‌گیری", photo: "عکس", drawing: "نقشه", system_record: "رکورد سامانه", knowledge: "دانش", lesson: "درس‌آموخته",
  },
  plan: { matched: "مطابق طرح", under: "کمتر از طرح", over: "بیشتر از طرح", not_started: "آغازنشده", unknown: "مقدار نامعلوم", unit_mismatch: "واحد ناهمسان" },
  capacity: { ok: "ظرفیت کافی", conflict: "تداخل ظرفیت", unknown: "قابل سنجش نیست" },
  bsc: { financial: "مالی", customer: "مشتری", process: "فرآیند داخلی", learning: "رشد و یادگیری" },
  metric: { manual: "ثبت دستی", nva: "ارزش خالص (NVA)", runs_done: "اجرای پایان‌یافته", project_intervention_share: "سهم مداخلهٔ پراجکتی" },
  dimension: {
    boundary: "مرز", roles: "نقش‌ها", structure: "ساختار", flow: "جریان", time: "زمان", authority: "اختیار", capacity: "ظرفیت", feedback: "بازخورد",
  },
  table: {
    entity: "موجودیت", relation: "رابطه", attribute_claim: "ویژگی", evidence: "گواه", branch: "شاخه", classification_link: "طبقه‌بندی", lineage: "تبار",
    observation: "مشاهده", capability_state: "وضعیت پذیرفته", capability: "قابلیت", process_def: "تعریف فرآیند", process_run: "اجرا", participation: "قلم اجرا",
    value_case: "پرونده یا آرایش", allocation: "تخصیص", effect: "اثر", reward_record: "پاداش", intake: "آورده", triage_decision: "تصمیم گزینش",
    change_request: "درخواست تغییر", event: "رویداد", taxonomy_concept: "طبقه", taxonomy_edge: "پیوند طبقه", company: "شرکت", rule_config: "قاعده",
  },
  audit: {
    insert: "ثبت", login: "ورود", login_failed: "ورود ناموفق", access_denied: "دسترسی ردشده", duplicate_stopped: "جلوگیری از ثبت تکراری",
    duplicate_overridden: "ثبت با وجود مشابه", user_created: "ساخت کاربر", user_changed: "تغییر کاربر", role_granted: "دادن نقش", role_revoked: "گرفتن نقش",
    admin_created: "ساخت مدیر نخست",
  },
  graph: { run: "اجرا", entity: "موجودیت", branch: "شاخه", event: "رویداد", effect: "اثر", conflict: "تعارض" },
  attribute: { national_code: "کد ملی", serial_no: "شمارهٔ سریال", item_code: "کد کالا", environment_modifier: "ضریب محیطی" },
};
export const ACTIONS = ["شناخت", "تصمیم", "پدیدآوری", "دگرگونی", "انتقال", "رابطه‌سازی", "بهره‌گیری", "تنظیم و پایدارسازی", "بازنمایی", "زوال"];
export const STEPS = ["دریافت آورده", "گزینش آغازین", "غناسنجی و طرح انگاره", "فراخوان و راهبری", "فرآوری یا پیوند", "پذیرش و غناسنجی پسین", "سنجش اثر و ارزش", "پاداش و یادگیری"];

export const t = (group: string, code: unknown) => (code === null || code === undefined ? "—" : (L[group]?.[String(code)] ?? String(code)));
export const options = (group: string, only?: string[]) =>
  Object.entries(L[group]).filter(([k]) => !only || only.includes(k)).map(([value, label]) => ({ value, label }));
