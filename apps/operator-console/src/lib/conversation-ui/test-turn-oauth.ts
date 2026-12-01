export function testTurnEnabled() {
  return process.env.NEXT_PUBLIC_CFR_TEST_TURN === "enabled" &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === "https://sbgfuanxiqepcoboxzcl.supabase.co";
}

export function testTurnOAuthRedirect(origin: string, conversationId: string) {
  const path = "/conversations/test/" + encodeURIComponent(conversationId);
  return new URL(path, origin).href;
}
