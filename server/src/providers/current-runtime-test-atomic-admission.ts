import { QueryFunction } from '../db.js';
import {
  GovernedProviderAtomicAdmission,
  ProviderExposureQuote,
} from './governed-provider-execution.js';
import { ProviderExecutionEnvelope, ProviderInputTokenPreflight } from './provider-execution-envelope.js';

function required(value: string, label: string) {
  if (!value || !value.trim()) throw new Error(`${label} is required`);
  return value;
}

export interface TestAtomicAdmissionBinding {
  readonly proposalId: string;
  readonly apiOrganizationId: string;
  readonly apiProjectId: string;
}

// The binding must be constructed by trusted server configuration after
// independently verifying the project-scoped credential and funding evidence.
// This class never creates credentials or declares grant eligibility.
export class CurrentRuntimeTestAtomicAdmission implements GovernedProviderAtomicAdmission {
  private readonly binding: TestAtomicAdmissionBinding;

  constructor(private readonly queryFn: QueryFunction, binding: TestAtomicAdmissionBinding) {
    this.binding = {
      proposalId: required(binding.proposalId, 'proposalId'),
      apiOrganizationId: required(binding.apiOrganizationId, 'apiOrganizationId'),
      apiProjectId: required(binding.apiProjectId, 'apiProjectId'),
    };
  }

  async admit(request: {
    envelope: ProviderExecutionEnvelope<object>;
    operation_name: string;
    input_token_preflight: ProviderInputTokenPreflight;
    exposure_quote: ProviderExposureQuote;
    requested_tool_calls: number;
  }) {
    const { envelope, input_token_preflight: preflight, exposure_quote: quote } = request;
    if (envelope.provider !== 'openai' || quote.provider !== 'openai' ||
      quote.currency !== 'USD' || !quote.quotable ||
      !Number.isFinite(quote.maximum_exposure_usd) ||
      !Number.isSafeInteger(quote.max_output_tokens) ||
      envelope.max_retries !== 0) {
      throw new Error('Test admission requires bounded OpenAI USD exposure and zero automatic retries');
    }
    const result = await this.queryFn<{
      execution_id: string; reservation_id: string; epoch: string;
    }>(
      `SELECT execution_id::text,reservation_id::text,epoch::text
       FROM comind.cm_ncap_admit_test_request(
         $1::uuid,$2::text,$3::text,$4::text,$5::text,$6::numeric,
         $7::bigint,$8::bigint,$9::integer,$10::text,$11::text)`,
      [
        this.binding.proposalId, envelope.fingerprint, request.operation_name,
        envelope.execution_role, envelope.requested_model, quote.maximum_exposure_usd,
        preflight.input_tokens, quote.max_output_tokens, request.requested_tool_calls,
        this.binding.apiOrganizationId, this.binding.apiProjectId,
      ]
    );
    if (result.rows.length !== 1 || !result.rows[0].execution_id ||
      !result.rows[0].reservation_id || !/^\d+$/.test(result.rows[0].epoch)) {
      throw new Error('Test atomic admission returned ambiguous authority');
    }
    return {
      execution_id: result.rows[0].execution_id,
      reservation_id: result.rows[0].reservation_id,
      epoch: Number(result.rows[0].epoch),
    };
  }

  async claimDispatch(executionId: string, epoch: number) {
    const result = await this.queryFn<{ admitted: boolean }>(
      `SELECT comind.cm_ncap_claim_test_dispatch($1::uuid,$2::bigint) AS admitted`,
      [required(executionId, 'executionId'), epoch]
    );
    if (result.rows.length !== 1 || typeof result.rows[0].admitted !== 'boolean') {
      throw new Error('Test dispatch fence returned ambiguous authority');
    }
    return result.rows[0].admitted;
  }

  async markUncertain(executionId: string) {
    const result = await this.queryFn<{ marked: boolean }>(
      `SELECT comind.cm_ncap_mark_test_uncertain($1::uuid) AS marked`,
      [required(executionId, 'executionId')]
    );
    if (result.rows.length !== 1 || result.rows[0].marked !== true) {
      throw new Error('Test uncertain exposure was not durably recorded');
    }
  }
}
