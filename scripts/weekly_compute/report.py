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
from urllib.error import HTTPError

ROOT = Path(__file__).resolve().parent
DAY = timedelta(days=1)
REPO = 'jlhogarth/CoMind'
TEST = 'sbgfuanxiqepcoboxzcl'
ACTIONS = 'https://api.github.com/repos/' + REPO + '/actions/runs'
API = 'https://api.openai.com/v1/organization/'
FIELDS = ('request_count', 'input_tokens', 'cached_input_tokens', 'output_tokens')
# Native provider dimensions: never infer them from model names, prices or line items.
COST_GROUPS = ('project_id', 'line_item', 'model_family', 'api_source', 'completion_window')
COST_DIMENSIONS = ('line_item', 'model', 'model_family', 'token_type', 'api_source',
                   'completion_window')
LEGACY_COST_GROUPS = ('project_id', 'line_item')
LIST_AMOUNT_START = date(2026, 12, 17)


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


def usd(amount):
    if amount['currency'].lower() != 'usd':
        raise ValueError('Unexpected currency')
    value = Decimal(str(amount['value']))
    if not value.is_finite():
        raise ValueError('Invalid cost amount')
    return value


def cost_event(row, groups):
    event = {'usd': usd(row['amount']),
             'list_usd': None if row.get('list_amount') is None else usd(row['list_amount']),
             'native_grouping': groups == COST_GROUPS}
    for dim in COST_DIMENSIONS:
        value = row.get(dim)
        if value is not None and (not isinstance(value, str) or not value):
            raise ValueError('Invalid native dimension')
        event[dim] = value
    quantity, unit = row.get('quantity'), row.get('quantity_unit')
    if quantity is not None:
        quantity = Decimal(str(quantity))
        if not quantity.is_finite():
            raise ValueError('Invalid native quantity')
    if unit is not None and (not isinstance(unit, str) or not unit):
        raise ValueError('Invalid quantity unit')
    event.update(quantity=quantity, quantity_unit=unit)
    return event


def org(end, endpoint, projects, token, fetch=get):
    # On a rejected expanded grouping only, retain the established scoped total.
    # Other authorization, transport and malformed-response failures stay unknown.
    if endpoint == 'costs':
        try:
            return org_buckets(end, endpoint, projects, token, COST_GROUPS, fetch)
        except HTTPError as exc:
            if exc.code != 400:
                raise
        return org_buckets(end, endpoint, projects, token, LEGACY_COST_GROUPS, fetch)
    return org_buckets(end, endpoint, projects, token, ('project_id', 'model'), fetch)


def org_buckets(end, endpoint, projects, token, groups, fetch, *, filters=None):
    if not token or not projects or any(not re.fullmatch(r'proj_[\w-]+', p) for p in projects):
        return None
    stop = (end - date(1970, 1, 1)).days * 86400
    start = stop - 14 * 86400
    args = dict(start_time=start, end_time=stop, bucket_width='1d', limit=14,
                project_ids=projects, group_by=list(groups))
    if filters is not None:
        if endpoint != "costs" or set(filters) - {"api_source", "model_families"}:
            raise ValueError("Unexpected cost filters")
        args.update(filters)
    days, weeks, cursors = set(), [[], []], set()
    for _ in range(30):
        page = fetch(API+endpoint, args, token)
        for bucket in page['data']:
            ts = bucket['start_time']
            if not start <= ts < stop or ts % 86400 or bucket['end_time'] != ts + 86400 or ts in days:
                raise ValueError('Ambiguous coverage')
            days.add(ts)
            seen_groups = set()
            for row in bucket['results']:
                if row['project_id'] not in projects:
                    raise ValueError('Unattributed activity')
                if endpoint == 'costs':
                    signature = tuple(row.get(group) for group in groups)
                    if signature in seen_groups:
                        raise ValueError('Duplicate cost group')
                    seen_groups.add(signature)
                    event = cost_event(row, groups)
                    event.update(bucket_start=ts, project_id=row["project_id"])
                else:
                    event = dict(zip(FIELDS, [row['num_model_requests'], row['input_tokens'],
                                              row.get('input_cached_tokens'), row['output_tokens']]))
                weeks[int(ts >= stop - 7 * 86400)].append(event)
        if not page['has_more']:
            return weeks if len(days) == 14 else None
        cursor = page['next_page']
        if not isinstance(cursor, str) or not cursor or cursor in cursors:
            raise ValueError('Invalid or repeated cursor')
        cursors.add(cursor)
        args['page'] = cursor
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


