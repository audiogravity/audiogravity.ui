"""
Integration test for serve_https.py — the standalone prod frontend server.

Regression guard for the prod "Connecting..." bug: the packaged proxy used to
relay Server-Sent Events with shutil.copyfileobj(), which reads in 64 KB blocks
and therefore withheld the tiny, infrequent SSE events until that buffer filled
(or the stream closed). The browser's EventSource never received the initial
`connected` event, so the UI stayed stuck on "Connecting...". serve_https.py
fixes this by detecting text/event-stream and streaming it line-by-line with an
explicit flush.

The test is discriminating by construction: the fake backend emits one tiny
event immediately and then stays silent for 3 s. A buffering proxy delivers
nothing before the stream closes (t=3 s); the streaming proxy delivers the
event at once. The client reads with a 2 s deadline, so a regression to a
buffering relay makes the test time out and fail.

Run:  python3 -m pytest frontend/scripts/test_serve_https.py
"""
import base64
import http.client
import http.server
import importlib.util
import json
import logging
import os
import re
import shutil
import socket
import ssl
import subprocess
import threading
import time
from pathlib import Path

import pytest

# serve_https.py is a standalone script (no package), so load it by path.
_SERVE_PATH = Path(__file__).with_name("serve_https.py")
_spec = importlib.util.spec_from_file_location("serve_https", _SERVE_PATH)
serve_https = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(serve_https)

# Keep the module's INFO logging out of the test output.
logging.getLogger("serve_https").setLevel(logging.WARNING)

_SSE_EVENT = b'event: connected\ndata: {"connection_id": "test-1"}\n\n'
_BACKEND_IDLE_SECONDS = 3.0
_CLIENT_DEADLINE_SECONDS = 2.0


def _free_port():
    """Return an ephemeral free TCP port on localhost."""
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class _FakeSSEBackend(http.server.BaseHTTPRequestHandler):
    """Minimal backend: streams one SSE event, then idles to expose buffering."""

    def log_message(self, *args):  # silence
        pass

    def do_GET(self):
        if self.path.startswith("/sse/ends"):
            # A stream the core ends after one event, as it does when its
            # heartbeat loop stops or when the core restarts.
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.end_headers()
            self.wfile.write(_SSE_EVENT)
            self.wfile.flush()
        elif self.path.startswith("/sse"):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.end_headers()
            self.wfile.write(_SSE_EVENT)
            self.wfile.flush()
            # Hold the connection open without sending more: a streaming proxy
            # must already have forwarded the event above.
            try:
                time.sleep(_BACKEND_IDLE_SECONDS)
            except (BrokenPipeError, ConnectionResetError):
                pass
        else:
            self._send_json(b"{}")

    def _answer_with_what_came(self):
        """Send back the method, path, body and session received by the backend."""
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self._send_json(json.dumps({
            "method": self.command,
            "path": self.path,
            "body": body.decode(),
            "authorization": self.headers.get("Authorization"),
        }).encode())

    do_POST = do_PUT = do_DELETE = do_PATCH = _answer_with_what_came

    def _send_json(self, body):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


@pytest.fixture
def proxy_port():
    """Start a fake SSE backend + serve_https.py proxy, yield the proxy port."""
    backend_port = _free_port()
    p_port = _free_port()

    backend = http.server.ThreadingHTTPServer(("127.0.0.1", backend_port), _FakeSSEBackend)
    threading.Thread(target=backend.serve_forever, daemon=True).start()

    serve_https.AudiogravityHandler.core_url = f"http://127.0.0.1:{backend_port}"
    proxy = http.server.ThreadingHTTPServer(("127.0.0.1", p_port), serve_https.AudiogravityHandler)
    threading.Thread(target=proxy.serve_forever, daemon=True).start()

    time.sleep(0.2)  # let both servers bind
    try:
        yield p_port
    finally:
        proxy.shutdown()
        backend.shutdown()


