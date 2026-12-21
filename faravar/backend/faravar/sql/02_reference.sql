SET search_path = faravar, public;

-- ---------------------------------------------------------------- system
CREATE TABLE company (LIKE ref_base INCLUDING ALL,
  name text NOT NULL, kind text NOT NULL DEFAULT 'subsidiary' CHECK (kind IN ('holding', 'subsidiary')));

CREATE TABLE app_user (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE, full_name text NOT NULL, password_hash text NOT NULL,
  entity_id uuid, clearance int NOT NULL DEFAULT 0 CHECK (clearance BETWEEN 0 AND 3),
  is_active boolean NOT NULL DEFAULT true, token_version int NOT NULL DEFAULT 1,
  failed_logins int NOT NULL DEFAULT 0, locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE user_company_role (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_user(id), company_id uuid,     -- NULL: the whole holding
  role text NOT NULL CHECK (role IN ('holding_admin','company_admin','registrar','approver','analyst','viewer')),
  granted_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
  CHECK (role <> 'holding_admin' OR company_id IS NULL));
GRANT SELECT, INSERT, UPDATE ON app_user, user_company_role TO faravar_app;

CREATE TABLE rule_config (LIKE ref_base INCLUDING ALL,
  key text NOT NULL, title text NOT NULL, rfp_section text, value jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('undefined', 'defined')));

-- ------------------------------------------------- 24 reference tables (audit_log is in 01)
CREATE TABLE entity (LIKE ref_base INCLUDING ALL,
  ontological_kind text NOT NULL CHECK (ontological_kind IN ('capital', 'process')),
  display_name text NOT NULL CHECK (btrim(display_name) <> ''), name_normalized text NOT NULL, note text);
CREATE INDEX ON entity (name_normalized);

CREATE TABLE taxonomy_concept (LIKE ref_base INCLUDING ALL,
  code text NOT NULL, name_fa text NOT NULL, name_en text,
  level text NOT NULL CHECK (level IN ('class', 'subclass', 'type')), definition text);

CREATE TABLE taxonomy_edge (LIKE ref_base INCLUDING ALL,
  parent_concept_id uuid NOT NULL, child_concept_id uuid NOT NULL,
  edge_type text NOT NULL DEFAULT 'is_a' CHECK (edge_type = 'is_a'), CHECK (parent_concept_id <> child_concept_id));

CREATE TABLE classification_link (LIKE ref_base INCLUDING ALL,
  entity_id uuid NOT NULL, concept_id uuid NOT NULL, evidence_id uuid);
CREATE INDEX ON classification_link (entity_id);

CREATE TABLE relation (LIKE ref_base INCLUDING ALL,
  relation_type text NOT NULL CHECK (relation_type IN ('shareholder','ceo','consultant','competitor','supplier',
    'customer','employment','partner','part_of','owns','bom_component','authority_grant','located_at','produced_by','knowledge_doc','other')),
  subject_entity_id uuid NOT NULL, object_entity_id uuid, role_label text,
  rights jsonb NOT NULL DEFAULT '{}', quantity numeric, unit text, evidence_id uuid,
  relation_state text NOT NULL DEFAULT 'active' CHECK (relation_state IN ('active', 'suspended')),
  -- Without an object the other side is the company the record belongs to.
  CONSTRAINT relation_has_other_side CHECK (relation_type = 'authority_grant' OR
    num_nonnulls(object_entity_id, role_label, company_id) >= 1),
  CONSTRAINT relation_to_self CHECK (subject_entity_id IS DISTINCT FROM object_entity_id),
  CONSTRAINT bom_needs_quantity CHECK (relation_type <> 'bom_component' OR (quantity > 0 AND unit IS NOT NULL)),
  CONSTRAINT relation_needs_object CHECK (relation_type NOT IN ('part_of','bom_component','located_at','owns','produced_by') OR object_entity_id IS NOT NULL),
  CHECK (relation_type <> 'other' OR role_label IS NOT NULL),
  CONSTRAINT authority_needs_actions CHECK (relation_type <> 'authority_grant' OR
         (jsonb_typeof(rights->'actions') = 'array' AND jsonb_array_length(rights->'actions') > 0)),
  CHECK (rights->'share_percent' IS NULL OR (rights->>'share_percent')::numeric BETWEEN 0 AND 100));
