-- Core machinery: session context, versioning, insert-only guard, audit chain.
CREATE SCHEMA IF NOT EXISTS faravar;
CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public;
SET search_path = faravar, public;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'faravar_app') THEN
    CREATE ROLE faravar_app LOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;
GRANT USAGE ON SCHEMA faravar TO faravar_app;

-- ---------------------------------------------------------------- context
CREATE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
CREATE FUNCTION app_companies() RETURNS uuid[] LANGUAGE sql STABLE AS
  $$ SELECT coalesce(nullif(current_setting('app.company_ids', true), '')::uuid[], '{}') $$;
CREATE FUNCTION app_is_holding() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT coalesce(nullif(current_setting('app.is_holding', true), '')::boolean, false) $$;
CREATE FUNCTION app_clearance() RETURNS int LANGUAGE sql STABLE AS
  $$ SELECT coalesce(nullif(current_setting('app.clearance', true), '')::int, 0) $$;
CREATE FUNCTION can_read_company(c uuid) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT faravar.app_user_id() IS NOT NULL
        AND (c IS NULL OR faravar.app_is_holding() OR c = ANY (faravar.app_companies())) $$;
CREATE FUNCTION can_write_company(c uuid) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT faravar.app_user_id() IS NOT NULL
        AND (faravar.app_is_holding() OR coalesce(c = ANY (faravar.app_companies()), false)) $$;

CREATE FUNCTION id_lock(target uuid) RETURNS bigint LANGUAGE sql IMMUTABLE AS
  $$ SELECT hashtextextended(target::text, 0) $$;

-- ---------------------------------------------------------- common columns
CREATE TABLE ref_base (
  row_id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id                uuid NOT NULL DEFAULT gen_random_uuid(),
  version           int  NOT NULL DEFAULT 1,
  valid_from        timestamptz NOT NULL DEFAULT clock_timestamp(),
  valid_to          timestamptz,
  tx_at             timestamptz NOT NULL DEFAULT clock_timestamp(),
  record_status     text NOT NULL DEFAULT 'active',
  company_id        uuid,
  recorded_by       uuid NOT NULL,
  change_request_id uuid,
  UNIQUE (id, version),
  CONSTRAINT uuid_is_v4 CHECK (substr(id::text, 15, 1) = '4'),
  CONSTRAINT version_positive CHECK (version >= 1),
  CONSTRAINT valid_order CHECK (valid_to IS NULL OR valid_to > valid_from),
  CONSTRAINT status_known CHECK (record_status IN ('active', 'voided'))
);

CREATE TABLE reference_meta (
  table_name   text PRIMARY KEY,
  is_reference boolean NOT NULL,
  scoped       boolean NOT NULL,
  immutable    text[]  NOT NULL,
  refs         jsonb   NOT NULL          -- {"column": "referenced_table"}
);
GRANT SELECT ON reference_meta TO faravar_app;

-- -------------------------------------------------------------- audit log
CREATE TABLE audit_log (
  seq           bigint PRIMARY KEY,
  at            timestamptz NOT NULL,
  actor_user_id uuid,
  company_id    uuid,
  action        text NOT NULL,
  table_name    text,
  row_id        bigint,
  record_id     uuid,
  payload       jsonb NOT NULL DEFAULT '{}',
  prev_hash     text NOT NULL,
  hash          text NOT NULL
);
CREATE INDEX ON audit_log (record_id);
CREATE INDEX ON audit_log (action, at);

CREATE FUNCTION audit_hash(prev text, seq bigint, at timestamptz, actor uuid, company uuid,
                           action text, tbl text, rid bigint, rec uuid, payload jsonb)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT encode(sha256(convert_to(concat_ws('|', prev, seq, extract(epoch FROM at)::text,
    coalesce(actor::text, '-'), coalesce(company::text, '-'), action, coalesce(tbl, '-'),
    coalesce(rid::text, '-'), coalesce(rec::text, '-'), payload::text), 'UTF8')), 'hex') $$;