def test_sse_is_streamed_immediately(proxy_port):
    """The first SSE event reaches the client well before the stream closes."""
    conn = http.client.HTTPConnection("127.0.0.1", proxy_port, timeout=5)
    try:
        conn.request("GET", "/api/sse/dashboard")
        # Pin a tight read deadline on the socket *before* getresponse(): for an
        # HTTP/1.0 response http.client hands the socket to the response and sets
        # conn.sock = None, but resp.fp keeps reading from this same socket. A
        # buffering relay would block on readline until the backend closes at
        # t=3s, blowing past this 2s timeout.
        sock = conn.sock
        sock.settimeout(_CLIENT_DEADLINE_SECONDS)
        resp = conn.getresponse()

        assert resp.status == 200
        assert "text/event-stream" in resp.getheader("Content-Type", "")
        # The SSE branch must disable proxy buffering for the stream.
        assert resp.getheader("X-Accel-Buffering") == "no"

        start = time.monotonic()
        body = b""
        try:
            while b"event: connected" not in body:
                line = resp.fp.readline()
                if not line:
                    break
                body += line
        except socket.timeout:
            pytest.fail("SSE event not streamed within deadline — proxy is buffering")
        elapsed = time.monotonic() - start

        assert b"event: connected" in body, f"event missing; received: {body!r}"
        assert elapsed < _CLIENT_DEADLINE_SECONDS
    finally:
        conn.close()


def test_the_end_of_a_relayed_stream_reaches_the_client(proxy_port):
    """A stream the core ends must end for the browser too.

    The relayed response carries no length and no chunking: only closing the
    connection tells the client the stream is over. Announced keep-alive, it was
    left open and silent once the core had closed its side — the browser's
    EventSource saw neither an end nor an error, never reconnected, and the
    mini-player kept the track it last received (measured through the proxy on
    a box: a ping, then nothing for over a minute).
    """
    conn = http.client.HTTPConnection("127.0.0.1", proxy_port, timeout=5)
    try:
        conn.request("GET", "/api/sse/ends")
        sock = conn.sock
        sock.settimeout(_CLIENT_DEADLINE_SECONDS)
        resp = conn.getresponse()

        assert resp.status == 200

        body = b""
        try:
            while True:
                line = resp.fp.readline()
                if not line:
                    break
                body += line
        except socket.timeout:
            pytest.fail("the core ended the stream, the proxy kept the client's connection open")

        assert b"event: connected" in body, f"event missing; received: {body!r}"
        # What tells the client so: the body ends where the connection does.
        assert resp.getheader("Connection", "").lower() == "close"
    finally:
        conn.close()


def test_non_sse_response_is_proxied(proxy_port):
    """A regular JSON route is proxied normally (no SSE handling)."""
    conn = http.client.HTTPConnection("127.0.0.1", proxy_port, timeout=5)
    try:
        conn.request("GET", "/api/anything")
        resp = conn.getresponse()
        assert resp.status == 200
        assert resp.read() == b"{}"
    finally:
        conn.close()


# The methods of a request that changes something, as the core's routes declare them.
_CHANGING_METHODS = ("POST", "PUT", "DELETE", "PATCH")


@pytest.mark.parametrize("method", _CHANGING_METHODS)
def test_a_changing_request_reaches_the_backend_whole(proxy_port, method):
    """Method, path, body and session arrive as the app sent them.

    A method without a handler is answered 501 by http.server itself, and on a box
    only: in development Vite passes every one on.
    """
    conn = http.client.HTTPConnection("127.0.0.1", proxy_port, timeout=5)
    try:
        conn.request(method, "/api/auth/users/ada?x=1", body=b'{"enabled": true}',
                     headers={"Authorization": "Bearer test-session"})
        resp = conn.getresponse()
        assert resp.status == 200
        assert json.loads(resp.read()) == {
            "method": method,
            "path": "/auth/users/ada?x=1",
            "body": '{"enabled": true}',
            "authorization": "Bearer test-session",
        }
    finally:
        conn.close()


@pytest.mark.parametrize("method", _CHANGING_METHODS)
def test_a_changing_request_elsewhere_gets_an_answer(proxy_port, method):
    """Only files outside /api/: refused in so many words, never a dropped line."""
    conn = http.client.HTTPConnection("127.0.0.1", proxy_port, timeout=5)
    try:
        conn.request(method, "/index.html", body=b"x")
        assert conn.getresponse().status == 501
    finally:
        conn.close()


