# CHIST certified history in CoMind Chat

[Issue #619](https://github.com/jlhogarth/CoMind/issues/619) adds a protected Test view over the native export already certified by CHIST. The view searches titles within the bound import and opens the archived active path or a selected alternate branch. It preserves source conversation, branch tip, topology hash, certification time and attachment counts. Message rendering reuses the existing CHIST text extractor.

The Console validates a Supabase Test bearer on the server. PostgreSQL binds the verified subject to one approved operator and one certified PASS import. Removing that operator revokes the binding. The dedicated Preview login can invoke only the scoped projection. It has no direct CHIST table grants or reader role membership. The projection runs as the existing CHIST reader in a private schema with no Data API grant. Profile analytics and memory promotion remain separate governed actions.

The installer lives under `db/operations` for explicit CoMind Test use. Deploy the protected Preview with a branch-only enable flag, dedicated TLS database binding and an exact OAuth callback at `/conversations/history`. To roll back, disable the Preview flag and deactivate the dedicated login. Retain the certified archive and its evidence. Record only counts, provenance digests and verification outcomes outside the protected view.