CREATE FUNCTION audit_append(action text, company uuid, tbl text, rid bigint, rec uuid, payload jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
DECLARE last_seq bigint; last_hash text; now_at timestamptz; actor uuid := app_user_id();
BEGIN
  -- One writer at a time keeps the chain linear; held until commit.
  PERFORM pg_advisory_xact_lock(727274);
  SELECT a.seq, a.hash INTO last_seq, last_hash FROM audit_log a ORDER BY a.seq DESC LIMIT 1;
  last_seq := coalesce(last_seq, 0) + 1;
  last_hash := coalesce(last_hash, 'genesis');
  now_at := clock_timestamp();
  INSERT INTO audit_log VALUES (last_seq, now_at, actor, company, action, tbl, rid, rec, payload, last_hash,
    audit_hash(last_hash, last_seq, now_at, actor, company, action, tbl, rid, rec, payload));
END $$;
REVOKE ALL ON FUNCTION audit_append(text, uuid, text, bigint, uuid, jsonb) FROM PUBLIC;

-- The only audit entry point the application has. It cannot pretend to be a data insert.
CREATE FUNCTION audit_write(action text, company uuid, payload jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
BEGIN
  IF action = 'insert' THEN
    RAISE EXCEPTION 'رویداد درج را فقط خود پایگاه داده ثبت می‌کند' USING ERRCODE = 'FV403';
  END IF;
  PERFORM audit_append(action, company, NULL, NULL, NULL, payload);
END $$;

CREATE FUNCTION audit_verify() RETURNS bigint
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
DECLARE r audit_log; prev text := 'genesis'; expected bigint := 1;
BEGIN
  FOR r IN SELECT * FROM audit_log ORDER BY seq LOOP
    IF r.seq <> expected OR r.prev_hash <> prev
       OR r.hash <> audit_hash(prev, r.seq, r.at, r.actor_user_id, r.company_id, r.action,
                               r.table_name, r.row_id, r.record_id, r.payload) THEN
      RETURN expected;
    END IF;
    prev := r.hash; expected := expected + 1;
  END LOOP;
  RETURN NULL;
END $$;

-- ---------------------------------------------------------------- guards
CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'حذف یا بازنویسی «%» ممنوع است؛ از ابطال مستند استفاده کنید', TG_TABLE_NAME
    USING ERRCODE = 'FV403';
END $$;

CREATE FUNCTION dependents_of(tbl text, target uuid) RETURNS TABLE (table_name text, n bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
DECLARE m record; is_array boolean;
BEGIN
  FOR m IN SELECT rm.table_name AS t, r.key AS col FROM reference_meta rm, jsonb_each_text(rm.refs) r
           WHERE r.value = tbl ORDER BY 1, 2 LOOP
    SELECT a.attndims > 0 INTO is_array FROM pg_attribute a
      WHERE a.attrelid = format('faravar.%I', m.t)::regclass AND a.attname = m.col;
    EXECUTE format(CASE WHEN is_array THEN 'SELECT count(*) FROM %I WHERE $1 = ANY (%I)'
                        ELSE 'SELECT count(*) FROM %I WHERE %I = $1' END, 'v_' || m.t, m.col)
      INTO n USING target;
    IF n > 0 THEN table_name := m.t; RETURN NEXT; END IF;
  END LOOP;
END $$;

-- BEFORE INSERT on every versioned table. Args: immutable columns.
CREATE FUNCTION stamp_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
DECLARE
  prev jsonb; cur jsonb; col text; deps text;
  common text[] := ARRAY['row_id','id','version','valid_from','valid_to','tx_at','record_status',
                         'company_id','recorded_by','change_request_id'];
BEGIN
  IF app_user_id() IS NULL THEN
    RAISE EXCEPTION 'ثبت بدون کاربر شناخته‌شده ممکن نیست' USING ERRCODE = 'FV403';
  END IF;
  PERFORM pg_advisory_xact_lock(id_lock(NEW.id));
  NEW.tx_at := clock_timestamp();
  NEW.recorded_by := app_user_id();

  EXECUTE format('SELECT to_jsonb(t) FROM %I t WHERE id = $1 ORDER BY version DESC LIMIT 1', TG_TABLE_NAME)
    INTO prev USING NEW.id;

  IF prev IS NULL THEN
    IF NEW.version <> 1 OR NEW.record_status <> 'active' THEN
      RAISE EXCEPTION 'نسخهٔ نخست باید شمارهٔ ۱ و فعال باشد' USING ERRCODE = 'FV409';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.version <> (prev->>'version')::int + 1 THEN
    RAISE EXCEPTION 'این رکورد در این میان تغییر کرده است؛ نسخهٔ جاری % است', prev->>'version'
      USING ERRCODE = 'FV409';
  END IF;
  IF prev->>'record_status' = 'voided' THEN
    RAISE EXCEPTION 'رکورد ابطال‌شده نسخهٔ تازه نمی‌گیرد' USING ERRCODE = 'FV422';
  END IF;

  cur := to_jsonb(NEW);
  FOREACH col IN ARRAY (TG_ARGV[0]::text[] || ARRAY['company_id']) LOOP
    IF cur->col IS DISTINCT FROM prev->col THEN
      RAISE EXCEPTION 'ستون «%» پس از ثبت تغییر نمی‌کند', col USING ERRCODE = 'FV422';
    END IF;
  END LOOP;

  IF NEW.record_status = 'voided' THEN
    IF (cur - common) <> (prev - common) THEN
      RAISE EXCEPTION 'ابطال نباید محتوای رکورد را تغییر دهد' USING ERRCODE = 'FV422';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM v_change_request c WHERE c.id = NEW.change_request_id AND c.kind = 'void'
                     AND c.approval_status = 'approved' AND c.target_table = TG_TABLE_NAME
                     AND c.target_id = NEW.id) THEN
      RAISE EXCEPTION 'ابطال بدون درخواست تأییدشده ممکن نیست' USING ERRCODE = 'FV422';
    END IF;
    SELECT string_agg(d.table_name || ' (' || d.n || ')', '، ') INTO deps
      FROM dependents_of(TG_TABLE_NAME, NEW.id) d;
    IF deps IS NOT NULL THEN
      RAISE EXCEPTION 'رکوردهای فعالی به این رکورد وابسته‌اند: %', deps USING ERRCODE = 'FV422';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- BEFORE INSERT. Arg: refs jsonb. Runs with the caller's rights, so RLS decides what may be referenced.
CREATE FUNCTION check_refs() RETURNS trigger LANGUAGE plpgsql SET search_path = faravar, pg_temp AS $$
DECLARE cur jsonb := to_jsonb(NEW); r record; target uuid; ok boolean; ids jsonb;
BEGIN
  IF NEW.record_status = 'voided' THEN RETURN NEW; END IF;
  FOR r IN SELECT key, value FROM jsonb_each_text(TG_ARGV[0]::jsonb) LOOP
    ids := cur->r.key;
    IF ids IS NULL OR ids = 'null'::jsonb THEN CONTINUE; END IF;
    IF jsonb_typeof(ids) <> 'array' THEN ids := jsonb_build_array(ids); END IF;
    FOR target IN SELECT x::uuid FROM jsonb_array_elements_text(ids) x LOOP
      PERFORM pg_advisory_xact_lock_shared(id_lock(target));
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE id = $1)', 'v_' || r.value) INTO ok USING target;
      IF NOT ok THEN
        RAISE EXCEPTION 'مرجع «%» پیدا نشد یا ابطال شده است (%)', r.key, target USING ERRCODE = 'FV422';
      END IF;
    END LOOP;
  END LOOP;
  RETURN NEW;
END $$;

CREATE FUNCTION audit_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
DECLARE cur jsonb := to_jsonb(NEW);
BEGIN
  IF coalesce((cur->>'sensitivity')::int, 0) >= 2 THEN
    cur := cur || '{"value": "[محرمانه]"}';
  END IF;
  PERFORM audit_append('insert', NEW.company_id, TG_TABLE_NAME, NEW.row_id, NEW.id, cur);
  RETURN NULL;
END $$;

-- Turns a table made with (LIKE ref_base INCLUDING ALL) into a guarded versioned table.
CREATE PROCEDURE setup_reference(tbl text, p_scoped boolean, p_immutable text[] DEFAULT '{}',
                                 p_refs jsonb DEFAULT '{}', p_is_reference boolean DEFAULT true,
                                 p_extra_policy text DEFAULT 'true')
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO reference_meta VALUES (tbl, p_is_reference, p_scoped, p_immutable, p_refs);
  EXECUTE format('CREATE TRIGGER a_stamp BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION stamp_row(%L)', tbl, p_immutable);
  EXECUTE format('CREATE TRIGGER b_refs BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION check_refs(%L)', tbl, p_refs);
  EXECUTE format('CREATE TRIGGER z_audit AFTER INSERT ON %I FOR EACH ROW EXECUTE FUNCTION audit_insert()', tbl);
  EXECUTE format('CREATE TRIGGER no_mutation BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_mutation()', tbl);
  EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation()', tbl);
  IF NOT p_scoped THEN
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT holding_wide CHECK (company_id IS NULL)', tbl);
  END IF;
  EXECUTE format('CREATE VIEW %I WITH (security_invoker = true) AS SELECT * FROM
     (SELECT DISTINCT ON (id) * FROM %I ORDER BY id, version DESC) s WHERE record_status = ''active''', 'v_' || tbl, tbl);
  EXECUTE format($f$CREATE FUNCTION %1$I(known timestamptz DEFAULT clock_timestamp(), valid timestamptz DEFAULT clock_timestamp())
     RETURNS SETOF %2$I LANGUAGE sql STABLE SET search_path = faravar, pg_temp AS $q$
       SELECT s.* FROM (SELECT DISTINCT ON (t.id) t.* FROM %2$I t
                         WHERE t.tx_at <= known AND t.valid_from <= valid ORDER BY t.id, t.version DESC) s
        WHERE (s.valid_to IS NULL OR s.valid_to > valid)
          AND NOT EXISTS (SELECT 1 FROM %2$I z WHERE z.id = s.id AND z.record_status = 'voided' AND z.tx_at <= known) $q$ $f$,
     tbl || '_as_of', tbl);
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('CREATE POLICY r ON %I FOR SELECT TO faravar_app USING (%s AND (%s))', tbl,
    CASE WHEN p_scoped THEN 'can_read_company(company_id)' ELSE 'app_user_id() IS NOT NULL' END, p_extra_policy);
  EXECUTE format('CREATE POLICY w ON %I FOR INSERT TO faravar_app WITH CHECK (%s AND (%s))', tbl,
    CASE WHEN p_scoped THEN 'can_write_company(company_id)' ELSE 'app_user_id() IS NOT NULL' END, p_extra_policy);
  EXECUTE format('GRANT SELECT, INSERT ON %I TO faravar_app', tbl);
  EXECUTE format('GRANT SELECT ON %I TO faravar_app', 'v_' || tbl);
END $$;

INSERT INTO reference_meta VALUES ('audit_log', true, true, '{}', '{}');
CREATE TRIGGER no_mutation BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY r ON audit_log FOR SELECT TO faravar_app USING (can_read_company(company_id));
GRANT SELECT ON audit_log TO faravar_app;
