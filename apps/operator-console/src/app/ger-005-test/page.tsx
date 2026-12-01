"use client";

import { useEffect, useRef, useState } from "react";
import { getBrowserSupabaseClient } from "../../lib/supabase/browser";
import { tokenFromTestEmailLink, type TestEmailLinkType } from "../../lib/ger-005-test/verification-link";
import { currentTestConsent, confirmTestConsentWrite, type TestConsentDecision } from "../../lib/ger-005-test/consent-readback";
import { beginGoogleSignIn, clearGoogleSignInError, exchangeGoogleSignIn, googleSignInEnabled, testConsentUrl } from "../../lib/ger-005-test/google-sign-in";
import { EligibilityReadback } from "./eligibility-readback";
import styles from "./sign-in.module.css";

const TEST_PROJECT_URL = "https://sbgfuanxiqepcoboxzcl.supabase.co";
const PURPOSE = "digital-twin-synthetic-test";
const CONSENT_CHANNEL = "comind-ger-005-test-consent";

function consentReturnUrl(): string {
  return new URL("/ger-005-test", window.location.origin).href;
}

export default function Ger005TestConsentPage() {
  const [signedSubject, setSignedSubject] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordMode, setPasswordMode] = useState(false);
  const [verificationLink, setVerificationLink] = useState("");
  const [usingRecoveryLink, setUsingRecoveryLink] = useState(false);
  const [recoverySubject, setRecoverySubject] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [current, setCurrent] = useState<TestConsentDecision | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [callbackPending, setCallbackPending] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const oauthExchange = useRef<Promise<void> | null>(null);
  const refreshGeneration = useRef(0);
  const consentChannel = useRef<BroadcastChannel | null>(null);
  const actionBlocked = busy || callbackPending;
  const available = process.env.NEXT_PUBLIC_SUPABASE_URL === TEST_PROJECT_URL;
  const canResetPassword = recoverySubject !== null && signedSubject === recoverySubject;

  useEffect(() => {
    setMounted(true);
    if (!available) return;
    const controller = new AbortController();
    const url = new URL(window.location.href);
    const canUseGoogle = url.origin + url.pathname === testConsentUrl;
    if (canUseGoogle && clearGoogleSignInError(url)) {
      window.history.replaceState(window.history.state, "", url.href);
      setMessage("Google sign-in did not complete. Choose an existing CoMind Test account to try again.");
    }
    const client = getBrowserSupabaseClient();
    if (canUseGoogle) {
      void googleSignInEnabled(controller.signal).then(setGoogleEnabled).catch(() => {});
      const code = url.searchParams.get("code");
      if (code && !oauthExchange.current) {
        setCallbackPending(true);
        oauthExchange.current = exchangeGoogleSignIn(code, client).catch(() => {
          setMessage("Google sign-in could not be completed. Try again in this Safari tab.");
        }).finally(() => {
          url.searchParams.delete("code");
          window.history.replaceState(window.history.state, "", url.href);
          setCallbackPending(false);
        });
      }
    }
    async function refresh() {
      const generation = ++refreshGeneration.current;
      await oauthExchange.current;
      if (generation !== refreshGeneration.current) return;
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
    function scheduleRefresh() {
      clearTimeout(scheduledRefresh);
      scheduledRefresh = setTimeout(() => { void refresh(); }, 0);
    }
    function refreshWhenVisible() {
      if (document.visibilityState === "visible") scheduleRefresh();
    }
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(CONSENT_CHANNEL) : null;
    consentChannel.current = channel;
    channel?.addEventListener("message", scheduleRefresh);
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
      scheduleRefresh();
    });
    return () => {
      ++refreshGeneration.current;
      controller.abort();
      clearTimeout(scheduledRefresh);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      channel?.close();
      consentChannel.current = null;
      data.subscription.unsubscribe();
    };
  }, [available]);

  async function startGoogleSignIn(switchAccount = false) {
    ++refreshGeneration.current;
    setBusy(true); setMessage("");
    try {
      await beginGoogleSignIn(switchAccount ? getBrowserSupabaseClient().auth : undefined);
    } catch {
      setMessage("Google account selection could not start. Try again in Safari.");
      setBusy(false);
    }
  }

  async function sendSignInLink(accountEmail: string) {
    ++refreshGeneration.current;
    setBusy(true); setMessage("");
    try {
      const result = await getBrowserSupabaseClient().auth.signInWithOtp({
        email: accountEmail, options: {
          shouldCreateUser: false,
          emailRedirectTo: consentReturnUrl(),
        },
      });
      setMessage(result.error
        ? result.error.status === 429
          ? "The Test email limit was reached. Use the newest email already received or wait before requesting another."
          : "The Test sign-in email could not be sent."
        : "Check your email for the newest CoMind Test sign-in link.");
    } catch { setSignedSubject(null); setCurrent(null); setMessage("Test request could not be verified. Refresh before trying again."); }
    finally { setBusy(false); }
  }

  async function signInWithPassword(accountEmail: string, secret: string) {
    ++refreshGeneration.current;
    setBusy(true); setMessage("");
    setSignedSubject(null); setCurrent(null);
    setPassword("");
    try {
      const client = getBrowserSupabaseClient();
      const result = await client.auth.signInWithPassword({ email: accountEmail, password: secret });
      if (result.error) {
        setMessage(result.error.code === "invalid_credentials"
          ? "CoMind Test rejected those sign-in details. Use an email link to continue without a password."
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

  async function requestPasswordReset(accountEmail: string) {
    setBusy(true); setMessage("");
    try {
      const { error } = await getBrowserSupabaseClient().auth.resetPasswordForEmail(
        accountEmail,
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
    ++refreshGeneration.current;
    setBusy(true);
    setMessage("");
    try {
      const client = getBrowserSupabaseClient();
      const { data: { user }, error: authError } = await client.auth.getUser();
      if (!user || authError || user.id !== signedSubject) {
        setSignedSubject(null);
        setMessage("Sign in again before deciding.");
        return;
      }
      const request = {
        p_decision: decision,
        p_expected_event_id: current?.event_id ?? null,
        p_request_id: crypto.randomUUID(),
      };
      let result = await client.rpc("cm_ger005_test_consent_decide", request);
      // An uncertain response can be reconciled using the same immutable request receipt.
      if (result.error && result.status === 0) {
        result = await client.rpc("cm_ger005_test_consent_decide", request);
      }
      const readback = await client.rpc("cm_ger005_test_consent_current");
      if (readback.error) throw readback.error;
      setCurrent(currentTestConsent(readback.data));
      if (result.error) {
        setMessage(result.error.code === "PT409"
          ? "The decision changed. Review the current decision before choosing again."
          : "This request could not be confirmed. The current decision is shown.");
        return;
      }
      consentChannel.current?.postMessage("changed");
      try {
        confirmTestConsentWrite(result.data, readback.data, decision);
        setMessage("Decision recorded and read back from the Test database.");
      } catch {
        setMessage("The decision was recorded and then changed. The current decision is shown.");
      }
    } catch {
      setSignedSubject(null);
      setCurrent(null);
      setMessage("Test request could not be verified. Refresh before trying again.");
    } finally {
      setBusy(false);
    }
  }

  return <main className={styles.page}>
    <h1>GER-005 fictional Test consent</h1>
    <p>This decision covers only the purpose <strong>{PURPOSE}</strong> for the synthetic Test actor bound to your signed-in account. It does not authorize real personal data, Production, or inferred identity claims.</p>
    {!available ? <p>Unavailable outside the verified CoMind Test project.</p> : recoverySubject ? <>
      <h2>Reset your CoMind Test password</h2>
      {!canResetPassword ? <p role="status">Checking the signed Test account.</p> : <form method="post" className={styles.form} onSubmit={event => {
        event.preventDefault();
        if (!actionBlocked && newPassword) void updatePassword();
      }}>
        <label htmlFor="ger005-new-password">New Test password</label>{" "}
        <input id="ger005-new-password" name="new-password" type="password" autoComplete="new-password" enterKeyHint="done" required value={newPassword} onChange={event => setNewPassword(event.target.value)} />
        <button type="submit" disabled={actionBlocked}>Save new Test password</button>
      </form>}
    </> : signedSubject ? <>
      <p>Current decision: <strong>{current?.decision ?? "none"}</strong></p>
      {current && <p>Recorded {new Date(current.decided_at).toLocaleString()}. Evidence event: {current.event_id}</p>}
      <button type="button" disabled={actionBlocked} onClick={() => void decide("allow")}>Allow fictional Test eligibility</button>{" "}
      <button type="button" disabled={actionBlocked} onClick={() => void decide("deny")}>Deny or revoke</button>
      {!actionBlocked && <EligibilityReadback key={signedSubject} onDecisionRead={setCurrent} />}
      {googleEnabled && <button type="button" disabled={actionBlocked} onClick={() => void startGoogleSignIn(true)}>Switch Google account</button>}
    </> : <>
      <h2>Sign in to CoMind Test</h2>
      {googleEnabled && <button type="button" disabled={actionBlocked} onClick={() => void startGoogleSignIn()}>Continue with Google</button>}
      <form method="post" className={styles.form} onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const accountEmail = fields.get("username");
        if (actionBlocked || typeof accountEmail !== "string" || !accountEmail.trim()) return;
        const address = accountEmail.trim();
        setEmail(address);
        const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
        if (!passwordMode) {
          void sendSignInLink(address);
          return;
        }
        if (action === "reset") {
          const emailInput = event.currentTarget.elements.namedItem("username");
          if (emailInput instanceof HTMLInputElement && emailInput.reportValidity()) void requestPasswordReset(address);
          return;
        }
        const secret = fields.get("password");
        if (typeof secret === "string" && secret) void signInWithPassword(address, secret);
      }}>
        <label htmlFor="ger005-email">Test account email</label>
        <input id="ger005-email" name="username" type="email" autoComplete={passwordMode ? "username" : "email"} inputMode="email" autoCapitalize="none" spellCheck={false} enterKeyHint={passwordMode ? "next" : "go"} required disabled={!mounted || actionBlocked} value={email} onChange={event => setEmail(event.target.value)} />
        {passwordMode ? <>
          <label htmlFor="ger005-password">CoMind Test password</label>
          <input id="ger005-password" name="password" type="password" autoComplete="current-password" enterKeyHint="go" required disabled={!mounted || actionBlocked} value={password} onChange={event => setPassword(event.target.value)} />
          <button type="submit" disabled={!mounted || actionBlocked}>Sign in with password</button>
          <button type="submit" value="reset" formNoValidate disabled={!mounted || actionBlocked}>Send password reset link</button>
        </> : <button type="submit" disabled={!mounted || actionBlocked}>Email me a sign-in link</button>}
        <button type="button" disabled={!mounted || actionBlocked} onClick={() => {
          setPassword("");
          setPasswordMode(!passwordMode);
          setMessage("");
        }}>{passwordMode ? "Use email sign-in" : "Use a CoMind Test password"}</button>
      </form>
      <details>
        <summary>Already have a link?</summary>
        <p>If your email opens a different browser, copy the newest link without opening it and paste it here.</p>
        <label><input type="checkbox" disabled={actionBlocked} checked={usingRecoveryLink} onChange={event => setUsingRecoveryLink(event.target.checked)} /> This is a password reset link</label>
        <form method="post" className={styles.form} onSubmit={event => {
          event.preventDefault();
          if (!actionBlocked && verificationLink.trim()) void completeEmailLink();
        }}>
          <label htmlFor="ger005-verification">Unopened CoMind Test email link</label>
          <input id="ger005-verification" name="verification-link" type="password" autoComplete="off" inputMode="url" enterKeyHint="go" required disabled={!mounted || actionBlocked} value={verificationLink} onChange={event => setVerificationLink(event.target.value)} />
          <button type="submit" disabled={!mounted || actionBlocked}>Verify unopened link</button>
        </form>
      </details>
    </>}
    {callbackPending && <p role="status">Verifying Google sign-in.</p>}
    {message && <p role="status">{message}</p>}
  </main>;
}