def test_the_app_uses_no_method_this_server_would_refuse():
    """Every method written in the interface's code has a handler here.

    The one check that sees a new kind of request coming: nothing in development
    does, since this server only runs on a box.
    """
    sources = [path for path in (_SERVE_PATH.parent.parent / "js").rglob("*.js")
               if not path.name.endswith((".test.js", ".stories.js"))]
    used = {method for path in sources
            for method in re.findall(r"""\bmethod:\s*['"`]([A-Z]+)['"`]""",
                                     path.read_text(encoding="utf-8"))}
    # Were requests written some other way one day, this would go silently blind.
    assert {"GET", *_CHANGING_METHODS} <= used
    assert not [method for method in sorted(used)
                if not hasattr(serve_https.AudiogravityHandler, f"do_{method}")]


def _handle_ws_conn(conn):
    """Fake WebSocket backend: answer the upgrade with 101, then echo bytes."""
    try:
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = conn.recv(4096)
            if not chunk:
                return
            buf += chunk
        conn.sendall(
            b"HTTP/1.1 101 Switching Protocols\r\n"
            b"Upgrade: websocket\r\n"
            b"Connection: Upgrade\r\n"
            b"Sec-WebSocket-Accept: test-accept\r\n\r\n"
        )
        while True:
            data = conn.recv(4096)
            if not data:
                break
            conn.sendall(data)  # echo
    except OSError:
        pass
    finally:
        try:
            conn.close()
        except OSError:
            pass


def _ws_accept_loop(server_sock):
    while True:
        try:
            conn, _ = server_sock.accept()
        except OSError:
            return
        threading.Thread(target=_handle_ws_conn, args=(conn,), daemon=True).start()


@pytest.fixture
def ws_proxy_port():
    """Start a raw fake WebSocket backend + serve_https.py proxy, yield proxy port."""
    backend = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    backend.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    backend.bind(("127.0.0.1", 0))
    backend.listen(8)
    backend_port = backend.getsockname()[1]
    threading.Thread(target=_ws_accept_loop, args=(backend,), daemon=True).start()

    p_port = _free_port()
    serve_https.AudiogravityHandler.core_url = f"http://127.0.0.1:{backend_port}"
    proxy = http.server.ThreadingHTTPServer(("127.0.0.1", p_port), serve_https.AudiogravityHandler)
    threading.Thread(target=proxy.serve_forever, daemon=True).start()

    time.sleep(0.2)
    try:
        yield p_port
    finally:
        proxy.shutdown()
        backend.close()


def test_websocket_is_tunneled(ws_proxy_port):
    """A WebSocket upgrade is proxied (101 handshake) and bytes flow both ways.

    Regression guard for the prod terminal (/sysinfo/terminal/ws): the python
    standalone server must tunnel WebSockets, which http.server can't do natively.
    """
    key = base64.b64encode(os.urandom(16)).decode()
    s = socket.create_connection(("127.0.0.1", ws_proxy_port), timeout=5)
    try:
        s.sendall((
            "GET /sysinfo/terminal/ws?token=x HTTP/1.1\r\n"
            f"Host: 127.0.0.1:{ws_proxy_port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n"
            "\r\n"
        ).encode())
        s.settimeout(3)

        resp = b""
        while b"\r\n\r\n" not in resp:
            chunk = s.recv(1024)
            assert chunk, "proxy closed before completing the WS handshake"
            resp += chunk
        status = resp.split(b"\r\n", 1)[0]
        assert b"101" in status, f"expected 101 Switching Protocols, got {status!r}"

        # Bidirectional tunnel: our bytes reach the backend and echo back.
        s.sendall(b"ping-through-tunnel")
        echoed = s.recv(1024)
        assert echoed == b"ping-through-tunnel"
    finally:
        s.close()


# ── _extract_preload_links unit tests ─────────────────────────────────────────

def _write_html(tmp_path, content):
    """Write content to a temporary index.html and return the path."""
    p = tmp_path / "index.html"
    p.write_text(content, encoding="utf-8")
    return str(p)


class TestUserManual:
    """The user manual ships with the ui and the box serves it (docs/manual/*.md)."""

    def test_a_chapter_is_named_markdown_whatever_the_python(self):
        """Declared by the server itself, not left to the Python's own table."""
        assert serve_https.mimetypes.guess_type("docs/manual/04-listening.md")[0] == "text/markdown"

    def test_a_chapter_is_sent_compressed(self):
        assert "text/markdown" in serve_https._GZIP_TYPES


