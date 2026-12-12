BEGIN READ ONLY;
SET LOCAL ROLE comind_conversation_manager_reader;
DO $verify$
BEGIN
  IF NOT has_function_privilege(current_user, 'comind_manager_source.aed_coverage()', 'EXECUTE')
    OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'comind_pm' AND c.relname IN ('pm_aed_monitor_execution', 'pm_aed_monitor_event')
        AND has_table_privilege(current_user, c.oid, 'SELECT')
    )
    OR (SELECT count(*) FROM comind_manager_source.aed_coverage()) <> 1
  THEN RAISE EXCEPTION 'Conversation Manager Test source scope failed'; END IF;
END
$verify$;
SELECT * FROM comind_manager_source.aed_coverage();
ROLLBACK;
