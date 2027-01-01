"""Operator-authorized browser console for a single self-hosted instance.

A code issued with local filesystem access can be redeemed exactly once.
The regular website account (including team owners) has no admin privilege.
No owner key or ordinary login credential is sent to this API.
"""
import asyncio
import hashlib
import json
import re
import secrets
import time

from aiohttp import web

from .db import now, uid
from .settings import INSTALLERS, organization_name

API = '/admin/api'
COOKIE = 'togedoc_console'
LIFETIME = 30 * 60
CODE_LIFETIME = 5 * 60
MAX_SESSIONS = 16
READS = {'overview', 'accounts', 'invites', 'audit'}
WRITES = {'registration', 'generate_invite', 'revoke_invite', 'disable', 'enable', 'revoke',
          'account_default_limit', 'account_limit', 'maintenance', 'backup'}
BY_ID = {'revoke_invite', 'disable', 'enable', 'revoke', 'account_limit'}


def issue(connection, revoke=False):
    """Run only from the server's CLI, never on a request from the website."""
    if revoke:
        connection.execute("UPDATE console_access SET digest=NULL, expires=0, epoch=epoch+1 WHERE id=1")
        event = 'console_revoke'
        code = None
    else:
        code = secrets.token_hex(16)
        digest = hashlib.sha256(code.encode('ascii')).hexdigest()
        connection.execute('UPDATE console_access SET digest=?,expires=? WHERE id=1',
                           (digest, int(time.time()) + CODE_LIFETIME))
        event = 'console_code'
    connection.execute('INSERT INTO owner_audit VALUES(?,?,?,?)', (uid(), event, '', now()))
    return code


class Console:
    def __init__(self, service):
        self.site = service
        self.db = service.db
        self.sessions = {}
        self.writer = asyncio.Lock()
        self.db.conn.executescript('''
            CREATE TABLE IF NOT EXISTS console_access(
                id INTEGER PRIMARY KEY CHECK(id=1), digest TEXT, expires INTEGER NOT NULL, epoch INTEGER NOT NULL);
            INSERT OR IGNORE INTO console_access VALUES(1,NULL,0,0);
            UPDATE console_access SET digest=NULL,expires=0 WHERE id=1;
        ''')

    def authorize(self, request, code):
        self.site.limit_auth(request)
        if not isinstance(code, str) or not re.fullmatch(r'[a-fA-F0-9]{32}', code.strip()):
            self.site.fail(401, '授权码无效或已过期')
        digest = hashlib.sha256(code.strip().lower().encode('ascii')).hexdigest()
        with self.db.transaction():
            used = self.db.execute('UPDATE console_access SET digest=NULL,expires=0 '
                                   'WHERE id=1 AND digest=? AND expires>?', (digest, int(time.time())))
            if used.rowcount != 1:
                self.site.fail(401, '授权码无效或已过期')
            epoch = self.db.one('SELECT epoch FROM console_access WHERE id=1')['epoch']
            self.db.execute('INSERT INTO owner_audit VALUES(?,?,?,?)', (uid(), 'console_login', '', now()))
        self.sessions.pop(request.cookies.get(COOKIE), None)
        if len(self.sessions) >= MAX_SESSIONS:
            self.sessions.pop(next(iter(self.sessions)))
        token = secrets.token_urlsafe(32)
        self.sessions[token] = (epoch, time.monotonic() + LIFETIME)
        result = web.json_response({'ok': True})
        result.set_cookie(COOKIE, token, httponly=True, samesite='Strict', secure=self.site.secure_cookies,
                          path=API, max_age=LIFETIME)
        return result

    def check(self, request):
        token = request.cookies.get(COOKIE)
        entry = self.sessions.get(token)
        if not entry or time.monotonic() >= entry[1] or entry[0] != self.db.one(
                'SELECT epoch FROM console_access WHERE id=1')['epoch']:
            self.sessions.pop(token, None)
            self.site.fail(401, '请重新授权')
        return int(entry[1] - time.monotonic())

    async def handle(self, request):
        expected = self.site.github.origin or (request.scheme + '://' + request.host)
        if (request.headers.get('Origin') != expected or request.headers.get('X-Togedoc-Console') != '1'
                or request.headers.get('Sec-Fetch-Site', 'same-origin') != 'same-origin'
                or request.content_type != 'application/json'):
            self.site.fail(403, '请求来源不允许')
        raw = bytearray()
        async for block in request.content.iter_chunked(2048):
            raw.extend(block)
            if len(raw) > 4096:
                self.site.fail(413, '请求内容过大')
        payload = json.loads(raw)
        if not isinstance(payload, dict) or not isinstance(payload.get('action'), str):
            self.site.fail(400, '参数格式不正确')
        action = payload['action']
        if action == 'login':
            return self.authorize(request, payload.get('code'))
        if action == 'logout':
            if self.sessions.pop(request.cookies.get(COOKIE), None):
                self.db.execute('INSERT INTO owner_audit VALUES(?,?,?,?)', (uid(), 'console_logout', '', now()))
            result = web.json_response({'ok': True})
            result.del_cookie(COOKIE, path=API)
            return result
        remaining = self.check(request)
        if action not in READS | WRITES:
            self.site.fail(400, '不支持此操作')
        args = payload.get('args', {})
        if not isinstance(args, dict):
            self.site.fail(400, '参数格式不正确')
        if action in BY_ID and (not isinstance(args.get('id'), str) or
                                not re.fullmatch(r'[A-Za-z0-9_-]{1,96}', args['id'])):
            self.site.fail(400, '参数格式不正确')
        if action == 'accounts':
            if type(args.get('offset', 0)) is not int or not 0 <= args.get('offset', 0) <= 10**9:
                self.site.fail(400, '参数格式不正确')
            if not isinstance(args.get('query', ''), str):
                self.site.fail(400, '参数格式不正确')
        try:
            if action == 'overview':
                value = await self.overview()
            elif action in READS:
                value = await self.site.owner.command(action, args)
            elif self.writer.locked():
                self.site.fail(409, '另一项操作正在执行，请稍后重试')
            else:
                async with self.writer:
                    value = await self.site.owner.command(action, args)
        except (ValueError, KeyError):
            self.site.fail(400, '操作未完成，请检查输入并刷新重试')
        return web.json_response({'value': value, 'expiresIn': remaining})

    async def overview(self):
        owner = self.site.owner
        status = await owner.command('status', {})
        invites = self.db.one('SELECT count(*) AS n FROM registration_invites '
                              'WHERE used_by IS NULL AND revoked=0 AND expires>?', (int(time.time()),))
        last_backup = self.db.one("SELECT created FROM owner_audit WHERE action='backup' ORDER BY rowid DESC LIMIT 1")
        packages = self.db.directory / 'downloads'
        available = [key for key, name in INSTALLERS.items() if not packages.is_symlink()
                     and not (packages / name).is_symlink() and (packages / name).is_file()]
        return {**status, 'organization': organization_name(), 'maintenance': owner.maintenance,
                'registrationMode': 'closed' if owner.registration_closed else 'invite' if owner.invite_only else 'open',
                'invitations': invites['n'], 'lastBackup': last_backup and last_backup['created'],
                'clients': available, 'emailVerification': self.site.email_codes.enabled,
                'recent': (await owner.command('audit', {}))[:5]}
