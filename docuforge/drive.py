"""Google Drive binary publication using a previously authorized Test credential."""
from __future__ import annotations

from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import json
import re
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import uuid4

FILE_ID = re.compile(r"[A-Za-z0-9_-]{8,128}")
MAX_BYTES = 8 * 1024 * 1024
FOLDER_MIME = "application/vnd.google-apps.folder"
FIELDS = "id,name,mimeType,parents,trashed,shared,ownedByMe,size,capabilities(canAddChildren)"
RETRYABLE_STATUS = frozenset({408, 429, 500, 502, 503, 504})
MAX_ATTEMPTS = 3
MAX_RETRY_AFTER_SECONDS = 2.0
BASE_BACKOFF_SECONDS = 0.25


class PublicationError(Exception):
    """An actionable publication failure safe to show in the RunBook."""


class DriveError(PublicationError):
    def __init__(self, status):
        self.status = status
        super().__init__(f"Google Drive returned HTTP {status}")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Drive:
    def __init__(self, access_token):
        if not access_token or any(c.isspace() for c in access_token):
            raise PublicationError("An authorized Test Drive access token is required")
        self._opener = build_opener(NoRedirect())
        self._headers = {"Authorization": f"Bearer {access_token}"}

    @staticmethod
    def _retry_delay(headers, attempt):
        retry_after = headers.get("Retry-After") if headers else None
        if retry_after:
            try:
                delay = float(retry_after)
            except ValueError:
                try:
                    retry_at = parsedate_to_datetime(retry_after)
                    if retry_at.tzinfo is None:
                        retry_at = retry_at.replace(tzinfo=timezone.utc)
                    delay = (retry_at - datetime.now(timezone.utc)).total_seconds()
                except (TypeError, ValueError, OverflowError):
                    delay = None
            if delay is not None:
                if delay < 0:
                    return 0.0
                return delay if delay <= MAX_RETRY_AFTER_SECONDS else None
        return min(BASE_BACKOFF_SECONDS * (2 ** (attempt - 1)), MAX_RETRY_AFTER_SECONDS)

    def _request(self, path, *, query=None, body=None, content_type=None, maximum=MAX_BYTES,
                 retry_safe=False):
        url = "https://www.googleapis.com" + path
        if query:
            url += "?" + urlencode(query)
        headers = self._headers.copy()
        if content_type:
            headers["Content-Type"] = content_type
        request = Request(url, data=body, headers=headers)
        for attempt in range(1, MAX_ATTEMPTS + 1):
            try:
                with self._opener.open(request, timeout=20) as response:
                    payload = response.read(maximum + 1)
                break
            except HTTPError as error:
                status = error.code
                headers = error.headers
                error.close()
                if (not retry_safe or status not in RETRYABLE_STATUS
                        or attempt == MAX_ATTEMPTS):
                    raise DriveError(status) from None
                delay = self._retry_delay(headers, attempt)
                if delay is None:
                    raise DriveError(status) from None
                time.sleep(delay)
            except (OSError, URLError):
                if not retry_safe or attempt == MAX_ATTEMPTS:
                    raise PublicationError("Google Drive transport failed or timed out") from None
                time.sleep(min(BASE_BACKOFF_SECONDS * (2 ** (attempt - 1)),
                               MAX_RETRY_AFTER_SECONDS))
        if len(payload) > maximum:
            raise PublicationError("Google Drive response exceeded the request size limit")
        return payload

    def metadata(self, file_id):
        if not FILE_ID.fullmatch(file_id):
            raise PublicationError("Invalid Google Drive file ID")
        try:
            return json.loads(self._request(f"/drive/v3/files/{file_id}", query={"fields": FIELDS},
                                            retry_safe=True))
        except DriveError as error:
            if error.status != 404:
                raise
            return None

    def reserve(self, count):
        payload = self._request("/drive/v3/files/generateIds", query={"count": count, "space": "drive"})
        ids = json.loads(payload).get("ids", [])
        if (len(ids) != count or len(set(ids)) != count
                or not all(isinstance(i, str) and FILE_ID.fullmatch(i) for i in ids)):
            raise PublicationError("Google Drive did not return the required unique file IDs")
        return ids

    def create(self, file_id, name, mime, folder, payload):
        boundary = f"docuforge_{uuid4().hex}"
        metadata = json.dumps({"id": file_id, "name": name, "mimeType": mime, "parents": [folder]})
        prefix = (f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"
                  f"{metadata}\r\n--{boundary}\r\nContent-Type: {mime}\r\n\r\n")
        body = prefix.encode() + payload + f"\r\n--{boundary}--\r\n".encode()
        try:
            self._request("/upload/drive/v3/files", query={"uploadType": "multipart", "fields": "id",
                                 "ignoreDefaultVisibility": "true"},
                          body=body, content_type=f"multipart/related; boundary={boundary}",
                          retry_safe=True)
        except DriveError as error:
            if error.status != 409:
                raise
            return False
        return True

    def read(self, file_id, size):
        if not FILE_ID.fullmatch(file_id):
            raise PublicationError("Invalid Google Drive file ID")
        return self._request(f"/drive/v3/files/{file_id}", query={"alt": "media"}, maximum=size,
                             retry_safe=True)

    def files_named(self, folder, name):
        """Include trashed children so a prior effect cannot authorize a new ID."""
        if not FILE_ID.fullmatch(folder) or not name or len(name) > 255:
            raise PublicationError("Invalid Drive folder or artifact name")
        quoted = lambda value: value.replace("\\", "\\\\").replace("'", "\\'")
        query = {"q": f"'{quoted(folder)}' in parents and name = '{quoted(name)}'",
                 "fields": "nextPageToken,incompleteSearch,files(id,name,parents,trashed)",
                 "pageSize": 100}
        found = []
        for _ in range(10):
            page = json.loads(self._request("/drive/v3/files", query=query, retry_safe=True))
            if page.get("incompleteSearch", False) is not False:
                raise PublicationError("Google Drive returned an incomplete search")
            files = page.get("files")
            if not isinstance(files, list):
                raise PublicationError("Invalid Google Drive listing response")
            found.extend(files)
            token = page.get("nextPageToken")
            if not token:
                return found
            query["pageToken"] = token
        raise PublicationError("Google Drive listing exceeded the bounded page limit")
