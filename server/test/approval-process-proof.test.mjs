import test from 'node:test';
import assert from 'node:assert/strict';
import { requireIsolatedTarget } from '../scripts/aed-approval-process-proof.mjs';

test('proof refuses remote, shared, misnamed or query-modified database targets before any connection', () => {
  for (const value of [undefined, '', 'https://localhost/comind_approval_process_proof',
    'postgresql://postgres@db.example.com/comind_approval_process_proof',
    'postgresql://postgres@localhost/postgres',
    'postgresql://postgres@localhost/comind_approval_process_proof?host=external.example.com',
    'postgresql://postgres@localhost/comind_approval_process_proof#ignored']) {
    assert.throws(() => requireIsolatedTarget(value));
  }
});

test('proof accepts only its dedicated loopback PostgreSQL database', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    const value = `postgresql://postgres@${host}:5432/comind_approval_process_proof`;
    assert.equal(requireIsolatedTarget(value), value);
  }
});
