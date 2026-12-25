"""Configuration shared by native and container installations."""
import ipaddress
import os
from urllib.parse import urlsplit


INSTALLERS = {
    'mac': 'Togedoc-Harness-Community-macOS.dmg',
    'windows': 'Togedoc-Harness-Community-Windows-x64.exe',
}


def site_origin(value):
    url = urlsplit(value.strip())
    if (url.scheme not in ('http', 'https') or not url.hostname or url.username is not None
            or url.password is not None or url.query or url.fragment or url.path not in ('', '/')
            or any(c.isspace() or c == chr(92) for c in url.netloc)):
        raise ValueError('APP_ORIGIN must be a site URL without credentials, paths or query parameters')
    host = url.hostname.encode('idna').decode().lower()
    if url.scheme == 'http' and host not in ('localhost', '127.0.0.1', '::1'):
        raise ValueError('Use an HTTPS site URL for remote access. HTTP is limited to localhost.')
    if ':' in host:
        host = '[' + host + ']'
    port = url.port
    if port == 0:
        raise ValueError('Invalid port in APP_ORIGIN')
    if port and port != (443 if url.scheme == 'https' else 80):
        host += ':' + str(port)
    return url.scheme + '://' + host


def trusted_proxies():
    return tuple(ipaddress.ip_network(value.strip()) for value in
                 os.getenv('TRUSTED_PROXIES', '').split(',') if value.strip())


def configure():
    os.umask(0o077)
    port = int(os.environ.setdefault('PORT', '5180'))
    origin = site_origin(os.getenv('APP_ORIGIN') or f'http://127.0.0.1:{port}')
    os.environ['APP_ORIGIN'] = origin
    os.environ['COOKIE_SECURE'] = 'true' if origin.startswith('https://') else 'false'
    if os.getenv('SESSION_SECRET') and len(os.environ['SESSION_SECRET'].encode()) < 32:
        raise ValueError('Use a unique random SESSION_SECRET of at least 32 bytes or omit it for automatic generation')
    if os.getenv('REGISTRATION_EMAIL_VERIFY', 'false') not in ('true', 'false'):
        raise ValueError('REGISTRATION_EMAIL_VERIFY must be true or false')
    if os.getenv('REGISTRATION_EMAIL_VERIFY') == 'true':
        if not all(os.getenv(k) for k in ('SMTP_HOST','SMTP_USER','SMTP_PASSWORD','SMTP_FROM')):
            raise ValueError('Email verification requires SMTP_HOST, SMTP_USER, SMTP_PASSWORD and SMTP_FROM')
        if not 1 <= int(os.getenv('SMTP_PORT', '465')) <= 65535:
            raise ValueError('Invalid SMTP_PORT')
