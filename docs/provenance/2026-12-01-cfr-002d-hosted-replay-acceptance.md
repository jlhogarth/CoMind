# CFR-002D hosted replay acceptance

Joseph confirmed the protected Test preview worked on his iPhone on December 1, 2026. The preview ran commit `b1d3b6890f33cfb95c90d20a0acc8cf2c2986bd5`. Two hosted calls to the scoped replay RPC returned HTTP 200. The independent PostgreSQL read found three capture rows and three distinct event digests. A separately authenticated disposable Test identity received an empty result for the other owner's response. Anonymous execution was denied, and the disposable identity was removed and verified absent. The isolated reader process proof remains in the prior checkpoint.

The hosted RPC installer lives under `db/operations/cfr_002d_test_replay_install.sql` for explicit Test application. It has already been applied to the bound Test project. The repository and Console Vercel configurations both disable automatic Git deployment for all branches. The application route requires the Vercel Preview environment, its branch-scoped feature flag, and the exact CoMind Test project. This closeout changes the installer path and its test reference without changing the deployed code or database definition.

- [Issue #473](https://github.com/jlhogarth/CoMind/issues/473)
- [PR #474](https://github.com/jlhogarth/CoMind/pull/474)
- [Hosted Test revision CI](https://github.com/jlhogarth/CoMind/actions/runs/46583663907)
- [Development RunBook](https://docs.google.com/document/d/1FSDEuwFWxPIVE3i8M0rERBxOVD21wSGIsam1gR774Xk/edit)
