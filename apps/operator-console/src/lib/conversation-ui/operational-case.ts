import { z } from "zod";

export function operationalCaseEnabled() {
  return process.env.VERCEL_ENV === "preview" &&
    process.env.NEXT_PUBLIC_CFR_TEST_REPLAY === "enabled" &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === "https://sbgfuanxiqepcoboxzcl.supabase.co";
}

const evidenceLink = z.string().regex(/^https:\/\/github\.com\/jlhogarth\/CoMind\/actions\/runs\/\d+\/job\/\d+$/);

export const operationalCaseSchema = z.strictObject({
  caseId: z.uuid(),
  openingEventId: z.uuid(),
  caseDigest: z.string().regex(/^[0-9a-f]{64}$/),
  receiptId: z.uuid(),
  scheduledFor: z.iso.datetime(),
  observedAt: z.iso.datetime(),
  rollover: z.literal("blocked"),
  completedWork: z.string().min(1),
  uncertainty: z.string().min(1),
  nextAction: z.string().min(1),
  reviewStatus: z.enum(["awaiting_case_specific_review", "review_state_changed"]),
  evidence: z.array(evidenceLink).min(1),
});

export type OperationalCase = z.infer<typeof operationalCaseSchema>;

export function operationalReviewEnabled() {
  return operationalCaseEnabled() && process.env.GER_006_OPERATIONAL_TEST_REVIEW === "enabled";
}

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const reviewSource = {
  sourceDigest: digest,
  sourceRevision: z.string().regex(/^[0-9a-f]{40}$/),
};

export const operationalDisposition = z.enum(["revise", "defer"]);
export const operationalReviewRequest = z.strictObject({
  caseDigest: digest,
  sourceDigest: digest,
  disposition: operationalDisposition,
});
export const operationalReviewSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("held"), ...reviewSource }),
  z.strictObject({ state: z.literal("ready"), ...reviewSource }),
  z.strictObject({
    state: z.literal("signed"), ...reviewSource,
    receiptId: z.uuid(),
    receiptDigest: digest,
    disposition: operationalDisposition,
    decidedAt: z.iso.datetime({ offset: true }),
  }),
]);
export type OperationalReview = z.infer<typeof operationalReviewSchema>;

export const operationalCaseViewSchema = operationalCaseSchema.extend({
  review: operationalReviewSchema.optional(),
});
export type OperationalCaseViewData = z.infer<typeof operationalCaseViewSchema>;
