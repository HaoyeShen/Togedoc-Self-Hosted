"""Readiness probe for one local process, including planned maintenance."""
import json
import os
from http.client import HTTPConnection


def main():
    connection = HTTPConnection('127.0.0.1', int(os.getenv('PORT', '5180')), timeout=4)
    try:
        connection.request('GET', '/api/health')
        response = connection.getresponse()
        if response.status == 503 and response.getheader('X-Togedoc-Maintenance') == '1':
            return
        health = json.loads(response.read(16384)) if response.status == 200 else {}
        if health.get('ok') is not True or health.get('selfHosted') is not True:
            raise SystemExit('Togedoc is not ready')
    finally:
        connection.close()


if __name__ == '__main__':
    main()
