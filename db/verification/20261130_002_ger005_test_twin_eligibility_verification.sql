-- CoMind Test only. Read-only administrator verification, with no subject impersonation.
WITH fixture AS (
  SELECT case_id, subject_ref, case_payload->>'reference' AS evidence
  FROM comind.cm_epistemic_case
  WHERE case_key='ger-005b:test:atlas-release' AND environment='test'
    AND purpose='digital-twin-synthetic-test' AND case_payload->'synthetic'='true'::jsonb
), lineage AS (
  SELECT original.content->>'value' AS original_value, original.canonical_ref AS original_source,
    corrected.content->>'value' AS corrected_value, corrected.canonical_ref AS corrected_source,
    r.evidence_refs ? f.evidence AND original.source_refs ? f.evidence
      AND corrected.source_refs ? f.evidence AND original.valid_to=corrected.valid_from AS lineage_verified
  FROM fixture f
  JOIN comind.cm_epistemic_relationship r ON r.case_id=f.case_id AND r.predicate='supersedes'
  JOIN comind.cm_epistemic_object original ON original.case_id=f.case_id AND original.object_id=r.object_object_id
  JOIN comind.cm_epistemic_object corrected ON corrected.case_id=f.case_id AND corrected.object_id=r.subject_object_id
  WHERE original.object_key='ger-005b:test:atlas-release:original'
    AND corrected.object_key='ger-005b:test:atlas-release:corrected'
), bound_actor AS (
  SELECT a.actor_id
  FROM fixture f
  JOIN comind.cm_actor a ON f.subject_ref='actor:' || a.actor_id::text
  WHERE a.handle='prism-ger-005-synthetic-test-actor'
)
SELECT
  (SELECT count(*) FROM fixture) AS fixture_cases,
  (SELECT count(*) FROM comind.cm_epistemic_object o JOIN fixture f USING (case_id)) AS fixture_objects,
  (SELECT count(*) FROM comind.cm_epistemic_event e JOIN fixture f USING (case_id)) AS fixture_events,
  (SELECT count(*) FROM lineage) AS supersession_edges,
  (SELECT to_jsonb(l) FROM lineage l) AS lineage,
  (SELECT count(*) FROM comind.cm_ger005_test_consent_event e JOIN bound_actor a USING (actor_id)
    WHERE e.purpose='digital-twin-synthetic-test') AS consent_events,
  (SELECT to_jsonb(r) FROM bound_actor a CROSS JOIN LATERAL comind.cm_ger005_test_read_eligibility(a.actor_id) r) AS eligibility,
  has_function_privilege('authenticated','public.cm_ger005_test_twin_eligibility()','EXECUTE')
    AND NOT has_function_privilege('anon','public.cm_ger005_test_twin_eligibility()','EXECUTE')
    AND NOT has_function_privilege('service_role','public.cm_ger005_test_twin_eligibility()','EXECUTE')
    AND NOT has_function_privilege('authenticated','comind.cm_ger005_test_read_eligibility(uuid)','EXECUTE')
    AND NOT has_table_privilege('authenticated','comind.cm_epistemic_object','SELECT') AS caller_grants_verified;
