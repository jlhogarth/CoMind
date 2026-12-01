import { notFound } from "next/navigation";
import { TestTurn } from "../../test-turn";
import { isReplayId } from "@/lib/conversation-ui/replay-target";
import { testTurnEnabled } from "@/lib/conversation-ui/test-turn-oauth";

export const dynamic = "force-dynamic";

export default async function TestTurnPage({ params }: { params: Promise<{ conversationId: string }> }) {
  const { conversationId } = await params;
  if (process.env.VERCEL_ENV !== "preview" || !testTurnEnabled() || !isReplayId(conversationId)) notFound();
  return <TestTurn key={conversationId} conversationId={conversationId.toLowerCase()} />;
}
