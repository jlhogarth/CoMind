import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('CFR-638 isolated PG17 owner classification, replay and late intake', async () => {
  const root = new URL('../../db/verification/', import.meta.url);
  const plan = await readFile(new URL('cfr_project_replay.sql',root),'utf8');
  const db = new PGlite();
  try {
    for (const line of plan.split('\n')) {
      if (line.startsWith('\\ir ')) await db.exec(await readFile(new URL(line.slice(4).trim(),root),'utf8'));
    }
    await db.query('select * from comind.cm_cfr_classify_archive()');
  } finally { await db.close(); }
});
