import { Client } from 'pg';

const connectionString = process.env.NCAP_TEST_SETTLEMENT_DATABASE_URL?.trim();
const [proposalId, limitArgument = '5'] = process.argv.slice(2);
const limit = Number(limitArgument);
if (!connectionString || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(proposalId ?? '')
    || !Number.isInteger(limit) || limit < 1 || limit > 10 || process.argv.length > 4) {
  console.error('Requires NCAP_TEST_SETTLEMENT_DATABASE_URL, a Test proposal UUID and an optional limit of 1 to 10.');
  process.exit(2);
}

const client = new Client({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
try {
  await client.connect();
  const { rows } = await client.query(
    'SELECT * FROM comind.cm_ncap_recover_test_settlements($1::uuid,$2::integer)',
    [proposalId, limit]
  );
  console.log(JSON.stringify(rows));
  if (rows.some(row => row.error_sqlstate !== null)) process.exitCode = 1;
} catch {
  console.error('Test settlement recovery could not obtain a database result. Retry the same proposal after readback.');
  process.exitCode = 1;
} finally {
  await client.end();
}
