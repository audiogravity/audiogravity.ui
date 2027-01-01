import http.server
import http.client
import ssl
import sys
import os
import argparse
import posixpath
import urllib.parse
import socket
import select
import logging
import shutil
import gzip
import mimetypes
import re
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

# The user manual ships with the ui (docs/manual/*.md) and the box serves it. Declared
# here so every Python the box may run names it the same: an older mimetypes table can
# answer application/octet-stream for .md, which is then sent uncompressed.
mimetypes.add_type('text/markdown', '.md')

# Types MIME compressibles avec gzip
_GZIP_TYPES = {
    'application/javascript', 'text/javascript',
    'text/css', 'text/html', 'text/plain', 'text/markdown',
    'application/json', 'image/svg+xml',
}

# Cache gzip en mémoire : {path: (mtime, compressed_bytes)}
_gzip_cache: dict = {}

# Preload hints cache: {html_path: (mtime, [link_header_values])}
# Populated by _extract_preload_links() on first HTML serve and invalidated on mtime change.
_preload_cache: dict = {}

_RE_HASHED = re.compile(r'-[A-Za-z0-9_]{8,}\.(js|css)$')

# OpenSSL's reason for "the peer went away mid-connection without saying goodbye",
# as opposed to a genuine TLS fault. A browser closing a tab does exactly this.
_TLS_PEER_GONE = 'UNEXPECTED_EOF_WHILE_READING'

# Seconds one client may take to finish the TLS handshake, then to send its request
# line and headers. Both happen in that client's own thread: a client that never
# finishes holds only its thread, this long, and nobody else waits. A handshake on
# the LAN takes milliseconds; the margin is for a phone on weak Wi-Fi, whose lost
# packets TCP resends after a wait that doubles each time.
_CLIENT_TIMEOUT = 30

# Tag-level patterns — capture the whole opening tag so attribute order is irrelevant.
_RE_SCRIPT_TAG  = re.compile(r'<script\b[^>]+>', re.I)
_RE_LINK_TAG    = re.compile(r'<link\b[^>]+>', re.I)
# Attribute-level patterns — applied to the matched tag string.
_RE_ATTR_TYPE   = re.compile(r'\btype=["\']module["\']', re.I)
_RE_ATTR_REL_SS = re.compile(r'\brel=["\']stylesheet["\']', re.I)
_RE_ATTR_REL_MP = re.compile(r'\brel=["\']modulepreload["\']', re.I)
_RE_ATTR_SRC    = re.compile(r'\bsrc=["\'](/[^"\']+)["\']', re.I)
_RE_ATTR_HREF   = re.compile(r'\bhref=["\'](/[^"\']+)["\']', re.I)


def _extract_preload_links(html_path: str) -> list[str]:
    """Parse an HTML file and return Link header values for its critical assets.

    Uses a two-pass approach (find tag, then extract attribute) so attribute
    order within the tag is irrelevant.  Extracts hashed Vite assets from:
    ``<script type="module" src="…">``, ``<link rel="modulepreload" href="…">``,
    and ``<link rel="stylesheet" href="…">``.  Non-hashed assets are excluded.

    Args:
        html_path: Absolute path to the HTML file to parse.

    Returns:
        List of ``Link:`` header value strings ready to pass to send_header().
    """
    try:
        with open(html_path, 'r', encoding='utf-8', errors='ignore') as f:
            html = f.read()
    except OSError:
        return []

    links = []
    for tag in _RE_SCRIPT_TAG.findall(html):
        if not _RE_ATTR_TYPE.search(tag):
            continue
        m = _RE_ATTR_SRC.search(tag)
        if m and _RE_HASHED.search(m.group(1)):
            links.append(f'<{m.group(1)}>; rel=preload; as=script; crossorigin=anonymous')

    for tag in _RE_LINK_TAG.findall(html):
        m_href = _RE_ATTR_HREF.search(tag)
        if not m_href or not _RE_HASHED.search(m_href.group(1)):
            continue
        if _RE_ATTR_REL_MP.search(tag):
            links.append(f'<{m_href.group(1)}>; rel=modulepreload; as=script; crossorigin=anonymous')
        elif _RE_ATTR_REL_SS.search(tag):
            links.append(f'<{m_href.group(1)}>; rel=preload; as=style')

    return links

# Configure logging
logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)