class TestExtractPreloadLinks:
    """Unit tests for _extract_preload_links().

    Covers nominal cases (hashed assets extracted correctly) and edge cases
    (non-hashed assets excluded, attribute order independent, missing file).
    """

    def test_extracts_module_script(self, tmp_path):
        """Hashed <script type="module" src="…"> yields rel=preload as=script."""
        html = '<script type="module" crossorigin src="/assets/main-ABC12345.js"></script>'
        links = serve_https._extract_preload_links(_write_html(tmp_path, html))
        assert len(links) == 1
        assert '</assets/main-ABC12345.js>; rel=preload; as=script' in links[0]
        assert 'crossorigin=anonymous' in links[0]

    def test_src_before_type_attribute_order(self, tmp_path):
        """Attribute order src= before type= must still match (order-independent)."""
        html = '<script src="/assets/main-ABC12345.js" type="module" crossorigin></script>'
        links = serve_https._extract_preload_links(_write_html(tmp_path, html))
        assert len(links) == 1
        assert '/assets/main-ABC12345.js' in links[0]

    def test_extracts_modulepreload_link(self, tmp_path):
        """Hashed <link rel="modulepreload" href="…"> yields rel=modulepreload."""
        html = '<link rel="modulepreload" crossorigin href="/assets/lit-XY789012.js">'
        links = serve_https._extract_preload_links(_write_html(tmp_path, html))
        assert len(links) == 1
        assert 'rel=modulepreload' in links[0]
        assert '/assets/lit-XY789012.js' in links[0]

    def test_extracts_stylesheet_link(self, tmp_path):
        """Hashed <link rel="stylesheet" href="…"> yields rel=preload as=style."""
        html = '<link rel="stylesheet" href="/assets/main-ABCD1234.css">'
        links = serve_https._extract_preload_links(_write_html(tmp_path, html))
        assert len(links) == 1
        assert 'rel=preload; as=style' in links[0]

    def test_excludes_non_hashed_script(self, tmp_path):
        """<script src="/sw.js"> (no hash) must NOT produce a preload hint."""
        html = '<script type="module" src="/sw.js"></script>'
        links = serve_https._extract_preload_links(_write_html(tmp_path, html))
        assert links == []

    def test_excludes_non_hashed_link(self, tmp_path):
        """<link rel="stylesheet" href="/css/main.css"> (no hash) excluded."""
        html = '<link rel="stylesheet" href="/css/main.css">'
        links = serve_https._extract_preload_links(_write_html(tmp_path, html))
        assert links == []

    def test_excludes_non_module_script(self, tmp_path):
        """<script src="…"> without type=module must NOT be preloaded."""
        html = '<script src="/assets/legacy-ABCD1234.js"></script>'
        links = serve_https._extract_preload_links(_write_html(tmp_path, html))
        assert links == []

    def test_multiple_assets_all_extracted(self, tmp_path):
        """All hashed assets in a realistic HTML snippet are extracted."""
        html = (
            '<script type="module" crossorigin src="/assets/main-A1B2C3D4.js"></script>\n'
            '<link rel="modulepreload" crossorigin href="/assets/lit-E5F6G7H8.js">\n'
            '<link rel="stylesheet" crossorigin href="/assets/style-I9J0K1L2.css">\n'
            '<link rel="stylesheet" href="/css/global.css">\n'  # non-hashed — excluded
        )
        links = serve_https._extract_preload_links(_write_html(tmp_path, html))
        assert len(links) == 3
        urls = [l.split('>')[0].lstrip('<') for l in links]
        assert '/assets/main-A1B2C3D4.js' in urls
        assert '/assets/lit-E5F6G7H8.js' in urls
        assert '/assets/style-I9J0K1L2.css' in urls

    def test_missing_file_returns_empty(self, tmp_path):
        """Non-existent file path returns [] without raising."""
        links = serve_https._extract_preload_links(str(tmp_path / "nonexistent.html"))
        assert links == []

    def test_mtime_cache_invalidation(self, tmp_path):
        """_preload_cache is invalidated when the file's mtime changes."""
        html_v1 = '<script type="module" src="/assets/main-AAAAAAAA.js"></script>'
        html_v2 = '<script type="module" src="/assets/main-BBBBBBBB.js"></script>'
        p = tmp_path / "index.html"
        p.write_text(html_v1, encoding="utf-8")
        path = str(p)

        # Warm the cache
        links_v1 = serve_https._extract_preload_links(path)
        mtime_v1 = p.stat().st_mtime
        serve_https._preload_cache[path] = (mtime_v1, links_v1)

        # Overwrite with new content and bump mtime
        p.write_text(html_v2, encoding="utf-8")
        import time as _time; _time.sleep(0.01)
        p.touch()

        # Cache should be bypassed because mtime changed
        links_v2 = serve_https._extract_preload_links(path)
        assert '/assets/main-BBBBBBBB.js' in links_v2[0]
        assert '/assets/main-AAAAAAAA.js' not in links_v2[0]


