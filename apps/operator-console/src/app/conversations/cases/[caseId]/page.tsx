import { notFound } from "next/navigation";
import { isReplayId } from "@/lib/conversation-ui/replay-target";
import { operationalCaseEnabled } from "@/lib/conversation-ui/operational-case";
import { OperationalCaseView } from "../../operational-case-view";

export const dynamic = "force-dynamic";

export default async function OperationalCasePage({ params }: { params: Promise<{ caseId: string }> }) {
  const { caseId } = await params;
  if (!operationalCaseEnabled() || !isReplayId(caseId)) notFound();
  return <OperationalCaseView key={caseId} caseId={caseId.toLowerCase()} />;
}
