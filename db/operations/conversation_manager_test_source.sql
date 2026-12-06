BEGIN;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'comind_conversation_manager_reader') THEN
    CREATE ROLE comind_conversation_manager_reader NOLOGIN NOINHERIT NOSUPERUSER
      NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
  END IF;
END
$roles$;

CREATE SCHEMA IF NOT EXISTS comind_manager_source;
REVOKE ALL ON SCHEMA comind_manager_source FROM PUBLIC;
GRANT USAGE ON SCHEMA comind_manager_source TO comind_conversation_manager_reader;

CREATE OR REPLACE FUNCTION comind_manager_source.aed_coverage()
RETURNS TABLE (observed_at timestamptz, execution_count bigint, event_count bigint,
               latest_event_at timestamptz, latest_ingest_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
  SELECT statement_timestamp(), count(*), coalesce(sum(x.event_count), 0),
         max(x.last_at), max(x.created_at)
  FROM comind_pm.pm_aed_monitor_execution AS x
$function$;

REVOKE ALL ON FUNCTION comind_manager_source.aed_coverage() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION comind_manager_source.aed_coverage() TO comind_conversation_manager_reader;
COMMIT;