# ── CA bootstrap listener ─────────────────────────────────────────────────────

_CA_BYTES = b"-----BEGIN CERTIFICATE-----\nMIIB-fake-ca-for-tests\n-----END CERTIFICATE-----\n"


def _start_bootstrap(tmp_path, https_port=443, name="ca.crt", write=True):
    """Start a CA bootstrap listener on a free port; return (port, ca_path)."""
    ca_path = tmp_path / name
    if write:
        ca_path.write_bytes(_CA_BYTES)
    port = _free_port()
    serve_https._start_ca_bootstrap(port, str(ca_path), https_port)
    time.sleep(0.2)  # let the daemon thread bind
    return port, ca_path


@pytest.fixture
def ca_port(tmp_path):
    """A running CA bootstrap listener, redirecting to the standard HTTPS port."""
    port, _ = _start_bootstrap(tmp_path)
    return port


def _get(port, path, method="GET"):
    """Issue one request against the bootstrap listener; return the response."""
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.request(method, path, headers={"Host": "10.0.4.189"})
        resp = conn.getresponse()
        body = resp.read()
        return resp, body
    finally:
        conn.close()


class TestCABootstrap:
    """The plain-HTTP listener that hands out the box's certificate authority.

    It exists because publishing the CA at https://<box>/ca.crt is unfetchable:
    collecting it would require already trusting it. These tests pin the two
    properties that make the plain-HTTP exception acceptable — it serves exactly
    one public file, and nothing else — plus the MIME type iOS needs to offer
    the profile at all.
    """

    def test_serves_the_ca_bytes(self, ca_port):
        """GET /ca.crt returns the certificate, byte for byte."""
        resp, body = _get(ca_port, "/ca.crt")
        assert resp.status == 200
        assert body == _CA_BYTES
        assert resp.getheader("Content-Length") == str(len(_CA_BYTES))

    def test_mime_type_is_the_one_ios_installs(self, ca_port):
        """Without application/x-x509-ca-cert, iOS shows text instead of a profile."""
        resp, _ = _get(ca_port, "/ca.crt")
        assert resp.getheader("Content-Type") == "application/x-x509-ca-cert"
        assert "attachment" in resp.getheader("Content-Disposition", "")

    def test_head_sends_headers_without_body(self, ca_port):
        """HEAD is answered like GET, minus the body (some clients probe first)."""
        resp, body = _get(ca_port, "/ca.crt", method="HEAD")
        assert resp.status == 200
        assert resp.getheader("Content-Type") == "application/x-x509-ca-cert"
        assert body == b""

    @pytest.mark.parametrize("path", ["/ca.crt?v=2", "/ca.crt#frag"])
    def test_query_and_fragment_still_match(self, ca_port, path):
        """A client appending a query or fragment must still get the certificate."""
        resp, body = _get(ca_port, path)
        assert resp.status == 200
        assert body == _CA_BYTES

    @pytest.mark.parametrize("path", [
        "/", "/index.html", "/assets/main-A1B2C3D4.js",
        "/api/sse/dashboard",      # the proxy must NOT be reachable in clear
        "/ssl/key.pem",            # nor anything resembling the key store
        "/ca.crt/../ssl/key.pem",
        "/CA.CRT",                 # case-sensitive on purpose: one exact path
    ])
    def test_everything_else_is_redirected_never_served(self, ca_port, path):
        """This port serves one file. No interface, no API, no proxy, in clear."""
        resp, body = _get(ca_port, path)
        assert resp.status == 302
        assert resp.getheader("Location") == "https://10.0.4.189/"
        assert _CA_BYTES not in body

    def test_redirect_uses_the_requested_host_not_a_resolved_one(self, tmp_path):
        """The Location is built from the client's Host header.

        A box has several addresses and gethostbyname routinely answers
        127.0.0.1, which would bounce the visitor to their own device.
        """
        port, _ = _start_bootstrap(tmp_path)
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        try:
            conn.request("GET", "/", headers={"Host": "music.example.lan"})
            resp = conn.getresponse()
            resp.read()
            assert resp.getheader("Location") == "https://music.example.lan/"
        finally:
            conn.close()

    def test_redirect_carries_a_non_default_https_port(self, tmp_path):
        """An interface on 8443 must be redirected to :8443, not to 443."""
        port, _ = _start_bootstrap(tmp_path, https_port=8443)
        resp, _ = _get(port, "/")
        assert resp.getheader("Location") == "https://10.0.4.189:8443/"

    def test_missing_certificate_answers_404_not_a_crash(self, tmp_path):
        """If the CA disappears after startup, the listener answers 404."""
        port, ca_path = _start_bootstrap(tmp_path, name="vanishing.crt")
        ca_path.unlink()
        resp, _ = _get(port, "/ca.crt")
        assert resp.status == 404

    def test_not_started_without_a_certificate(self, tmp_path):
        """No CA file — nothing is bound, and nothing raises.

        An HTTP install has no authority to hand out; opening a port that could
        only answer 404 would advertise a procedure that cannot work.
        """
        port, _ = _start_bootstrap(tmp_path, name="absent.crt", write=False)
        with pytest.raises(OSError):
            http.client.HTTPConnection("127.0.0.1", port, timeout=2).request("GET", "/ca.crt")

    def test_a_taken_port_is_never_fatal(self, tmp_path):
        """The box must keep playing music if the port is already in use."""
        squatter = socket.socket()
        squatter.bind(("0.0.0.0", 0))
        squatter.listen(1)
        taken = squatter.getsockname()[1]
        ca_path = tmp_path / "ca.crt"
        ca_path.write_bytes(_CA_BYTES)
        try:
            serve_https._start_ca_bootstrap(taken, str(ca_path), 443)  # must not raise
        finally:
            squatter.close()


