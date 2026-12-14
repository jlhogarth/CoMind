# Foundry peer review in Test

Issue [643](https://github.com/jlhogarth/CoMind/issues/643) and [PR 645](https://github.com/jlhogarth/CoMind/pull/645) own this work. T2, L4A Test only. No paid inference, new task grants or public delivery.

Apply peer-review.sql then adaptive-review.sql as separate atomic migrations on the enrolled Test target. The existing minute job checks one eligible edge per requester. Two reverse checks reconcile incoming evidence for Admin Board Delegate. Neither confers permission to send a new assignment. The shared database broker changes roles for each read. Read success establishes access and receipt integrity only.

Run audit-peer-review.sql for current coverage. Each healthy pair updates a moving average with 20% weight on the new sample. A reading over three times the previous average (5 to 500 ms limits) after three passes earns one priority recheck. Recovery also earns one confirmation. Compare rechecks, normalized and last_lesson on peer_observation. Unseen and six-minute-old routes have priority. Errors back off for one and two minutes, then hold after three consecutive failures. Reconcile before operator reset. Monitor for missing cron runs separately.

The verify scripts for each recovery, peer review and adaptive review must run as complete transactions including rollback. They simulate expiration, permission loss and delays. Preserve the original operator stop. Pause only agcol004-peer-review to stop observations. Restore the procedure from peer-review.sql without its activation block and drop the observe_review_change trigger for strategy rollback. Keep observations for review.

[Instruction trial](https://github.com/jlhogarth/CoMind/actions/runs/49207402285) passed 51 isolated choices. [Paired trial](https://github.com/jlhogarth/CoMind/actions/runs/49207518219) exposed six unnecessary holds. Retain both receipt cases for every reviewer. Neither experiment admits a model to private data. Process adaptation changes timing only. A separate authorized worker must prove pickup, independent execution and acceptance of fresh work after interruption before autonomy can be claimed.

