import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const optionalNonEmptyString = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(1).optional()
);

const optionalUuid = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().uuid().optional()
);

const optionalControlToken = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(32).optional()
);

const optionalHttpsUrl = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().url().refine((value) => value.startsWith('https://'), 'URL must use HTTPS').optional()
);

const environmentSchema = z
  .object({
    DATABASE_URL: z.string().url().startsWith('postgres'),
    CORS_ORIGINS: z.string().default(''),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    CBE_CONTROL_TOKEN: optionalControlToken,
    CBE_PROFILE_DIR: optionalNonEmptyString,
    CBE_HANDOFF_JOB_FILE: optionalNonEmptyString,
    CBE_HUMAN_AUTH_URL: optionalHttpsUrl,
    CBE_HEADLESS: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
    ASSISTANT_PROVIDER: z.enum(['disabled', 'openai']).default('disabled'),
    ACP_CHECKPOINTS_ENABLED: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
    ASSISTANT_MAX_HISTORY_MESSAGES: z.coerce.number().int().min(1).max(200).default(40),
    ASSISTANT_QUALITY_GATE: z.enum(['disabled', 'metered']).default('disabled'),
    ASSISTANT_QUALITY_VERIFIER_FAILURE_FALLBACK: z
      .enum(['block', 'return_draft'])
      .default('block'),
    ASSISTANT_QUALITY_VERIFIER_MAX_OUTPUT_TOKENS: z.coerce
      .number()
      .int()
      .min(64)
      .max(1024)
      .default(256),
    OPENAI_API_KEY: optionalNonEmptyString,
    NCAP_TEST_ADMISSION: z.enum(['disabled', 'single']).default('disabled'),
    NCAP_TEST_CONVERSATION_ID: optionalUuid,
    NCAP_TEST_REVISION: z.string().regex(/^[0-9a-f]{40}$/).optional(),
    NCAP_TEST_ORGANIZATION_ID: optionalNonEmptyString,
    NCAP_TEST_PROJECT_ID: optionalNonEmptyString,
    OPENAI_MODEL: z.string().trim().min(1).default('gpt-6-luna'),
    OPENAI_REASONING_EFFORT: z.enum(['none', 'low', 'medium', 'high']).default('low'),
    OPENAI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(1).max(8192).default(1024),
    OPENAI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
    OPENAI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(0),
    OPENAI_PAID_API_BINDING_ID: optionalUuid,
    OPENAI_PAID_API_PROPOSAL_ID: optionalUuid,
    OPENAI_PAID_TEST_GUARDRAIL_WINDOW_HOURS: z.coerce.number().int().min(1).max(168).default(24),
    OPENAI_PAID_TEST_BUDGET_USD: z.coerce.number().positive().max(100).default(0.05),
    OPENAI_PAID_TEST_WARN_RATIO: z.coerce.number().positive().max(0.99).default(0.8),
    OPENAI_PAID_TEST_WARN_FAILURE_RATE: z.coerce.number().min(0).max(1).default(0.1),
    OPENAI_PAID_TEST_PAUSE_FAILURE_RATE: z.coerce.number().min(0).max(1).default(0.25),
    OPENAI_PAID_TEST_MAX_UNKNOWN_COST_CALLS: z.coerce.number().int().min(0).max(100).default(0),
  })
  .superRefine((value, context) => {
    if (value.ASSISTANT_PROVIDER === 'openai' && !value.OPENAI_API_KEY) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OPENAI_API_KEY'],
        message: 'OPENAI_API_KEY is required when ASSISTANT_PROVIDER=openai',
      });
    }
    if (value.ASSISTANT_PROVIDER === 'openai' && !value.OPENAI_PAID_API_BINDING_ID) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OPENAI_PAID_API_BINDING_ID'],
        message: 'OPENAI_PAID_API_BINDING_ID is required when ASSISTANT_PROVIDER=openai',
      });
    }
    if (value.ASSISTANT_PROVIDER === 'openai' && !value.OPENAI_PAID_API_PROPOSAL_ID) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OPENAI_PAID_API_PROPOSAL_ID'],
        message: 'OPENAI_PAID_API_PROPOSAL_ID is required when ASSISTANT_PROVIDER=openai',
      });
    }
    if (value.ASSISTANT_PROVIDER === 'openai' && value.OPENAI_MAX_RETRIES !== 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OPENAI_MAX_RETRIES'],
        message: 'OPENAI_MAX_RETRIES must be 0 for governed assistant execution; retries require fresh authority',
      });
    }
    if (value.ASSISTANT_QUALITY_GATE === 'metered' && value.ASSISTANT_PROVIDER === 'disabled') {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ASSISTANT_QUALITY_GATE'],
        message: 'ASSISTANT_QUALITY_GATE=metered requires an enabled assistant provider',
      });
    }
    if (value.OPENAI_PAID_TEST_WARN_FAILURE_RATE > value.OPENAI_PAID_TEST_PAUSE_FAILURE_RATE) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OPENAI_PAID_TEST_WARN_FAILURE_RATE'],
        message: 'OpenAI paid-test warning failure rate cannot exceed the pause failure rate',
      });
    }
  });

const parsed = environmentSchema.safeParse(process.env);

if (!parsed.success) {
  process.stderr.write(
    `Invalid server environment configuration: ${JSON.stringify(parsed.error.flatten().fieldErrors)}\n`
  );
  process.exit(1);
}

export const env = parsed.data;