class TestAClientThatVanishesMidConnection:
    """A browser closing a tab must not read as a server fault in the journal.

    Measured on a deployed box: 29 tracebacks over three days, every one from the
    same frame and the same cause — `[SSL: UNEXPECTED_EOF_WHILE_READING]`, one
    browser closing its keep-alive connections. Over plain TCP that drop arrives
    as a reset and was already swallowed; over TLS, OpenSSL calls it a protocol
    error instead, and Python's own ragged-EOF suppression does not cover it
    (that only applies to SSL_ERROR_EOF). Nothing was broken — but a journal full
    of tracebacks hides the day something is.
    """

    @staticmethod
    def _handler_whose_read_raises(monkeypatch, exc):
        """Return a handler whose inherited request read raises ``exc``.

        Args:
            monkeypatch: pytest fixture used to replace the inherited method.
            exc: Exception instance the read should raise.

        Returns:
            An AudiogravityHandler built without touching a socket.
        """
        def _raise(self):
            raise exc

        monkeypatch.setattr(
            http.server.SimpleHTTPRequestHandler, "handle_one_request", _raise
        )
        handler = object.__new__(serve_https.AudiogravityHandler)
        handler.close_connection = False
        return handler

    @staticmethod
    def _tls_error(reason):
        """Build an ssl.SSLError shaped like the one OpenSSL raises."""
        exc = ssl.SSLError(1, f"[SSL: {reason}] tls failure (_ssl.c:2650)")
        exc.reason = reason
        return exc

    def test_a_vanished_tls_peer_is_not_an_error(self, monkeypatch):
        """The observed case: swallowed, and the connection is closed."""
        handler = self._handler_whose_read_raises(
            monkeypatch, self._tls_error("UNEXPECTED_EOF_WHILE_READING")
        )
        handler.handle_one_request()  # must not raise
        assert handler.close_connection is True

    def test_a_real_tls_fault_still_surfaces(self, monkeypatch):
        """Swallowing every SSL error would hide a genuine protocol failure."""
        handler = self._handler_whose_read_raises(
            monkeypatch, self._tls_error("WRONG_VERSION_NUMBER")
        )
        with pytest.raises(ssl.SSLError):
            handler.handle_one_request()

    @pytest.mark.parametrize(
        "exc", [BrokenPipeError(), ConnectionResetError()], ids=["broken-pipe", "reset"]
    )
    def test_the_plain_socket_drops_are_still_swallowed(self, monkeypatch, exc):
        """Guard the behaviour that was already there before the TLS variant."""
        handler = self._handler_whose_read_raises(monkeypatch, exc)
        handler.handle_one_request()  # must not raise
        assert handler.close_connection is True


