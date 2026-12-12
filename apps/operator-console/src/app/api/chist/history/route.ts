import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getPublicSupabaseConfig } from "@/lib/supabase/config";
import { historyPreviewEnabled, readCertifiedHistory, type HistoryRequest } from "@/lib/chist/server";

export const dynamic = "force-dynamic";

function response(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function parseIntent(value: unknown): HistoryRequest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { search, conversation, branch } = value as Record<string, unknown>;
  if (typeof search === "string" && search.length <= 120 && conversation === undefined && branch === undefined) {
    return { search, conversation: null, branch: null };
  }
  if (search === undefined && typeof conversation === "string" &&
      conversation.length > 0 && conversation.length <= 128 &&
      (branch === undefined || (typeof branch === "string" && branch.length > 0 && branch.length <= 128))) {
    return { search: null, conversation, branch: branch ?? null };
  }
  return null;
}

export async function POST(request: NextRequest) {
  if (!historyPreviewEnabled()) return response({ error: "Certified history Test preview is unavailable." }, 503);
  const host = request.headers.get("host")?.toLowerCase() ?? "";
  if (!/^[a-z0-9-]+\.vercel\.app$/.test(host) || request.headers.get("origin") !== "https://" + host ||
      request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return response({ error: "A same-origin history request is required." }, 403);
  }
  const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return response({ error: "Sign in to view certified history." }, 401);
  let intent: HistoryRequest | null;
  try {
    const raw = await request.text();
    intent = raw.length <= 2048 ? parseIntent(JSON.parse(raw)) : null;
  } catch {
    intent = null;
  }
  if (!intent) return response({ error: "Invalid history request." }, 400);
  try {
    const { url, publishableKey } = getPublicSupabaseConfig();
    const auth = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await auth.auth.getUser(token);
    if (!data.user) return (error?.status ?? 0) >= 500
      ? response({ error: "Test sign-in is unavailable." }, 503)
      : response({ error: "Sign in to view certified history." }, 401);
    const history = await readCertifiedHistory(data.user.id, intent);
    return history ? response(history) : response({ error: "Certified history is unavailable for this account or selection." }, 404);
  } catch {
    return response({ error: "Certified history could not be read." }, 503);
  }
}
