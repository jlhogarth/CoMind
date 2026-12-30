import type { Pool } from 'pg';

export type WriteState = 'pending' | 'refused' | 'uncertain' | 'resolved';

export interface WriteOperation {
  operation_id: string;
  owner_ref: string;
  payload_ref: string;
  payload_digest: string;
  volume_id: string;
  tab_id: string;
}

export interface WriteRecord extends WriteOperation {
  state: WriteState;
  attempts: number;
  reason: string | null;
  first_failure: string | null;
}

// Only bounded, classified provider observations are journaled. Never store document text.
export interface ReadEvidence {
  kind: 'present' | 'absent' | 'unavailable' | 'duplicate_exact' | 'duplicate_divergent'
    | 'incomplete_markers' | 'divergent_content' | 'wrong_tab';
  target: 'original' | 'successor' | 'recovery';
  volumeId: string;
  tabId: string;
  revision: string | null;
  revisionDigest: string | null;
  starts: number;
  ends: number;
  exact: number;
  blocker?: 'pending_content_suggestions' | 'unexpected_suggestions_view';
}

export interface WriteJournalSlot {
  record: WriteRecord;
  withReadyVolume<T>(volumeId: string, dispatch: () => Promise<T>): Promise<T | null>;
  update(state: WriteState, reason: string, attempts: number, providerStatus?: number,
    resolvedTarget?: { volumeId: string; tabId: string }, evidence?: ReadEvidence): Promise<void>;
  clear(): Promise<void>;
}

export interface WriteJournal {
  withOperation<T>(
    operation: WriteOperation, run: (slot: WriteJournalSlot, created: boolean) => Promise<T>,
  ): Promise<T | { state: 'busy' }>;
}

export function createRunBookWriteJournal(pool: Pool): WriteJournal {
  return {
    async withOperation(operation, run) {
      const db = await pool.connect();
      const id = operation.operation_id;
      let locked = false;
      let broken = false;
      try {
        const result = await db.query<{ locked: boolean }>(
          "SELECT pg_try_advisory_lock(hashtextextended('runbook-write:' || $1, 0)) AS locked", [id],
        );
        locked = result.rows[0]?.locked === true;
        if (!locked) return { state: 'busy' };
        // Each statement commits independently. On process loss the pending row survives while
        // the connection-scoped lock is released, so the next runner reconciles with Docs.
        const insert = await db.query(
          `INSERT INTO comind_drb_write_test.operations
             (operation_id, owner_ref, payload_ref, payload_digest, volume_id, tab_id, state)
             VALUES ($1,$2,$3,$4,$5,$6,'pending') ON CONFLICT (operation_id) DO NOTHING`,
          [id, operation.owner_ref, operation.payload_ref, operation.payload_digest, operation.volume_id, operation.tab_id],
        );
        const { rows: [record] } = await db.query<WriteRecord>(
          'SELECT * FROM comind_drb_write_test.operations WHERE operation_id=$1', [id],
        );
        if (!record) throw new Error('RunBook write journal operation missing');
        return await run({
          record,
          async withReadyVolume(volumeId, dispatch) {
            await db.query('BEGIN');
            try {
              const { rows: [binding] } = await db.query<{ ready: boolean }>(
                'SELECT comind_drb_write_test.lock_ready_volume($1) AS ready', [volumeId],
              );
              const result = binding?.ready ? await dispatch() : null;
              await db.query('COMMIT');
              return result;
            } catch (error) {
              try { await db.query('ROLLBACK'); } catch { broken = true; }
              throw error;
            }
          },
          async update(state, reason, attempts, providerStatus, resolvedTarget, evidence) {
            const updated = await db.query(
              `UPDATE comind_drb_write_test.operations SET
                 state=$2, reason=$3, attempts=$4, provider_status=coalesce($5, provider_status), updated_at=now(),
                 resolved_volume_id=$6, resolved_tab_id=$7,
                 first_failure=coalesce(first_failure, CASE WHEN $2 IN ('refused','uncertain') THEN $3 END),
                 last_observation=coalesce($8::jsonb, last_observation),
                 first_conflict=coalesce(first_conflict, CASE WHEN $8::jsonb->>'kind' IN
                   ('duplicate_exact','duplicate_divergent','incomplete_markers','divergent_content','wrong_tab')
                   THEN $8::jsonb END),
                 conflict_history=CASE WHEN $8::jsonb->>'kind' IN
                   ('duplicate_exact','duplicate_divergent','incomplete_markers','divergent_content','wrong_tab')
                   AND NOT conflict_history @> jsonb_build_array($8::jsonb)
                   THEN conflict_history || jsonb_build_array($8::jsonb) ELSE conflict_history END
               WHERE operation_id=$1`,
              [id, state, reason, attempts, providerStatus ?? null, resolvedTarget?.volumeId ?? null, resolvedTarget?.tabId ?? null, evidence ? JSON.stringify(evidence) : null],
            );
            if (updated.rowCount !== 1) throw new Error('RunBook write journal update lost');
          },
          async clear() {
            await db.query('DELETE FROM comind_drb_write_test.operations WHERE operation_id=$1', [id]);
          },
        }, insert.rowCount === 1);
      } finally {
        if (locked) {
          try {
            await db.query("SELECT pg_advisory_unlock(hashtextextended('runbook-write:' || $1, 0))", [id]);
          } catch {
            broken = true;
          }
        }
        db.release(broken);
      }
    },
  };
}

// The command's default listing deliberately omits private owner/payload/target references,
// digests and raw revision IDs. Full evidence remains in the dedicated writer journal.
export async function listUnresolvedRunBookWrites(pool: Pool) {
  const pending = await pool.query(
    `SELECT operation_id, state, reason, first_failure, provider_status, attempts, opened_at, updated_at,
       first_conflict->>'kind' AS first_conflict_kind,
       last_observation->>'kind' AS last_observation_kind,
       CASE WHEN last_observation->>'blocker' IN ('pending_content_suggestions','unexpected_suggestions_view')
         THEN last_observation->>'blocker' END AS readback_blocker
      FROM comind_drb_write_test.operations
      WHERE state <> 'resolved' ORDER BY opened_at, operation_id LIMIT 101`,
  );
  return { unresolved: pending.rows.slice(0, 100), more: pending.rows.length > 100 };
}