# ── A client that never finishes ──────────────────────────────────────────────

@pytest.fixture(scope="module")
def tls_cert(tmp_path_factory):
    """A throwaway self-signed certificate; returns (cert_path, key_path)."""
    openssl = shutil.which("openssl")
    if not openssl:
        pytest.skip("openssl is needed to make a throwaway certificate")
    folder = tmp_path_factory.mktemp("tls")
    cert, key = folder / "cert.pem", folder / "key.pem"
    subprocess.run(
        [openssl, "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1",
         "-nodes", "-keyout", str(key), "-out", str(cert), "-days", "1", "-subj", "/CN=test"],
        check=True, capture_output=True,
    )
    return str(cert), str(key)


def _serve(use_ssl=False, cert=None):
    """Start the real interface server (``_make_server``) on a free port.

    Args:
        use_ssl: Serve HTTPS, as a box installed with the default choice does.
        cert: ``(cert_path, key_path)`` in TLS mode.

    Returns:
        tuple: The server and its port.
    """
    port = _free_port()
    cert_file, key_file = cert or (None, None)
    srv = serve_https._make_server(("127.0.0.1", port), use_ssl, cert_file, key_file)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, port


def _stop(srv):
    """Stop a server from ``_serve`` without waiting for its connections."""
    srv.shutdown()
    srv.socket.close()


def _https_status(port, timeout):
    """GET / over TLS, trusting any certificate; return the status line."""
    context = ssl.create_default_context()
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    with socket.create_connection(("127.0.0.1", port), timeout=timeout) as raw:
        with context.wrap_socket(raw, server_hostname="test") as tls:
            tls.sendall(b"GET / HTTP/1.1\r\nHost: test\r\nConnection: close\r\n\r\n")
            return tls.recv(4096).split(b"\r\n", 1)[0]


def _closed_by_server_within(sock, seconds):
    """True when the server closes ``sock`` before ``seconds`` have passed."""
    sock.settimeout(seconds)
    try:
        return sock.recv(1) == b""
    except TimeoutError:
        return False
    except ConnectionResetError:
        return True


