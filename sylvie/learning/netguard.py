"""SSRF guard: only public http(s) addresses."""
from __future__ import annotations

import ipaddress
import socket
import urllib.parse


class BlockedURL(ValueError):
    pass


def check_url(url: str) -> str:
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise BlockedURL("only http(s) URLs are allowed")
    if parsed.username or parsed.password:
        raise BlockedURL("credentials in URL are not allowed")
    try:
        infos = socket.getaddrinfo(parsed.hostname, parsed.port or 443, proto=socket.IPPROTO_TCP)
    except (socket.gaierror, ValueError) as exc:
        raise BlockedURL(f"cannot resolve host: {exc}") from None
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        # getaddrinfo may report IPv4-mapped IPv6 addresses (::ffff:a.b.c.d).
        # Some interpreter versions classify the whole mapped range as
        # non-global regardless of the embedded IPv4, so unwrap first and
        # classify the embedded address. This is version-independent and
        # stays SSRF-safe: a mapped private IPv4 is still blocked.
        mapped = getattr(ip, "ipv4_mapped", None)
        if mapped is not None:
            ip = mapped
        if not ip.is_global or ip.is_multicast:
            raise BlockedURL("private, loopback and link-local addresses are blocked")
    return url
