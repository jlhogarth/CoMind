-- Isolated regression only. No provider, grant or persistent policy.
BEGIN;
DO $$
DECLARE
    a bigint; b bigint; p bigint; r record; first_id bigint;
BEGIN
    IF current_database() <> 'comind_ci' THEN RAISE EXCEPTION 'requires isolated comind_ci'; END IF;
    SELECT id INTO STRICT p FROM public.comind_service_providers WHERE provider_code='openai';
    INSERT INTO public.comind_workflow_cost_envelopes(owner_agent_id,objective,environment,
        capability_level,estimated_cost,soft_limit_amount,hard_limit_amount,max_iterations,max_duration_seconds,status)
    SELECT id,'shared-a','test',2,0,8,10,4,300,'authorized' FROM public.agents
        WHERE name='FinOps and Resource Governor' RETURNING id INTO STRICT a;
    INSERT INTO public.comind_workflow_cost_envelopes(owner_agent_id,objective,environment,
        capability_level,estimated_cost,soft_limit_amount,hard_limit_amount,max_iterations,max_duration_seconds,status)
    SELECT id,'shared-b','test',2,0,8,10,4,300,'authorized' FROM public.agents
        WHERE name='FinOps and Resource Governor' RETURNING id INTO STRICT b;
    SELECT * INTO STRICT r FROM public.comind_reserve_paid_provider_cost(a,p,NULL,'author','a',6);
    IF r.approved THEN RAISE EXCEPTION 'no policy'; END IF;
    INSERT INTO public.comind_budget_policies(policy_name,environment,period_type,soft_limit_amount,hard_limit_amount)
    VALUES ('comind-shared-test-monthly-usd','test','monthly',8,10);
    SELECT * INTO STRICT r FROM public.comind_reserve_paid_provider_cost(a,p,NULL,'author','a',6);
    IF NOT r.approved OR r.remaining_budget<>4 THEN RAISE EXCEPTION 'first admission %',r; END IF;
    first_id := r.reservation_id;
    SELECT * INTO STRICT r FROM public.comind_reserve_paid_provider_cost(b,p,NULL,'review','b',6);
    IF r.approved THEN RAISE EXCEPTION 'cross-envelope overrun'; END IF;
    UPDATE public.comind_workflow_cost_envelopes SET environment='development' WHERE id=b;
    SELECT * INTO STRICT r FROM public.comind_reserve_paid_provider_cost(b,p,NULL,'review','b',6);
    IF r.approved THEN RAISE EXCEPTION 'Development and Test split the cap'; END IF;
    SELECT * INTO STRICT r FROM public.comind_reserve_paid_provider_cost(a,p,NULL,'author','a',6);
    IF NOT r.idempotent OR r.reservation_id<>first_id THEN RAISE EXCEPTION 'replay'; END IF;
    PERFORM public.comind_finalize_paid_provider_cost(first_id,'shared-evt-a','shared-tel-a',NULL,'unknown_cost');
    UPDATE public.comind_cost_reservations SET created_at=now()-interval '40 days' WHERE id=first_id;
    SELECT * INTO STRICT r FROM public.comind_reserve_paid_provider_cost(b,p,NULL,'review','b',6);
    IF r.approved THEN RAISE EXCEPTION 'unresolved prior-month exposure'; END IF;
    PERFORM public.comind_finalize_paid_provider_cost(first_id,'shared-evt-a','shared-tel-a',2);
    SELECT * INTO STRICT r FROM public.comind_reserve_paid_provider_cost(b,p,NULL,'review','b',6);
    IF NOT r.approved OR r.remaining_budget<>2 THEN RAISE EXCEPTION 'settlement %',r; END IF;
    SELECT * INTO STRICT r FROM public.comind_reserve_paid_provider_cost(a,p,NULL,'author','c',2);
    IF NOT r.approved OR r.remaining_budget<>0 THEN RAISE EXCEPTION 'exact limit'; END IF;
    IF (SELECT count(*) FROM public.comind_cost_alerts WHERE evidence->>'policy'='comind-shared-test-monthly-usd')<>1
        THEN RAISE EXCEPTION 'warning count'; END IF;
    SELECT * INTO STRICT r FROM public.comind_reserve_paid_provider_cost(b,p,NULL,'review','d',0.000000000001);
    IF r.approved THEN RAISE EXCEPTION 'exceeded limit'; END IF;
    UPDATE public.comind_budget_policies SET active=false WHERE policy_name='comind-shared-test-monthly-usd';
    SELECT * INTO STRICT r FROM public.comind_reserve_paid_provider_cost(a,p,NULL,'author','c',2);
    IF r.approved THEN RAISE EXCEPTION 'disabled policy replay'; END IF;
END $$;
ROLLBACK;
