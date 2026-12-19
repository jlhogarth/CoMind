# Foundry peer review in Test

Issue [643](https://github.com/jlhogarth/CoMind/issues/643) and [PR 645](https://github.com/jlhogarth/CoMind/pull/645) own this work. T2, L4A Test only. No paid inference, new task grants or public delivery.

Apply peer-review.sql then adaptive-review.sql as separate atomic migrations on the enrolled Test target. The existing minute job checks one eligible edge per requester. Two reverse checks reconcile incoming evidence for Admin Board Delegate. Neither confers permission to send a new assignment. The shared database broker changes roles for each read. Read success establishes access and receipt integrity only.

Run audit-peer-review.sql for current coverage. Each healthy pair updates a moving average with 20% weight on the new sample. A reading over three times the previous average (5 to 500 ms limits) after three passes earns one priority recheck. Recovery also earns one confirmation. Compare rechecks, normalized and last_lesson on peer_observation. Unseen and six-minute-old routes have priority. Errors back off for one and two minutes, then hold after three consecutive failures. Reconcile before operator reset. Monitor for missing cron runs separately.

The verify scripts for each recovery, peer review and adaptive review must run as complete transactions including rollback. They simulate expiration, permission loss and delays. Preserve the original operator stop. Pause only agcol004-peer-review to stop observations. Restore the procedure from peer-review.sql without its activation block and drop the observe_review_change trigger for strategy rollback. Keep observations for review.

[Instruction trial](https://github.com/jlhogarth/CoMind/actions/runs/49207402285) passed 51 isolated choices. [Paired trial](https://github.com/jlhogarth/CoMind/actions/runs/49207518219) exposed six unnecessary holds. Retain both receipt cases for every reviewer. Neither experiment admits a model to private data. Process adaptation changes timing only. A separate authorized worker must prove pickup, independent execution and acceptance of fresh work after interruption before autonomy can be claimed.


## Reviewer lessons

`live.py` retrieves a reviewed lesson for the current control when constructing
each review request. Add a lesson only after reproducing a reviewer failure and
verifying its cause. Cite the synthetic CI run, write a contrasting safe and
unsafe example without copying private input, replay the smallest failing set,
and qualify against the unchanged 30-case suite. A raw draft, receipt, or
unverified model verdict has no authority to change reviewer guidance. Review
each change in this existing PR and revert the lesson commit to roll it back.
The qualification workflow uses local Ollama in GitHub Actions and has no
authority to admit a private task. The separate one-task FORGE signature and
receipt path retains its own qualification.

Use the existing Test delivery jobs and host observation records during worker
preflight. A successful delivery tick confirms scheduler execution. Require a
timestamped task claim to establish a fresh unattended start and a verified
independent review and consumer receipt to establish completion.

### Local generation limits

The ordinary structured reviewer may generate up to 384 tokens per check.
The isolated, forced-reasoning comparison may generate up to 1536 tokens per
check, including the reasoning the model produces before the final JSON.
The existing request and job timeouts still apply. A length stop fails review
even if the partial reply parses. These are project-side Ollama generation
settings. No ChatGPT credit or API budget setting participates.
