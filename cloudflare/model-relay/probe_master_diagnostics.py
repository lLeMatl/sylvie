#!/usr/bin/env python3
"""Read only fixed content-free diagnostics from the staged Worker on the VPS."""
import json
import os
from pathlib import Path
import re
import stat
import urllib.error
import urllib.request


def main():
    path = Path.home() / '.config/hermes-model-relay/client-secret'
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077
            or info.st_nlink != 1 or path.resolve() != path or info.st_size != 64):
        raise ValueError('Unsafe secret')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as file:
        token = file.read(65).decode('ascii')
    if not re.fullmatch(r'[a-f0-9]{64}', token):
        raise ValueError('Invalid secret')
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    request = urllib.request.Request('https://hermes-model-relay.altiora-ir.workers.dev/v1/master-diagnostics',
        headers={'Authorization': 'Bearer ' + token, 'User-Agent': 'Hermes-Model-Relay/1.0'})
    with opener.open(request, timeout=20) as response:
        raw = response.read(4097)
        if len(raw) > 4096:
            raise ValueError('Oversized response')
        data = json.loads(raw)
    binding = data.get('binding')
    if binding != 'present':
        if binding not in ('missing', 'invalid', 'unavailable'):
            raise ValueError('Invalid binding')
        print('master_binding=' + binding)
        return
    size = data.get('size')
    placeholder = data.get('placeholder')
    assignments, recognized, markers = (data.get(x) for x in ('assignments', 'recognized', 'markers'))
    eq, colon, space, semicolon = (data.get(x) for x in ('eqMarkers', 'colonMarkers', 'spaceMarkers', 'semicolonMarkers'))
    escaped, newlines, carriage = (data.get(x) for x in ('escapedNewlines', 'newlines', 'carriageReturns'))
    if (size not in ('empty', 'small', 'large') or not isinstance(placeholder, bool)
            or not all(type(x) is int and 0 <= x <= 999 for x in (assignments, recognized, markers, eq, colon, space, semicolon))
            or not all(type(x) is bool for x in (escaped, newlines, carriage))):
        raise ValueError('Invalid diagnostics')
    print('master_binding=present size=' + size + ' placeholder=' + str(placeholder).lower() +
          ' assignments=' + str(assignments) + ' recognized=' + str(recognized) + ' markers=' + str(markers) +
          ' eq=' + str(eq) + ' colon=' + str(colon) + ' space=' + str(space) + ' semicolon=' + str(semicolon) + ' escaped=' + str(escaped).lower() +
          ' newlines=' + str(newlines).lower() + ' carriage=' + str(carriage).lower())


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, TypeError, AttributeError, UnicodeError, urllib.error.URLError):
        print('master_diagnostic=failed')
        raise SystemExit(1) from None