def native_label(value):
    # Provider labels are data, not Markdown instructions. Preserve their meaning.
    if value is None:
        return '(unattributed)'
    return '“' + value.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace(
        '|', '&#124;').replace('\n', ' ').replace('\r', ' ').replace('`', '&#96;') + '”'


def attributed_costs(charges, dimension):
    groups = sorted({row.get(dimension) for week in charges for row in week},
                    key=lambda label: (label is not None, label or ''))
    return [(native_label(label), [total([row for row in week
                                         if row.get(dimension) == label], 'usd')
                                   for week in charges]) for label in groups]


def native_cost_rows(end, charges):
    rows, notes = [], []
    # Provider list amounts are explicitly unavailable before December 17.
    windows = (end - 14 * DAY, end - 7 * DAY)
    list_values = [total(week, 'list_usd') if start >= LIST_AMOUNT_START else None
                   for week, start in zip(charges, windows)]
    rows.append(comparison('OpenAI list-price cost, USD (before discounts/incentives)', *list_values))
    if any(value is None for value in list_values):
        notes.append('List-price comparison incomplete: the provider field begins Dec 17, 2026 UTC; '
                     'missing or partial coverage remains unknown.')
    if any(row.get('native_grouping') is False for week in charges for row in week):
        notes.append('Expanded native cost grouping rejected; scoped legacy totals retained. '
                     'Expanded dimensions are unavailable for this report.')
    for dimension in COST_DIMENSIONS:
        for label, values in attributed_costs(charges, dimension):
            rows.append(comparison('OpenAI ' + dimension.replace('_', ' ') + ' ' + label + ', USD',
                                   *values))
    # Quantities are meaningful only alongside the exact provider unit and line item.
    # No summation across units or attribution views.
    pairs = sorted({(row.get('line_item'), row.get('quantity_unit'))
                    for week in charges for row in week
                    if row.get('quantity_unit') is not None},
                   key=lambda pair: (pair[0] or '', pair[1]))
    for line, unit in pairs:
        values = [total([row for row in week if row.get('line_item') == line
                         and row.get('quantity_unit') == unit], 'quantity') for week in charges]
        rows.append(comparison('OpenAI reported quantity ' + native_label(line) + ' ' + native_label(unit),
                               *values))
    return rows, notes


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
        native_rows, native_notes = native_cost_rows(end, charges)
        rows.extend(native_rows)
        reviews.extend(native_notes)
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
        'Native cost dimensions are independent overlapping views of the same amounts; do not add them. '
        'Unattributed or unlabeled activity is not evidence of direct API usage. '
        'List price is not net cash, grant usage, invoice settlement or budget headroom. '
        'Quantities remain in provider units; no conversion or inferred token classification.',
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


def probe_native(end, projects, key, fetch=get):
    # Strict native grouping for a read-only acceptance probe; no fallback or journal mutation.
    costs = org_buckets(end, 'costs', projects, key, COST_GROUPS, fetch)
    usage = org(end, 'usage/completions', projects, key, fetch)
    if costs is None or usage is None:
        raise RuntimeError('Scoped billing coverage unavailable')
    # Only capability flags are logged. Never log amounts, labels, identifiers or HTTP bodies.
    populated = {dim for week in costs for row in week for dim in COST_DIMENSIONS
                 if row.get(dim) is not None}
    print('Scoped native Costs and completions Usage coverage verified.')
    print('Native cost labels observed: ' + ('yes' if populated else 'no (no populated labels)'))
    print('Native list-price values observed: ' +
          ('yes' if any(row.get('list_usd') is not None for week in costs for row in week)
           else 'no (no populated values)'))


