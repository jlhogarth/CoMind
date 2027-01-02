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

// PostgreSQL timestamps have microsecond precision; JS Date truncates to milliseconds.
// Only a canonical UTC text value from the locked approval query may enter ALTER ROLE.
export function credentialDeadline(value) {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(value)||!Number.isFinite(Date.parse(value)))throw new Error('invalid approval deadline')
  return value
}

export const credentialRoleIsolationSQL = `
    select not exists(select from pg_namespace n where n.nspname not in ('pg_catalog','information_schema')
      and not starts_with(n.nspname::text,'pg_') and (has_schema_privilege(r.oid,n.oid,'CREATE')
        or (has_schema_privilege(r.oid,n.oid,'USAGE') and n.nspname<>'public'
          and not ($3::boolean and n.nspname='foundry648'))))
    and not exists(select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname not in ('pg_catalog','information_schema') and not starts_with(n.nspname::text,'pg_')
        and has_schema_privilege(r.oid,n.oid,'USAGE') and has_function_privilege(r.oid,p.oid,'EXECUTE')
        and not ($3::boolean and p.oid=to_regprocedure($2)))
    and not exists(select from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname not in ('pg_catalog','information_schema') and not starts_with(n.nspname::text,'pg_')
        and has_schema_privilege(r.oid,n.oid,'USAGE') and case
          when c.relkind in ('r','p','v','m','f') then has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
            or has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
          when c.relkind='S' then has_sequence_privilege(r.oid,c.oid,'SELECT,USAGE,UPDATE') else false end)
      as ok from pg_roles r where r.rolname=$1
  `