class TestAClientThatNeverFinishes:
    """One client must never be able to stall the interface for everyone.

    The TLS handshake used to run in the single loop that accepts connections:
    a client that opened a connection and said nothing held that loop, so every
    other device waited for as long as it stayed open — with no limit at all if
    it vanished without closing (measured: still frozen after 60 s). A refused
    certificate was dropped without a word in the journal. The handshake now
    runs in the connection's own thread, both waits are bounded, and a failure
    is reported.
    """

    @pytest.fixture
    def tls_server(self, tls_cert, tmp_path, monkeypatch):
        """The HTTPS interface server, serving a one-page web root."""
        (tmp_path / "index.html").write_text("<p>ok</p>")
        monkeypatch.chdir(tmp_path)
        srv, port = _serve(use_ssl=True, cert=tls_cert)
        time.sleep(0.2)
        yield port
        _stop(srv)

    @pytest.fixture
    def journal(self, caplog):
        """The server's warnings, as the journal would show them."""
        caplog.set_level(logging.WARNING, logger="serve_https")
        return caplog

    def test_the_box_runs_this_server(self, monkeypatch):
        """``run()`` — what the box's service starts — builds it through ``_make_server``."""
        built = {}

        class _Built:
            def serve_forever(self):
                raise KeyboardInterrupt  # run() stops cleanly on it

            def server_close(self):
                pass

        def _record(server_address, use_ssl, cert_file, key_file):
            built.update(address=server_address, use_ssl=use_ssl)
            return _Built()

        def _built_elsewhere(*args, **kwargs):
            # Fail rather than serve: a run() that builds its own server would
            # otherwise bind 0.0.0.0 and serve forever, hanging the suite.
            raise AssertionError("run() built a server without _make_server")

        monkeypatch.setattr(serve_https, "_make_server", _record)
        monkeypatch.setattr(serve_https, "ThreadingHTTPServer", _built_elsewhere)
        serve_https.run(8443, "http://127.0.0.1:9", True, "cert.pem", "key.pem", ca_port=None)
        assert built == {"address": ("0.0.0.0", 8443), "use_ssl": True}

    def test_a_silent_client_does_not_hold_up_another(self, tls_server):
        """The measured fault: before, this request waited until the silent one closed."""
        silent = socket.create_connection(("127.0.0.1", tls_server))
        try:
            time.sleep(0.2)
            assert _https_status(tls_server, timeout=3) == b"HTTP/1.0 200 OK"
        finally:
            silent.close()

    def test_a_silent_client_is_let_go_and_reported(self, tls_server, journal, monkeypatch):
        """A handshake that never comes is ended, and says so."""
        monkeypatch.setattr(serve_https, "_CLIENT_TIMEOUT", 0.5)
        silent = socket.create_connection(("127.0.0.1", tls_server))
        try:
            assert _closed_by_server_within(silent, 3)
        finally:
            silent.close()
        time.sleep(0.1)
        assert any("timed out" in r.getMessage() for r in journal.records)

    def test_a_refused_certificate_is_reported(self, tls_server, journal):
        """A device that does not trust the box used to leave no trace at all."""
        with socket.create_connection(("127.0.0.1", tls_server), timeout=3) as raw:
            with pytest.raises(ssl.SSLCertVerificationError):
                ssl.create_default_context().wrap_socket(raw, server_hostname="test")
        time.sleep(0.3)
        messages = [r.getMessage() for r in journal.records]
        assert any("127.0.0.1" in m and "UNKNOWN_CA" in m for m in messages), messages

    def test_plain_http_on_the_tls_port_is_reported(self, tls_server, journal):
        """An address typed with http:// instead of https:// shows up in the journal."""
        with socket.create_connection(("127.0.0.1", tls_server), timeout=3) as raw:
            raw.sendall(b"GET / HTTP/1.1\r\nHost: test\r\n\r\n")
            assert _closed_by_server_within(raw, 3)
        time.sleep(0.1)
        assert any("HTTP_REQUEST" in r.getMessage() for r in journal.records)

    def test_a_client_that_leaves_before_negotiating_is_not_reported(self, tls_server, journal):
        """A connection opened and closed is not a fault, as for a closed tab."""
        socket.create_connection(("127.0.0.1", tls_server)).close()
        time.sleep(0.3)
        assert journal.records == []
        assert _https_status(tls_server, timeout=3) == b"HTTP/1.0 200 OK"

    def test_a_request_that_never_comes_is_let_go(self, monkeypatch):
        """Connected, then silent: the thread is freed, in plain HTTP mode too."""
        monkeypatch.setattr(serve_https, "_CLIENT_TIMEOUT", 0.5)
        srv, port = _serve()
        try:
            with socket.create_connection(("127.0.0.1", port)) as silent:
                assert _closed_by_server_within(silent, 3)
        finally:
            _stop(srv)

    def test_the_timeout_ends_once_the_headers_are_in(self, monkeypatch):
        """A body sent late still goes through: the limit is for the headers only.

        What follows the headers may rightly take long — an SSE relay, the
        terminal's tunnel, a large file to a slow phone.
        """
        monkeypatch.setattr(serve_https, "_CLIENT_TIMEOUT", 0.3)
        backend_port = _free_port()
        backend = http.server.ThreadingHTTPServer(("127.0.0.1", backend_port), _FakeSSEBackend)
        threading.Thread(target=backend.serve_forever, daemon=True).start()
        monkeypatch.setattr(serve_https.AudiogravityHandler, "core_url",
                            f"http://127.0.0.1:{backend_port}")
        srv, port = _serve()
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=5) as client:
                client.sendall(b"POST /api/anything HTTP/1.1\r\nHost: test\r\n"
                               b"Content-Length: 2\r\n\r\n")
                time.sleep(0.8)
                client.sendall(b"{}")
                assert client.recv(4096).startswith(b"HTTP/1.0 200")
        finally:
            _stop(srv)
            backend.shutdown()
