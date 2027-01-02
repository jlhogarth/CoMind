/** Isolated Test candidate. Only trusted provider bootstrap may construct this service. */
export type Vault = 'google' | '1password';
type Request = Readonly<{ attemptId: string; agentId: string; assignmentId: string; capability: string; vault: Vault }>;
type Binding = Readonly<{ google: string; fallback?: string; consume: (secret: Buffer) => Promise<void> }>;
type Dependencies = Readonly<{
  bindings: ReadonlyMap<string, Binding>;
  // Must atomically claim a fresh, unrevoked, Test-scoped grant for this exact attempt.
  claim: (request: Request) => Promise<boolean>;
  // Must recheck the same grant immediately before the trusted operation.
  recheck: (request: Request) => Promise<boolean>;
  accessGoogle: (reference: string) => Promise<Buffer>;
  // Only configure following independent verification of recovery access.
  accessFallback?: (reference: string) => Promise<Buffer>;
}>;
export type Receipt = Readonly<{ status: 'completed' | 'denied' | 'vault_unavailable' | 'operation_uncertain'; vault: Vault }>;
const GOOGLE_REFERENCE = /^projects\/comind-518105\/secrets\/comind-test-fnd-[a-z0-9](?:[a-z0-9-]{0,11}[a-z0-9])?\/versions\/[1-9][0-9]*$/;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const validId = (value: unknown): value is string => typeof value === 'string' && IDENTIFIER.test(value);

export function createFoundryCredentialService(deps: Dependencies) {
  const bindings = new Map([...deps.bindings].map(([key, binding]) => [key, Object.freeze({...binding})]));
  const { claim, recheck, accessGoogle, accessFallback } = deps;
  return Object.freeze({
    async execute(input: Request): Promise<Receipt> {
      const vault = input?.vault === '1password' ? '1password' : 'google';
      const receipt = (status: Receipt['status']): Receipt => Object.freeze({ status, vault });
      if (!input || !['google', '1password'].includes(input.vault) ||
          ![input.attemptId, input.agentId, input.assignmentId, input.capability].every(validId)) return receipt('denied');
      const request = Object.freeze({attemptId: input.attemptId, agentId: input.agentId,
        assignmentId: input.assignmentId, capability: input.capability, vault: input.vault});
      const binding = bindings.get(request.capability);
      if (!binding || !GOOGLE_REFERENCE.test(binding.google) || typeof binding.consume !== 'function') return receipt('denied');
      if (vault === '1password' && (!accessFallback || !binding.fallback)) return receipt('denied');
      try { if (await claim(request) !== true) return receipt('denied'); } catch { return receipt('denied'); }
      let secret: Buffer | undefined;
      try {
        try {
          secret = vault === 'google' ? await accessGoogle(binding.google) : await accessFallback!(binding.fallback!);
          if (!Buffer.isBuffer(secret) || secret.length === 0) return receipt('vault_unavailable');
        } catch { return receipt('vault_unavailable'); }
        try { if (await recheck(request) !== true) return receipt('denied'); } catch { return receipt('denied'); }
        // Never return provider output or errors from this credential-bearing boundary.
        try { await binding.consume(secret); return receipt('completed'); }
        catch { return receipt('operation_uncertain'); }
      } finally { if (Buffer.isBuffer(secret)) secret.fill(0); }
    },
  });
}

// CRC32C (Castagnoli), reflected polynomial as used by Secret Manager.
function crc32c(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0x82f63b78 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** REST adapter with a trusted workload-identity token callback; never uses caller URLs. */
export function createGoogleSecretReader(getToken: () => Promise<string>, transport: typeof fetch = fetch) {
  return async (reference: string): Promise<Buffer> => {
    if (!GOOGLE_REFERENCE.test(reference)) throw new Error('credential_reference_denied');
    let decoded: Buffer | undefined;
    try {
      const token = await getToken();
      if (!token) throw new Error('token_unavailable');
      const response = await transport(`https://secretmanager.googleapis.com/v1/${reference}:access`, {
        method: 'GET', headers: {Authorization: `Bearer ${token}`}, redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error('vault_unavailable');
      const result = await response.json() as {name?: string; payload?: {data?: string; dataCrc32c?: string}};
      // Google may canonicalize project IDs to project numbers in returned names.
      const expectedName = reference.replace('projects/comind-518105/', 'projects/522091904893/');
      if (result.name !== reference && result.name !== expectedName) throw new Error('reference_mismatch');
      const data = result.payload?.data;
      const checksum = result.payload?.dataCrc32c;
      if (typeof data !== 'string' || typeof checksum !== 'string' || !/^\d{1,10}$/.test(checksum) || data.length > 87384) throw new Error('invalid_payload');
      decoded = Buffer.from(data, 'base64');
      if (decoded.length === 0 || decoded.length > 65536 || decoded.toString('base64') !== data || crc32c(decoded) !== Number(checksum)) throw new Error('integrity_failed');
      return decoded;
    } catch { decoded?.fill(0); throw new Error('credential_access_failed'); }
  };
}
