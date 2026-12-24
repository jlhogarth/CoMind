import http.client
import re
import tempfile
import threading
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlencode

import app


class ApprovalTest(unittest.TestCase):
    def setUp(self):
        resources = ExitStack()
        self.addCleanup(resources.close)
        temp_dir = resources.enter_context(tempfile.TemporaryDirectory())
        resources.enter_context(patch.object(app, 'AUDIT', Path(temp_dir) / 'audit.jsonl'))
        resources.enter_context(patch.object(app, 'W', app.Workflow(), create=True))
        self.server = app.ThreadingHTTPServer(('127.0.0.1', 0), app.Handler)
        self.addCleanup(self.server.server_close)
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def request(self, method, path, body=None, content_type='application/x-www-form-urlencoded'):
        conn = http.client.HTTPConnection(*self.server.server_address, timeout=5)
        try:
            conn.request(method, path, body=body, headers={'Content-Type': content_type})
            response = conn.getresponse()
            return response.status, response.read().decode()
        finally:
            conn.close()

    def form_value(self, name):
        status, page = self.request('GET', '/')
        self.assertEqual(status, 200)
        return re.search(rf'name="{name}" value="([^"]+)"', page)[1]

    def upload(self, title):
        csrf = self.form_value('csrf')
        body = (
            '--boundary\r\nContent-Disposition: form-data; name="csrf"\r\n\r\n'
            f'{csrf}\r\n--boundary\r\n'
            'Content-Disposition: form-data; name="file"; filename="conversation.json"\r\n'
            'Content-Type: application/json\r\n\r\n'
            f'{{"title":"{title}","messages":[{{"role":"user","content":"Example"}}]}}\r\n'
            '--boundary--\r\n'
        )
        status, _ = self.request('POST', '/upload', body, 'multipart/form-data; boundary=boundary')
        self.assertEqual(status, 303)

    def approve(self, approval):
        body = urlencode({'csrf': self.form_value('csrf'), 'approval': approval})
        return self.request('POST', '/approve', body)[0]

    def test_second_submission_cannot_advance_the_next_step(self):
        self.upload('First')
        approval = self.form_value('approval')
        self.assertEqual(self.approve(approval), 303)
        self.assertEqual(self.approve(approval), 409)
        self.assertIn('Completed: <strong>1/5</strong>', self.request('GET', '/')[1])

    def test_old_form_cannot_approve_another_upload(self):
        self.upload('First')
        approval = self.form_value('approval')
        self.upload('Replacement')
        self.assertEqual(self.approve(approval), 409)
        self.assertIn('Completed: <strong>0/5</strong>', self.request('GET', '/')[1])
        self.assertEqual(self.approve(self.form_value('approval')), 303)
        self.assertIn('Replacement', self.request('GET', '/')[1])


if __name__ == '__main__':
    unittest.main()