class AudiogravityHandler(SimpleHTTPRequestHandler):
    core_url = None

    # BACKLOG: the request line carries the session token of the SSE and WebSocket URLs into the
    # journal — see audiogravity.ops/BACKLOG.md, "Le jeton de session voyage dans l'adresse".
    def log_message(self, format, *args):
        logger.info("%s - %s" % (self.address_string(), format%args))

    def handle_one_request(self):
        # A client dropping a keep-alive connection (e.g. after an SSE stream or a
        # page reload) makes the next request read fail with a broken pipe; otherwise
        # http.server dumps a full traceback. Swallow it and close the connection.
        try:
            super().handle_one_request()
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        except ssl.SSLError as exc:
            # Over TLS the very same drop arrives as an SSL error rather than a
            # reset: since OpenSSL 3 a peer that closes without close_notify is
            # reported as UNEXPECTED_EOF_WHILE_READING, and Python's own ragged-EOF
            # suppression does not cover it — that only suppresses SSL_ERROR_EOF,
            # while this one is a protocol-level error. Measured on a box: 29
            # tracebacks over three days, every one of them from this frame, this
            # reason, one browser closing its keep-alive connections. Nothing was
            # broken; the journal merely read as though something was.
            # Only that reason is swallowed: a protocol failure is a real fault
            # and must stay visible. (A handshake failure never reaches this
            # frame: the server reports it, see _log_handshake_failure.)
            if getattr(exc, "reason", None) != _TLS_PEER_GONE:
                raise
            self.close_connection = True

    def parse_request(self):
        """Parse the request line and headers, then lift the client timeout.

        The server arms ``_CLIENT_TIMEOUT`` on the connection before this handler
        exists; it bounds the wait for the request line and headers only. What
        follows may rightly take far longer — an SSE relay, the terminal's
        tunnel, a large file to a slow phone, a body sent late — and must not be
        cut by it.

        Returns:
            bool: Whether the request was well formed (as the inherited method).
        """
        ok = super().parse_request()
        self.connection.settimeout(None)
        return ok

    def finish(self):
        # Same rationale for the final wfile flush when the client is already gone.
        try:
            super().finish()
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _is_denied(self) -> bool:
        """True when the request targets a path that must never be served.

        The certificate store used to live in the web root, and this server
        handed out ``/ssl/key.pem`` — the interface's own TLS private key — to
        anyone on the network, with a 200 and the key in the body. The store has
        since moved outside the web root, which is the real fix; this is the
        second lock, so a leftover directory on an upgraded box, or a file
        dropped there later by mistake, is refused rather than published.

        The path is unquoted and normalised first: ``/%73sl/key.pem``,
        ``//ssl/key.pem`` and ``/x/../ssl/key.pem`` all reach the same file, and
        a prefix test on the raw request line would miss every one of them.
        """
        path = self.path.split('?', 1)[0].split('#', 1)[0]
        path = posixpath.normpath(urllib.parse.unquote(path))
        return path == '/ssl' or path.startswith('/ssl/')

    def do_GET(self):
        # Checked before anything else, including the proxy branches: a denied
        # path must never depend on which handler happens to pick it up.
        if self._is_denied():
            self.send_error(404, "Not Found")
            return
        # WebSocket upgrade (e.g. the admin terminal at /sysinfo/terminal/ws):
        # http.server can't proxy WebSockets, so tunnel it raw to the backend.
        if self.headers.get('Upgrade', '').lower() == 'websocket':
            self.proxy_websocket()
        elif self.path.startswith('/api/') or self.path.split('?')[0] == '/openapi.json':
            self.proxy_request('GET')
        else:
            self._serve_static()

    def do_HEAD(self):
        # Inherited from SimpleHTTPRequestHandler otherwise, which would answer
        # 200 for a denied path — no body, but a confirmation that the file is
        # there and how large it is.
        if self._is_denied():
            self.send_error(404, "Not Found")
            return
        super().do_HEAD()

    def _serve_static(self):
        """Sert les fichiers statiques avec gzip si le client le supporte."""
        accept_encoding = self.headers.get('Accept-Encoding', '')
        if 'gzip' not in accept_encoding:
            super().do_GET()
            return

        path = self.translate_path(self.path)
        if os.path.isdir(path):
            super().do_GET()
            return

        ctype = self.guess_type(path)
        # Normaliser le type MIME (enlever les paramètres ex: "text/html; charset=utf-8")
        ctype_base = ctype.split(';')[0].strip()
        if ctype_base not in _GZIP_TYPES:
            super().do_GET()
            return

        try:
            mtime = os.path.getmtime(path)
        except OSError:
            self.send_error(404, 'File not found')
            return

        cached = _gzip_cache.get(path)
        if cached and cached[0] == mtime:
            compressed = cached[1]
        else:
            try:
                with open(path, 'rb') as f:
                    compressed = gzip.compress(f.read(), compresslevel=6)
                _gzip_cache[path] = (mtime, compressed)
            except OSError:
                self.send_error(404, 'File not found')
                return

        # Assets avec hash Vite dans le nom → immuables, cache 1 an
        # Autres fichiers (index.html, sw.js, manifest) → revalidation obligatoire
        filename = os.path.basename(path)
        is_hashed = bool(_RE_HASHED.search(filename))
        cache_control = 'public, max-age=31536000, immutable' if is_hashed else 'no-cache'

        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Encoding', 'gzip')
        self.send_header('Vary', 'Accept-Encoding')
        self.send_header('Content-Length', str(len(compressed)))
        self.send_header('Cache-Control', cache_control)

        # Link: rel=preload hints for HTML pages — browser fetches critical JS/CSS
        # immediately without waiting for the HTML parser to discover the tags.
        # Modern alternative to HTTP/2 Server Push (deprecated in Chrome 2022).
        if ctype_base == 'text/html' and not is_hashed:
            cached_preload = _preload_cache.get(path)
            if cached_preload and cached_preload[0] == mtime:
                preload_links = cached_preload[1]
            else:
                preload_links = _extract_preload_links(path)
                _preload_cache[path] = (mtime, preload_links)
            for link in preload_links:
                self.send_header('Link', link)

        self.end_headers()
        self.wfile.write(compressed)

    def _pass_on_to_api(self, method):
        """Pass a request that changes something on to the backend.

        Anywhere else than under ``/api/`` there are only files to read, and
        http.server has no handler of its own to fall back on: the answer is the
        one it gives for a method it does not know.

        Args:
            method: The HTTP method of the request, e.g. ``'PATCH'``.
        """
        if self.path.startswith('/api/'):
            self.proxy_request(method)
        else:
            self.send_error(501, f"Unsupported method ({method!r})")

    # One handler per method the app uses. http.server refuses any other by itself,
    # before the backend hears of it — and Vite passes everything on, so a method
    # missing here only ever shows on a box (guard: test_serve_https.py).
    def do_POST(self):
        self._pass_on_to_api('POST')

    def do_PUT(self):
        self._pass_on_to_api('PUT')

    def do_DELETE(self):
        self._pass_on_to_api('DELETE')

    def do_PATCH(self):
        self._pass_on_to_api('PATCH')

    def proxy_request(self, method):
        if not self.core_url:
            self.send_error(502, "Backend URL not configured")
            return

        # Prepare target URL (strip /api prefix only for /api/* routes)
        path = self.path[4:] if self.path.startswith('/api/') else self.path
        if not path: path = '/'
        
        parsed_backend = urllib.parse.urlparse(self.core_url)
        target_host = parsed_backend.hostname
        target_port = parsed_backend.port or (80 if parsed_backend.scheme == 'http' else 443)
        
        # Prepare headers to forward to backend
        headers = {key: value for key, value in self.headers.items() if key.lower() not in ['host', 'connection']}
        headers['Host'] = f"{target_host}:{target_port}"
        headers['Connection'] = 'close'
        
        # Add proxy headers
        headers['X-Real-IP'] = self.client_address[0]
        headers['X-Forwarded-For'] = self.client_address[0]
        headers['X-Forwarded-Proto'] = 'https' if isinstance(self.request, ssl.SSLSocket) else 'http'
        
        # Read the body, for the methods that carry one
        content_length = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(content_length) if content_length > 0 else None
        
        try:
            conn = http.client.HTTPConnection(target_host, target_port, timeout=60)
            conn.request(method, path, body, headers)
            response = conn.getresponse()
            
            # Detect SSE
            content_type = response.getheader('Content-Type', '')
            is_sse = 'text/event-stream' in content_type.lower()
            
            # Send response status
            self.send_response(response.status)
            
            # Forward headers from backend to client
            for key, value in response.getheaders():
                # Don't forward hop-by-hop headers
                if key.lower() not in ['connection', 'transfer-encoding']:
                    self.send_header(key, value)
            
            if is_sse:
                # Crucial for SSE: disable buffering
                self.send_header('Cache-Control', 'no-cache')
                self.send_header('X-Accel-Buffering', 'no')
                # The relayed body carries no length and no chunking, so only the
                # connection closing tells the browser the stream has ended. Sent as
                # keep-alive, it also made http.server keep the socket open once the
                # core had closed its side: the browser's EventSource saw neither an
                # end nor an error, never reconnected, and the screen froze on the
                # last state it received (measured on a box through this proxy).
                self.send_header('Connection', 'close')
                self.end_headers()
                
                logger.info(f"Streaming SSE for {path}")
                # BACKLOG.md: reading .fp raw leaks chunk-framing bytes into the
                # relayed body (benign for EventSource today; risky for events
                # large enough to span multiple chunks).
                try:
                    while True:
                        line = response.fp.readline()
                        if not line:
                            break
                        self.wfile.write(line)
                        if line == b'\r\n' or line == b'\n':
                            self.wfile.flush()
                # BACKLOG: a backend timeout lands here too and is logged as a client
                # leaving — see audiogravity.ops/BACKLOG.md ("Relais SSE de l'interface").
                except (ConnectionResetError, BrokenPipeError, socket.error):
                    logger.info("Client disconnected from SSE stream")
            else:
                # Handle regular response
                self.send_header('Connection', 'close')
                self.end_headers()
                
                # Stream the rest of the body
                shutil.copyfileobj(response, self.wfile)
                self.wfile.flush()
            
            conn.close()
            
        except Exception as e:
            logger.error(f"Proxy Error for {path}: {str(e)}")
            try:
                self.send_error(502, f"Proxy Error: {str(e)}")
            except:
                pass

    # Idle timeout for a tunneled WebSocket (matches the reverse-proxy's
    # proxy_read_timeout 1h): an idle terminal survives up to this long.
    _WS_IDLE_TIMEOUT = 3600

    def proxy_websocket(self):
        """Proxy a WebSocket upgrade to the backend via raw bidirectional tunneling.

        Used in standalone (no reverse proxy) deployments for the admin terminal
        (``/sysinfo/terminal/ws``). When an nginx reverse proxy sits in front, it
        handles the upgrade on its own ``location`` and this never runs.

        http.server has no WebSocket support, so we open a plain socket to the
        backend, replay the client's upgrade request verbatim, then shuttle bytes
        in both directions (handshake 101 + frames) until either side closes.
        """
        self.close_connection = True
        if not self.core_url:
            self.send_error(502, "Backend URL not configured")
            return

        # Strip the /api prefix if present (consistent with proxy_request); the
        # terminal path carries none and reaches the backend verbatim.
        path = self.path[4:] if self.path.startswith('/api/') else self.path
        if not path:
            path = '/'

        parsed = urllib.parse.urlparse(self.core_url)
        host = parsed.hostname
        port = parsed.port or (80 if parsed.scheme == 'http' else 443)

        try:
            upstream = socket.create_connection((host, port), timeout=10)
        except OSError as exc:
            logger.error(f"WebSocket upstream connect failed for {path}: {exc}")
            try:
                self.send_error(502, f"WebSocket upstream connect failed: {exc}")
            except OSError:
                pass
            return

        # Replay the client's upgrade request (request line + headers), rewriting
        # only Host. The Upgrade/Connection/Sec-WebSocket-* headers and the token
        # in the query string are preserved, so the backend completes the 101.
        lines = [f"GET {path} HTTP/1.1", f"Host: {host}:{port}"]
        for key, value in self.headers.items():
            if key.lower() == 'host':
                continue
            lines.append(f"{key}: {value}")
        try:
            upstream.sendall(("\r\n".join(lines) + "\r\n\r\n").encode("latin-1"))
        except OSError as exc:
            logger.error(f"WebSocket upstream send failed for {path}: {exc}")
            upstream.close()
            return

        logger.info(f"Tunneling WebSocket for {path}")
        try:
            self._relay(self.connection, upstream)
        finally:
            upstream.close()

    @classmethod
    def _relay(cls, a, b):
        """Shuttle bytes between two sockets until either side closes or idles."""
        socks = (a, b)
        while True:
            try:
                readable, _, errored = select.select(socks, [], socks, cls._WS_IDLE_TIMEOUT)
            except (OSError, ValueError):
                break
            if errored or not readable:
                break  # peer error, or idle past the timeout — drop the tunnel
            for src in readable:
                dst = b if src is a else a
                try:
                    data = src.recv(65536)
                except OSError:
                    return
                if not data:
                    return  # clean close from one side
                try:
                    dst.sendall(data)
                except OSError:
                    return


