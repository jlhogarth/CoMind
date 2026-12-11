-- Only on an isolated empty PostgreSQL 17 database, from psql.
\set ON_ERROR_STOP on
\ir cfr_project_schema.sql
\ir cfr_project_dependencies.sql
\ir cfr_project_fixture.sql
\ir ../operations/cfr_project_hold_test.sql
\ir ../operations/cfr_project_hold_test.sql
\ir ../operations/cfr_project_sweep_test.sql
\ir cfr_project_scenarios.sql
\ir cfr_project_hold_test.sql
