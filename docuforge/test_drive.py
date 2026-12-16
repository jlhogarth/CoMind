"""Exercise the Drive API request contract without credentials or network writes."""
from io import BytesIO
import json
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

from drive import Drive, DriveError, NoRedirect, PublicationError


class DriveTests(unittest.TestCase):
    def setUp(self):
        self.drive = Drive("fixture-token")
        patcher = patch.object(self.drive._opener, "open")
        self.open = patcher.start()
        self.addCleanup(patcher.stop)

    def test_reserve_and_upload_use_preassigned_drive_id(self):
        self.open.side_effect = [
            BytesIO(b'{"ids":["fixture-drive-id"]}'),
            HTTPError("https://www.googleapis.com", 409, "conflict", {}, BytesIO()),
        ]
        [file_id] = self.drive.reserve(1)
        self.drive.create(file_id, "fixture.pdf", "application/pdf", "fixture-folder-id", b"test")
        lookup, upload = [call.args[0] for call in self.open.call_args_list]
        self.assertEqual(urlsplit(lookup.full_url).path, "/drive/v3/files/generateIds")
        self.assertEqual(parse_qs(urlsplit(lookup.full_url).query), {"count": ["1"], "space": ["drive"]})
        self.assertEqual(upload.get_method(), "POST")
        metadata = json.loads(upload.data.split(b"\r\n\r\n")[1].split(b"\r\n")[0])
        self.assertEqual(metadata["id"], file_id)
        self.assertEqual(metadata["parents"], ["fixture-folder-id"])
        self.assertIn(b"\r\n\r\ntest\r\n", upload.data)
        self.assertEqual(upload.get_header("Authorization"), "Bearer fixture-token")

    def test_media_reads_are_bounded_and_redirects_are_rejected(self):
        self.open.return_value = BytesIO(b"extra")
        with self.assertRaisesRegex(PublicationError, "size limit"):
            self.drive.read("fixture-drive-id", 4)
        read = self.open.call_args.args[0]
        self.assertEqual(parse_qs(urlsplit(read.full_url).query), {"alt": ["media"]})
        self.assertIsNone(NoRedirect().redirect_request(read, None, 302, "", {}, "https://accounts.google.com"))

    def test_exact_name_listing_paginates_and_escapes_name(self):
        self.open.side_effect = [BytesIO(b'{"files":[{"id":"id-1"}],"nextPageToken":"next"}'),
                                 BytesIO(b'{"files":[{"id":"id-2"}]}')]
        matches = self.drive.files_named("private-folder-id", "D'FG.docx")
        self.assertEqual([m["id"] for m in matches], ["id-1", "id-2"])
        first, second = [call.args[0] for call in self.open.call_args_list]
        self.assertIn("name = 'D\\'FG.docx'", parse_qs(urlsplit(first.full_url).query)["q"][0])
        self.assertEqual(parse_qs(urlsplit(second.full_url).query)["pageToken"], ["next"])

    def test_reconciliation_includes_trash_and_rejects_incomplete_later_page(self):
        self.open.side_effect = [BytesIO(b'{"files":[],"nextPageToken":"next"}'),
                                 BytesIO(b'{"incompleteSearch":true,"files":[]}')]
        with self.assertRaisesRegex(PublicationError, "incomplete"):
            self.drive.files_named("private-folder-id", "fixture.pdf")
        query = parse_qs(urlsplit(self.open.call_args.args[0].full_url).query)
        self.assertNotIn("trashed", query["q"][0])
        self.assertIn("incompleteSearch", query["fields"][0])

    def test_safe_reads_retry_retry_after_once(self):
        self.open.side_effect = [
            HTTPError("https://www.googleapis.com", 503, "unavailable",
                      {"Retry-After": "0.1"}, BytesIO()),
            BytesIO(b'{"id":"fixture-drive-id"}'),
        ]
        with patch("drive.time.sleep") as sleep:
            self.assertEqual(self.drive.metadata("fixture-drive-id")["id"], "fixture-drive-id")
        self.assertEqual(self.open.call_count, 2)
        sleep.assert_called_once_with(0.1)

    def test_preassigned_id_create_retries_same_id_after_transient_error(self):
        self.open.side_effect = [
            HTTPError("https://www.googleapis.com", 503, "unavailable", {}, BytesIO()),
            BytesIO(b'{"id":"fixture-drive-id"}'),
        ]
        with patch("drive.time.sleep") as sleep:
            self.assertTrue(self.drive.create("fixture-drive-id", "fixture.pdf", "application/pdf",
                                              "fixture-folder-id", b"test"))
        self.assertEqual(self.open.call_count, 2)
        sleep.assert_called_once()
        requests = [call.args[0] for call in self.open.call_args_list]
        self.assertEqual([request.get_method() for request in requests], ["POST", "POST"])
        metadata = [json.loads(request.data.split(b"\r\n\r\n")[1].split(b"\r\n")[0])
                    for request in requests]
        self.assertEqual([item["id"] for item in metadata],
                         ["fixture-drive-id", "fixture-drive-id"])

    def test_ambiguous_id_reservation_is_not_retried(self):
        self.open.side_effect = HTTPError("https://www.googleapis.com", 503,
                                          "unavailable", {}, BytesIO())
        with patch("drive.time.sleep") as sleep:
            with self.assertRaises(DriveError) as raised:
                self.drive.reserve(3)
        self.assertEqual(raised.exception.status, 503)
        self.assertEqual(self.open.call_count, 1)
        sleep.assert_not_called()

    def test_auth_failure_is_not_retried(self):
        self.open.side_effect = HTTPError("https://www.googleapis.com", 403,
                                          "forbidden", {}, BytesIO())
        with patch("drive.time.sleep") as sleep:
            with self.assertRaises(DriveError) as raised:
                self.drive.metadata("fixture-drive-id")
        self.assertEqual(raised.exception.status, 403)
        self.assertEqual(self.open.call_count, 1)
        sleep.assert_not_called()

    def test_retry_after_beyond_bound_fails_without_waiting(self):
        self.open.side_effect = HTTPError("https://www.googleapis.com", 429,
                                          "rate limited", {"Retry-After": "30"}, BytesIO())
        with patch("drive.time.sleep") as sleep:
            with self.assertRaises(DriveError) as raised:
                self.drive.metadata("fixture-drive-id")
        self.assertEqual(raised.exception.status, 429)
        self.assertEqual(self.open.call_count, 1)
        sleep.assert_not_called()
