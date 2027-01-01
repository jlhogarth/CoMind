"""Synthetic fixtures only."""
from datetime import date
from unittest import TestCase, mock
from urllib.error import HTTPError
import os
from pathlib import Path
import report as r

END = date(2026, 12, 11)


class ReportTests(TestCase):
    def test_project_scope_is_masked_in_both_workflow_steps(self):
        workflow = (Path(__file__).resolve().parents[2] /
                    '.github/workflows/weekly-compute.yml').read_text()
        self.assertEqual(workflow.count('PROJECT_IDS: ${{ secrets.COMIND_FINOPS_PROJECT_IDS }}'), 2)
        self.assertNotIn('vars.COMIND_FINOPS_PROJECT_IDS', workflow)

    def test_missing_or_malformed_project_scope_never_fetches_org_data(self):
        fetch = mock.Mock(side_effect=AssertionError('unscoped fetch'))
        for projects in ([], [''], ['proj_fixture', ''], ['*'], [' proj_fixture']):
            with self.subTest(projects=projects):
                self.assertIsNone(r.org_buckets(END, 'costs', projects, 'fixture',
                                                r.COST_GROUPS, fetch))
        fetch.assert_not_called()

    def test_dates(self):
        for offset in range(7):
            self.assertEqual(r.friday(END+r.DAY*offset), END)
        self.assertNotEqual(r.identity(END), r.identity(END-r.DAY*7))

    def test_target(self):
        good = f'postgres://postgres.{r.TEST}:fixture@aws-0-us-east-1.pooler.supabase.com:5432/postgres'
        self.assertEqual(r.connection(good)['PGSSLMODE'], 'verify-full')
        for bad in (good.replace(r.TEST, 'wrong'), good.replace('5432','6543'),
                    good.replace('.com:', '.com.invalid:')):
            with self.assertRaises(ValueError):
                r.connection(bad)

    def test_empty(self):
        text = r.render(END, [], None, None, None, 'fixture')
        self.assertIn('Costs unavailable', text)
        self.assertIn('Test input tokens | unknown | unknown | n/a', text)

    def test_partial(self):
        row = dict(period=1, provider_code='fixture', currency='USD', actual_cost='0.00000370',
                   provider_reported_cost=None, input_tokens=50, cached_input_tokens=45, retry_count=1)
        text = r.render(END, [row], None, None, [(0,0,0),(3,1,1)], 'fixture')
        for item in ('0.00000370', 'Provider fields fixture USD | unknown | unknown',
                     'new activity', 'Test input tokens | unknown | 50', 'Group retries'):
            self.assertIn(item, text)

    def test_openai_pagination_and_attribution(self):
        def fetch(url, args, token):
            self.assertEqual(args['project_ids'], ['proj_fixture'])
            start = args['start_time'] + (604800 if 'page' in args else 0)
            return dict(data=[dict(start_time=t, end_time=t+86400, results=[
                dict(project_id='proj_fixture', amount=dict(currency='usd',value='1.07'))])
                for t in range(start,start+604800,86400)], has_more='page' not in args, next_page='next')
        args = (END, 'costs', ['proj_fixture'], 'synthetic')
        self.assertEqual(r.total(r.org(*args, fetch)[1],'usd'), r.Decimal('7.49'))
        def unmapped(*a):
            data = fetch(*a)
            data['data'][0]['results'][0]['project_id'] = 'unmapped'
            return data
        self.assertIsNone(r.optional(r.org,*args,unmapped))
        self.assertIsNone(r.org(*args, lambda *a: dict(data=[], has_more=False)))

    def test_native_cost_detailed_fields_and_signed_adjustments(self):
        end = date(2027, 1, 8)
        def fetch(url, args, token):
            self.assertEqual(args['group_by'], list(r.COST_GROUPS))
            return dict(data=[dict(start_time=t, end_time=t+86400, results=[
                dict(project_id='proj_fixture', line_item='not-a-model-name',
                     model='native-model', model_family='provider-family',
                     token_type='input_cache_write_30m', api_source='unlabeled',
                     completion_window='2h', amount=dict(currency='usd', value='-0.05'),
                     list_amount=dict(currency='usd', value='0.09'),
                     quantity=2, quantity_unit='1000_tokens')])
                for t in range(args['start_time'],args['end_time'],86400)], has_more=False)
        charges=r.org(end,'costs',['proj_fixture'],'synthetic',fetch)
        self.assertEqual(r.total(charges[0],'usd'),r.Decimal('-0.35'))
        self.assertEqual(r.total(charges[1],'list_usd'),r.Decimal('0.63'))
        text=r.render(end,[],charges,None,None,'fixture')
        for item in ('provider-family','native-model','input_cache_write_30m',
                     'unlabeled','1000_tokens', '2h', '0.63','-0.35'):
            self.assertIn(item,text)
        self.assertNotIn('Direct API, USD',text)

    def test_native_partial_unknown_and_unit_separation(self):
        rows=[dict(usd=r.Decimal('1.0'), list_usd=None, line_item='input',
                   quantity=1,quantity_unit='tokens',native_grouping=True),
              dict(usd=r.Decimal('2.0'),list_usd=r.Decimal('3'),line_item='input',
                   quantity=2,quantity_unit='1000_tokens',native_grouping=True)]
        result, notes=r.native_cost_rows(date(2026,12,25),[rows,rows])
        rendered='\n'.join(result)
        self.assertIn('list-price cost, USD (before discounts/incentives) | unknown | unknown',rendered)
        self.assertIn('“tokens” | 1 | 1',rendered)
        self.assertIn('“1000_tokens” | 2 | 2',rendered)
        self.assertIn('(unattributed)',rendered)
        self.assertTrue(notes)

    def test_list_amount_rollout_boundary_and_zero_are_not_missing(self):
        base = dict(project_id='proj_fixture', amount=dict(currency='usd', value='0.04'))
        for missing in (base, dict(base, list_amount=None)):
            self.assertIsNone(r.cost_event(missing, r.COST_GROUPS)['list_usd'])
        row = r.cost_event(dict(base, list_amount=dict(currency='usd', value='0')), r.COST_GROUPS)
        self.assertEqual(row['list_usd'], r.Decimal('0'))
        # Week starting Dec 11 predates the documented field rollout even if
        # the provider happens to supply a value. A complete later week is zero.
        rows, notes = r.native_cost_rows(date(2026, 12, 25), [[row], [row]])
        self.assertIn('| OpenAI list-price cost, USD (before discounts/incentives) | unknown | 0 | n/a |', rows)
        self.assertTrue(notes)
        rows, _ = r.native_cost_rows(date(2027, 1, 1), [[row], [row]])
        self.assertIn('| OpenAI list-price cost, USD (before discounts/incentives) | 0 | 0 | 0 (flat) |', rows)

    def test_list_amount_invalid_currency_or_nonfinite_fails_closed(self):
        base = dict(project_id='proj_fixture', amount=dict(currency='usd', value='0.04'))
        for invalid in (dict(currency='eur', value='1'), dict(currency='usd', value='NaN')):
            with self.subTest(invalid=invalid):
                with self.assertRaises(ValueError):
                    r.cost_event(dict(base, list_amount=invalid), r.COST_GROUPS)

    def test_expanded_grouping_fallback_only_on_400(self):
        def fetch(url,args,token):
            if args['group_by']==list(r.COST_GROUPS):
                raise HTTPError(url,400,'fixture',None,None)
            self.assertEqual(args['group_by'],list(r.LEGACY_COST_GROUPS))
            return dict(data=[dict(start_time=t,end_time=t+86400,results=[
                dict(project_id='proj_fixture',line_item='foo',amount=dict(currency='usd',value=1))])
                for t in range(args['start_time'],args['end_time'],86400)],has_more=False)
        c=r.org(END,'costs',['proj_fixture'],'synthetic',fetch)
        self.assertEqual(r.total(c[1],'usd'),7)
        self.assertIn('Expanded native cost grouping rejected',r.render(END,[],c,None,None,'fixture'))
        calls=[]
        def denied(url,args,token):
            calls.append(args)
            raise HTTPError(url,403,'fixture',None,None)
        self.assertIsNone(r.optional(r.org,END,'costs',['proj_fixture'],'synthetic',denied))
        self.assertEqual(len(calls),1)

    def test_duplicate_groups_cursor_and_invalid_money(self):
        def fetch(url,args,token):
            t=args['start_time']
            row=dict(project_id='proj_fixture',amount=dict(currency='usd',value=1))
            return dict(data=[dict(start_time=t,end_time=t+86400,results=[row,row])],has_more=False)
        self.assertIsNone(r.optional(r.org,END,'costs',['proj_fixture'],'synthetic',fetch))
        for value in ('NaN','Infinity'):
            with self.assertRaises(ValueError):
                r.usd(dict(currency='usd',value=value))
        def repeat(url,args,token):
            return dict(data=[],has_more=True,next_page='same')
        self.assertIsNone(r.optional(r.org,END,'costs',['proj_fixture'],'synthetic',repeat))

    def test_probe_read_only_unavailable(self):
        with mock.patch('report.org_buckets',return_value=None), mock.patch('report.org',return_value=None):
            with self.assertRaises(RuntimeError):
                r.probe_native(END,['proj_fixture'],'synthetic')

    @mock.patch.dict(os.environ, GITHUB_REPOSITORY=r.REPO, GITHUB_REF='refs/heads/main',
                     GITHUB_RUN_ID='fixture', GH_TOKEN='fixture',
                     GITHUB_EVENT_NAME='push', PROJECT_IDS='proj_fixture', BILLING_KEY='fixture')
    @mock.patch('report.get',return_value={'created_at':str(END)})
    def test_existing_receipt_main_push_probes_without_mutation(self,*args):
        with mock.patch('report.saved',return_value='original receipt'), \
             mock.patch('report.probe_native') as probe, mock.patch('report.sql') as sql:
            r.main()
            probe.assert_called_once_with(END,['proj_fixture'],'fixture')
            sql.assert_not_called()

    def test_probe_emits_capability_flags_only(self):
        payload=[[dict(usd=r.Decimal('123.45'),list_usd=r.Decimal('234.56'),
                       model='private-label')],[]]
        with mock.patch('report.org_buckets',return_value=payload), \
             mock.patch('report.org',return_value=[[],[]]), mock.patch('builtins.print') as output:
            r.probe_native(END,['proj_fixture'],'synthetic')
            printed=str(output.call_args_list)
            self.assertIn('coverage verified',printed)
            self.assertNotIn('123.45',printed)
            self.assertNotIn('private-label',printed)
            self.assertNotIn('synthetic',printed)

    def test_ci_and_delta(self):
        def fetch(url, args, token):
            return dict(total_count=1, workflow_runs=[dict(id=1,created_at=args['created'],conclusion='failure')])
        self.assertEqual(r.ci(END,'synthetic',fetch), [(7,7,0)]*2)
        self.assertIn('-50.0%',r.comparison('test',10,5))

    @mock.patch.dict(os.environ, GITHUB_REPOSITORY=r.REPO, GITHUB_REF='refs/heads/main',
                     GITHUB_RUN_ID='1', GH_TOKEN='synthetic', BILLING_KEY='',
                     GITHUB_EVENT_NAME='schedule', PROJECT_IDS='')
    @mock.patch('report.get',return_value={'created_at':str(END)})
    @mock.patch('report.ci',return_value=None)
    def test_lost_ack(self,*args):
        saved = {}
        def db(statement,**params):
            if 'insert into' in statement:
                saved[params['key']] = r.base64.b64decode(params['report']).decode()
                raise TimeoutError()
            if 'select body' in statement:
                return saved.get(params['key'],'')
            return '[]'
        with mock.patch('report.sql',side_effect=db) as sql, mock.patch('report.probe_native') as probe:
            with self.assertRaises(TimeoutError):
                r.main()
            r.main()
            self.assertEqual(len(saved),1)
            self.assertEqual(sql.call_count,4)
            probe.assert_not_called()



