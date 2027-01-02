// Server-only SCRAM-SHA-256 verifier generation. No logging or storage.
// Require ASCII base64url high-entropy material from the scoped credential custodian.
import {Buffer} from 'node:buffer'
import {randomBytes,pbkdf2Sync,createHmac,createHash} from 'node:crypto'
export function makeScramVerifier(secret,salt=randomBytes(16)) {
  if(typeof secret!=='string'||!/^[A-Za-z0-9_-]{43,128}$/.test(secret)||!Buffer.isBuffer(salt)||salt.length!==16)throw new Error('invalid secret material')
  const salted=pbkdf2Sync(secret,salt,4096,32,'sha256')
  let client,stored,server
  try {
    client=createHmac('sha256',salted).update('Client Key').digest()
    stored=createHash('sha256').update(client).digest()
    server=createHmac('sha256',salted).update('Server Key').digest()
    return 'SCRAM-SHA-256$4096:'+salt.toString('base64')+'$'+stored.toString('base64')+':'+server.toString('base64')
  } finally {salted.fill(0);client?.fill(0);stored?.fill(0);server?.fill(0)}
}
