"""Private Test-only report. No customer data, HTTP bodies or exception details on stdout."""
import base64
import json
import os
import re
import subprocess
import sys
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlencode, urlsplit, unquote
from urllib.request import Request, build_opener, HTTPRedirectHandler

ROOT = Path(__file__).resolve().parent
DAY = timedelta(days=1)
REPO = 'jlhogarth/CoMind'
TEST = 'sbgfuanxiqepcoboxzcl'
ACTIONS = 'https://api.github.com/repos/' + REPO + '/actions/runs'
API = 'https://api.openai.com/v1/organization/'
FIELDS = ('request_count', 'input_tokens', 'cached_input_tokens', 'output_tokens')


def friday(today):
    return today - DAY * ((today.weekday() - 4) % 7)


def identity(end):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f'https://github.com/{REPO}/issues/654#{end}'))


def connection(uri):
    u = urlsplit(uri)
    user = unquote(u.username or '')
    pooled = (re.fullmatch(r'aws-\d+-us-east-1\.pooler\.supabase\.com', u.hostname or '')
              and user.endswith('.' + TEST))
    if not (pooled or u.hostname == f'db.{TEST}.supabase.co') or u.scheme not in (
            'postgres', 'postgresql') or u.path != '/postgres' or (u.port or 5432) != 5432:
        raise ValueError('Wrong target')
    if not user or not u.password:
        raise ValueError('Missing binding')
    return dict(PGHOST=u.hostname, PGPORT='5432', PGDATABASE='postgres', PGUSER=user,
                PGPASSWORD=unquote(u.password), PGSSLMODE='verify-full', PGCONNECT_TIMEOUT='12',
                PGOPTIONS='-c timezone=UTC -c statement_timeout=20000 -c lock_timeout=5000')


def sql(statement, **params):
    env = connection(os.environ['TEST_DB'])
    env.update(PATH=os.environ['PATH'], PGSSLROOTCERT=os.environ['RUNNER_TEMP']+'/report-ca.crt',
               PGCLIENTENCODING='UTF8')
    # Only send report bytes over stdin, never command arguments.
    if any(not re.fullmatch('[a-zA-Z0-9+/=-]+', v) for v in params.values()):
        raise ValueError('Invalid binding')
    bindings = ''.join(f'\\set {key} {value}\n' for key, value in params.items())
    return subprocess.run(['psql', '-XqAtw', '-v', 'ON_ERROR_STOP=1'], env=env,
                          input=bindings + statement, capture_output=True, text=True,
                          check=True, timeout=45).stdout.strip()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def get(url, args, token):
    req = Request(url+'?'+urlencode(args, doseq=True), headers={'Authorization': 'Bearer '+token})
    with build_opener(NoRedirect).open(req, timeout=10) as response:
        return json.loads(response.read(5000000), parse_float=Decimal)


def org(end, endpoint, projects, token, fetch=get):
    if not token or not projects or any(not re.fullmatch(r'proj_[\w-]+', p) for p in projects):
        return None
    stop = (end - date(1970, 1, 1)).days * 86400
    start = stop - 14 * 86400
    args = dict(start_time=start, end_time=stop, bucket_width='1d', limit=14,
                project_ids=projects, group_by=['project_id', 'line_item' if endpoint == 'costs' else 'model'])
    days, weeks = set(), [[], []]
    for _ in range(30):
        page = fetch(API+endpoint, args, token)
        for bucket in page['data']:
            ts = bucket['start_time']
            if not start <= ts < stop or ts % 86400 or bucket['end_time'] != ts + 86400 or ts in days:
                raise ValueError('Ambiguous coverage')
            days.add(ts)
            for row in bucket['results']:
                if row['project_id'] not in projects:
                    raise ValueError('Unattributed activity')
                if endpoint == 'costs':
                    if row['amount']['currency'].lower() != 'usd':
                        raise ValueError('Unexpected currency')
                    event = {'usd': Decimal(str(row['amount']['value']))}
                else:
                    event = dict(zip(FIELDS, [row['num_model_requests'], row['input_tokens'],
                                              row.get('input_cached_tokens'), row['output_tokens']]))
                weeks[int(ts >= stop - 7 * 86400)].append(event)
        if not page['has_more']:
            return weeks if len(days) == 14 else None
        args['page'] = page['next_page']
    return None


