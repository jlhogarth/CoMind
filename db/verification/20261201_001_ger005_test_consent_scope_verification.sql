-- Administrator readback only. No simulated hosted sessions or writes.
SELECT
  count(*) FILTER (WHERE binding_id IS NULL AND auth_subject IS NULL AND request_id IS NULL) AS legacy_receipts,
  count(*) FILTER (WHERE binding_id IS NOT NULL AND auth_subject IS NOT NULL AND request_id IS NOT NULL) AS scoped_receipts,
  count(*) AS total_receipts,
  (SELECT count(*) FROM comind.cm_actor a
    CROSS JOIN LATERAL comind.cm_ger005_test_identity_for_actor(a.actor_id) b
    WHERE a.handle='prism-ger-005-synthetic-test-actor') AS authoritative_bindings,
  (SELECT count(r.item_value) FROM comind.cm_actor a
    CROSS JOIN LATERAL comind.cm_ger005_test_read_eligibility(a.actor_id) r
    WHERE a.handle='prism-ger-005-synthetic-test-actor') AS eligible_items,
  NOT has_function_privilege('authenticated','public.cm_ger005_test_consent_decide(text)','EXECUTE')
    AND has_function_privilege('authenticated','public.cm_ger005_test_consent_decide(text,uuid,uuid)','EXECUTE')
    AND NOT has_function_privilege('anon','public.cm_ger005_test_consent_decide(text,uuid,uuid)','EXECUTE')
    AND NOT has_function_privilege('service_role','public.cm_ger005_test_consent_decide(text,uuid,uuid)','EXECUTE')
    AND NOT has_function_privilege('authenticated','comind.cm_ger005_test_bound_consent_scope()','EXECUTE')
    AND NOT has_table_privilege('authenticated','comind.cm_ger005_test_consent_event','SELECT') AS grants_verified
FROM comind.cm_ger005_test_consent_event;
