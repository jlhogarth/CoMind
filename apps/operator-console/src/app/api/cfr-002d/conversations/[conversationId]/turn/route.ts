import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { isReplayId } from "@/lib/conversation-ui/replay-target";
import { getPublicSupabaseConfig } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ conversationId: string }> };
type Action = { kind: "read" } | { kind: "start"; id: string; input: string } |
  { kind: "advance"; id: string; after: number };

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function enabled() {
  return process.env.VERCEL_ENV === "preview" &&
    process.env.NEXT_PUBLIC_CFR_TEST_TURN === "enabled" &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === "https://sbgfuanxiqepcoboxzcl.supabase.co";
}

async function operate(request: NextRequest, context: Context, action: Action) {
  if (!enabled()) return reply({ error: "Synthetic Test chat is unavailable." }, 503);
  const bearer = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!bearer) return reply({ error: "Sign in to open this conversation." }, 401);
  const { conversationId } = await context.params;
  if (!isReplayId(conversationId)) return reply({ error: "Invalid conversation." }, 400);
  try {
    const { url, publishableKey } = getPublicSupabaseConfig();
    const client = createClient(url, publishableKey, {
      global: { headers: { Authorization: "Bearer " + bearer } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const identity = await client.auth.getUser(bearer);
    if (!identity.data.user) {
      if ((identity.error?.status ?? 0) >= 500) return reply({ error: "Test sign-in is unavailable." }, 503);
      return reply({ error: "Sign in to open this conversation." }, 401);
    }
    const { data, error } = await client.rpc("operator_cfr_test_turn", {
      p_conversation: conversationId, p_action: action.kind, p_generation: action.kind === "read" ? null : action.id,
      p_input: action.kind === "start" ? action.input : null, p_after: action.kind === "advance" ? action.after : null,
    });
    if (error?.code === "23505") return reply({ error: "Reload to recover the saved turn before retrying." }, 409);
    if (error?.code === "22023") return reply({ error: "Invalid turn request." }, 400);
    if (error) return reply({ error: "The Test conversation store is unavailable." }, 503);
    return data ? reply(data) : reply({ error: "This conversation is unavailable for this account." }, 404);
  } catch {
    return reply({ error: "The Test conversation store is unavailable." }, 503);
  }
}

export async function GET(request: NextRequest, context: Context) {
  return operate(request, context, { kind: "read" });
}

function sameTestOrigin(request: NextRequest) {
  const host = request.headers.get("host")?.toLowerCase();
  const origin = request.headers.get("origin");
  if (!host || !origin) return false;
  if (/^(?:localhost|127\.0\.0\.1)(?::[0-9]+)?$/.test(host)) return origin === "http://" + host;
  return /^[a-z0-9-]+\.vercel\.app$/.test(host) && origin === "https://" + host;
}

export async function POST(request: NextRequest, context: Context) {
  if (!enabled()) return reply({ error: "Synthetic Test chat is unavailable." }, 503);
  if (!sameTestOrigin(request) ||
      request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return reply({ error: "A same-origin chat request is required." }, 403);
  }
  const raw = await request.text();
  if (raw.length > 15_000) return reply({ error: "Message is too large." }, 413);
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return reply({ error: "Invalid turn request." }, 400);
  }
  if (typeof body.id !== "string" || !isReplayId(body.id)) return reply({ error: "Invalid turn ID." }, 400);
  if (body.kind === "start" && typeof body.input === "string" && body.input.trim().length >= 1 &&
      body.input.length <= 2000 && !body.input.includes("\u0000")) {
    return operate(request, context, { kind: "start", id: body.id, input: body.input.trim() });
  }
  if (body.kind === "advance" && typeof body.after === "number" &&
      Number.isSafeInteger(body.after) && body.after >= 0 && body.after <= 4) {
    return operate(request, context, { kind: "advance", id: body.id, after: body.after });
  }
  return reply({ error: "Invalid turn request." }, 400);
}
