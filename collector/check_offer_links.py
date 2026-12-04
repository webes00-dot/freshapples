"""Verify retailer links before publishing and confirm definitive failures."""

from concurrent.futures import ThreadPoolExecutor
import ipaddress
import socket
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


BROKEN = {404, 410}


def link_key(value):
    try:
        parsed = urlsplit(value)
        if (parsed.scheme not in {"http", "https"} or not parsed.hostname
                or parsed.username or parsed.password or parsed.port not in (None, 80, 443)):
            return ""
        authority = parsed.hostname.encode("idna").decode("ascii").lower()
        default_port = 443 if parsed.scheme == "https" else 80
        if parsed.port and parsed.port != default_port:
            authority += f":{parsed.port}"
        path = quote(parsed.path.rstrip("/"), safe="/%:@!$&'()*+,;=-._~[]")
        query = quote(parsed.query, safe="%:@!$&()*+,;=-._~/?[]")
        return f"{parsed.scheme}://{authority}{path}" + (f"?{query}" if query else "")
    except (AttributeError, TypeError, ValueError, UnicodeError):
        return ""


def public_host(host):
    if not host or "." not in host or host.endswith((".local", ".internal")):
        return False
    addresses = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    return bool(addresses) and all(ipaddress.ip_address(row[4][0]).is_global for row in addresses)


class RetailerRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        original = urlsplit(req.full_url)
        target = urlsplit(newurl)
        if not link_key(newurl) or target.hostname != original.hostname or target.scheme != "https":
            raise URLError("Redirect leaves the verified retailer host")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def link_status(url, opener, pace):
    try:
        pace()
        request = Request(url, headers={"User-Agent": "MNtrees-Link-Audit/1.0"})
        with opener.open(request, timeout=7) as response:
            if link_key(response.geturl()) == link_key(url):
                return response.status
            final = urlsplit(response.geturl())
            original = urlsplit(url)
            if (final.hostname == original.hostname and final.path.rstrip("/") == original.path.rstrip("/")
                    and final.query == original.query):
                return response.status
    except HTTPError as error:
        # A 404 after a redirect may describe a different page.
        return error.code if link_key(error.geturl()) == link_key(url) else None
    except (URLError, OSError, ValueError):
        return None


def verify_links(links):
    """Return two-check retirements and URLs that returned a successful response."""
    gate = threading.Lock()
    next_request = {}
    verified_hosts = {}

    def inspect(url):
        host = urlsplit(url).hostname
        with gate:
            known = verified_hosts.get(host)
        if known is None:
            try:
                known = public_host(host)
            except OSError:
                known = False
            with gate:
                verified_hosts[host] = known
        if not known:
            return url, None

        def pace():
            with gate:
                now = time.monotonic()
                start = max(now, next_request.get(host, now))
                next_request[host] = start + 0.15
            if start > now:
                time.sleep(start - now)

        opener = build_opener(RetailerRedirect())
        status = link_status(url, opener, pace)
        if status in BROKEN:
            confirmation = link_status(url, opener, pace)
            if confirmation in BROKEN:
                return url, confirmation
            status = confirmation
        return url, status if status and 200 <= status < 300 else None

    with ThreadPoolExecutor(max_workers=20) as pool:
        results = dict(pool.map(inspect, links))
    broken = {key: status for key, status in results.items() if status in BROKEN}
    healthy = {key for key, status in results.items() if status and 200 <= status < 300}
    return broken, healthy
