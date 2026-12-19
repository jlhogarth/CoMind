import type { BranchEvidence } from "./branch-answer";

type Source = {
  conversationId: string;
  selectedBranch: string | null;
  importId: string;
  topologyHash: string;
  archiveHash: string;
  sourceHash: string;
  certifiedAt: string;
  title: string | null;
};

export type Turn = { question: string; answer: BranchEvidence };
const marker = "\nCoMind branch reference v1\n";
const maxBytes = 8 * 1024 * 1024;

function reference(source: Source) {
  const { conversationId, selectedBranch, importId, topologyHash, archiveHash, sourceHash, certifiedAt } = source;
  return { conversationId, selectedBranch, importId, topologyHash, archiveHash, sourceHash, certifiedAt };
}

export function transcript(source: Source, turns: Turn[]) {
  const lines = ["CoMind branch conversation", source.title || "Untitled conversation"];
  for (const { question, answer: { answer, withdrawn, conditions, definition } } of turns) {
    lines.push("", "Your question", question, "");
    if (definition) {
      if (!definition.sources.length) lines.push("No explicit expansion of " + definition.term + " was found on this branch.");
      for (const source of definition.sources) {
        lines.push(definition.term + " · Archived " + source.role + " definition", source.excerpt, "Source " + source.nodeId);
      }
    } else if (answer) {
      lines.push("Archived owner statement", answer.decision.excerpt, "Source " + answer.decision.nodeId);
      if (answer.rationale && answer.rationale.excerpt !== answer.decision.excerpt) {
        lines.push("Rationale", answer.rationale.excerpt, "Source " + answer.rationale.nodeId);
      }
    } else if (withdrawn) {
      lines.push("Withdrawn by the owner", withdrawn.excerpt, "Source " + withdrawn.nodeId);
    } else {
      lines.push("No explicit owner decision matching this question was found in the selected branch.");
    }
    for (const condition of conditions) {
      lines.push("Conditional withdrawal · Outcome unverified", condition.excerpt, "Source " + condition.nodeId);
    }
  }
  return lines.join("\n") + "\n" + marker + JSON.stringify({
    ...reference(source), questions: turns.map(turn => turn.question),
  });
}

export function downloadConversation(source: Source, turns: Turn[]) {
  const file = new Blob([transcript(source, turns)], { type: "text/plain;charset=utf-8" });
  if (turns.length > 1000 || file.size > maxBytes) throw new Error("Conversation exceeds the file size limit.");
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = "CoMind-" + new Date().toISOString().replace(/[:.]/g, "-") + ".txt";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function readConversation(file: File) {
  if (file.size > maxBytes) throw new Error("File exceeds the size limit.");
  const text = (await file.text()).replace(/\r\n/g, "\n");
  const index = text.lastIndexOf(marker);
  if (index < 0) throw new Error("Missing branch reference.");
  const data = JSON.parse(text.slice(index + marker.length));
  const { conversationId, selectedBranch, questions } = data;
  if (![conversationId, selectedBranch].every(id => typeof id === "string" && id.length && id.length <= 128)
      || !Array.isArray(questions) || !questions.length || questions.length > 1000
      || !questions.every(q => typeof q === "string" && q.trim() && q.length <= 300)) {
    throw new Error("Invalid branch reference.");
  }
  return { conversation: String(conversationId), branch: String(selectedBranch), questions: questions as string[], text };
}
