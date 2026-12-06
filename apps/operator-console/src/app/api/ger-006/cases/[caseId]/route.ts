import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { isReplayId } from "@/lib/conversation-ui/replay-target";
import { operationalCaseEnabled, operationalCaseSchema } from "@/lib/conversation-ui/operational-case";
import { getPublicSupabaseConfig } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

function json(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ caseId: string }> }) {
  const { caseId } = await params;
  if (!operationalCaseEnabled() || !isReplayId(caseId)) return json({ error: "Case not found" }, 404);

  const bearer = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!bearer) return json({ error: "Test sign-in required" }, 401);

  try {
    const { url, publishableKey } = getPublicSupabaseConfig();
    const client = createClient(url, publishableKey, {
      global: { headers: { Authorization: "Bearer " + bearer } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data: identity } = await client.auth.getUser(bearer);
    if (!identity.user) return json({ error: "Valid Test sign-in required" }, 401);

    const { data, error } = await client.rpc("operator_ger006_operational_test_case", { p_case_id: caseId });
    if (error?.code === "42501" || (!error && data === null)) return json({ error: "Case not found" }, 404);
    const result = operationalCaseSchema.safeParse(data);
    if (error || !result.success || result.data.caseId !== caseId.toLowerCase()) {
      return json({ error: "Current Test evidence is unavailable" }, 503);
    }
    return json(result.data, 200);
  } catch {
    return json({ error: "Current Test evidence is unavailable" }, 503);
  }
}