def _log_handshake_failure(host, exc):
    """Say in the journal why a client's TLS handshake failed.

    A device that refuses the certificate, or that speaks plain HTTP to this
    port, would otherwise leave no trace at all: it reads as a device that
    "sends nothing". A client that merely went away mid-handshake is not a
    fault, the same rule as ``AudiogravityHandler.handle_one_request``.

    Args:
        host: The client's address.
        exc: What the handshake raised.
    """
    if isinstance(exc, TimeoutError):
        logger.warning("TLS handshake with %s timed out after %s s", host, _CLIENT_TIMEOUT)
    elif isinstance(exc, (BrokenPipeError, ConnectionResetError)) \
            or getattr(exc, "reason", None) == _TLS_PEER_GONE:
        logger.debug("TLS handshake with %s: the client went away (%s)", host, exc)
    else:
        logger.warning("TLS handshake with %s failed: %s", host, getattr(exc, "reason", None) or exc)


class AudiogravityServer(ThreadingHTTPServer):
    """The interface's server: one thread per connection, TLS negotiated in it.

    ``ThreadingHTTPServer`` accepts every connection in a single loop and only
    then starts the connection's thread. With the TLS handshake run at accept
    time, one client that opened a connection and stayed silent stalled that
    loop, and the interface for every device, for as long as it stayed open —
    with no limit if it vanished without closing. The handshake is therefore
    left to ``finish_request``, which runs in the connection's own thread.
    """

    def finish_request(self, request, client_address):
        """Negotiate TLS when the socket carries it, then serve the connection.

        Args:
            request: The accepted socket; in TLS mode, wrapped but not yet
                negotiated (see ``_make_server``).
            client_address: The client's ``(host, port)``.
        """
        request.settimeout(_CLIENT_TIMEOUT)
        if isinstance(request, ssl.SSLSocket):
            try:
                request.do_handshake()
            except OSError as exc:
                _log_handshake_failure(client_address[0], exc)
                return
        super().finish_request(request, client_address)


