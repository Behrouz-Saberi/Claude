-- Rules that span more than one table. Definer rights: they must see every company's rows.
SET search_path = faravar, public;

CREATE FUNCTION rule_error(msg text, code text DEFAULT 'FV422') RETURNS void LANGUAGE plpgsql AS
  $$ BEGIN RAISE EXCEPTION '%', msg USING ERRCODE = code; END $$;

CREATE FUNCTION process_level_no(l text) RETURNS int LANGUAGE sql IMMUTABLE AS
  $$ SELECT array_position(ARRAY['processing_system','production_system','opc','station','operation','atomic_step'], l) $$;

CREATE FUNCTION entity_kind(e uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = faravar, pg_temp AS
  $$ SELECT ontological_kind FROM v_entity WHERE id = e $$;

CREATE FUNCTION rule_classification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
BEGIN
  IF entity_kind(NEW.entity_id) <> 'capital' THEN
    PERFORM rule_error('ردهٔ TAX فقط برای سرمایه است، نه فرآیند');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER c_rules BEFORE INSERT ON classification_link FOR EACH ROW
  WHEN (NEW.record_status = 'active') EXECUTE FUNCTION rule_classification();

CREATE FUNCTION rule_taxonomy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(727275);
  IF EXISTS (SELECT 1 FROM v_taxonomy_concept c WHERE c.code = NEW.code AND c.id <> NEW.id) THEN
    PERFORM rule_error('کد طبقه تکراری است: ' || NEW.code, 'FV409');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER c_rules BEFORE INSERT ON taxonomy_concept FOR EACH ROW
  WHEN (NEW.record_status = 'active') EXECUTE FUNCTION rule_taxonomy();

CREATE FUNCTION rule_taxonomy_edge() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(727275);
  IF EXISTS (WITH RECURSIVE up(id) AS (
       SELECT NEW.parent_concept_id
       UNION SELECT e.parent_concept_id FROM v_taxonomy_edge e JOIN up ON e.child_concept_id = up.id)
     SELECT 1 FROM up WHERE id = NEW.child_concept_id) THEN
    PERFORM rule_error('این پیوند در درخت طبقات حلقه می‌سازد');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER c_rules BEFORE INSERT ON taxonomy_edge FOR EACH ROW
  WHEN (NEW.record_status = 'active') EXECUTE FUNCTION rule_taxonomy_edge();

CREATE FUNCTION rule_capability() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(727276);
  IF EXISTS (SELECT 1 FROM v_capability c WHERE c.code = NEW.code AND c.id <> NEW.id) THEN
    PERFORM rule_error('کد قابلیت تکراری است: ' || NEW.code, 'FV409');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER c_rules BEFORE INSERT ON capability FOR EACH ROW
  WHEN (NEW.record_status = 'active') EXECUTE FUNCTION rule_capability();

CREATE FUNCTION rule_relation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
DECLARE child_level int; parent_level int; sk text; ok_ text;
BEGIN
  IF NEW.relation_type NOT IN ('part_of', 'bom_component') OR NEW.valid_to IS NOT NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(727277);
  sk := entity_kind(NEW.subject_entity_id); ok_ := entity_kind(NEW.object_entity_id);
  IF sk IS DISTINCT FROM ok_ THEN PERFORM rule_error('جزء و کل باید هر دو سرمایه یا هر دو فرآیند باشند'); END IF;
  IF NEW.relation_type = 'bom_component' AND sk <> 'capital' THEN
    PERFORM rule_error('فهرست اقلام ساخت فقط برای سرمایه است');
  END IF;
  -- subject is the part, object is the whole. Many wholes are allowed (banyan), cycles are not.
  IF EXISTS (WITH RECURSIVE up(id) AS (
       SELECT NEW.object_entity_id
       UNION SELECT r.object_entity_id FROM v_relation r JOIN up ON r.subject_entity_id = up.id
              WHERE r.relation_type = NEW.relation_type AND (r.valid_to IS NULL OR r.valid_to > clock_timestamp()))
     SELECT 1 FROM up WHERE id = NEW.subject_entity_id) THEN
    PERFORM rule_error('این پیوند حلقه می‌سازد');
  END IF;
  IF sk = 'process' THEN
    SELECT process_level_no(level) INTO child_level FROM v_process_def WHERE process_entity_id = NEW.subject_entity_id;
    SELECT process_level_no(level) INTO parent_level FROM v_process_def WHERE process_entity_id = NEW.object_entity_id;
    IF child_level IS NULL OR parent_level IS NULL THEN
      PERFORM rule_error('پیش از پیوند، برای هر دو فرآیند تعریف (PRC) ثبت کنید');
    ELSIF child_level <= parent_level THEN
      PERFORM rule_error('سطح فرآیند فرزند باید خردتر از والد باشد');
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER c_rules BEFORE INSERT ON relation FOR EACH ROW
  WHEN (NEW.record_status = 'active') EXECUTE FUNCTION rule_relation();

CREATE FUNCTION rule_process_def() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
BEGIN
  IF entity_kind(NEW.process_entity_id) <> 'process' THEN
    PERFORM rule_error('تعریف فرآیند فقط روی موجودیت از نوع فرآیند ثبت می‌شود');
  END IF;
  PERFORM pg_advisory_xact_lock(id_lock(NEW.process_entity_id));
  IF EXISTS (SELECT 1 FROM v_process_def d WHERE d.process_entity_id = NEW.process_entity_id AND d.id <> NEW.id) THEN
    PERFORM rule_error('این فرآیند تعریف دارد؛ نسخهٔ تازهٔ همان را ثبت کنید', 'FV409');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER c_rules BEFORE INSERT ON process_def FOR EACH ROW
  WHEN (NEW.record_status = 'active') EXECUTE FUNCTION rule_process_def();

CREATE FUNCTION rule_process_run() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
DECLARE l text;
BEGIN
  SELECT level INTO l FROM process_def WHERE id = NEW.process_def_id AND version = NEW.process_def_version;
  IF l IS NULL THEN PERFORM rule_error('این نسخه از تعریف فرآیند وجود ندارد'); END IF;
  IF l <> 'station' THEN PERFORM rule_error('اجرا فقط در سطح ایستگاه (مولکول) ثبت می‌شود'); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER c_rules BEFORE INSERT ON process_run FOR EACH ROW
  WHEN (NEW.record_status = 'active') EXECUTE FUNCTION rule_process_run();

CREATE FUNCTION rule_participation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
DECLARE run v_process_run;
BEGIN
  IF entity_kind(NEW.entity_id) <> 'capital' THEN PERFORM rule_error('فقط سرمایه در اجرا گمارده می‌شود'); END IF;
  SELECT * INTO run FROM v_process_run WHERE id = NEW.run_id;
  IF run.company_id IS DISTINCT FROM NEW.company_id THEN PERFORM rule_error('شرکت گماردن با شرکت اجرا یکی نیست'); END IF;
  IF run.run_status = 'cancelled' THEN PERFORM rule_error('اجرا لغو شده است'); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER c_rules BEFORE INSERT ON participation FOR EACH ROW
  WHEN (NEW.record_status = 'active') EXECUTE FUNCTION rule_participation();

CREATE FUNCTION rule_lineage() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
BEGIN
  IF entity_kind(NEW.source_entity_id) <> 'capital' OR entity_kind(NEW.output_entity_id) <> 'capital' THEN
    PERFORM rule_error('تبار میان سرمایه‌ها ثبت می‌شود');
  END IF;
  PERFORM pg_advisory_xact_lock(727278);
  IF EXISTS (WITH RECURSIVE up(id) AS (
       SELECT NEW.source_entity_id
       UNION SELECT l.source_entity_id FROM v_lineage l JOIN up ON l.output_entity_id = up.id)
     SELECT 1 FROM up WHERE id = NEW.output_entity_id) THEN
    PERFORM rule_error('ستانده نمی‌تواند نیای مبدأ خود باشد');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER c_rules BEFORE INSERT ON lineage FOR EACH ROW
  WHEN (NEW.record_status = 'active') EXECUTE FUNCTION rule_lineage();

CREATE FUNCTION rule_capability_state() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM v_observation o WHERE o.id = ANY (NEW.observation_ids)
              AND o.subject_entity_id IS DISTINCT FROM NEW.subject_entity_id) THEN
    PERFORM rule_error('مشاهدهٔ مرجع دربارهٔ موجودیت دیگری است');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER c_rules BEFORE INSERT ON capability_state FOR EACH ROW
  WHEN (NEW.record_status = 'active') EXECUTE FUNCTION rule_capability_state();

