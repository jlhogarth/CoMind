import { Client } from 'pg';

const connectionString = process.env.NCAP_TEST_SETTLEMENT_DATABASE_URL?.trim();
const args = process.argv.slice(2);
const recoverDispatches = args[0] === '--unconfirmed-dispatches';
const [proposalId, limitArgument = '5', extra] = recoverDispatches ? args.slice(1) : args;
const limit = Number(limitArgument);
if (!connectionString || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(proposalId ?? '')
    || !Number.isInteger(limit) || limit < 1 || limit > 10 || extra !== undefined) {
  console.error('Requires NCAP_TEST_SETTLEMENT_DATABASE_URL and [--unconfirmed-dispatches] <Test proposal UUID> [limit 1 to 10].');
  process.exit(2);
}

const client = new Client({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
try {
  await client.connect();
  const sql = recoverDispatches
    ? 'SELECT * FROM comind.cm_ncap_recover_unconfirmed_test_dispatches($1::uuid,$2::integer)'
    : 'SELECT * FROM comind.cm_ncap_recover_test_settlements($1::uuid,$2::integer)';
  const { rows } = await client.query(sql, [proposalId, limit]);
  console.log(JSON.stringify(rows));
  if (rows.some(row => row.error_sqlstate != null)) process.exitCode = 1;
} catch {
  console.error('Test recovery could not obtain a database result. Retry the same proposal after readback.');
  process.exitCode = 1;
} finally {
  await client.end();
}
