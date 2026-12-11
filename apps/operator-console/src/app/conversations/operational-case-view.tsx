"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { getBrowserSupabaseClient } from "@/lib/supabase/browser";
import {
  operationalCaseViewSchema, operationalDisposition, operationalReviewSchema,
  type OperationalCaseViewData, type OperationalReview,
} from "@/lib/conversation-ui/operational-case";
import styles from "./conversation.module.css";

type View =
  | { state: "loading" | "signed-out" | "forbidden" | "unavailable" }
  | { state: "ready"; data: OperationalCaseViewData };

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

          const parsed = operationalCaseViewSchema.safeParse(await response.json());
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

  return <main className={styles.replay}>
    <p className={styles.eyebrow}>Protected CoMind Test</p>
    <h1>Scheduler decision review</h1>
    {view.state === "loading" && <p role="status">Opening the Test case…</p>}
    {view.state === "signed-out" && <p>Sign in with the authorized Test account to open this case.</p>}
    {view.state === "forbidden" && <p role="status">This Test case is unavailable to this account.</p>}
    {view.state === "unavailable" && <p role="status">The current Test evidence is unavailable. Reload to try again.</p>}
    {view.state === "ready" && <CaseDetails data={view.data} />}
  </main>;
}

function CaseDetails({ data }: { data: OperationalCaseViewData }) {
  const pending = data.reviewStatus === "awaiting_case_specific_review";
  return <>
    <h2>Rollover blocked</h2>
    {data.review?.state !== "signed" && <p>{pending
      ? "Awaiting an independent decision for this case."
      : "The review state changed. Further action is unavailable here."}</p>}
    <dl>
      <dt>Scheduled</dt><dd>{indianapolis.format(new Date(data.scheduledFor))}</dd>
      <dt>Observed</dt><dd>{indianapolis.format(new Date(data.observedAt))}</dd>
      <dt>Completed work</dt><dd>{data.completedWork}</dd>
      <dt>Open question</dt><dd>{data.uncertainty}</dd>
      {pending && <><dt>Next action</dt><dd>{data.review?.state === "ready" ? data.nextAction : "Await case-specific signing authority."}</dd></>}
      <dt>Test case</dt><dd>{data.caseId}</dd>
      <dt>Source receipt</dt><dd>{data.receiptId}</dd>
      <dt>Opening event</dt><dd>{data.openingEventId}</dd>
      <dt>Case SHA-256</dt><dd><code>{data.caseDigest}</code></dd>
    </dl>
    <h2>Test evidence</h2>
    <ul>{data.evidence.map((url) => <li key={url}><a href={url}>GitHub Actions job {url.split("/").at(-1)}</a></li>)}</ul>
    {data.review && <ReviewAction data={data} initialReview={data.review} />}
  </>;
}


function ReviewAction({ data, initialReview }: { data: OperationalCaseViewData; initialReview: OperationalReview }) {
  const [review, setReview] = useState(initialReview);
  const [submission, setSubmission] = useState<"idle" | "saving" | "verify">("idle");
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => requestRef.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (review.state !== "ready" || requestRef.current) return;
    const disposition = operationalDisposition.safeParse(new FormData(event.currentTarget).get("disposition"));
    if (!disposition.success) return;

    const request = new AbortController();
    requestRef.current = request;
    setSubmission("saving");
    try {
      const { data: { session } } = await getBrowserSupabaseClient().auth.getSession();
      if (!session || request.signal.aborted) {
        if (!request.signal.aborted) setSubmission("verify");
        return;
      }
      const response = await fetch(`/api/ger-006/cases/${data.caseId}`, {
        method: "POST",
        headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
        body: JSON.stringify({ caseDigest: data.caseDigest, sourceDigest: review.sourceDigest, disposition: disposition.data }),
        signal: request.signal,
      });
      const receipt = operationalReviewSchema.safeParse(await response.json());
      if (request.signal.aborted) return;
      if (!response.ok || !receipt.success || receipt.data.state !== "signed" ||
        receipt.data.disposition !== disposition.data || receipt.data.sourceDigest !== review.sourceDigest) {
        setSubmission("verify");
        return;
      }
      setReview(receipt.data);
    } catch {
      if (!request.signal.aborted) setSubmission("verify");
    }
  }

  return <section aria-label="Independent review">
    <h2>Independent review</h2>
    <dl>
      <dt>Source revision</dt><dd><code>{review.sourceRevision}</code></dd>
      <dt>Source SHA-256</dt><dd><code>{review.sourceDigest}</code></dd>
    </dl>
    {review.state === "signed" && <>
      <p role="status">Signed decision: {review.disposition === "revise" ? "Revise" : "Defer"}</p>
      <dl>
        <dt>Signed at</dt><dd>{indianapolis.format(new Date(review.decidedAt))}</dd>
        <dt>Receipt</dt><dd>{review.receiptId}</dd>
        <dt>Receipt SHA-256</dt><dd><code>{review.receiptDigest}</code></dd>
      </dl>
    </>}
    {review.state === "held" && <p>Signing authority is currently unavailable.</p>}
    {submission === "verify" && <p role="status">Reopen this case to check whether the decision was recorded before submitting again.</p>}
    {review.state === "ready" && submission !== "verify" && <form onSubmit={submit}>
      <fieldset disabled={submission === "saving"}>
        <legend>Choose a decision for this case</legend>
        <p><label><input type="radio" name="disposition" value="revise" required /> Revise the decision</label></p>
        <p><label><input type="radio" name="disposition" value="defer" required /> Defer the decision</label></p>
        <button type="submit">Sign decision</button>
      </fieldset>
    </form>}
  </section>;
}