CREATE FUNCTION rule_change_request() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
DECLARE target jsonb;
BEGIN
  IF NEW.version = 1 AND NEW.requested_by <> app_user_id() THEN
    PERFORM rule_error('درخواست‌کننده باید همان کاربر جاری باشد', 'FV403');
  END IF;
  IF NEW.approved_by IS NOT NULL AND NEW.version > 1 AND NEW.approved_by <> app_user_id()
     AND NOT EXISTS (SELECT 1 FROM change_request p WHERE p.id = NEW.id AND p.approved_by = NEW.approved_by) THEN
    PERFORM rule_error('تأییدکننده باید همان کاربر جاری باشد', 'FV403');
  END IF;
  IF NEW.target_table IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM reference_meta m WHERE m.table_name = NEW.target_table AND m.table_name <> 'audit_log') THEN
      PERFORM rule_error('جدول هدف شناخته‌شده نیست');
    END IF;
    IF NEW.version = 1 THEN
      EXECUTE format('SELECT to_jsonb(t) FROM %I t WHERE id = $1', 'v_' || NEW.target_table) INTO target USING NEW.target_id;
      IF target IS NULL THEN PERFORM rule_error('رکورد هدف پیدا نشد یا ابطال شده است'); END IF;
      IF (target->>'company_id') IS NOT NULL AND (target->>'company_id')::uuid IS DISTINCT FROM NEW.company_id THEN
        PERFORM rule_error('درخواست باید در شرکت همان رکورد ثبت شود');
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER c_rules BEFORE INSERT ON change_request FOR EACH ROW
  WHEN (NEW.record_status = 'active') EXECUTE FUNCTION rule_change_request();

CREATE FUNCTION rule_reward() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
DECLARE e v_effect;
BEGIN
  SELECT * INTO e FROM v_effect WHERE id = NEW.effect_id;
  IF e.acceptance_status <> 'accepted' THEN PERFORM rule_error('پاداش فقط بر پایهٔ اثر پذیرفته‌شده ثبت می‌شود'); END IF;
  IF e.value_case_id IS DISTINCT FROM NEW.value_case_id THEN PERFORM rule_error('اثر به این پرونده تعلق ندارد'); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER c_rules BEFORE INSERT ON reward_record FOR EACH ROW
  WHEN (NEW.record_status = 'active') EXECUTE FUNCTION rule_reward();
