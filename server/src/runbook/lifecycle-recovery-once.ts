import { runCloudRunRecoveryOnce } from './lifecycle-recovery.js';

try {
  const result = await runCloudRunRecoveryOnce(process.env);
  console.info(JSON.stringify(result));
  if (result.outcome === 'measurement_failed') process.exitCode = 1;
} catch {
  console.error('RunBook recovery execution or Test binding failed');
  process.exitCode = 1;
}