class CostFilterTests(TestCase):
    def fixture(self, fault=None):
        calls = []
        def fetch(url, args, token):
            calls.append(dict(args))
            self.assertEqual(args['project_ids'], ['proj_fixture'])
            source = args.get('api_source')
            family = args.get('model_families')
            data = []
            for t in range(args['start_time'], args['end_time'], 86400):
                rows = [
                    dict(project_id='proj_fixture', api_source='agents_api',
                         model_family='fixture-family', line_item='a', amount={'currency':'usd','value':'1.50'}),
                    dict(project_id='proj_fixture', api_source='unlabeled',
                         model_family=None, line_item='b', amount={'currency':'usd','value':'-0.25'}),
                ]
                if args['group_by'] == ['project_id']:
                    rows = [dict(project_id='proj_fixture', amount={'currency':'usd','value':'1.25'})]
                if source:
                    rows = [row for row in rows if row['api_source'] == source]
                    if fault == 'mismatch' and source == 'agents_api':
                        rows[0]['amount']['value'] = '1.25'
                    if fault == 'wrong_label' and source == 'unlabeled':
                        rows[0]['api_source'] = 'agents_api'
                if family:
                    rows = [row for row in rows if row['model_family'] == family]
                data.append(dict(start_time=t, end_time=t+86400, results=rows))
            if fault == 'missing_day' and source:
                data.pop()
            return dict(data=data, has_more=False)
        return fetch, calls

    def test_full_reconciliation_and_null_family(self):
        fetch, calls = self.fixture()
        with mock.patch('builtins.print') as output:
            r.probe_cost_filters(END, ['proj_fixture'], 'synthetic', fetch)
        self.assertEqual(len(calls), 5)
        self.assertEqual([c.get('api_source') for c in calls[2:4]], ['agents_api', 'unlabeled'])
        self.assertEqual(calls[4]['model_families'], 'fixture-family')
        self.assertNotIn('fixture-family', str(output.call_args_list))

    def test_reject_wrong_amount_wrong_label_or_missing_coverage(self):
        for fault in ('mismatch', 'wrong_label', 'missing_day'):
            with self.subTest(fault=fault):
                fetch, calls = self.fixture(fault)
                with mock.patch('builtins.print') as output:
                    with self.assertRaises(RuntimeError):
                        r.probe_cost_filters(END, ['proj_fixture'], 'synthetic', fetch)
                    output.assert_not_called()

    @mock.patch.dict(os.environ, GITHUB_REPOSITORY=r.REPO, GITHUB_REF='refs/heads/main',
                     GITHUB_RUN_ID='fixture', GH_TOKEN='fixture', PROJECT_IDS='proj_fixture',
                     BILLING_KEY='fixture')
    @mock.patch('report.get', return_value={'created_at':str(END)})
    def test_filter_mode_never_mutates_journal(self, *_):
        with mock.patch('report.probe_cost_filters') as probe, mock.patch('report.sql') as sql:
            r.main(verify_cost_filters=True)
            probe.assert_called_once_with(END, ['proj_fixture'], 'fixture')
            sql.assert_not_called()