def _make_server(server_address, use_ssl, cert_file=None, key_file=None):
    """Build the interface server, TLS-wrapped when asked.

    Args:
        server_address: ``(host, port)`` to listen on.
        use_ssl: Serve HTTPS rather than plain HTTP.
        cert_file: Certificate chain, in TLS mode.
        key_file: Its private key, in TLS mode.

    Returns:
        AudiogravityServer: The bound server, not yet serving.
    """
    httpd = AudiogravityServer(server_address, AudiogravityHandler)
    if use_ssl:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(certfile=cert_file, keyfile=key_file)
        # Wrapped without negotiating: accept() must never wait on a client.
        # AudiogravityServer.finish_request runs the handshake in the
        # connection's thread.
        httpd.socket = context.wrap_socket(
            httpd.socket, server_side=True, do_handshake_on_connect=False)
    return httpd


class CABootstrapHandler(http.server.BaseHTTPRequestHandler):
    """Hands out the box's CA certificate over PLAIN HTTP, and nothing else.

    Why plain HTTP, on a box that otherwise insists on TLS: the certificate
    authority was published at ``https://<box>/ca.crt``, which cannot work.
    Fetching it requires trusting the very certificate it is meant to validate
    — and iOS refuses outright, so the whole feature was unusable on the device
    it was written for. Verified on an iPhone against this listener: over HTTP
    Safari offers the profile, the trust switch appears, and HTTPS then opens
    without a warning.

    The exposure is nil: a CA certificate is public by design — it is the thing
    you are meant to hand out — and carries no private key. Every other path
    answers a redirect to the HTTPS interface, so this port serves exactly one
    public file and no interface, no API, no proxy.
    """

    ca_path = None          #: set by run()
    https_port = 443        #: where anything else is sent, on the requested host

    def _send_ca(self, body=True):
        try:
            with open(self.ca_path, "rb") as f:
                data = f.read()
        except OSError:
            self.send_error(404, "Not Found")
            return
        self.send_response(200)
        # This MIME type is what makes iOS treat the file as a configuration
        # profile to install rather than text to display.
        self.send_header("Content-Type", "application/x-x509-ca-cert")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Content-Disposition",
                         'attachment; filename="audiogravity-ca.crt"')
        self.end_headers()
        if body:
            self.wfile.write(data)

    def _wants_ca(self) -> bool:
        return self.path.split("?", 1)[0].split("#", 1)[0] == "/ca.crt"

    def _redirect(self):
        # Built from the host the CLIENT asked for, not from a name resolved on
        # the box: a box has several addresses and gethostbyname routinely
        # answers 127.0.0.1, which would bounce the visitor to their own device.
        host = (self.headers.get("Host") or "").split(":")[0]
        suffix = "" if self.https_port == 443 else f":{self.https_port}"
        self.send_response(302)
        self.send_header("Location", f"https://{host}{suffix}/" if host else "/")
        self.end_headers()

    def do_GET(self):
        self._send_ca() if self._wants_ca() else self._redirect()

    def do_HEAD(self):
        self._send_ca(body=False) if self._wants_ca() else self._redirect()

    def log_message(self, fmt, *args):       # keep it out of stderr's default
        logger.debug("[ca-bootstrap] %s - %s", self.address_string(), fmt % args)


