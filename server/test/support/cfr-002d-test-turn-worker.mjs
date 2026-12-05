import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { vector } from '@electric-sql/pglite/vector';

const db = await PGlite.create(process.argv[2], { extensions: { citext, pgcrypto, pg_trgm, vector }, relaxedDurability: false });
process.on('message', async ({ requestId, identity, args }) => {
  try {
    const result = await db.transaction(async tx => {
      await tx.exec('SET LOCAL ROLE authenticated');
      await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [identity]);
      const { rows: [row] } = await tx.query('SELECT public.operator_cfr_test_turn($1,$2,$3,$4,$5) AS turn', args);
      return row.turn;
    });
    process.send({ requestId, result });
  } catch (error) {
    process.send({ requestId, code: error.code, error: error.message });
  }
});
process.send({ ready: true });