def ci(end, token, fetch=get):
    # Query one day at a time to stay below the filtered Actions search limit.
    weeks = [[], []]
    for i in range(14):
        day = end - DAY * (14 - i)
        runs = {}
        for page in range(1, 11):
            data = fetch(ACTIONS, dict(created=day.isoformat(), per_page=100, page=page), token)
            for run in data['workflow_runs']:
                if run['created_at'][:10] != day.isoformat():
                    raise ValueError('Date mismatch')
                runs[run['id']] = run['conclusion']
            if len(runs) == data['total_count']:
                break
        else:
            return None
        weeks[i // 7].extend(runs.values())
    return [(len(rows), rows.count('failure'), rows.count('cancelled')) for rows in weeks]


def optional(fn, *args):
    try:
        return fn(*args)
    except Exception:
        return None


def total(rows, field):
    if rows and all(row.get(field) is not None for row in rows):
        return sum(Decimal(str(row[field])) for row in rows)


def fmt(n):
    if n is None:
        return 'unknown'
    return format(Decimal(n), ',f')


def comparison(label, a, b):
    delta = 'n/a'
    if None not in (a, b):
        pct = f'{(b-a)*100/abs(a):+.1f}%' if a else ('new activity' if b else 'flat')
        delta = f'{fmt(b-a)} ({pct})'
    return f'| {label} | {fmt(a)} | {fmt(b)} | {delta} |'


def render(end, receipts, charges, usage, actions, run_url):
    weeks = [[r for r in receipts if r['period'] == i] for i in (0, 1)]
    rows, reviews, tips = [], [], []

    def metric(name, values):
        a, b = values
        rows.append(comparison(name, a, b))
        if None not in values and ((a and abs(b-a) >= abs(a)*Decimal('0.3')) or (not a and b)):
            reviews.append(f'{name} changed from {fmt(a)} to {fmt(b)}. Check volume and mix.')

    if charges is not None:
        metric('OpenAI Costs, USD', [total(w, 'usd') for w in charges])
    else:
        reviews.append('OpenAI Costs unavailable. Review project mapping and billing access before budget decisions.')
    if usage is not None:
        for key in FIELDS:
            metric('OpenAI completions '+key.replace('_',' '), [total(w, key) for w in usage])
    else:
        reviews.append('OpenAI Usage incomplete or unavailable. Verify against the usage dashboard.')
    if actions is not None:
        for j, label in enumerate(('Actions runs','Failed runs','Cancelled runs')):
            metric(label, [w[j] for w in actions])
        if actions[1][1] or actions[1][2]:
            tips.append('Inspect failed and cancelled workflows before rerunning. Limit redundant builds with path filters.')
    else:
        reviews.append('Actions data incomplete. Check repository access or query limits.')
    rows.append(comparison('Test receipts observed', *map(len, weeks)))
    for key in (*FIELDS, 'retry_count'):
        metric('Test '+key.replace('_',' '), [total(w, key) for w in weeks])
    for provider, currency in sorted(set((r['provider_code'], r['currency']) for r in receipts)):
        groups = [[r for r in w if (r['provider_code'], r['currency']) == (provider,currency)] for w in weeks]
        label = re.sub('[^a-zA-Z0-9 _-]', '', f'{provider} {currency}')
        metric('Internal '+label, [total(w, 'actual_cost') for w in groups])
        rows.append(comparison('Provider fields '+label, *[total(w, 'provider_reported_cost') for w in groups]))
    if any(not w for w in weeks):
        reviews.append('Missing Test receipts in at least one week. Confirm ingestion before interpreting a drop.')
    if any(r['provider_reported_cost'] is None for r in receipts):
        reviews.append('Reconcile unconfirmed internal amounts before treating them as billed.')
    if total(weeks[1], 'retry_count'):
        tips.append('Group retries by cause and cap repeated failures before dispatch.')
    if total(weeks[1], 'input_tokens'):
        tips.append('Check repeated prompt prefixes and test a smaller model against the same acceptance suite.')
    if not tips:
        tips.append('Measure cost per accepted result before expanding paid work.')
    return '\n'.join([
        f'# CoMind compute | {end-7*DAY} through {end-DAY} UTC',
        f'Prior week {end-14*DAY} through {end-8*DAY}. Extracted {datetime.now(timezone.utc).isoformat()}.',
        '## Review', *['- '+x for x in (reviews or ['No review trigger identified.'])],
        '', '| Metric | Prior | Latest | Change |', '|---|---:|---:|---:|', *rows,
        '', '## Cost controls', *['- '+x for x in tips],
        '', '## Scope and evidence',
        'Review heuristic: new activity or at least 30% movement. Small bases can exaggerate shifts.',
        'OpenAI Costs and completions Usage cover configured projects only. Empty financial samples are unknown.',
        'Test measures CINT and COMIND paid execution receipts in comind.cm_api_cost_register_v. '
        'Internal costs are estimates until reconciled. Never add them to provider billing. Cached tokens are a subset.',
        'Actions counts workflow runs by creation date, not attempts or billed minutes. '
        'Hosting, included Work, paid credits and cost per acceptance are unverified.',
        f'[Workflow]({run_url}) | [CI](https://github.com/{REPO}/actions) | '
        '[OpenAI usage](https://platform.openai.com/usage) | [FinOps](https://github.com/jlhogarth/CoMind/issues/550)'
    ])


def saved(end):
    return sql("""select body from comind.cm_journal_entry where journal_id=:'key'::uuid
        and tags @> array['finops-weekly', :'cutoff'];""", key=identity(end), cutoff=str(end))


def publish(end, body):
    sql((ROOT/'save.sql').read_text(), key=identity(end), cutoff=str(end),
        report=base64.b64encode(body.encode()).decode())
    if saved(end) != body:
        raise RuntimeError('Readback mismatch')


def main():
    if os.environ.get('GITHUB_REPOSITORY') != REPO or os.environ.get('GITHUB_REF') != 'refs/heads/main':
        raise ValueError('Unexpected actor context')
    run = os.environ['GITHUB_RUN_ID']
    gh = os.environ['GH_TOKEN']
    created = get(ACTIONS+'/'+run, {}, gh)['created_at']
    end = friday(date.fromisoformat(created[:10]))
    if saved(end):
        return
    raw = sql((ROOT/'source.sql').read_text(), cutoff=str(end))
    receipts = json.loads(raw, parse_float=Decimal)
    projects = os.environ.get('PROJECT_IDS','').split(',')
    key = os.environ.get('BILLING_KEY')
    costs, usage = [optional(org, end, path, projects, key) for path in ('costs','usage/completions')]
    report = render(end, receipts, costs, usage, optional(ci, end, gh),
                    f'https://github.com/{REPO}/actions/runs/{run}')
    publish(end, report)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.exit('Private report could not be verified. Inspect Test binding and journal before rerunning.')
    print('Private Test journal receipt verified.')
