"use client";

import { useEffect, useRef, useState } from "react";
import { getBrowserSupabaseClient } from "../../lib/supabase/browser";
import { tokenFromTestMagicLink } from "../../lib/ger-005-test/verification-link";
import { currentTestConsent, confirmTestConsentWrite, type TestConsentDecision } from "../../lib/ger-005-test/consent-readback";

const TEST_PROJECT_URL = "https://sbgfuanxiqepcoboxzcl.supabase.co";
const PURPOSE = "digital-twin-synthetic-test";

export default function Ger005TestConsentPage() {
  const [signedIn, setSignedIn] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verificationLink, setVerificationLink] = useState("");
  const [current, setCurrent] = useState<TestConsentDecision | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const refreshGeneration = useRef(0);
  const available = process.env.NEXT_PUBLIC_SUPABASE_URL === TEST_PROJECT_URL;

  useEffect(() => {
    if (!available) return;
    const client = getBrowserSupabaseClient();
    async function refresh() {
      const generation = ++refreshGeneration.current;
      setSignedIn(false); setCurrent(null);
      try {
        const { data: { user }, error } = await client.auth.getUser();
        if (generation !== refreshGeneration.current || !user || error) return;
        const result = await client.rpc("cm_ger005_test_consent_current");
        if (generation !== refreshGeneration.current) return;
        if (result.error) { setMessage(result.error.message); return; }
        setCurrent(currentTestConsent(result.data));
        setSignedIn(true);
      } catch {
        if (generation === refreshGeneration.current) setMessage("Test session readback failed. Sign in again.");
      }
    }
    void refresh();
    const { data } = client.auth.onAuthStateChange(() => { void refresh(); });
    return () => { ++refreshGeneration.current; data.subscription.unsubscribe(); };
  }, [available]);

  async function signIn() {
    ++refreshGeneration.current;
    setBusy(true); setMessage("");
    try {
      const result = await getBrowserSupabaseClient().auth.signInWithOtp({
        email: email.trim(), options: {
          shouldCreateUser: false,
          emailRedirectTo: new URL("/ger-005-test", window.location.origin).href,
        },
      });
      setMessage(result.error?.message ?? "Check your email for the sign-in link, then return here.");
    } catch { setSignedIn(false); setCurrent(null); setMessage("Test request could not be verified. Refresh before trying again."); }
    finally { setBusy(false); }
  }

  async function signInWithPassword() {
    ++refreshGeneration.current;
    setBusy(true); setMessage("");
    setSignedIn(false); setCurrent(null);
    const secret = password;
    setPassword("");
    try {
      const client = getBrowserSupabaseClient();
      const result = await client.auth.signInWithPassword({ email: email.trim(), password: secret });
      if (result.error) { setMessage("Test sign-in failed. Check the account and password."); return; }
      const { data: { user }, error } = await client.auth.getUser();
      if (!user || error) { setMessage("Test sign-in could not be verified."); return; }
      const readback = await client.rpc("cm_ger005_test_consent_current");
      if (readback.error) { setSignedIn(false); setCurrent(null); setMessage("Consent status is unavailable. Refresh before deciding again."); return; }
      setCurrent(currentTestConsent(readback.data));
      setSignedIn(true);
      setMessage("Signed Test account verified. Choose a decision below.");
    } catch { setSignedIn(false); setCurrent(null); setMessage("Test request could not be verified. Refresh before trying again."); }
    finally { setBusy(false); }
  }

  async function completeSignIn() {
    ++refreshGeneration.current;
    setBusy(true); setMessage("");
    setSignedIn(false); setCurrent(null);
    const link = verificationLink;
    setVerificationLink("");
    try {
      const token_hash = tokenFromTestMagicLink(link);
      const client = getBrowserSupabaseClient();
      const result = await client.auth.verifyOtp({ token_hash, type: "magiclink" });
      if (result.error) { setMessage("The Test link was rejected or expired. Request a fresh link."); return; }
      const { data: { user }, error } = await client.auth.getUser();
      if (!user || error) { setMessage("Sign-in could not be verified. Request a fresh link."); return; }
      const readback = await client.rpc("cm_ger005_test_consent_current");
      if (readback.error) { setSignedIn(false); setCurrent(null); setMessage("Consent status is unavailable. Refresh before deciding again."); return; }
      setCurrent(currentTestConsent(readback.data));
      setSignedIn(true);
      setMessage("Signed Test account verified. Choose a decision below.");
    } catch { setSignedIn(false); setCurrent(null); setMessage("Test sign-in or consent readback could not be verified. Refresh before trying again."); }
    finally { setBusy(false); }
  }

  async function decide(decision: "allow" | "deny") {
    setCurrent(null);
    ++refreshGeneration.current;
    setBusy(true); setMessage("");
    try {
      const client = getBrowserSupabaseClient();
      const { data: { user }, error: authError } = await client.auth.getUser();
      if (!user || authError) { setSignedIn(false); setMessage("Sign in again before deciding."); return; }
      const result = await client.rpc("cm_ger005_test_consent_decide", { p_decision: decision });
      if (result.error) { setMessage(result.error.message); return; }
      const readback = await client.rpc("cm_ger005_test_consent_current");
      if (readback.error) { setSignedIn(false); setCurrent(null); setMessage("Consent status is unavailable. Refresh before deciding again."); return; }
      const confirmed = confirmTestConsentWrite(result.data, readback.data, decision);
      setCurrent(confirmed);
      setMessage("Decision recorded and read back from the Test database.");
    } catch { setSignedIn(false); setCurrent(null); setMessage("Test request could not be verified. Refresh before trying again."); }
    finally { setBusy(false); }
  }

  return <main style={{ maxWidth: 640, margin: "2rem auto", padding: "1rem" }}>
    <h1>GER-005 fictional Test consent</h1>
    <p>This decision covers only the purpose <strong>{PURPOSE}</strong> for the synthetic Test actor bound to your signed-in account. It does not authorize real personal data, Production, or inferred identity claims.</p>
    {!available ? <p>Unavailable outside the verified CoMind Test project.</p> : signedIn ? <>
      <p>Current decision: <strong>{current?.decision ?? "none"}</strong></p>
      {current && <p>Recorded {new Date(current.decided_at).toLocaleString()}. Evidence event: {current.event_id}</p>}
      <button type="button" disabled={busy} onClick={() => void decide("allow")}>Allow fictional Test eligibility</button>{" "}
      <button type="button" disabled={busy} onClick={() => void decide("deny")}>Deny or revoke</button>
    </> : <>
      <h2>Sign in to the Test account</h2>
      <label htmlFor="ger005-email">Existing Test account email</label>{" "}
      <input id="ger005-email" type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} />{" "}
      <label htmlFor="ger005-password">Test account password</label>{" "}
      <input id="ger005-password" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} />{" "}
      <button type="button" disabled={busy || !email.trim() || !password} onClick={() => void signInWithPassword()}>Sign in with password</button>
      <details>
        <summary>Need an email link instead?</summary>
        <p>Request one link, then open the newest email once on this device. Older links cannot be reused. The Test email sender allows only two messages per hour across the project.</p>
        <button type="button" disabled={busy || !email.trim()} onClick={() => void signIn()}>Send one sign-in link</button>
        <p>If an unopened link still points to localhost, copy the full link from the email and paste it here without opening it first.</p>
        <label htmlFor="ger005-verification">Unopened Test sign-in link</label>{" "}
        <input id="ger005-verification" type="password" autoComplete="off" value={verificationLink} onChange={event => setVerificationLink(event.target.value)} />{" "}
        <button type="button" disabled={busy || !verificationLink.trim()} onClick={() => void completeSignIn()}>Verify unopened link</button>
      </details>
    </>}
    {message && <p role="status">{message}</p>}
  </main>;
}
