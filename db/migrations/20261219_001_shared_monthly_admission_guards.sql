-- #590 follow-up to the already applied shared admission migration. No policy seed.
BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_proc
        WHERE oid = to_regprocedure('public.comind_reserve_paid_provider_cost(bigint,bigint,uuid,text,text,numeric,timestamptz)')
          AND prosrc LIKE '%comind-shared-test-monthly-usd%'
    ) THEN
        RAISE EXCEPTION 'Shared monthly admission prerequisite missing';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conrelid = 'public.comind_budget_policies'::regclass
          AND conname = 'comind_shared_monthly_policy_window_ck'
    ) THEN
        -- The admission function already checks that the policy is effective now.
        -- Bound each active reconciliation to its Indianapolis calendar month.
        ALTER TABLE public.comind_budget_policies
            ADD CONSTRAINT comind_shared_monthly_policy_window_ck CHECK (
                policy_name <> 'comind-shared-test-monthly-usd' OR NOT active
                OR (
                    isfinite(effective_from) AND effective_until IS NOT NULL
                    AND isfinite(effective_until)
                    AND effective_until <= (
                        date_trunc('month', effective_from AT TIME ZONE 'America/Indiana/Indianapolis')
                        + INTERVAL '1 month'
                    ) AT TIME ZONE 'America/Indiana/Indianapolis'
                )
            );
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.comind_require_shared_paid_admission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    reservation_environment text;
BEGIN
    SELECT environment INTO STRICT reservation_environment
    FROM public.comind_workflow_cost_envelopes
    WHERE id = NEW.envelope_id
    FOR SHARE;

    IF reservation_environment IN ('development', 'test') THEN
        RAISE EXCEPTION 'Development and Test reservations require shared paid-provider admission'
            USING ERRCODE = 'feature_not_supported';
    END IF;
    RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.comind_require_shared_paid_admission() FROM PUBLIC, anon, authenticated;

-- The legacy reservation function inserts an active row. The governed
-- function inserts a reserved row after its shared and envelope checks.
CREATE OR REPLACE TRIGGER comind_require_shared_paid_admission
BEFORE INSERT ON public.comind_cost_reservations
FOR EACH ROW WHEN (NEW.status = 'active')
EXECUTE FUNCTION public.comind_require_shared_paid_admission();

COMMIT;
