SET search_path = faravar, public;

-- Highest simultaneous planned load on a capital, across ALL companies. Returns totals only, so a company
-- learns that capacity is short without learning who else uses it.
CREATE FUNCTION allocation_load(p_entity uuid, p_capability uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (peak numeric, unit text, potential numeric, potential_unit text, unquantified bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
  WITH a AS (
    SELECT planned_quantity q, v.unit u, valid_from f, coalesce(valid_to, 'infinity') t FROM v_allocation v
     WHERE entity_id = p_entity AND capability_id IS NOT DISTINCT FROM p_capability
       AND tstzrange(valid_from, valid_to) && tstzrange(p_from, p_to)),
  points AS (SELECT DISTINCT greatest(f, p_from) x FROM a),
  loads AS (SELECT a.u, points.x, sum(a.q) s FROM points JOIN a ON a.f <= points.x AND a.t > points.x
             WHERE a.q IS NOT NULL GROUP BY 1, 2),
  peak AS (SELECT u, max(s) s FROM loads GROUP BY u),
  pot AS (SELECT value_num, c.unit FROM v_capability_state c WHERE subject_entity_id = p_entity
             AND state_kind = 'potential' AND capability_id = p_capability ORDER BY tx_at DESC LIMIT 1)
  SELECT peak.s, peak.u, pot.value_num, pot.unit, (SELECT count(*) FROM a WHERE q IS NULL)
    FROM peak FULL JOIN pot ON true $$;

-- Finds an existing entity by an identifier even if the claim itself is confidential; returns ids only.
CREATE FUNCTION find_by_identifier(p_key text, p_value text) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = faravar, pg_temp AS $$
  SELECT DISTINCT a.entity_id FROM attribute_claim a
   WHERE a.attribute_key = p_key AND a.value #>> '{}' = p_value AND a.record_status = 'active'
     AND p_key IN ('national_code', 'serial_no', 'item_code')
     AND NOT EXISTS (SELECT 1 FROM attribute_claim n WHERE n.id = a.id AND n.version > a.version) $$;

CREATE FUNCTION tehran_day(t timestamptz) RETURNS date LANGUAGE sql IMMUTABLE AS
  $$ SELECT (t AT TIME ZONE 'Asia/Tehran')::date $$;
COMMENT ON FUNCTION tehran_day IS 'Calendar day in Tehran';
