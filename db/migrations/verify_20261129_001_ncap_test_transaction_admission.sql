DO $$
DECLARE v_missing text[];
BEGIN
  SELECT array_agg(name) INTO v_missing FROM (VALUES
    ('comind.cm_ncap_test_control'),
    ('comind.cm_ncap_test_claim'),
    ('comind.cm_paid_api_access_proposal'),
    ('public.comind_cost_reservations')
  ) AS required(name) WHERE to_regclass(name) IS NULL;
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'NCAP missing relations: %',v_missing; END IF;
  IF to_regprocedure('comind.cm_ncap_admit_test_request(uuid,text,text,text,text,numeric,bigint,bigint,integer,text,text)') IS NULL
    OR to_regprocedure('comind.cm_ncap_claim_test_dispatch(uuid,bigint)') IS NULL
    OR to_regprocedure('comind.cm_ncap_stop_test_scope(uuid,bigint,text)') IS NULL
    OR to_regprocedure('comind.cm_ncap_mark_test_uncertain(uuid)') IS NULL
    OR to_regprocedure('comind.cm_ncap_readback_test_reconciliation(uuid)') IS NULL THEN
    RAISE EXCEPTION 'NCAP missing admission/fence/stop/uncertain/reconciliation function';
  END IF;
  IF has_table_privilege('service_role','comind.cm_ncap_test_control','INSERT')
    OR has_table_privilege('service_role','comind.cm_ncap_test_control','UPDATE')
    OR has_table_privilege('authenticated','comind.cm_ncap_test_claim','SELECT')
    OR has_function_privilege('authenticated',
       'comind.cm_ncap_admit_test_request(uuid,text,text,text,text,numeric,bigint,bigint,integer,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'NCAP projection/dispatcher privileges are too broad';
  END IF;
  RAISE NOTICE 'NCAP Test admission structure and privilege verification passed';
END;
$$;
