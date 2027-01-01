import { runGitHubRunBookOnce, RunBookBindingError } from './lifecycle-scheduler.js';

try {
  const result = await runGitHubRunBookOnce(process.env);
  console.info(JSON.stringify(result));
  if (result.size === 'unavailable' || result.size === 'invalid') process.exitCode = 1;
} catch (error) {
  console.error(error instanceof RunBookBindingError ? error.code : 'RunBook Test check or credential binding failed');
  process.exitCode = 1;
}
