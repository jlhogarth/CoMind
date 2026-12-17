export const governedTestOwners = ['crp-test-origin-a', 'crp-test-origin-b'];

export function requireGovernedTestConsumers(principals, now = Date.now()) {
  const deadline = now + 120_000;
  if (governedTestOwners.some(id => !principals.some(p => p.id === id &&
    !p.disabled && p.projects.includes('COMIND') && Date.parse(p.expiresAt) > deadline))) {
    throw new Error('governed_test_consumer_unusable');
  }
  return governedTestOwners;
}
