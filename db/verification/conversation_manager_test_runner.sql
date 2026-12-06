BEGIN READ ONLY;
SET LOCAL ROLE comind_conversation_manager_worker;
DO $verify$
BEGIN
  IF NOT has_table_privilege(current_user, 'comind_manager_test.enrollment', 'SELECT')
    OR has_table_privilege(current_user, 'comind_manager_test.enrollment', 'UPDATE')
    OR has_table_privilege(current_user, 'comind_manager_test.function_receipt', 'DELETE')
    OR has_column_privilege(current_user, 'comind_manager_test.function_receipt', 'result', 'UPDATE')
    OR NOT has_table_privilege(current_user, 'comind_manager_test.monitor_gap', 'INSERT')
  THEN RAISE EXCEPTION 'Conversation Manager Test worker scope failed'; END IF;
END
$verify$;
SELECT source, observed_at FROM comind_manager_test.coverage_snapshot;
ROLLBACK;