def _start_ca_bootstrap(port: int, ca_path: str, https_port: int) -> None:
    """Serve the CA on `port` in a daemon thread. Never fatal.

    A box must keep playing music if this cannot bind — the interface itself is
    unaffected, only the one-time certificate fetch would be.
    """
    import threading
    if not os.path.isfile(ca_path):
        logger.info("No CA certificate at %s — bootstrap listener not started", ca_path)
        return
    CABootstrapHandler.ca_path = ca_path
    CABootstrapHandler.https_port = https_port
    try:
        srv = ThreadingHTTPServer(("0.0.0.0", port), CABootstrapHandler)
    except OSError as exc:
        logger.warning("CA bootstrap listener could not bind port %d: %s", port, exc)
        return
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    logger.info("CA available at http://<box>:%d/ca.crt (plain HTTP, on purpose)", port)


def run(port, core, use_ssl, cert_file, key_file, ca_port=None, ca_file=None):
    AudiogravityHandler.core_url = core
    server_address = ('0.0.0.0', port)

    # One thread per connection, TLS negotiated in it (AudiogravityServer)
    httpd = _make_server(server_address, use_ssl, cert_file, key_file)

    if use_ssl:
        logger.info(f"Serving HTTPS on 0.0.0.0:{port}, proxying /api to {core}")
        # Only in TLS mode: in plain-HTTP mode there is no CA to hand out, and
        # nothing to bootstrap.
        if ca_port:
            _start_ca_bootstrap(ca_port, ca_file or "ca.crt", port)
    else:
        logger.info(f"Serving HTTP on 0.0.0.0:{port}, proxying /api to {core}")
        
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        logger.info("Server stopping...")
        httpd.server_close()

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Audiogravity Standalone Server')
    parser.add_argument('--port', type=int, default=8080, help='Port to listen on')
    parser.add_argument('--core', type=str, required=True, help='AG core base URL to proxy /api to')
    parser.add_argument('--ssl', action='store_true', help='Enable SSL/TLS')
    parser.add_argument('--cert', type=str, default='ssl/cert.pem', help='Path to SSL certificate')
    parser.add_argument('--key', type=str, default='ssl/key.pem', help='Path to SSL private key')
    parser.add_argument('--ca-port', type=int, default=8081,
                        help='Plain-HTTP port serving only /ca.crt so a device can '
                             'fetch the authority BEFORE it trusts anything (TLS mode '
                             'only; 0 disables)')
    parser.add_argument('--ca-file', type=str, default='ca.crt',
                        help='Path to the public CA certificate to hand out')

    args = parser.parse_args()
    run(args.port, args.core, args.ssl, args.cert, args.key,
        ca_port=args.ca_port, ca_file=args.ca_file)
