import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { getPublicSupabaseConfig } from "@/lib/supabase/config";
import {
  dispositionSchema, reviewDigestSchema, schedulerReviewConversation, schedulerReviewGeneration,
  signedReviewInput, signedReviewReadback,
} from "@/lib/conversation-ui/review-signature";
import type { z } from "zod";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ conversationId: string; generationId: string }> };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function review(request: NextRequest, context: Context, reviewDigest: string,
  choice: z.infer<typeof dispositionSchema> | null) {
  if (process.env.VERCEL_ENV !== "preview" || process.env.NEXT_PUBLIC_CFR_TEST_REPLAY !== "enabled" ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== "https://sbgfuanxiqepcoboxzcl.supabase.co") {
    return json({ error: "Protected Test signing is unavailable" }, 503);
  }
  const { conversationId, generationId } = await context.params;
  if (conversationId !== schedulerReviewConversation || generationId !== schedulerReviewGeneration) {
    return json({ error: "Review not found" }, 404);
  }
  const bearer = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!bearer) return json({ error: "Authentication required" }, 401);
  try {
    const { url, publishableKey } = getPublicSupabaseConfig();
    const client = createClient(url, publishableKey, {
      global: { headers: { Authorization: "Bearer " + bearer } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const identity = await client.auth.getUser(bearer);
    if (!identity.data.user) return json({ error: "Valid Test sign-in required" }, 401);
    const { data, error } = await client.rpc("operator_ger006_test_scheduler_review", {
      p_review_digest: reviewDigest, p_disposition: choice,
    });
    if (error?.code === "42501") return json({ error: "Review not found" }, 404);
    if (error?.code === "PT409") return json({ error: "Reload and review the current receipt" }, 409);
    const result = signedReviewReadback.safeParse(data);
    if (error || !result.success || result.data.reviewDigest !== reviewDigest) {
      return json({ error: "Durable review receipt is unavailable" }, 503);
    }
    return json(result.data);
  } catch {
    return json({ error: "Durable review receipt is unavailable" }, 503);
  }
}

export async function GET(request: NextRequest, context: Context) {
  const values = request.nextUrl.searchParams.getAll("reviewDigest");
  const digest = reviewDigestSchema.safeParse(values.length === 1 ? values[0] : null);
  return digest.success ? review(request, context, digest.data, null) :
    json({ error: "Invalid review request" }, 400);
}

export async function POST(request: NextRequest, context: Context) {
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return json({ error: "Same-origin review required" }, 403);
  }
  const raw = await request.json().catch(() => null) as unknown;
  const input = signedReviewInput.safeParse(raw);
  return input.success ? review(request, context, input.data.reviewDigest, input.data.disposition) :
    json({ error: "Invalid review disposition" }, 400);
}
