import { z } from "zod";

export const schedulerReviewConversation = "4c21cce6-9f63-4de5-8796-9043489e1a30";
export const schedulerReviewGeneration = "b282fcce-0e27-4626-8e89-7c1c84df6a23";

export const reviewDigestSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const dispositionSchema = z.enum(["retain", "request_reconsideration"]);
export const signedReviewInput = z.strictObject({
  reviewDigest: reviewDigestSchema,
  disposition: dispositionSchema,
});
export const signedReviewReadback = z.discriminatedUnion("state", [
  z.object({ state: z.literal("awaiting_signature"), reviewDigest: reviewDigestSchema }),
  z.object({
    state: z.literal("signed"),
    reviewDigest: reviewDigestSchema,
    receiptId: z.uuid(),
    disposition: dispositionSchema,
    decidedAt: z.iso.datetime({ offset: true }),
    receiptDigest: reviewDigestSchema,
  }),
]);
