-- #590 successor to 20261008_001. No policy seed or provider activation.
-- Preserve the existing function identity, invoker semantics and ACL.
BEGIN;
DO $$ BEGIN
    IF to_regprocedure('public.comind_reserve_paid_provider_cost(bigint,bigint,uuid,text,text,numeric,timestamptz)') IS NULL THEN
        RAISE EXCEPTION 'FinOps hardening prerequisite missing';
    END IF;
END $$;
CREATE OR REPLACE FUNCTION public.comind_reserve_paid_provider_cost(
    p_envelope_id BIGINT,
    p_provider_id BIGINT,
    p_agent_id UUID,
    p_operation_name TEXT,
    p_idempotency_key TEXT,
    p_requested_amount NUMERIC,
    p_expires_at TIMESTAMPTZ DEFAULT NOW() + INTERVAL '15 minutes'
)
RETURNS TABLE (
    reservation_id BIGINT,
    approved BOOLEAN,
    remaining_budget NUMERIC,
    reservation_status TEXT,
    decision_reason TEXT,
    idempotent BOOLEAN
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_envelope public.comind_workflow_cost_envelopes%ROWTYPE;
    v_existing public.comind_cost_reservations%ROWTYPE;
    v_held NUMERIC(24,12);
    v_reservation_id BIGINT;
    v_policy public.comind_budget_policies%ROWTYPE;
    v_start TIMESTAMPTZ;
    v_now TIMESTAMPTZ;
    v_total NUMERIC;
    v_shared_left NUMERIC;
    v_invalid BOOLEAN;
BEGIN
    IF p_requested_amount IS NULL OR p_requested_amount <= 0 THEN
        RAISE EXCEPTION 'Requested reservation amount must be greater than zero';
    END IF;
    IF p_idempotency_key IS NULL
       OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$' THEN
        RAISE EXCEPTION 'A bounded machine-readable idempotency key is required';
    END IF;
    IF p_operation_name IS NULL OR btrim(p_operation_name) = '' THEN
        RAISE EXCEPTION 'Operation name is required';
    END IF;
    IF p_expires_at IS NULL OR p_expires_at <= NOW() THEN
        RAISE EXCEPTION 'Reservation expiry must be in the future';
    END IF;

    SELECT * INTO v_envelope
    FROM public.comind_workflow_cost_envelopes
    WHERE id = p_envelope_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Cost envelope % does not exist', p_envelope_id;
    END IF;

    PERFORM public.comind_mark_stale_cost_reservations(p_envelope_id);

    SELECT * INTO v_existing
    FROM public.comind_cost_reservations
    WHERE envelope_id = p_envelope_id
      AND idempotency_key = p_idempotency_key
    FOR UPDATE;

    -- No new grants here. A single Development and Test row serializes every provider,
    -- agent, project and envelope. READ COMMITTED refreshes the snapshot
    -- AFTER the waiter gets the row. Fail closed at other isolation levels.
    IF v_envelope.environment IN ('development','test') THEN
        IF current_setting('transaction_isolation') <> 'read committed'
           OR pg_catalog.row_security_active('public.comind_cost_reservations'::regclass)
           OR pg_catalog.row_security_active('public.comind_usage_events'::regclass)
           OR pg_catalog.row_security_active('public.comind_workflow_cost_envelopes'::regclass)
           OR v_envelope.currency <> 'USD' OR p_requested_amount <> round(p_requested_amount,12)
           OR p_requested_amount::text IN ('NaN','Infinity') THEN
            RAISE EXCEPTION 'Unsupported Test reservation isolation, currency or precision';
        END IF;
        SELECT * INTO v_policy FROM public.comind_budget_policies
        WHERE policy_name = 'comind-shared-test-monthly-usd' FOR UPDATE;
        v_now := clock_timestamp();
        IF NOT FOUND OR NOT v_policy.active OR v_policy.environment <> 'test'
           OR v_policy.period_type <> 'monthly' OR v_policy.project_id IS NOT NULL
           OR v_policy.agent_id IS NOT NULL OR v_policy.currency <> 'USD'
           OR v_policy.hard_limit_amount > 10 OR v_policy.soft_limit_amount > 8
           OR v_policy.hard_limit_amount::text IN ('NaN','Infinity')
           OR v_policy.effective_from > v_now OR v_policy.effective_until <= v_now
           OR p_expires_at <= v_now THEN
            RETURN QUERY SELECT NULL::bigint,FALSE,0::numeric,NULL::text,
                'Missing or inactive shared Test budget or expired request'::text,FALSE;
            RETURN;
        END IF;
        v_start := date_trunc('month',v_now,'America/Indiana/Indianapolis');
        -- One statement gives a single snapshot across settlement and hold
        -- tables. Include old unresolved holds, even across month boundaries.
        -- Do not add finalized reservations to their usage a second time.
        WITH exposure AS (
            SELECT e.id,e.currency,e.actual_cost,
                   COALESCE(u.lifetime,0) recorded, COALESCE(u.spent,0) spent,
                   COALESCE(h.held,0) held, u.bad usage_bad, h.bad holds_bad
            FROM public.comind_workflow_cost_envelopes e
            LEFT JOIN (
                SELECT envelope_id, sum(measured_cost) lifetime,
                       sum(measured_cost) FILTER (WHERE occurred_at >= v_start) spent,
                       bool_or(currency <> 'USD') bad
                FROM public.comind_usage_events GROUP BY envelope_id
            ) u ON u.envelope_id=e.id
            LEFT JOIN (
                SELECT envelope_id,sum(reserved_amount) held,bool_or(currency <> 'USD') bad
                FROM public.comind_cost_reservations
                WHERE status IN ('active','reserved','stale','unknown_cost') GROUP BY envelope_id
            ) h ON h.envelope_id=e.id
            WHERE e.environment IN ('development','test')
        )
        SELECT COALESCE(sum(spent+held),0),
               COALESCE(bool_or(currency <> 'USD' OR usage_bad OR holds_bad
                                OR recorded <> actual_cost),FALSE)
        INTO v_total,v_invalid FROM exposure;
        v_shared_left := v_policy.hard_limit_amount - v_total;
        IF v_invalid OR v_total::text IN ('NaN','Infinity') OR v_shared_left < 0
           OR (v_existing.id IS NULL AND p_requested_amount > v_shared_left) THEN
            RETURN QUERY SELECT NULL::bigint,FALSE,0::numeric,NULL::text,
                'Shared Test limit or incomplete ledger'::text,FALSE;
            RETURN;
        END IF;
    END IF;

    IF v_existing.id IS NOT NULL THEN
        IF v_existing.provider_id <> p_provider_id
           OR v_existing.operation_name <> p_operation_name
           OR v_existing.reserved_amount <> p_requested_amount
           OR v_existing.agent_id IS DISTINCT FROM p_agent_id THEN
            RAISE EXCEPTION 'Idempotency key % conflicts with an existing reservation', p_idempotency_key;
        END IF;

        v_held := public.comind_sync_envelope_reserved_cost(p_envelope_id);
        RETURN QUERY SELECT
            v_existing.id,
            (v_existing.status = 'reserved'),
            LEAST(v_shared_left, GREATEST(v_envelope.hard_limit_amount - v_envelope.actual_cost - v_held, 0)),
            v_existing.status,
            CASE
                WHEN v_existing.status = 'reserved' THEN 'Existing reservation reused'
                ELSE 'Existing reservation is no longer spendable'
            END,
            TRUE;
        RETURN;
    END IF;

    SELECT COALESCE(SUM(reserved_amount), 0)
    INTO v_held
    FROM public.comind_cost_reservations
    WHERE envelope_id = p_envelope_id
      AND status IN ('active', 'reserved', 'stale', 'unknown_cost');

    IF v_envelope.status NOT IN ('authorized', 'running') THEN
        UPDATE public.comind_workflow_cost_envelopes
        SET reserved_cost = v_held
        WHERE id = p_envelope_id;

        RETURN QUERY SELECT
            NULL::BIGINT,
            FALSE,
            LEAST(v_shared_left, GREATEST(v_envelope.hard_limit_amount - v_envelope.actual_cost - v_held, 0)),
            NULL::TEXT,
            'Envelope is not authorized or running'::TEXT,
            FALSE;
        RETURN;
    END IF;

    IF v_envelope.actual_cost + v_held + p_requested_amount > v_envelope.hard_limit_amount THEN
        UPDATE public.comind_workflow_cost_envelopes
        SET status = 'halted_budget', reserved_cost = v_held
        WHERE id = p_envelope_id;

        INSERT INTO public.comind_cost_alerts (
            envelope_id, provider_id, alert_type, severity, message, evidence
        ) VALUES (
            p_envelope_id,
            p_provider_id,
            'hard_limit',
            'high',
            'Paid-provider reservation denied because it would exceed the workflow hard limit.',
            jsonb_build_object(
                'requested_amount', p_requested_amount,
                'actual_cost', v_envelope.actual_cost,
                'held_exposure', v_held,
                'hard_limit', v_envelope.hard_limit_amount
            )
        );

        RETURN QUERY SELECT
            NULL::BIGINT,
            FALSE,
            LEAST(v_shared_left, GREATEST(v_envelope.hard_limit_amount - v_envelope.actual_cost - v_held, 0)),
            NULL::TEXT,
            'Requested cost exceeds the hard limit'::TEXT,
            FALSE;
        RETURN;
    END IF;

    IF v_total < v_policy.soft_limit_amount
       AND v_total + p_requested_amount >= v_policy.soft_limit_amount
       AND NOT EXISTS (SELECT 1 FROM public.comind_cost_alerts
           WHERE alert_type='soft_limit' AND evidence->>'policy'=v_policy.policy_name
             AND evidence->>'period'=extract(epoch FROM v_start)::text) THEN
        INSERT INTO public.comind_cost_alerts
            (envelope_id,provider_id,alert_type,severity,message,evidence)
        VALUES (p_envelope_id,p_provider_id,'soft_limit','warning',
            'Shared Test monthly warning threshold reached',
            jsonb_build_object('policy',v_policy.policy_name,'period',extract(epoch FROM v_start)::text,
                               'exposure',v_total+p_requested_amount,'limit',v_policy.hard_limit_amount));
    END IF;

    INSERT INTO public.comind_cost_reservations (
        envelope_id, provider_id, agent_id, operation_name,
        reserved_amount, currency, status, expires_at, idempotency_key,
        state_reason_code
    ) VALUES (
        p_envelope_id, p_provider_id, p_agent_id, p_operation_name,
        p_requested_amount, v_envelope.currency, 'reserved', p_expires_at,
        p_idempotency_key, 'reservation_approved'
    )
    RETURNING id INTO v_reservation_id;

    INSERT INTO public.comind_cost_reservation_events (
        reservation_id, envelope_id, provider_id, event_type,
        resulting_status, amount, currency, reason_code
    ) VALUES (
        v_reservation_id, p_envelope_id, p_provider_id, 'reserved',
        'reserved', p_requested_amount, v_envelope.currency, 'reservation_approved'
    );

    UPDATE public.comind_workflow_cost_envelopes
    SET reserved_cost = v_held + p_requested_amount
    WHERE id = p_envelope_id;

    RETURN QUERY SELECT
        v_reservation_id,
        TRUE,
        LEAST(v_shared_left, v_envelope.hard_limit_amount - v_envelope.actual_cost - v_held) - p_requested_amount,
        'reserved'::TEXT,
        'Reservation approved'::TEXT,
        FALSE;
END;
$$;

COMMIT;