CREATE INDEX ON relation (subject_entity_id);
CREATE INDEX ON relation (object_entity_id);

CREATE TABLE evidence (LIKE ref_base INCLUDING ALL,
  kind text NOT NULL CHECK (kind IN ('document','measurement','photo','drawing','system_record','knowledge','lesson')),
  title text NOT NULL, uri text, sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$'), file_name text, media_type text,
  source text, captured_at timestamptz, description text,
  entity_id uuid, process_def_id uuid, value_case_id uuid);
CREATE INDEX ON evidence (value_case_id);

CREATE TABLE attribute_claim (LIKE ref_base INCLUDING ALL,
  entity_id uuid NOT NULL, attribute_key text NOT NULL, value jsonb, unit text,
  value_state text NOT NULL DEFAULT 'known' CHECK (value_state IN ('known','unknown','not_applicable')),
  sensitivity int NOT NULL DEFAULT 0 CHECK (sensitivity BETWEEN 0 AND 3), legal_basis text, evidence_id uuid,
  CONSTRAINT known_has_value CHECK ((value_state = 'known') = (value IS NOT NULL AND value <> 'null'::jsonb)),
  CONSTRAINT sensitive_needs_basis CHECK (sensitivity < 2 OR btrim(coalesce(legal_basis, '')) <> ''));
