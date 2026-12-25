#!/usr/bin/env python3
"""Probe fixed public Cloudflare edges with SNI verification; no credentials."""
import concurrent.futures
import http.client
import json
import socket
import ssl
import time

HOST = 'hermes-model-relay.altiora-ir.workers.dev'
EDGES = {'dns': None, 'cf1': '104.16.132.229', 'cf2': '104.18.0.1', 'cf3': '162.159.138.232', 'cf4': '188.114.96.2', 'cf5': '172.64.33.45', 'cf6': '1.1.1.1'}


def probe(label, address):
    data = json.dumps({'model':'test','messages':[{'role':'user','content':'x'*50000}]}).encode()
    connection = http.client.HTTPSConnection(HOST, timeout=30, context=ssl.create_default_context())
    if address:
        def connect(_address, timeout, source_address=None):
            return socket.create_connection((address, 443), timeout=timeout, source_address=source_address)
        connection._create_connection = connect
    start = time.monotonic()
    try:
        connection.request('POST', '/v1/chat/completions', data, {'Content-Type':'application/json', 'User-Agent':'Hermes-Model-Relay/1.0'})
        response = connection.getresponse()
        result = 'http' + str(response.status) if response.status in (200,400,401,403,404,413,429,500,502,503,504) else 'httpother'
    except ssl.SSLCertVerificationError:
        result = 'certificate'
    except ssl.SSLError:
        result = 'tls'
    except (socket.timeout, TimeoutError):
        result = 'timeout'
    except http.client.RemoteDisconnected:
        result = 'disconnected'
    except (OSError, http.client.HTTPException):
        result = 'error'
    finally:
        connection.close()
    print('edge_' + label + '=' + result + '_ms' + str(min(60000,round((time.monotonic()-start)*1000))), flush=True)


def main():
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(EDGES)) as executor:
        jobs = [executor.submit(probe, name, address) for name,address in EDGES.items()]
        for job in jobs:
            job.result()
    print('edge_probe=complete')

if __name__ == '__main__':
    main()
