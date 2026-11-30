"use client";

import { useEffect, useRef, useState } from "react";
import { getBrowserSupabaseClient } from "../../lib/supabase/browser";
import { tokenFromTestEmailLink, type TestEmailLinkType } from "../../lib/ger-005-test/verification-link";
import { currentTestConsent, confirmTestConsentWrite, type TestConsentDecision } from "../../lib/ger-005-test/consent-readback";

const TEST_PROJECT_URL = "https://sbgfuanxiqepcoboxzcl.supabase.co";
const PURPOSE = "digital-twin-synthetic-test";

function consentReturnUrl(): string {
  return new URL("/ger-005-test", window.location.origin).href;
}

export default function Ger005TestConsentPage() {
  const [signedSubject, setSignedSubject] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verificationLink, setVerificationLink] = useState("");
  const [usingRecoveryLink, setUsingRecoveryLink] = useState(false);
  const [recoverySubject, setRecoverySubject] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [current, setCurrent] = useState<TestConsentDecision | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const refreshGeneration = useRef(0);
  const available = process.env.NEXT_PUBLIC_SUPABASE_URL === TEST_PROJECT_URL;
  const canResetPassword = recoverySubject !== null && signedSubject === recoverySubject;

  useEffect(() => {
    if (!available) return;
    const client = getBrowserSupabaseClient();
    async function refresh() {
      const generation = ++refreshGeneration.current;
      setSignedSubject(null); setCurrent(null);
      try {
        const { data: { user }, error } = await client.auth.getUser();
        if (generation !== refreshGeneration.current || !user || error) return;
        const result = await client.rpc("cm_ger005_test_consent_current");
        if (generation !== refreshGeneration.current) return;
        if (result.error) { setMessage(result.error.message); return; }
        setCurrent(currentTestConsent(result.data));
        setSignedSubject(user.id);
      } catch {
        if (generation === refreshGeneration.current) setMessage("Test session readback failed. Sign in again.");
      }
    }
    let scheduledRefresh: ReturnType<typeof setTimeout> | undefined;
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        setRecoverySubject(session?.user.id ?? null);
        setSignedSubject(null);
        setNewPassword("");
        setMessage("");
      }
      if (event === "SIGNED_OUT") {
        setRecoverySubject(null);
        setSignedSubject(null);
        setNewPassword("");
      }
      clearTimeout(scheduledRefresh);
      scheduledRefresh = setTimeout(() => { void refresh(); }, 0);
    });
    return () => {
      ++refreshGeneration.current;
      clearTimeout(scheduledRefresh);
      data.subscription.unsubscribe();
    };
  }, [available]);

  async function signIn() {
    ++refreshGeneration.current;
    setBusy(true); setMessage("");
    try {
      const result = await getBrowserSupabaseClient().auth.signInWithOtp({
        email: email.trim(), options: {
          shouldCreateUser: false,
          emailRedirectTo: consentReturnUrl(),
        },
      });
      setMessage(result.error?.message ?? "Check your email for the sign-in link, then return here.");
    } catch { setSignedSubject(null); setCurrent(null); setMessage("Test request could not be verified. Refresh before trying again."); }
    finally { setBusy(false); }
  }

  async function signInWithPassword() {
    ++refreshGeneration.current;
    setBusy(true); setMessage("");
    setSignedSubject(null); setCurrent(null);
    const secret = password;
    setPassword("");
    try {
      const client = getBrowserSupabaseClient();
      const result = await client.auth.signInWithPassword({ email: email.trim(), password: secret });
      if (result.error) {
        setMessage(result.error.code === "invalid_credentials"
          ? "CoMind Test could not sign in with those details. You can use an email link or reset the Test password below."
          : "CoMind Test could not sign in. Try an email link if password sign-in remains unavailable.");
        return;
      }
      const { data: { user }, error } = await client.auth.getUser();
      if (!user || error) { setMessage("Test sign-in could not be verified."); return; }
      const readback = await client.rpc("cm_ger005_test_consent_current");
      if (readback.error) { setSignedSubject(null); setCurrent(null); setMessage("Consent status is unavailable. Refresh before deciding again."); return; }
      setCurrent(currentTestConsent(readback.data));
      setSignedSubject(user.id);
      setMessage("Signed Test account verified. Choose a decision below.");
    } catch { setSignedSubject(null); setCurrent(null); setMessage("Test request could not be verified. Refresh before trying again."); }
    finally { setBusy(false); }
  }

  async function requestPasswordReset() {
    setBusy(true); setMessage("");
    try {
      const { error } = await getBrowserSupabaseClient().auth.resetPasswordForEmail(
        email.trim(),
        { redirectTo: consentReturnUrl() },
      );
      setMessage(error
        ? error.status === 429
          ? "The Test email limit was reached. Use the newest email already received or wait before requesting another."
          : "The Test password reset email could not be sent."
        : "If this is the existing Test account, look for the newest password reset email.");
    } catch {
      setMessage("The Test password reset request could not be verified.");
    } finally { setBusy(false); }
  }

  async function completeEmailLink() {
    ++refreshGeneration.current;
    setBusy(true); setMessage("");
    setSignedSubject(null); setCurrent(null);
    const link = verificationLink;
    setVerificationLink("");
    try {
      const type: TestEmailLinkType = usingRecoveryLink ? "recovery" : "magiclink";
      const token_hash = tokenFromTestEmailLink(link, type);
      const client = getBrowserSupabaseClient();
      const result = await client.auth.verifyOtp({ token_hash, type });
      if (result.error || !result.data.user) { setMessage("The Test link was rejected or expired. Use a fresh link."); return; }
      if (type === "recovery") {
        setRecoverySubject(result.data.user.id);
        return;
      }
      const { data: { user }, error } = await client.auth.getUser();
      if (!user || error) { setMessage("Sign-in could not be verified. Request a fresh link."); return; }
      const readback = await client.rpc("cm_ger005_test_consent_current");
      if (readback.error) { setSignedSubject(null); setCurrent(null); setMessage("Consent status is unavailable. Refresh before deciding again."); return; }
      setCurrent(currentTestConsent(readback.data));
      setSignedSubject(user.id);
      setMessage("Signed Test account verified. Choose a decision below.");
    } catch { setSignedSubject(null); setCurrent(null); setMessage("Test sign-in or consent readback could not be verified. Refresh before trying again."); }
    finally { setBusy(false); }
  }

  async function updatePassword() {
    if (!recoverySubject || !canResetPassword) return;
    setBusy(true); setMessage("");
    const secret = newPassword;
    setNewPassword("");
    try {
      const client = getBrowserSupabaseClient();
      const { data: { user }, error } = await client.auth.getUser();
      if (error || user?.id !== recoverySubject) {
        setSignedSubject(null);
        setMessage("The password reset session expired or changed. Open a fresh password reset link.");
        return;
      }
      const readback = await client.rpc("cm_ger005_test_consent_current");
      if (readback.error) {
        setSignedSubject(null);
        setMessage("The Test account could not be verified for password reset.");
        return;
      }
      const consent = currentTestConsent(readback.data);
      const updated = await client.auth.updateUser({ password: secret });
      if (updated.error) {
        setMessage(updated.error.code === "same_password"
          ? "Choose a password different from the current Test password."
          : "The password could not be saved. Choose a strong new password and retry.");
        return;
      }
      setRecoverySubject(null);
      setCurrent(consent);
      setSignedSubject(user.id);
      setMessage("Test password updated. You can now choose a consent decision.");
    } catch {
      setMessage("The password update could not be verified.");
    } finally { setBusy(false); }
  }

  async function decide(decision: "allow" | "deny") {
    setCurrent(null);
    ++refreshGeneration.current;
    setBusy(true); setMessage("");
    try {
      const client = getBrowserSupabaseClient();
      const { data: { user }, error: authError } = await client.auth.getUser();
      if (!user || authError) { setSignedSubject(null); setMessage("Sign in again before deciding."); return; }
      const result = await client.rpc("cm_ger005_test_consent_decide", { p_decision: decision });
      if (result.error) { setMessage(result.error.message); return; }
      const readback = await client.rpc("cm_ger005_test_consent_current");
      if (readback.error) { setSignedSubject(null); setCurrent(null); setMessage("Consent status is unavailable. Refresh before deciding again."); return; }
      const confirmed = confirmTestConsentWrite(result.data, readback.data, decision);
      setCurrent(confirmed);
      setMessage("Decision recorded and read back from the Test database.");
    } catch { setSignedSubject(null); setCurrent(null); setMessage("Test request could not be verified. Refresh before trying again."); }
    finally { setBusy(false); }
  }

  return <main style={{ maxWidth: 640, margin: "2rem auto", padding: "1rem" }}>
    <h1>GER-005 fictional Test consent</h1>
    <p>This decision covers only the purpose <strong>{PURPOSE}</strong> for the synthetic Test actor bound to your signed-in account. It does not authorize real personal data, Production, or inferred identity claims.</p>
    {!available ? <p>Unavailable outside the verified CoMind Test project.</p> : recoverySubject ? <>
      <h2>Reset your CoMind Test password</h2>
      {!canResetPassword ? <p role="status">Checking the signed Test account.</p> : <>
        <label htmlFor="ger005-new-password">New Test password</label>{" "}
        <input id="ger005-new-password" type="password" autoComplete="new-password" value={newPassword} onChange={event => setNewPassword(event.target.value)} />{" "}
        <button type="button" disabled={busy || !newPassword} onClick={() => void updatePassword()}>Save new Test password</button>
      </>}
    </> : signedSubject ? <>
      <p>Current decision: <strong>{current?.decision ?? "none"}</strong></p>
      {current && <p>Recorded {new Date(current.decided_at).toLocaleString()}. Evidence event: {current.event_id}</p>}
      <button type="button" disabled={busy} onClick={() => void decide("allow")}>Allow fictional Test eligibility</button>{" "}
      <button type="button" disabled={busy} onClick={() => void decide("deny")}>Deny or revoke</button>
    </> : <>
      <h2>Sign in to the Test account</h2>
      <label htmlFor="ger005-email">Existing Test account email</label>{" "}
      <input id="ger005-email" type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} />{" "}
      <p>Use the password created for this CoMind Test account.</p>
      <label htmlFor="ger005-password">Test account password</label>{" "}
      <input id="ger005-password" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} />{" "}
      <button type="button" disabled={busy || !email.trim() || !password} onClick={() => void signInWithPassword()}>Sign in with password</button>
      <details>
        <summary>Email sign-in or reset password</summary>
        <p>Request one link, then open the newest email once on this device. Older links cannot be reused. The Test email sender allows only two messages per hour across the project.</p>
        <button type="button" disabled={busy || !email.trim()} onClick={() => void signIn()}>Send one sign-in link</button>
        <button type="button" disabled={busy || !email.trim()} onClick={() => void requestPasswordReset()}>Send password reset link</button>
        <p>If your email opens a different browser, copy the newest link without opening it and paste it here.</p>
        <label><input type="checkbox" checked={usingRecoveryLink} onChange={event => setUsingRecoveryLink(event.target.checked)} /> This is a password reset link</label>
        <label htmlFor="ger005-verification">Unopened CoMind Test email link</label>{" "}
        <input id="ger005-verification" type="password" autoComplete="off" value={verificationLink} onChange={event => setVerificationLink(event.target.value)} />{" "}
        <button type="button" disabled={busy || !verificationLink.trim()} onClick={() => void completeEmailLink()}>Verify unopened link</button>
      </details>
    </>}
    {message && <p role="status">{message}</p>}
  </main>;
}