CREATE INDEX ON attribute_claim (entity_id);
CREATE INDEX ON attribute_claim (attribute_key, (value #>> '{}'));

CREATE TABLE capability (LIKE ref_base INCLUDING ALL,
  code text NOT NULL, name_fa text NOT NULL, scale text, unit text, method text, domain text,
  applies_to_kind text NOT NULL DEFAULT 'capital' CHECK (applies_to_kind IN ('capital','process','both')));

CREATE TABLE event (LIKE ref_base INCLUDING ALL,
  event_kind text NOT NULL DEFAULT 'environment', pestel_factor text CHECK (pestel_factor IN ('P','E','S','T','En','L')),
  title text NOT NULL, description text, severity int CHECK (severity BETWEEN 1 AND 5), evidence_id uuid);

CREATE TABLE intake (LIKE ref_base INCLUDING ALL,
  intake_kind text NOT NULL CHECK (intake_kind IN ('idea','capital','request','problem')),
  title text NOT NULL, description text, submitted_by_entity_id uuid, received_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE triage_decision (LIKE ref_base INCLUDING ALL,
  intake_id uuid NOT NULL, decision text NOT NULL CHECK (decision IN ('accept','reject','defer','merge')),
  reason text NOT NULL, merged_into_intake_id uuid, authority_relation_id uuid NOT NULL,
  CONSTRAINT merge_needs_target CHECK (decision <> 'merge' OR merged_into_intake_id IS NOT NULL));

CREATE TABLE value_case (LIKE ref_base INCLUDING ALL,
  case_kind text NOT NULL CHECK (case_kind IN ('initiative','arrangement')), intake_id uuid, parent_case_id uuid,
  title text NOT NULL, description text, workflow_step int CHECK (workflow_step BETWEEN 3 AND 8),
  lifecycle_stage int CHECK (lifecycle_stage BETWEEN 1 AND 5),
  dimensions jsonb NOT NULL DEFAULT '{}', bsc jsonb NOT NULL DEFAULT '{}', expected_nva numeric(20,0),
  authority_relation_id uuid,
  CHECK (case_kind <> 'initiative' OR (workflow_step IS NOT NULL AND lifecycle_stage IS NULL)),
  CHECK (case_kind <> 'arrangement' OR (lifecycle_stage IS NOT NULL AND workflow_step IS NULL)));

CREATE TABLE process_def (LIKE ref_base INCLUDING ALL,
  process_entity_id uuid NOT NULL,
  level text NOT NULL CHECK (level IN ('processing_system','production_system','opc','station','operation','atomic_step')),
  box_type text NOT NULL CONSTRAINT two_box_types CHECK (box_type IN ('processing','link')),
  fundamental_actions int[] NOT NULL CHECK (cardinality(fundamental_actions) > 0
     AND fundamental_actions <@ ARRAY[1,2,3,4,5,6,7,8,9,10]),
  name text NOT NULL, inputs_spec jsonb NOT NULL DEFAULT '[]', outputs_spec jsonb NOT NULL DEFAULT '[]',
  control_points jsonb NOT NULL DEFAULT '[]', nominal_capacity numeric CHECK (nominal_capacity >= 0), unit text);
CREATE INDEX ON process_def (process_entity_id);

CREATE TABLE branch (LIKE ref_base INCLUDING ALL,
  entity_id uuid NOT NULL, label text NOT NULL, parent_branch_id uuid, context jsonb NOT NULL DEFAULT '{}');

CREATE TABLE process_run (LIKE ref_base INCLUDING ALL,
  process_def_id uuid NOT NULL, process_def_version int NOT NULL, branch_id uuid, value_case_id uuid,
  run_status text NOT NULL DEFAULT 'planned' CHECK (run_status IN ('planned','running','done','cancelled')),
  started_at timestamptz, ended_at timestamptz, note text,
  CONSTRAINT run_times_in_order CHECK (ended_at IS NULL OR started_at IS NOT NULL AND ended_at >= started_at),
  CONSTRAINT done_run_has_end CHECK (run_status <> 'done' OR ended_at IS NOT NULL),
  CONSTRAINT running_run_has_start CHECK (run_status <> 'running' OR started_at IS NOT NULL));
CREATE INDEX ON process_run (value_case_id);

CREATE TABLE participation (LIKE ref_base INCLUDING ALL,
  run_id uuid NOT NULL, entity_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('input','output','resource','operator','energy','tool','knowledge')),
  document_kind text CHECK (document_kind IN ('receipt','issue')), document_no text,
  quantity numeric CHECK (quantity >= 0), unit text,
  value_amount numeric(20,0) CHECK (value_amount >= 0),
  value_state text NOT NULL CHECK (value_state IN ('known','unknown','not_applicable')),
  depreciation_amount numeric(20,0) CHECK (depreciation_amount >= 0),
  depreciation_state text NOT NULL CHECK (depreciation_state IN ('known','unknown','not_applicable')),
  accepted boolean,
  CHECK ((value_state = 'known') = (value_amount IS NOT NULL)),
  CHECK ((depreciation_state = 'known') = (depreciation_amount IS NOT NULL)),
  CONSTRAINT documents_on_flow CHECK (document_kind IS NULL OR role IN ('input','output')),
  CHECK (accepted IS NULL OR role = 'output'));
CREATE INDEX ON participation (run_id);
CREATE INDEX ON participation (entity_id);

CREATE TABLE lineage (LIKE ref_base INCLUDING ALL,
  source_entity_id uuid NOT NULL, output_entity_id uuid NOT NULL, run_id uuid,
  lineage_type text NOT NULL CHECK (lineage_type IN ('made_from','derived_from','split_from','merged_into')),
  quantity numeric, unit text, CHECK (source_entity_id <> output_entity_id));
CREATE INDEX ON lineage (source_entity_id);
CREATE INDEX ON lineage (output_entity_id);

CREATE TABLE observation (LIKE ref_base INCLUDING ALL,
  subject_entity_id uuid, subject_run_id uuid, capability_id uuid, attribute_key text,
  value jsonb, unit text, value_state text NOT NULL DEFAULT 'known' CHECK (value_state IN ('known','unknown')),
  method text NOT NULL, source text NOT NULL, reliability text NOT NULL CHECK (reliability IN ('A','B','C','D')),
  purpose text NOT NULL DEFAULT 'measurement' CHECK (purpose IN ('measurement','valuation','vrio','environment','depreciation')),
  event_id uuid, environment_observation_id uuid, evidence_id uuid,
  CONSTRAINT observation_has_subject CHECK (num_nonnulls(subject_entity_id, subject_run_id) >= 1), CONSTRAINT one_measured_thing CHECK (num_nonnulls(capability_id, attribute_key) = 1),
  CHECK ((value_state = 'known') = (value IS NOT NULL AND value <> 'null'::jsonb)),
  CONSTRAINT environment_has_event CHECK (purpose <> 'environment' OR event_id IS NOT NULL),
  CONSTRAINT depreciation_has_environment CHECK (purpose <> 'depreciation' OR environment_observation_id IS NOT NULL));
CREATE INDEX ON observation (subject_entity_id);

CREATE TABLE capability_state (LIKE ref_base INCLUDING ALL,
  subject_entity_id uuid NOT NULL, capability_id uuid,
  state_kind text NOT NULL CHECK (state_kind IN ('potential','performance','vrio')),
  value_num numeric, value jsonb, unit text, acceptance_rule text NOT NULL,
  observation_ids uuid[] NOT NULL CONSTRAINT needs_observation CHECK (cardinality(observation_ids) > 0),
  CHECK (state_kind = 'vrio' OR (capability_id IS NOT NULL AND value_num IS NOT NULL)),
  CHECK (state_kind <> 'vrio' OR value IS NOT NULL));
CREATE INDEX ON capability_state (subject_entity_id);

CREATE TABLE allocation (LIKE ref_base INCLUDING ALL,
  value_case_id uuid NOT NULL, entity_id uuid NOT NULL, process_entity_id uuid NOT NULL, capability_id uuid,
  planned_quantity numeric CHECK (planned_quantity > 0), unit text,
  is_external boolean NOT NULL DEFAULT false, authority_relation_id uuid NOT NULL);
CREATE INDEX ON allocation (entity_id);

CREATE TABLE effect (LIKE ref_base INCLUDING ALL,
  value_case_id uuid, run_id uuid, beneficiary_entity_id uuid, title text NOT NULL,
  effect_kind text NOT NULL CHECK (effect_kind IN
    ('value_created','process_gain','shortfall_cost','opportunity','threat','strength','weakness')),
  polarity int NOT NULL CHECK (polarity IN (1, -1)), swot_quadrant text CHECK (swot_quadrant IN ('S','W','O','T')),
  value_concept text CHECK (value_concept IN ('created','added','intrinsic','inherited','net','reward_worthy')),
  amount numeric(20,0) CHECK (amount >= 0), baseline_from timestamptz, baseline_to timestamptz,
  boundary_key text, origin text NOT NULL DEFAULT 'internal' CHECK (origin IN ('internal','external')),
  acceptance_status text NOT NULL DEFAULT 'claimed' CHECK (acceptance_status IN ('claimed','accepted','rejected')),
  attribution jsonb NOT NULL DEFAULT '[]', evidence_id uuid, authority_relation_id uuid, decision_reason text,
  CHECK (num_nonnulls(value_case_id, run_id) >= 1),
  CHECK (swot_quadrant IS NULL OR polarity = CASE WHEN swot_quadrant IN ('S','O') THEN 1 ELSE -1 END),
  CONSTRAINT accepted_effect_is_documented CHECK (acceptance_status <> 'accepted' OR
    (beneficiary_entity_id IS NOT NULL AND baseline_from IS NOT NULL AND baseline_to > baseline_from
     AND evidence_id IS NOT NULL AND btrim(coalesce(boundary_key, '')) <> '' AND authority_relation_id IS NOT NULL)));
CREATE INDEX ON effect (value_case_id);

CREATE TABLE reward_record (LIKE ref_base INCLUDING ALL,
  value_case_id uuid NOT NULL, effect_id uuid NOT NULL, recipient_entity_id uuid NOT NULL,
  coin_amount numeric(20,4) NOT NULL CHECK (coin_amount > 0), basis text NOT NULL, authority_relation_id uuid NOT NULL);

CREATE TABLE change_request (LIKE ref_base INCLUDING ALL,
  kind text NOT NULL CHECK (kind IN ('void','relation_change','taxonomy_change','intervention')),
  target_table text, target_id uuid, target_version int, reason text NOT NULL CHECK (btrim(reason) <> ''),
  payload jsonb NOT NULL DEFAULT '{}', requested_by uuid NOT NULL, approved_by uuid,
  approval_status text NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending','approved','rejected')),
  decision_reason text, authority_relation_id uuid, evidence_id uuid,
  intervention_type text CHECK (intervention_type IN ('process','project')),
  intervention_depth int CHECK (intervention_depth BETWEEN 1 AND 3), converted_to_process_def_id uuid,
  CONSTRAINT four_eyes CHECK (kind NOT IN ('void','taxonomy_change') OR approved_by IS DISTINCT FROM requested_by),
  CHECK (kind NOT IN ('void','taxonomy_change') OR (approval_status = 'pending') = (approved_by IS NULL)),
  CHECK (kind <> 'intervention' OR (intervention_type IS NOT NULL AND intervention_depth IS NOT NULL
     AND target_table IN ('process_run','process_def') AND authority_relation_id IS NOT NULL)),
  CHECK (converted_to_process_def_id IS NULL OR intervention_type = 'project'),
  CHECK (kind = 'taxonomy_change' OR (target_table IS NOT NULL AND target_id IS NOT NULL)));

CALL setup_reference('company', false, '{}', '{}', false);
CALL setup_reference('rule_config', false, '{key}', '{}', false);
CALL setup_reference('entity', false, '{ontological_kind}');
CALL setup_reference('evidence', true, '{kind,title,uri,sha256,file_name,media_type,source,captured_at,description,entity_id,process_def_id,value_case_id}',
  '{"entity_id":"entity","process_def_id":"process_def","value_case_id":"value_case"}');
CALL setup_reference('taxonomy_concept', false, '{level}');
CALL setup_reference('taxonomy_edge', false, '{parent_concept_id,child_concept_id}',
  '{"parent_concept_id":"taxonomy_concept","child_concept_id":"taxonomy_concept"}');
CALL setup_reference('classification_link', false, '{entity_id,concept_id}',
  '{"entity_id":"entity","concept_id":"taxonomy_concept","evidence_id":"evidence"}');
CALL setup_reference('relation', true, '{relation_type,subject_entity_id,object_entity_id}',
  '{"subject_entity_id":"entity","object_entity_id":"entity","evidence_id":"evidence"}');
CALL setup_reference('attribute_claim', true, '{entity_id,attribute_key,sensitivity}',
  '{"entity_id":"entity","evidence_id":"evidence"}', true, 'sensitivity <= app_clearance()');
CALL setup_reference('capability', false, '{code}');
CALL setup_reference('event', true, '{}', '{"evidence_id":"evidence"}');
CALL setup_reference('observation', true,
  '{subject_entity_id,subject_run_id,capability_id,attribute_key,value,unit,value_state,method,source,reliability,purpose,event_id,environment_observation_id}',
  '{"subject_entity_id":"entity","subject_run_id":"process_run","capability_id":"capability","event_id":"event","environment_observation_id":"observation","evidence_id":"evidence"}');
CALL setup_reference('capability_state', true, '{subject_entity_id,capability_id,state_kind}',
  '{"subject_entity_id":"entity","capability_id":"capability","observation_ids":"observation"}');
CALL setup_reference('process_def', true, '{process_entity_id,level}', '{"process_entity_id":"entity"}');
CALL setup_reference('process_run', true, '{process_def_id,process_def_version}',
  '{"process_def_id":"process_def","branch_id":"branch","value_case_id":"value_case"}');
CALL setup_reference('participation', true, '{run_id,entity_id,role}', '{"run_id":"process_run","entity_id":"entity"}');
CALL setup_reference('branch', true, '{entity_id}', '{"entity_id":"entity","parent_branch_id":"branch"}');
CALL setup_reference('lineage', true, '{source_entity_id,output_entity_id}',
  '{"source_entity_id":"entity","output_entity_id":"entity","run_id":"process_run"}');
CALL setup_reference('effect', true, '{value_case_id,run_id}',
  '{"value_case_id":"value_case","run_id":"process_run","beneficiary_entity_id":"entity","evidence_id":"evidence","authority_relation_id":"relation"}');
CALL setup_reference('change_request', true, '{kind,target_table,target_id,requested_by,intervention_type,intervention_depth}',
  '{"evidence_id":"evidence","authority_relation_id":"relation","converted_to_process_def_id":"process_def"}');
CALL setup_reference('intake', true, '{}', '{"submitted_by_entity_id":"entity"}');
CALL setup_reference('triage_decision', true, '{intake_id}',
  '{"intake_id":"intake","merged_into_intake_id":"intake","authority_relation_id":"relation"}');
CALL setup_reference('allocation', true, '{value_case_id,entity_id}',
  '{"value_case_id":"value_case","entity_id":"entity","process_entity_id":"entity","capability_id":"capability","authority_relation_id":"relation"}');
CALL setup_reference('value_case', true, '{case_kind,intake_id}',
  '{"intake_id":"intake","parent_case_id":"value_case","authority_relation_id":"relation"}');
CALL setup_reference('reward_record', true, '{value_case_id,effect_id,recipient_entity_id}',
  '{"value_case_id":"value_case","effect_id":"effect","recipient_entity_id":"entity","authority_relation_id":"relation"}');
