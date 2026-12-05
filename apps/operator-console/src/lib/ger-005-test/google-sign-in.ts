import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { assertNoPrivilegedBrowserConfiguration, getPublicSupabaseConfig } from "../supabase/config";

export const testConsentUrl = "https://comindactivityhudcolab-git-issu-85c7a0-joseph-hogarths-projects.vercel.app/ger-005-test";
const storageKey = "comind-ger005-google-oauth";

export async function googleSignInEnabled(signal: AbortSignal): Promise<boolean> {
  const { url, publishableKey } = getPublicSupabaseConfig();
  const response = await fetch(new URL("/auth/v1/settings", url), {
    headers: { apikey: publishableKey },
    signal,
  });
  if (!response.ok) return false;
  const settings: { external?: { google?: boolean } } = await response.json();
  return settings?.external?.google === true;
}

function oauthBrowserClient(): SupabaseClient {
  assertNoPrivilegedBrowserConfiguration();
  const { url, publishableKey } = getPublicSupabaseConfig();
  return createClient(url, publishableKey, {
    auth: {
      flowType: "pkce",
      // The verifier stays in the starting tab and this client never handles other sign-ins.
      storage: window.sessionStorage,
      storageKey,
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export async function beginGoogleSignIn(
  signedInAuth?: Pick<SupabaseClient["auth"], "signOut">,
  oauthAuth: Pick<SupabaseClient["auth"], "signInWithOAuth"> = oauthBrowserClient().auth,
): Promise<void> {
  if (signedInAuth) {
    const { error } = await signedInAuth.signOut({ scope: "local" });
    if (error) throw error;
  }
  const { error } = await oauthAuth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: testConsentUrl,
      scopes: "openid email profile",
      queryParams: { prompt: "select_account" },
    },
  });
  if (error) throw error;
}

export function clearGoogleSignInError(url: URL): boolean {
  const hash = new URLSearchParams(url.hash.slice(1));
  const errorKeys = ["error", "error_code", "error_description"];
  if (!errorKeys.some(key => url.searchParams.has(key) || hash.has(key))) return false;
  for (const key of [...errorKeys, "code"]) url.searchParams.delete(key);
  url.hash = "";
  return true;
}

export async function exchangeGoogleSignIn(code: string, appClient: SupabaseClient): Promise<void> {
  try {
    const oauthClient = oauthBrowserClient();
    const { data, error } = await oauthClient.auth.exchangeCodeForSession(code);
    if (error || !data.session) throw new Error("Google sign-in did not create a Test session.");
    const binding = await oauthClient.rpc("cm_ger005_test_consent_current");
    if (binding.error) throw new Error("The Google account is not bound to CoMind Test consent.");
    const { access_token, refresh_token } = data.session;
    const result = await appClient.auth.setSession({ access_token, refresh_token });
    if (result.error || !result.data.user) throw new Error("CoMind could not verify the Test session.");
  } finally {
    window.sessionStorage.removeItem(storageKey);
    window.sessionStorage.removeItem(`${storageKey}-code-verifier`);
  }
}
