-- Isolated Test installation. The protected service owns access to this mapping.
BEGIN;
CREATE TABLE IF NOT EXISTS comind_chist_console_test.chat_branch (
  owner_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES comind.cm_project(project_id),
  source_ref jsonb NOT NULL,
  conv_id uuid NOT NULL UNIQUE REFERENCES comind.cm_conversation(conv_id),
  PRIMARY KEY (owner_id, project_id, source_ref)
);
REVOKE ALL ON comind_chist_console_test.chat_branch FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION comind_chist_console_test.preserve_chat_branch() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Certified chat source bindings are immutable';
END $$;
REVOKE ALL ON FUNCTION comind_chist_console_test.preserve_chat_branch() FROM PUBLIC;
CREATE OR REPLACE TRIGGER preserve_chat_branch BEFORE UPDATE OR DELETE OR TRUNCATE
ON comind_chist_console_test.chat_branch FOR EACH STATEMENT
EXECUTE FUNCTION comind_chist_console_test.preserve_chat_branch();
COMMIT;
