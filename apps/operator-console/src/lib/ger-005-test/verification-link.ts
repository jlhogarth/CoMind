const TEST_AUTH_ORIGIN = "https://sbgfuanxiqepcoboxzcl.supabase.co";

export type TestEmailLinkType = "magiclink" | "recovery";

export function tokenFromTestEmailLink(value: string, expectedType: TestEmailLinkType): string {
  const link = new URL(value.trim());
  const keys = [...link.searchParams.keys()];
  const token = link.searchParams.get("token");
  if (link.origin !== TEST_AUTH_ORIGIN || link.pathname !== "/auth/v1/verify"
    || link.username || link.password || link.hash
    || link.searchParams.get("type") !== expectedType
    || !token || token.length > 512
    || keys.some(key => !["token", "type", "redirect_to"].includes(key))
    || new Set(keys).size !== keys.length) {
    throw new Error("Use the newest CoMind Test email link for this action.");
  }
  return token;
}
