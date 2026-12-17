"""Synthetic fixtures only."""
from datetime import date
from unittest import TestCase, mock
import os
import report as r

END = date(2026, 12, 11)


class ReportTests(TestCase):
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

    def test_ci_and_delta(self):
        def fetch(url, args, token):
            return dict(total_count=1, workflow_runs=[dict(id=1,created_at=args['created'],conclusion='failure')])
        self.assertEqual(r.ci(END,'synthetic',fetch), [(7,7,0)]*2)
        self.assertIn('-50.0%',r.comparison('test',10,5))

    @mock.patch.dict(os.environ, GITHUB_REPOSITORY=r.REPO, GITHUB_REF='refs/heads/main',
                     GITHUB_RUN_ID='1', GH_TOKEN='synthetic', BILLING_KEY='')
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
        with mock.patch('report.sql',side_effect=db) as sql:
            with self.assertRaises(TimeoutError):
                r.main()
            r.main()
            self.assertEqual(len(saved),1)
            self.assertEqual(sql.call_count,4)
