"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { getBrowserSupabaseClient } from "@/lib/supabase/browser";
import { CONSOLE_OAUTH_RETURN_KEY, consoleReturnPath, operatorOAuthRedirect, readConsoleReturnPath } from "@/lib/supabase/console-oauth";

export function ConsoleOperatorSignIn() {
  const [signedIn, setSignedIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pathname = usePathname();
  const testProject = pathname !== "/conversations" && pathname !== "/conversations/history" &&
    !pathname.startsWith("/conversations/test/") &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === "https://sbgfuanxiqepcoboxzcl.supabase.co";

  useEffect(() => {
    if (!testProject) return;
    const { data: { subscription } } = getBrowserSupabaseClient().auth.onAuthStateChange((_event, session) => {
      setSignedIn(Boolean(session));
      if (!session || window.location.pathname !== "/agent-work") return;
      const path = readConsoleReturnPath(window.sessionStorage.getItem(CONSOLE_OAUTH_RETURN_KEY));
      window.sessionStorage.removeItem(CONSOLE_OAUTH_RETURN_KEY);
      if (path && path !== "/agent-work") window.location.replace(path);
    });
    return () => subscription.unsubscribe();
  }, [testProject]);

  async function signIn() {
    setBusy(true);
    setMessage("");
    try {
      if (!testProject) throw new Error("Test project unavailable");
      const redirectTo = operatorOAuthRedirect(window.location.origin);
      const path = consoleReturnPath(window.location.pathname);
      if (path) window.sessionStorage.setItem(CONSOLE_OAUTH_RETURN_KEY, JSON.stringify({ path, createdAt: Date.now() }));
      const { error } = await getBrowserSupabaseClient().auth.signInWithOAuth({
        provider: "google", options: { redirectTo },
      });
      if (error) throw error;
    } catch {
      window.sessionStorage.removeItem(CONSOLE_OAUTH_RETURN_KEY);
      setMessage("Google sign-in is unavailable for this Test preview. Use the existing sign-in method on Agent work.");
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    setMessage("");
    try {
      const { error } = await getBrowserSupabaseClient().auth.signOut();
      if (error) throw error;
      window.sessionStorage.removeItem(CONSOLE_OAUTH_RETURN_KEY);
      setSignedIn(false);
    } catch {
      setMessage("Could not sign out. Try again before switching accounts.");
    } finally {
      setBusy(false);
    }
  }

  if (!testProject) return null;
  return <div className="console-operator-auth" aria-label="Console Test sign-in">
    {signedIn ? <><span>Supabase Test session active. Operator access is checked separately.</span>{" "}
      <button type="button" onClick={() => void signOut()} disabled={busy}>Sign out</button></> :
      <button type="button" onClick={() => void signIn()} disabled={busy}>Continue with Google</button>}
    {message && <span role="status">{message}</span>}
  </div>;
}
