// Private offline audit. Input must come from the trusted Test host, never the agents.
// No network, provider, impersonation, authorization issuance or live claim.
import { readFileSync } from 'node:fs';
import { audit } from './agcol-004.mjs';
const [people, drafts, project] = process.argv.slice(2);
function read(path) {
  const data=readFileSync(path);
  if(data.length>256000) throw new Error('Unexpected snapshot size');
  return JSON.parse(data);
}
const results=audit(read(people),read(drafts),project);
console.log(JSON.stringify(results.map(({session,...rest})=>rest)));
