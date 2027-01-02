"""Emit bounded PostgreSQL SELECT fixtures for the exact readback query; no writes.
Run python3 test-native-completion.py | psql -X -v ON_ERROR_STOP=1 against
an authorized isolated PostgreSQL target. Every row must report passed=true.
"""
from pathlib import Path
import re

source = Path(__file__).with_name('verify-native-completion.sql').read_text()
source = source[source.index('with input as'):].rstrip().removesuffix(';')

def uid(n):
    return f"'00000000-0000-4000-8000-{n:012d}'::uuid"

task, request, project, author, reviewer, actor, issuer, capability, grant, org = map(uid, range(1, 11))
source = source.replace(":'task_id'::uuid", task).replace(":'request_id'::uuid", request)
source = re.sub(r'\b(?:comind|agcol004)\.(\w+)', r'fixture_\1', source)
assert not re.search(r'\b(?:comind|agcol004)\.', source)

def fixture(mode):
    stamp = lambda day: f"'2026-01-{day:02d} 00:00:00+00'::timestamptz"
    before, created, reviewed, after = map(stamp, (1,2,3,4))
    digest = "encode(sha256(convert_to('synthetic result','UTF8')),'hex')"
    output_digest = "'wrong'::text" if mode == 'corrupt_output' else digest
    profile = author if mode == 'same_reviewer' else reviewer
    r_id = uid(99) if mode == 'wrong_request' else request
    approved = 'pending' if mode == 'pending' else 'approved'
    ballot = 'null::jsonb' if mode == 'unsigned' else "'{}'::jsonb"
    reviewers = '101' if mode == 'same_run' else '102'
    verdict = 'HOLD' if mode == 'held' else 'ACCEPT'
    epoch2 = '1' if mode == 'unrecovered' else '2'
    findings = "jsonb_build_object(" + ','.join(f"'{k}',jsonb_build_object('status','PASS')" for k in ('authority','evidence','action','status')) + ')'
    return f"""with
fixture_case_binding as (select {project} as project_id),
fixture_cm_task as (select {task} as task_id,{project} as project_id,'done' as status),
fixture_cm_foundry_authorization_request as (select {r_id} as authorization_request_id,{task} as task_id,{project} as project_id,'isolated' as environment,'C1' as authority_level,'private_output' as target_kind,'target' as target_ref,'{approved}' as status,{author} as requesting_profile_id,{actor} as requesting_actor_id,{capability} as capability_id,{after} as expires_at),
fixture_cm_foundry_authorization_decision as (select {request} as authorization_request_id,'approved' as decision,{issuer} as decided_by_actor_id,{before} as decided_at,{after} as effective_until),
fixture_cm_foundry_agent_profile as (select {author} as profile_id,{actor} as actor_id,{org} as org_id,'agcol_004_forge' as role_code union all select {reviewer},{uid(11)},{org},'agcol_004_proof'),
fixture_cm_foundry_capability_grant as (select {grant} as grant_id,{author} as profile_id,{issuer} as granted_by_actor_id,{capability} as capability_id,{project} as project_id,'isolated' as environment,'C1' as authority_ceiling,jsonb_build_object('task_id',{task},'request_id',{request},'target_ref','target') as scope,{before} as granted_at,{after} as expires_at,{created} as revoked_at),
fixture_private_output as (select {task} as task_id,{request} as request_id,{grant} as grant_id,{author} as profile_id,2::bigint as epoch,'target' as target,'synthetic result' as body,{output_digest} as digest,{created} as created_at),
fixture_cm_foundry_work_lease as (select {task} as task_id,'completed' as state,{epoch2}::bigint as fencing_epoch,2 as attempt_count),
fixture_cm_foundry_work_lease_event as (select {task} as task_id,'claimed' as event_type,1::bigint as fencing_epoch,{before} as occurred_at union all select {task},'reclaimed',2::bigint,{created}),
fixture_forge_host_admission as (select {task} as task_id,{request} as request_id,'target' as target,101::bigint as run_id,{reviewers}::bigint as reviewer_run_id,{before} as created_at,{after} as expires_at,null::timestamptz as revoked_at,{ballot} as signed_ballot,'{{}}'::jsonb as qualification_envelope),
fixture_forge_recovery_input as (select {task} as task_id,101::bigint as author_run,2::bigint as epoch,{output_digest} as output_digest),
fixture_forge_review_receipt as (select {task} as task_id,101::bigint as author_run,{reviewers}::bigint as reviewer_run,{profile} as profile_id,{output_digest} as digest,'{verdict}' as verdict,{findings} as findings,{reviewed} as recorded_at),
""" + source.removeprefix('with ')

cases = {
    'accepted': 'NATIVE_RECEIPT_CHAIN_MATCHED',
    'wrong_request': 'WRONG_OR_UNKNOWN_REQUEST',
    'pending': 'AUTHORITY_OR_OUTPUT_NOT_VERIFIED',
    'corrupt_output': 'OUTPUT_NOT_VERIFIED',
    'unrecovered': 'RECOVERY_NOT_VERIFIED',
    'unsigned': 'ADMISSION_NOT_VERIFIED',
    'same_run': 'ADMISSION_NOT_VERIFIED',
    'same_reviewer': 'REVIEW_NOT_VERIFIED',
    'held': 'REVIEW_NOT_VERIFIED',
}
print('\nunion all\n'.join(f"select '{name}' as fixture, disposition, disposition='{expected}' as passed from ({fixture(name)}) as observed" for name, expected in cases.items()) + ';')
