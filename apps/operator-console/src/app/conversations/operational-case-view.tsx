"use client";

import { useEffect, useState } from "react";
import { getBrowserSupabaseClient } from "@/lib/supabase/browser";
import { operationalCaseSchema, type OperationalCase } from "@/lib/conversation-ui/operational-case";
import styles from "./conversation.module.css";

type View =
  | { state: "loading" | "signed-out" | "forbidden" | "unavailable" }
  | { state: "ready"; data: OperationalCase };

const indianapolis = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Indiana/Indianapolis", dateStyle: "medium", timeStyle: "long",
});

export function OperationalCaseView({ caseId }: { caseId: string }) {
  const [view, setView] = useState<View>({ state: "loading" });

  useEffect(() => {
    let active: AbortController | undefined;
    const { data: { subscription } } = getBrowserSupabaseClient().auth.onAuthStateChange((_event, session) => {
      active?.abort();
      const token = session?.access_token;
      if (!token) {
        setView({ state: "signed-out" });
        return;
      }

      const request = new AbortController();
      active = request;
      setView({ state: "loading" });
      void (async () => {
        try {
          const response = await fetch(`/api/ger-006/cases/${caseId}`, {
            headers: { Authorization: "Bearer " + token },
            cache: "no-store",
            signal: request.signal,
          });
          if (request.signal.aborted) return;
          if (response.status === 401) return setView({ state: "signed-out" });
          if (response.status === 404) return setView({ state: "forbidden" });
          if (!response.ok) return setView({ state: "unavailable" });

          const parsed = operationalCaseSchema.safeParse(await response.json());
          if (request.signal.aborted) return;
          if (!parsed.success || parsed.data.caseId !== caseId) return setView({ state: "unavailable" });
          setView({ state: "ready", data: parsed.data });
        } catch {
          if (!request.signal.aborted) setView({ state: "unavailable" });
        }
      })();
    });

    return () => {
      subscription.unsubscribe();
      active?.abort();
    };
  }, [caseId]);

  async function signIn() {
    try {
      const { error } = await getBrowserSupabaseClient().auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: new URL(window.location.pathname, window.location.origin).href },
      });
      if (error) setView({ state: "unavailable" });
    } catch {
      setView({ state: "unavailable" });
    }
  }

  return <main className={styles.replay}>
    <p className={styles.eyebrow}>Protected CoMind Test</p>
    <h1>Scheduler decision review</h1>
    {view.state === "loading" && <p role="status">Opening the Test case…</p>}
    {view.state === "signed-out" && <button type="button" onClick={() => void signIn()}>Continue with Google</button>}
    {view.state === "forbidden" && <p role="status">This Test case is unavailable to this account.</p>}
    {view.state === "unavailable" && <p role="status">The current Test evidence is unavailable. Reload to try again.</p>}
    {view.state === "ready" && <CaseDetails data={view.data} />}
  </main>;
}

function CaseDetails({ data }: { data: OperationalCase }) {
  const pending = data.reviewStatus === "awaiting_case_specific_review";
  return <>
    <h2>Rollover blocked</h2>
    <p>{pending ? "Awaiting an independent decision for this case." : "The review state changed. Further action is unavailable here."}</p>
    <dl>
      <dt>Scheduled</dt><dd>{indianapolis.format(new Date(data.scheduledFor))}</dd>
      <dt>Observed</dt><dd>{indianapolis.format(new Date(data.observedAt))}</dd>
      <dt>Completed work</dt><dd>{data.completedWork}</dd>
      <dt>Open question</dt><dd>{data.uncertainty}</dd>
      {pending && <><dt>Next action</dt><dd>{data.nextAction}</dd></>}
      <dt>Test case</dt><dd>{data.caseId}</dd>
      <dt>Source receipt</dt><dd>{data.receiptId}</dd>
      <dt>Opening event</dt><dd>{data.openingEventId}</dd>
      <dt>Case SHA-256</dt><dd><code>{data.caseDigest}</code></dd>
    </dl>
    <h2>Test evidence</h2>
    <ul>{data.evidence.map((url) => <li key={url}><a href={url}>GitHub Actions job {url.split("/").at(-1)}</a></li>)}</ul>
  </>;
}
