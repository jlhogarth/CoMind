import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { getPublicSupabaseConfig } from "@/lib/supabase/config";
import { isReplayId } from "@/lib/conversation-ui/replay-target";
import { projectReplayDecisionReview } from "@/lib/conversation-ui/replay-decision-review.mjs";

export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: NextRequest, { params }: {
  params: Promise<{ conversationId: string; generationId: string }>;
}) {
  if (process.env.VERCEL_ENV !== "preview" || process.env.NEXT_PUBLIC_CFR_TEST_REPLAY !== "enabled" ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== "https://sbgfuanxiqepcoboxzcl.supabase.co") {
    return json({ error: "Protected Test replay is unavailable" }, 503);
  }
  const bearer = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!bearer) return json({ error: "Authentication required" }, 401);
  const { conversationId, generationId } = await params;
  const cursors = request.nextUrl.searchParams.getAll("after");
  const views = request.nextUrl.searchParams.getAll("view");
  if (views.length > 1 || (views.length === 1 && (views[0] !== "decision-review" || cursors.length))) {
    return json({ error: "Invalid replay request" }, 400);
  }
  const cursor = cursors[0] ?? "0";
  const after = Number(cursor);
  if (!isReplayId(conversationId) || !isReplayId(generationId) || cursors.length > 1 ||
      !/^\d+$/.test(cursor) || !Number.isSafeInteger(after)) return json({ error: "Invalid replay request" }, 400);

  try {
    const { url, publishableKey } = getPublicSupabaseConfig();
    const client = createClient(url, publishableKey, {
      global: { headers: { Authorization: "Bearer " + bearer } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const identity = await client.auth.getUser(bearer);
    if (!identity.data.user) {
      return identity.error?.status && identity.error.status >= 500 ?
        json({ error: "Test sign-in is unavailable" }, 503) : json({ error: "Authentication required" }, 401);
    }
    const { data, error } = await client.rpc("operator_cfr_test_replay", { p_conversation: conversationId, p_generation: generationId });
    if (error) return json({ error: "Durable replay is unavailable" }, 503);
    if (!data) return json({ error: "Replay not found" }, 404);
    if (data.generationId !== generationId || !Array.isArray(data.receipts) ||
        data.receipts.some((item: { localSequence: number; generationId: string }, index: number) => item?.localSequence !== index + 1 || item.generationId !== generationId)) {
      return json({ error: "Durable replay is incomplete" }, 409);
    }
    if (views[0] === "decision-review") {
      const review = projectReplayDecisionReview(generationId, data.receipts);
      return review ? json(review) : json({ error: "Decision review is unavailable" }, 409);
    }
    const lastLocalSequence = data.receipts.length;
    if (after > lastLocalSequence) {
      return json({ error: "Durable replay is incomplete" }, 409);
    }
    return json({ generationId, status: data.status, lastLocalSequence, receipts: data.receipts.slice(after) });
  } catch {
    return json({ error: "Durable replay is unavailable" }, 503);
  }
}
