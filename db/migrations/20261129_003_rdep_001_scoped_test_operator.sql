BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='comind_research_operator') THEN
    CREATE ROLE comind_research_operator NOLOGIN NOINHERIT;
  END IF;
END
$$;
GRANT USAGE ON SCHEMA comind, comind_pm TO comind_research_operator;
GRANT SELECT ON comind.cm_research_providers TO comind_research_operator;
GRANT SELECT ON comind.cm_research_refs TO comind_research_operator;
GRANT INSERT (title,url,document_identifier,publisher,source_kind,authority_level,lifecycle_status,metadata)
  ON comind.cm_research_refs TO comind_research_operator;
GRANT UPDATE (source_link_id,research_session_id)
  ON comind.cm_research_refs TO comind_research_operator;
GRANT SELECT, INSERT, UPDATE ON comind_pm.pm_research_sessions TO comind_research_operator;
GRANT SELECT, INSERT ON comind_pm.pm_links TO comind_research_operator;
GRANT SELECT ON comind_pm.pm_projects TO comind_research_operator;
GRANT comind_research_operator TO postgres;
COMMIT;
