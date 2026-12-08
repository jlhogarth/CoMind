import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { isReplayId } from "@/lib/conversation-ui/replay-target";
import {
  operationalCaseEnabled, operationalCaseSchema, operationalReviewEnabled,
  operationalReviewRequest, operationalReviewSchema,
} from "@/lib/conversation-ui/operational-case";
import { getPublicSupabaseConfig } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

function json(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function authenticatedClient(bearer: string) {
  const { url, publishableKey } = getPublicSupabaseConfig();
  return createClient(url, publishableKey, {
    global: { headers: { Authorization: "Bearer " + bearer } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

type RouteContext = { params: Promise<{ caseId: string }> };

async function withIdentity(request: NextRequest, context: RouteContext, enabled: boolean,
  run: (client: ReturnType<typeof authenticatedClient>, caseId: string) => Promise<NextResponse>) {
  const { caseId } = await context.params;
  if (!enabled || !isReplayId(caseId)) return json({ error: "Case not found" }, 404);

  const bearer = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!bearer) return json({ error: "Test sign-in required" }, 401);

  try {
    const client = authenticatedClient(bearer);
    const { data: identity } = await client.auth.getUser(bearer);
    if (!identity.user) return json({ error: "Valid Test sign-in required" }, 401);
    return await run(client, caseId.toLowerCase());
  } catch {
    return json({ error: "Current Test evidence is unavailable" }, 503);
  }
}

export function GET(request: NextRequest, context: RouteContext) {
  return withIdentity(request, context, operationalCaseEnabled(), async (client, caseId) => {
    const { data, error } = await client.rpc("operator_ger006_operational_test_case", { p_case_id: caseId });
    if (error?.code === "42501" || (!error && data === null)) return json({ error: "Case not found" }, 404);
    const result = operationalCaseSchema.safeParse(data);
    if (error || !result.success || result.data.caseId !== caseId) {
      return json({ error: "Current Test evidence is unavailable" }, 503);
    }

    if (!operationalReviewEnabled()) return json(result.data, 200);
    const review = await client.rpc("operator_ger006_operational_test_review", {
      p_case_id: caseId, p_case_digest: result.data.caseDigest,
    });
    const parsed = operationalReviewSchema.safeParse(review.data);
    return json({ ...result.data, review: !review.error && parsed.success ? parsed.data : undefined }, 200);
  });
}

export function POST(request: NextRequest, context: RouteContext) {
  return withIdentity(request, context, operationalReviewEnabled(), async (client, caseId) => {
    const body = await request.text();
    let value: unknown;
    try {
      value = JSON.parse(body.length <= 512 ? body : "");
    } catch {
      return json({ error: "Invalid review" }, 400);
    }

    const input = operationalReviewRequest.safeParse(value);
    if (!input.success) return json({ error: "Invalid review" }, 400);
    const { data, error } = await client.rpc("operator_ger006_operational_test_review", {
      p_case_id: caseId, p_case_digest: input.data.caseDigest, p_source_digest: input.data.sourceDigest,
      p_disposition: input.data.disposition,
    });
    if (error?.code === "42501") return json({ error: "Case not found" }, 404);
    if (error?.code === "PT409") return json({ error: "Case evidence or review state changed" }, 409);
    const review = operationalReviewSchema.safeParse(data);
    if (error || !review.success || review.data.state !== "signed" ||
      review.data.sourceDigest !== input.data.sourceDigest || review.data.disposition !== input.data.disposition) {
      return json({ error: "Review outcome unavailable. Reopen the case to verify its receipt." }, 503);
    }
    return json(review.data, 200);
  });
}