def probe_cost_filters(end, projects, key, fetch=get):
    """Read-only, project/day reconciliation; never log monetary data."""
    def read(groups, **filters):
        result = org_buckets(end, 'costs', projects, key, groups, fetch,
                             filters=filters or None)
        if result is None:
            raise RuntimeError('Incomplete filter coverage')
        return [row for week in result for row in week]

    def totals(rows):
        result = {}
        for row in rows:
            k = (row['bucket_start'], row['project_id'])
            result[k] = result.get(k, Decimal(0)) + row['usd']
        return {k: v for k, v in result.items() if v != 0}

    def confirm(rows, expected, dimension, label):
        if any(row.get(dimension) != label for row in rows):
            raise RuntimeError('Unexpected native filter attribution')
        if totals(rows) != totals(expected):
            raise RuntimeError('Filtered cost mismatch')

    baseline = read(('project_id',))
    grouped = read(COST_GROUPS)
    if totals(baseline) != totals(grouped):
        raise RuntimeError('Grouped cost mismatch')
    sources = ('agents_api', 'unlabeled')
    if any(row.get('api_source') not in sources for row in grouped):
        raise RuntimeError('Unrecognized source attribution; retain unknown')
    for source in sources:
        confirm(read(COST_GROUPS, api_source=source),
                [row for row in grouped if row.get('api_source') == source],
                'api_source', source)
    families = sorted({row['model_family'] for row in grouped
                       if row.get('model_family') is not None})
    # One bounded, exact-name family probe; null families remain in total.
    if families:
        family = families[0]
        confirm(read(COST_GROUPS, model_families=family),
                [row for row in grouped if row.get('model_family') == family],
                'model_family', family)
    print('Native source filter reconciliation verified by day and project.')
    print('Native model family filter verified: ' +
          ('yes (one observed family)' if families else 'not exercised (none observed)'))


def main(verify_native=False, verify_cost_filters=False):
    if os.environ.get('GITHUB_REPOSITORY') != REPO or os.environ.get('GITHUB_REF') != 'refs/heads/main':
        raise ValueError('Unexpected actor context')
    run = os.environ['GITHUB_RUN_ID']
    gh = os.environ['GH_TOKEN']
    created = get(ACTIONS+'/'+run, {}, gh)['created_at']
    created_day = date.fromisoformat(created[:10])
    projects = os.environ.get('PROJECT_IDS', '').split(',')
    key = os.environ.get('BILLING_KEY')
    if verify_cost_filters:
        probe_cost_filters(created_day, projects, key)
        return
    if verify_native:
        # Use last complete UTC day, independently from the immutable weekly cutoff.
        probe_native(created_day, projects, key)
        return
    end = friday(created_day)
    if saved(end):
        # The existing path-filtered main push provides a live read-only check even
        # when the weekly receipt is already immutable. Schedule replays remain no-ops.
        if os.environ.get('GITHUB_EVENT_NAME') == 'push':
            probe_native(created_day, projects, key)
        return
    raw = sql((ROOT/'source.sql').read_text(), cutoff=str(end))
    receipts = json.loads(raw, parse_float=Decimal)
    costs, usage = [optional(org, end, path, projects, key) for path in ('costs','usage/completions')]
    report = render(end, receipts, costs, usage, optional(ci, end, gh),
                    f'https://github.com/{REPO}/actions/runs/{run}')
    publish(end, report)
    if os.environ.get('GITHUB_EVENT_NAME') == 'push':
        probe_native(created_day, projects, key)


if __name__ == '__main__':
    try:
        if sys.argv[1:] not in ([], ['--verify-native'], ['--verify-cost-filters']):
            raise ValueError('Unexpected argument')
        main(verify_native=sys.argv[1:] == ['--verify-native'],
             verify_cost_filters=sys.argv[1:] == ['--verify-cost-filters'])
    except Exception:
        sys.exit('Private report could not be verified. Inspect Test binding and journal before rerunning.')
    if not sys.argv[1:]:
        print('Private Test journal receipt verified.')


