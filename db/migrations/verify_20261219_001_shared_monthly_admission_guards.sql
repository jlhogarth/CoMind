BEGIN;

DO $$
DECLARE
    provider bigint;
    envelope bigint;
    target_environment text;
    policy text := 'comind-shared-test-monthly-usd';
    month_start timestamptz := date_trunc('month', now(), 'America/Indiana/Indianapolis');
    month_end timestamptz := (date_trunc('month', now() AT TIME ZONE 'America/Indiana/Indianapolis')
        + interval '1 month') AT TIME ZONE 'America/Indiana/Indianapolis';
    policy_end timestamptz;
    failed_constraint text;
    result record;
BEGIN
    IF current_database() <> 'comind_ci' THEN RAISE EXCEPTION 'requires isolated comind_ci'; END IF;
    SELECT id INTO STRICT provider FROM public.comind_service_providers WHERE provider_code = 'openai';
    INSERT INTO public.comind_workflow_cost_envelopes (
        owner_agent_id, objective, environment, capability_level, estimated_cost,
        soft_limit_amount, hard_limit_amount, max_iterations, max_duration_seconds, status
    )
    SELECT id, 'Shared monthly admission guard verification', 'test', 2, 0, 8, 10, 4, 300, 'authorized'
    FROM public.agents WHERE name = 'FinOps and Resource Governor' RETURNING id INTO STRICT envelope;

    FOREACH target_environment IN ARRAY ARRAY['test','development'] LOOP
        UPDATE public.comind_workflow_cost_envelopes SET environment = target_environment WHERE id = envelope;
        BEGIN
            PERFORM public.comind_reserve_cost(envelope, provider, NULL, 'legacy-reservation', 6);
            RAISE EXCEPTION 'Legacy reservation bypassed the monthly gate in %', target_environment;
        EXCEPTION WHEN feature_not_supported THEN
            IF SQLERRM <> 'Development and Test reservations require shared paid-provider admission' THEN RAISE; END IF;
        END;
    END LOOP;

    FOREACH policy_end IN ARRAY ARRAY[NULL::timestamptz, month_end + interval '1 second'] LOOP
        BEGIN
            INSERT INTO public.comind_budget_policies (
                policy_name, environment, period_type, soft_limit_amount, hard_limit_amount, effective_from, effective_until
            ) VALUES (policy, 'test', 'monthly', 8, 10, month_start, policy_end);
            RAISE EXCEPTION 'Active policy accepted an unbounded or cross-month reconciliation period';
        EXCEPTION WHEN check_violation THEN
            GET STACKED DIAGNOSTICS failed_constraint = CONSTRAINT_NAME;
            IF failed_constraint <> 'comind_shared_monthly_policy_window_ck' THEN RAISE; END IF;
        END;
    END LOOP;

    INSERT INTO public.comind_budget_policies (
        policy_name, environment, period_type, soft_limit_amount, hard_limit_amount, effective_from, effective_until
    ) VALUES (policy, 'test', 'monthly', 8, 10,
        date_trunc('month', month_start - interval '1 second', 'America/Indiana/Indianapolis'), month_start);
    SELECT * INTO STRICT result FROM public.comind_reserve_paid_provider_cost(envelope, provider, NULL, 'monthly', 'guard-proof', 6);
    IF result.approved THEN RAISE EXCEPTION 'Previous reconciliation month authorized a new reservation'; END IF;

    UPDATE public.comind_budget_policies SET effective_from = month_start, effective_until = month_end
    WHERE policy_name = policy;
    SELECT * INTO STRICT result FROM public.comind_reserve_paid_provider_cost(envelope, provider, NULL, 'monthly', 'guard-proof', 6);
    IF NOT result.approved OR result.remaining_budget <> 4 THEN RAISE EXCEPTION 'Current month admission failed: %', result; END IF;

    UPDATE public.comind_workflow_cost_envelopes SET environment = 'staging' WHERE id = envelope;
    SELECT * INTO STRICT result FROM public.comind_reserve_cost(envelope, provider, NULL, 'legacy-staging', 1);
    IF NOT result.approved THEN RAISE EXCEPTION 'Legacy staging behavior changed'; END IF;
END $$;

ROLLBACK;
