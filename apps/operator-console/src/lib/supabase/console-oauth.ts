import { schedulerReviewConversation, schedulerReviewGeneration } from "../conversation-ui/review-signature";
import { isReplayId } from "../conversation-ui/replay-target";

export const CONSOLE_OAUTH_RETURN_KEY = "comind.console.oauth.return";

// Only routes in this Console can be restored after the exact Test callback.
const consolePaths = new Set([
  "/", "/activity", "/agent-work", "/management-plane", "/rulebook",
  "/integrations", "/continuous-excellence", "/cbe-control", "/integrity", "/runbook",
]);

export function operationalCaseReturnPath(pathname: string): boolean {
  const prefix = "/conversations/cases/";
  return pathname.startsWith(prefix) && isReplayId(pathname.slice(prefix.length));
}

export function consoleReturnPath(pathname: string): string | null {
  return consolePaths.has(pathname) || operationalCaseReturnPath(pathname) ? pathname : null;
}

export function operatorOAuthRedirect(origin: string, pathname = ""): string {
  const url = new URL(origin);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "localhost")) {
    throw new Error("Console OAuth requires a secure origin");
  }
  if (!operationalCaseReturnPath(pathname)) return new URL("/agent-work", url.origin).href;
  const callback = new URL("/conversations", url.origin);
  callback.search = new URLSearchParams({
    replayGenerationId: schedulerReviewGeneration,
    reviewDecision: "1",
    replayConversationId: schedulerReviewConversation,
  }).toString();
  return callback.href;
}

export function readConsoleReturnPath(value: string | null, now = Date.now()): string | null {
  if (!value) return null;
  try {
    const record: unknown = JSON.parse(value);
    if (!record || typeof record !== "object") return null;
    const { path, createdAt } = record as { path?: unknown; createdAt?: unknown };
    return typeof path === "string" && typeof createdAt === "number" &&
      createdAt <= now && now - createdAt <= 10 * 60_000 ? consoleReturnPath(path) : null;
  } catch { return null; }
}
