import { runGitHubRunBookOnce } from './lifecycle-scheduler.js';

try {
  const result = await runGitHubRunBookOnce(process.env);
  console.info(JSON.stringify(result));
  if (result.size === 'unavailable' || result.size === 'invalid') process.exitCode = 1;
} catch {
  console.error('RunBook Test check or credential binding failed');
  process.exitCode = 1;
}
