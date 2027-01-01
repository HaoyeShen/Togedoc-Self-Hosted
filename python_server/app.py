import mimetypes
import base64
import errno
import io
import ipaddress
from PIL import Image
import asyncio
import hashlib
import json
import logging
import os
import re
import secrets
import sqlite3
import threading
import time
from collections import OrderedDict, deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
from itertools import islice
from pathlib import Path
from urllib.parse import quote, urlparse

import bcrypt
import jwt
from aiohttp import web

from . import admin, owner, personal, quota, settings
from .github_login import BASE as GITHUB_PATH, GitHubLogin
from .email_codes import EmailCodes
from .human_check import HumanCheck, BASE as HUMAN_PATH
from .collab import AccessRevoked, Collaboration, FileUnavailable
from .db import Database, encode, now, uid
from .formats import EXTENSIONS, IMPORT_EXTENSIONS, MIME, export_file, import_file
from .keys import SESSION_CLAIMS_KEY, SESSION_KEY, USER_KEY
from .models import defaults, make_doc, serialize

QUOTA_ERROR = '文档所有者的云存储空间不足，请清理回收站或联系管理员提高账号上限'
MAX_UPLOAD_BYTES = 25 * 1024 * 1024
MAX_UPLOAD_FIELDS = 16
MAX_FIELD_BYTES = 10000


def _write_file_atomic(target, data, root, cancel_event, state, lock):
    resolved_root = root.resolve()
    resolved_target = target.resolve()
    if resolved_target.parent != resolved_root:
        raise OSError(errno.EINVAL, 'Invalid upload destination')
    tmp = resolved_root / (uid() + '.upload.tmp')
    fd = None
    try:
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'wb') as out:
            fd = None
            out.write(data)
            out.flush()
            os.fsync(out.fileno())
        with lock:
            if cancel_event.is_set():
                return False
            os.replace(tmp, resolved_target)
            tmp = None
            state['placed'] = True
            return True
    finally:
        if fd is not None:
            try:
                os.close(fd)
            except OSError:
                pass
        if tmp is not None:
            try:
                tmp.unlink(missing_ok=True)
            except OSError:
                logging.warning('Failed to remove incomplete upload temp file')


# Team invitations require an administrator. Document invitations require edit
# access, which can come from either the team or a direct document grant.
ISSUER_CAN_SHARE = """EXISTS (
    SELECT 1 FROM users issuer
    LEFT JOIN members m ON m.team_id=links.team_id AND m.user_id=issuer.id
    LEFT JOIN access a ON a.file_id=links.file_id AND a.user_id=issuer.id
    WHERE issuer.id=links.created_by AND issuer.disabled=0 AND (
        (links.file_id IS NULL AND m.role IN ('owner','admin')) OR
        (links.file_id IS NOT NULL AND (m.role IN ('owner','admin','editor') OR a.role='edit'))
    ))"""


class APIError(Exception):
    def __init__(self, status, message, code=None):
        self.status, self.message, self.code = status, message, code


def fail(status, message, code=None):
    raise APIError(status, message, code)


def string(value, minimum=1, maximum=120, trim=True):
    if not isinstance(value, str): fail(400, '参数格式不正确')
    value = value.strip() if trim else value
    if not minimum <= len(value) <= maximum: fail(400, f'文本长度需在 {minimum} 到 {maximum} 字符之间')
    return value


def choice(value, values):
    if value not in values: fail(400, '参数不在允许范围内')
    return value


def boolean(value):
    if not isinstance(value, bool): fail(400, '参数应为布尔值')
    return value


def avatar_image(value):
    if not value: return ''
    prefix = 'data:image/jpeg;base64,'
    if not isinstance(value,str) or len(value)>65536 or not value.startswith(prefix):
        fail(400,'头像格式无效')
    try:
        with Image.open(io.BytesIO(base64.b64decode(value[len(prefix):],validate=True))) as image:
            if image.format != 'JPEG' or max(image.size)>256: fail(400,'头像尺寸过大或格式无效')
            output=io.BytesIO()
            image.convert('RGB').save(output,format='JPEG',quality=85)
        return prefix+base64.b64encode(output.getvalue()).decode('ascii')
    except (ValueError,OSError,Image.DecompressionBombError): fail(400,'无法读取头像')


def safe_user(user):
    return dict(id=user['id'], name=user['name'], avatar=user.get('avatar',''), email='本地体验账户' if user['demo'] else user['email'], demo=bool(user['demo']))


_SHEET_PREVIEW_CELLS = tuple(f'{c}{r}' for c in 'ABCD' for r in range(1, 5))
_SAFE_LINK_RE = re.compile(r'^(https?://|mailto:)', re.I)
_SAFE_IMAGE_DATA_RE = re.compile(r'^data:image/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$')
_LIST_FILE_COLS = (
    "f.id,f.team_id,f.owner_id,f.parent_id,f.name,f.type,f.engine,"
    "CASE WHEN f.type IN ('folder','board') OR f.deleted=1 THEN '{}' ELSE f.content END AS content,"
    "f.original_path,f.original_bytes,f.deleted,f.auto_save,f.office_revision,f.created_at,f.updated_at"
)
_APP_CSP = (
    "base-uri 'none'; object-src 'none'; frame-ancestors 'none'; script-src-attr 'none'; "
    "img-src 'self' data: blob:; media-src 'self' data: blob:; form-action 'self' https://github.com"
)


def _word_preview_lines(nodes):
    if not isinstance(nodes, list):
        return
    for node in nodes:
        if not isinstance(node, dict):
            continue
        children = node.get('content')
        if not isinstance(children, list):
            continue
        if node.get('type') not in ('paragraph', 'heading', 'codeBlock'):
            yield from _word_preview_lines(children)
            continue

        line = ''
        for child in children:
            text = child.get('text') if isinstance(child, dict) else None
            if isinstance(text, str):
                line += text[:160 - len(line)]
                if len(line) == 160:
                    break
        if line.strip():
            yield line


def _compact_preview(kind, raw):
    if kind in ('folder', 'board') or not raw:
        return {}
    try:
        parsed = json.loads(raw) if isinstance(raw, str) else raw
    except (ValueError, TypeError):
        return {}
    if not isinstance(parsed, dict):
        return {}
    if kind == 'python':
        return {'source': str(parsed.get('source') or '')[:320]}
    if kind == 'word':
        lines = islice(_word_preview_lines(parsed.get('content')), 3)
        return {'type': 'doc', 'content': [
            {'type': 'paragraph', 'content': [{'type': 'text', 'text': line}]} for line in lines
        ]}
    if kind == 'sheet':
        cells = parsed.get('cells')
        if not isinstance(cells, dict):
            return {'cells': {}}
        return {'cells': {key: str(cells[key])[:80] for key in _SHEET_PREVIEW_CELLS if key in cells}}
    if kind == 'slide':
        slides = parsed.get('slides')
        if not isinstance(slides, list) or not slides:
            return {'slides': []}
        first = slides[0] if isinstance(slides[0], dict) else {}
        summary = {
            'title': str(first.get('title') or '')[:120],
            'subtitle': str(first.get('subtitle') or '')[:240],
        }
        for key in ('color', 'titleColor', 'bodyColor'):
            if isinstance(first.get(key), str):
                summary[key] = first[key][:32]
        count = min(len(slides), 200)
        return {'slides': [summary] + [{} for _ in range(count - 1)]}
    if kind == 'mind':
        nodes = parsed.get('nodes')
        if not isinstance(nodes, list):
            return {'nodes': []}
        return {'nodes': [{'label': str(n.get('label') or '')[:80]} for n in nodes[:4] if isinstance(n, dict)]}
    return {}


def file_info(file, *, compact=False):
    result = {k:v for k,v in file.items() if k not in ('ystate','binary_path','original_path','content')}
    preview = _compact_preview(file['type'], file.get('content')) if compact else json.loads(file.get('content') or '{}')
    result.update(hasOriginal=bool(file.get('original_path')), preview=preview, favorite=bool(file.get('favorite')))
    if not compact and file['type']=='python': result['preview']={'source':result['preview'].get('source','')[:320]}
    return result


def response(value=None):
    return web.json_response({'ok':True} if value is None else value, dumps=encode)


class Service:
    def __init__(self):
        self.db = Database(os.getenv('DATA_DIR','./data'))
        self.fail = fail
        self.proxies = settings.trusted_proxies()
        self.registration_mode = os.environ.get('REGISTRATION_MODE', 'local')
        if self.registration_mode not in ('local','legacy','github','github-and-email','github-bound'):
            raise ValueError('Invalid REGISTRATION_MODE')
        self.demo = self.registration_mode == 'legacy' and os.getenv('DEMO_ENABLED','false') == 'true'
        self.collab = Collaboration(self.db,self.permission,self.user_id)
        self.rate = OrderedDict()
        self.password_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix='password')
        self.password_jobs = set()
        self.owner = owner.Owner(self)
        self.db.execute(f'UPDATE links SET revoked=1 WHERE revoked=0 AND expires_at>? AND NOT {ISSUER_CAN_SHARE}',(now(),))
        self.email_codes = EmailCodes()
        self.github = GitHubLogin(self, APIError)
        self.human = HumanCheck(self)

    @property
    def github_bound(self):
        return self.registration_mode == 'github-bound'

    @property
    def verified_email_open(self):
        return (self.registration_mode in ('local','github-and-email') and self.email_codes.enabled
                and all(os.getenv(k) for k in ('SMTP_HOST','SMTP_USER','SMTP_PASSWORD','SMTP_FROM')))

    @property
    def secure_cookies(self):
        return os.getenv('COOKIE_SECURE') == 'true' or self.github.origin.startswith('https://')

    def user_id(self, request):
        try:
            token = jwt.decode(request.cookies.get('togedoc_session',''), self.db.secret, algorithms=['HS256'],
                               options={'require':['sub','exp']})
            if token.get('purpose')!='session': return None
            key=token.get('jti')
            if key is None:
                # Older signed sessions predate per-login IDs. Preserve their seven-day lifetime.
                legacy=[token['sub'],token.get('epoch',0),token['exp'],token.get('email_proof')]
                key='legacy:'+hashlib.sha256(encode(legacy).encode('utf-8')).hexdigest()
            user=self.db.one('''SELECT id FROM users WHERE id=? AND disabled=0 AND session_epoch=?
                                AND NOT EXISTS (SELECT 1 FROM revoked_sessions WHERE session_key=?)''',
                             (token['sub'],token.get('epoch',0),key))
            if user:
                request[SESSION_CLAIMS_KEY]=token
                request[SESSION_KEY]=key
                return user['id']
            return None
        except jwt.PyJWTError: return None

    def session(self, user, *, email_proof=None):
        result = response({'user':safe_user(user)})
        claims=dict(purpose='session',sub=user['id'],jti=secrets.token_urlsafe(32),
                    epoch=user.get('session_epoch',0),exp=int(time.time())+7*86400)
        if email_proof: claims['email_proof']=email_proof
        token=jwt.encode(claims,self.db.secret,algorithm='HS256')
        result.set_cookie('togedoc_session',token,max_age=7*86400,httponly=True,samesite='Lax',secure=self.secure_cookies,path='/')
        return result

    async def body(self, request):
        if (request.content_length or 0)>3*1024*1024: fail(413,'请求内容过大')
        value=await request.json()
        if USER_KEY in request and self.user_id(request)!=request[USER_KEY]['id']: fail(401,'请重新登录')
        if not isinstance(value,dict): fail(400,'参数格式不正确')
        return value

    def permission(self, file, user):
        if not file or file['deleted']: return None
        member=self.db.one('SELECT role FROM members WHERE team_id=? AND user_id=?',(file['team_id'],user))
        grant=self.db.one('SELECT role FROM access WHERE file_id=? AND user_id=?',(file['id'],user))
        if (member and member['role']!='viewer') or (grant and grant['role']=='edit'): return 'edit'
        return 'view' if member or grant else None

    def member(self, team, user, edit=False, admin=False):
        member=self.db.one('SELECT * FROM members WHERE team_id=? AND user_id=?',(team,user))
        if not member or (edit and member['role']=='viewer') or (admin and member['role'] not in ('owner','admin')):
            fail(403,'没有操作该团队的权限')
        return member

    def file(self, key, user, edit=False, deleted=False):
        file=self.db.one('SELECT * FROM files WHERE id=?',(key,))
        if not file: fail(404,'文件不存在')
        access=self.permission({**file,'deleted':0} if deleted else file,user)
        if not access or (edit and access!='edit'): fail(403,'没有访问或编辑权限')
        return {**file,'permission':access}

    def event(self, team, user, body):
        self.db.insert('events',dict(id=uid(),team_id=team,user_id=user,body=body,created_at=now()))

    def _discard_file(self, path):
        raw = str(path)
        root = (self.db.directory / 'files').resolve()
        try:
            resolved = Path(raw).resolve()
            if resolved.parent != root:
                return
        except (OSError, ValueError):
            logging.warning('Invalid upload path during cleanup')
            return
        try:
            resolved.unlink(missing_ok=True)
        except OSError:
            logging.exception('Failed to remove orphaned upload; deferring cleanup')
            try:
                self.db.execute('INSERT OR IGNORE INTO discarded_files(path) VALUES (?)', (str(resolved),))
            except sqlite3.Error:
                logging.exception('Failed to record deferred cleanup for orphaned upload')

    def create_file(self, team, user, kind, name, parent=None, template=False, content=None, document_id=None,
                    *, content_text=None, ystate=None, original_path=None, original_bytes=0):
        model = content if content is not None else defaults(kind, template)
        encoded = encode(model) if content_text is None else content_text
        state = make_doc(kind, model).get_update() if ystate is None else ystate
        file = dict(
            id=document_id or uid(), team_id=team, owner_id=user, parent_id=parent,
            name=name, type=kind, engine='native', content=encoded, ystate=state,
            original_path=original_path, original_bytes=original_bytes,
            created_at=now(), updated_at=now(),
        )
        self.db.insert('files', file)
        return self.db.one('SELECT * FROM files WHERE id=?', (file['id'],))

    def create_team(self, user, name, seed=False):
        key=uid()
        with (nullcontext() if self.db.conn.in_transaction else self.db.transaction()):
            self.db.insert('teams',dict(id=key,name=name,created_at=now()))
            self.db.insert('members',dict(team_id=key,user_id=user,role='owner'))
            if seed and self.registration_mode == 'legacy':
                folder=self.create_file(key,user,'folder','产品与设计')
                self.create_file(key,user,'folder','团队知识库')
                for index,(kind,title) in enumerate([('word','欢迎来到 Togedoc'),('slide','把想法变成可能 · 项目提案'),('sheet','团队项目计划与预算'),('mind','下一个好想法'),('word','产品设计原则'),('sheet','每周工作进展')]):
                    file=self.create_file(key,user,kind,title,folder['id'] if index==4 else None,True)
                    if index==0: self.db.insert('favorites',dict(file_id=file['id'],user_id=user))
            self.event(key,user,'创建了团队协作空间')
        return key

    def limit_auth(self, request):
        client = request.remote or 'unknown'
        if self.proxies and request.headers.get('X-Real-IP'):
            try:
                peer = ipaddress.ip_address(client)
                if any(peer in network for network in self.proxies):
                    client = str(ipaddress.ip_address(request.headers['X-Real-IP']))
            except ValueError:
                pass
        timestamp=time.monotonic()
        cutoff=timestamp-900
        # Buckets are ordered by last accepted request; expire only the old prefix.
        while self.rate and next(iter(self.rate.values()))[-1] <= cutoff:
            self.rate.popitem(last=False)
        bucket=self.rate.get(client)
        if bucket is None:
            if len(self.rate)>=10000: fail(429,'验证请求较多，请稍后重试')
            bucket=deque()
            self.rate[client]=bucket
        while bucket and bucket[0]<=cutoff: bucket.popleft()
        if len(bucket)>=80: fail(429,'操作频繁，请稍后重试')
        bucket.append(timestamp)
        self.rate.move_to_end(client)
        return client

    async def password_work(self, operation, *args):
        # Two active workers and up to four waiting jobs share this budget across auth routes.
        if len(self.password_jobs)>=6: fail(429,'登录请求较多，请稍后重试')
        job=asyncio.get_running_loop().run_in_executor(self.password_pool,operation,*args)
        self.password_jobs.add(job)
        job.add_done_callback(self.password_jobs.discard)
        return await asyncio.shield(job)

    async def password_user(self, email, password):
        email=string(email,1,120).lower()
        password=string(password,1,128,False).encode()
        user=self.db.one('SELECT * FROM users WHERE email=?',(email,))
        if not user or not user['password'] or (self.github_bound and (not user.get('github_id') or len(password)>72)):
            fail(401,'邮箱或密码不正确')
        valid=await self.password_work(bcrypt.checkpw,password[:72],user['password'].encode())
        if not valid: fail(401,'邮箱或密码不正确')
        current=self.db.one('SELECT * FROM users WHERE id=?',(user['id'],))
        if not current or current['disabled'] or current['session_epoch']!=user['session_epoch'] or current['password']!=user['password'] or current['email']!=email:
            fail(403,'账号登录状态已变更，请重新登录')
        return current

    async def auth(self, request):
        route=request.match_info['action']
        if self.registration_mode not in ('local','legacy') and route in ('register','email-code','demo','login'):
            if route=='demo' or (route=='login' and self.registration_mode=='github') or (route in ('email-code','register') and not self.verified_email_open):
                fail(403,'请使用 GitHub 登录或注册')
        origin = urlparse(request.headers.get('Origin', ''))
        if route in ('register', 'login', 'demo', 'email-code') and os.getenv('COOKIE_SECURE') == 'true' and origin.scheme == 'http':
            hostname = (origin.hostname or '').rstrip('.')
            loopback = hostname in ('localhost', '::1') or hostname.endswith('.localhost') or bool(re.fullmatch(r'127(?:\.\d{1,3}){3}', hostname))
            if not loopback:
                fail(403, '请通过 HTTPS 登录或创建账号')
        if route=='logout':
            user=self.user_id(request)
            if user:
                key=request[SESSION_KEY]
                claims=request[SESSION_CLAIMS_KEY]
                with self.db.transaction():
                    self.db.execute('DELETE FROM revoked_sessions WHERE expires<=?',(int(time.time()),))
                    self.db.execute('INSERT OR IGNORE INTO revoked_sessions VALUES(?,?)',(key,claims['exp']))
                self.github.email_proofs.pop(claims.get('email_proof'),None)
                await self.collab.revoke_sessions(user,key)
            result=response(); result.del_cookie('togedoc_session',path='/'); return result
        client = self.limit_auth(request)
        if route=='demo':
            if not self.demo or self.owner.invite_only or self.owner.registration_closed: fail(403,'体验模式未启用')
            if self.user_id(request): return response()
            user=dict(id=uid(),name='林一',email=f'demo-{uid()}@local.invalid',demo=1,created_at=now())
            self.db.insert('users',user); self.create_team(user['id'],'我的创意空间',True)
            return self.session(user)
        body=await self.body(request)
        local = self.registration_mode == 'local'
        if route == 'login' and (self.github_bound or local):
            if not self.human.consume(request,body.get('challenge'),body.get('answer'),'login'):
                fail(403,'人机验证错误或已过期，请换一张再试')
        if route == 'register' and local and not self.email_codes.enabled:
            if not self.human.consume(request,body.get('challenge'),body.get('answer'),'signup'):
                fail(403,'人机验证错误或已过期，请换一张再试')
        email=string(body.get('email'),0,120,False).lower()
        password=string(body.get('password',''),0,128,False)
        if local and len(password.encode()) > 72:
            fail(400,'密码最多为 72 个 UTF-8 字节')
        if route=='login':
            return self.session(await self.password_user(email,password))
        if route not in ('register','email-code'): fail(404,'接口不存在')
        if self.owner.registration_closed: fail(403,'目前已暂停新账号注册')
        if not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',email): fail(400,'邮箱格式不正确')
        if self.email_codes.enabled and not re.fullmatch(r"[a-z0-9_+%.\-]+@[a-z0-9.\-]+\.[a-z]{2,63}",email):
            fail(400,'请输入一个有效邮箱地址')
        if route=='register':
            string(password,8,128,False); name=string(body.get('name'),1,32)
        if self.db.one('SELECT id FROM users WHERE email=?',(email,)): fail(409,'该邮箱已注册')
        avatar=avatar_image(body.get('avatar'))
        digest=self.owner.invite_digest(body.get('inviteCode',''))
        if self.owner.invite_only and not self.db.one('SELECT id FROM registration_invites WHERE digest=? AND used_by IS NULL AND revoked=0 AND expires>?',(digest,int(time.time()))):
            fail(403,'请填写有效且未使用的注册邀请码')
        if route=='email-code':
            if self.verified_email_open and not self.human.consume(request,body.get('challenge'),body.get('answer'),'email'):
                fail(403,'人机验证错误或已过期，请换一张再试')
            if not self.email_codes.enabled: fail(404,'本站未启用邮箱验证码')
            await self.email_codes.issue(email, client, fail)
            return response()
        if self.email_codes.enabled: self.email_codes.check(email, body.get('emailCode'), fail)
        hashed=(await self.password_work(bcrypt.hashpw,password.encode()[:72],bcrypt.gensalt(12))).decode()
        with self.db.transaction():
            if self.email_codes.enabled: self.email_codes.check(email, body.get('emailCode'), fail)
            prior=self.db.one('SELECT * FROM users WHERE id=?',(self.user_id(request),))
            key=prior['id'] if prior and prior['demo'] else uid()
            if self.owner.registration_closed: fail(403,'目前已暂停新账号注册')
            if self.owner.invite_only:
                redeemed=self.db.execute('UPDATE registration_invites SET used_by=? WHERE digest=? AND used_by IS NULL AND revoked=0 AND expires>?',(key,digest,int(time.time())))
                if not redeemed.rowcount: fail(403,'请填写有效且未使用的注册邀请码')
            if prior and prior['demo']:
                user={**prior,'name':name,'email':email,'password':hashed,'demo':0,'avatar':avatar}
                self.db.update('users',prior['id'],dict(name=name,email=email,password=hashed,avatar=avatar,demo=0))
            else:
                user=dict(id=key,name=name,email=email,password=hashed,avatar=avatar,demo=0,created_at=now())
                self.db.insert('users',user); self.create_team(user['id'],name+'的团队',True)
        self.email_codes.pending.pop(email, None)
        return self.session(user)

    def account_summary(self, user):
        storage=quota.usage(self.db, user['id'])
        return dict(user=safe_user(user),storage=storage,storageLimitLabel=storage['limitLabel'],teams=self.db.all('SELECT t.*,m.role FROM teams t JOIN members m ON t.id=m.team_id WHERE m.user_id=?',(user['id'],)),office=False,demoEnabled=self.demo)

    async def me(self, request):
        return response(self.account_summary(request[USER_KEY]))

    async def profile(self, request):
        user = request[USER_KEY]
        if request.method == 'GET':
            return response(dict(user=safe_user(user),passwordLogin=bool(user['password']),emailVerification=self.email_codes.enabled,githubEmailVerification=self.github_bound and not self.email_codes.enabled))
        body = await self.body(request)
        updates = {}
        sending = request.path.endswith('/email-code')
        if 'name' in body: updates['name'] = string(body['name'],1,32)
        if 'avatar' in body: updates['avatar'] = avatar_image(body['avatar'])
        email = string(body.get('email',user['email']),1,120).lower()
        changing = email != user['email']
        subject = 'profile:'+user['id']+':'+email
        if sending and not changing: fail(400,'请先输入新邮箱')
        if changing:
            client=self.limit_auth(request)
            if user['demo']: fail(403,'请先注册正式账号')
            if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+",email): fail(400,'邮箱格式不正确')
            if self.github_bound and not self.email_codes.enabled:
                self.github.require_verified_email(request,user,email)
            if user['password']:
                password=string(body.get('password',''),0,128,False)
                if (self.github_bound or self.registration_mode=='local') and len(password.encode())>72: fail(403,'当前密码不正确')
                if not await self.password_work(bcrypt.checkpw,password.encode()[:72],user['password'].encode()):
                    fail(403,'当前密码不正确')
            else:
                token=jwt.decode(request.cookies.get('togedoc_session',''),self.db.secret,algorithms=['HS256'])
                if not user.get('github_id') or token['exp']-7*86400 < time.time()-600:
                    fail(403,'请重新使用 GitHub 登录，并在 10 分钟内修改邮箱')
            if self.db.one('SELECT id FROM users WHERE email=?',(email,)): fail(409,'该邮箱已被使用')
            if sending:
                if not self.email_codes.enabled: fail(400,'本站未启用邮箱验证码')
                await self.email_codes.issue(email,client,fail,subject=subject)
                return response()
            if self.email_codes.enabled: self.email_codes.check(subject,body.get('emailCode'),fail)
            updates['email']=email
        with self.db.transaction():
            current=self.db.one('SELECT * FROM users WHERE id=?',(self.user_id(request),))
            if not current or current['id']!=user['id']: fail(401,'请重新登录')
            if changing and current['email']!=user['email']: fail(409,'邮箱已更改，请重新打开个人资料')
            if changing and self.github_bound and not self.email_codes.enabled:
                self.github.require_verified_email(request,current,email)
            if updates: self.db.update('users',user['id'],updates)
        if changing:
            self.email_codes.pending.pop(subject,None)
            self.github.email_proofs.pop(request[SESSION_CLAIMS_KEY].get('email_proof'),None)
        return response({'user':safe_user({**current,**updates})})

    async def teams(self, request):
        body=await self.body(request)
        return response({'id':self.create_team(request[USER_KEY]['id'],string(body.get('name'),1,60))})

    async def team_resource(self, request):
        team,user=request.match_info['id'],request[USER_KEY]['id']; resource=request.match_info['resource']
        caller=self.member(team,user)
        if resource=='files':
            files=self.db.all(f'SELECT {_LIST_FILE_COLS},v.file_id AS favorite FROM files f LEFT JOIN favorites v ON f.id=v.file_id AND v.user_id=? WHERE f.team_id=? ORDER BY f.updated_at DESC',(user,team))
            return response([file_info(file, compact=True) for file in files])
        if resource=='members':
            rows=self.db.all('SELECT u.id,u.name,u.avatar,u.email,u.demo,m.role FROM members m JOIN users u ON u.id=m.user_id WHERE m.team_id=?',(team,))
            is_admin=caller['role'] in ('owner','admin')
            formatted=[]
            for m in rows:
                info=safe_user(m)
                if not is_admin and m['id']!=user:
                    info['email']=''
                info['role']=m['role']
                formatted.append(info)
            return response(formatted)
        if resource=='activity':
            return response(self.db.all('SELECT e.*,u.name FROM events e LEFT JOIN users u ON e.user_id=u.id WHERE e.team_id=? ORDER BY e.created_at DESC LIMIT 30',(team,)))
        fail(404,'接口不存在')

    async def team_member(self, request):
        team,target=request.match_info['id'],request.match_info['uid']
        role=None
        if request.method=='PATCH':
            body=await self.body(request); role=choice(body.get('role'),('admin','editor','viewer'))
        self.member(team,request[USER_KEY]['id'],admin=True)
        with self.db.transaction():
            member=self.db.one('SELECT role FROM members WHERE team_id=? AND user_id=?',(team,target))
            if member and member['role']=='owner': fail(403,'不能修改或移除所有者')
            if role:
                if not member: fail(403,'成员不存在')
                self.db.execute('UPDATE members SET role=? WHERE team_id=? AND user_id=?',(role,team,target))
            else: self.db.execute('DELETE FROM members WHERE team_id=? AND user_id=?',(team,target))
            if member and role!=member['role']:
                self.restrict_invitations(team,target,block_old=role in (None,'viewer'))
        await self.collab.refresh_team_access(team,target)
        return response()

    async def shared(self, request):
        return response([file_info(f, compact=True) for f in self.db.all(f'SELECT {_LIST_FILE_COLS},a.role AS permission FROM files f JOIN access a ON f.id=a.file_id WHERE a.user_id=? AND f.deleted=0',(request[USER_KEY]['id'],))])

    def parent(self, parent, user, team, current=None):
        if parent is None: return
        p=self.file(string(parent),user,True)
        if p['team_id']!=team or p['type']!='folder' or p['id']==current: fail(400,'目标文件夹无效')
        seen={current} if current else set()
        while p:
            if p['id'] in seen: fail(400,'不能移入子文件夹')
            seen.add(p['id'])
            p=self.db.one('SELECT * FROM files WHERE id=?',(p['parent_id'],)) if p['parent_id'] else None

    def generated_content(self, kind, model):
        if not isinstance(model,dict) or len(encode(model).encode())>1024*1024:
            fail(400,'生成的文件无效或过大')
        def require(ok):
            if not ok: fail(400,'生成的文件内容不符合所选格式')
        def entries(key,limit):
            rows=model.get(key)
            require(isinstance(rows,list) and 1<=len(rows)<=limit and all(isinstance(r,dict) for r in rows))
            return rows
        if kind=='python':
            string(model.get('source'),1,180000,False)
            require('\0' not in model['source'])
            return {'source':model['source']}
        if kind=='board':
            from .board import validate
            entries('objects',150)
            return validate(model)
        if kind=='mind':
            entries('nodes',500)
            return import_file(encode(model).encode(),'mind.json')[1]
        if kind=='slide':
            slides=entries('slides',200)
            ids=set()
            for slide in slides:
                key=string(slide.get('id'),1,80)
                require(key not in ids and isinstance(slide.get('title'),str) and isinstance(slide.get('subtitle',''),str))
                if 'image' in slide and slide['image'] and (not isinstance(slide['image'],str) or not _SAFE_IMAGE_DATA_RE.fullmatch(slide['image'])):
                    slide.pop('image', None)
                ids.add(key)
            return {'slides':slides}
        if kind=='sheet':
            extras=model.get('extraSheets',[])
            require(isinstance(extras,list) and len(extras)<30)
            for sheet in [model,*extras]:
                require(isinstance(sheet,dict) and type(sheet.get('rows')) is int and 1<=sheet['rows']<=1000)
                require(type(sheet.get('columns')) is int and 1<=sheet['columns']<=100)
                cells=sheet.get('cells')
                require(isinstance(cells,dict) and all(re.fullmatch(r'[A-Z]{1,2}[1-9][0-9]{0,3}',k) and isinstance(v,str) for k,v in cells.items()))
            return model
        if kind=='word':
            require(model.get('type')=='doc')
            stack=[(n,1) for n in entries('content',12000)]
            count=0
            while stack:
                node,depth=stack.pop()
                count+=1
                require(isinstance(node,dict) and depth<48 and count<=30000 and isinstance(node.get('type'),str))
                children=node.get('content',[])
                require(isinstance(children,list))
                if node['type']=='text':
                    require(isinstance(node.get('text'),str))
                    if isinstance(node.get('marks'),list):
                        cleaned=[]
                        for mark in node['marks']:
                            if not isinstance(mark,dict) or not isinstance(mark.get('type'),str): continue
                            if mark['type']=='link':
                                href=(mark.get('attrs') or {}).get('href') if isinstance(mark.get('attrs'),dict) else None
                                if not isinstance(href,str) or not _SAFE_LINK_RE.match(href.strip()): continue
                            cleaned.append(mark)
                        node['marks']=cleaned
                elif node['type']=='image':
                    src=(node.get('attrs') or {}).get('src') if isinstance(node.get('attrs'),dict) else None
                    if not isinstance(src,str) or not _SAFE_IMAGE_DATA_RE.fullmatch(src):
                        node['type']='paragraph'; node.pop('attrs',None); node['content']=[]
                stack.extend((child,depth+1) for child in children)
            return {'type':'doc','content':model['content']}
        fail(400,'此类型不支持生成文件')

    async def new_file(self, request):
        b=await self.body(request); user=request[USER_KEY]['id']; team=string(b.get('teamId'))
        self.member(team,user,True); parent=b.get('parentId'); self.parent(parent,user,team)
        kind=choice(b.get('type'),('word','sheet','slide','mind','board','python','folder')); name=string(b.get('name'))
        template=boolean(b.get('template',False))
        content=self.generated_content(kind,b['initialContent']) if 'initialContent' in b else None
        creation=b.get('creationId')
        if creation is not None and (content is None or not isinstance(creation,str) or not re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}',creation)):
            fail(400,'无效的生成请求')
        with self.db.transaction():
            if self.user_id(request)!=user: fail(401,'请重新登录')
            self.member(team,user,True); self.parent(parent,user,team)
            existing=self.db.one('SELECT * FROM files WHERE id=?',(creation,)) if creation else None
            if existing:
                if existing['owner_id']!=user or existing['team_id']!=team or existing['type']!=kind or existing['deleted']: fail(409,'文件已变更，请重新打开文件库')
                return response(file_info(existing))
            file=self.create_file(team,user,kind,name,parent,template,content,creation)
            self.event(team,user,f'创建了「{name}」')
        return response(file_info(file))

    async def file_resource(self, request):
        user,key=request[USER_KEY]['id'],request.match_info['id']
        if request.method in ('GET','HEAD'): return response(file_info(self.file(key,user)))
        b=await self.body(request)
        with self.db.transaction():
            if self.user_id(request)!=user: fail(401,'请重新登录')
            file=self.file(key,user,True,True); values={'updated_at':now()}
            if 'name' in b: values['name']=string(b['name'])
            if 'parentId' in b:
                self.parent(b['parentId'],user,file['team_id'],key); values['parent_id']=b['parentId']
            if 'deleted' in b:
                deleted=boolean(b['deleted'])
                if file['type']=='folder' and deleted and self.db.one('SELECT id FROM files WHERE parent_id=? AND deleted=0',(key,)): fail(400,'请先移出或删除文件夹内的文件')
                values['deleted']=int(deleted)
                if not deleted and file['parent_id'] and not self.db.one('SELECT id FROM files WHERE id=? AND deleted=0',(file['parent_id'],)):
                    values['parent_id'] = None
            assignments=','.join(k+'=?' for k in values)
            cursor=self.db.execute(f'UPDATE files SET {assignments} WHERE id=?',(*values.values(),key))
            if cursor.rowcount!=1: fail(404,'文件不存在')
            if 'deleted' in b:
                self.event(file['team_id'],user,('移至回收站' if b['deleted'] else '恢复了')+f'「{file["name"]}」')
        if 'deleted' in b:
            await self.collab.evict(key)
        return response()

    async def purge(self, request):
        user, key = request[USER_KEY]['id'], request.match_info['id']
        with self.db.transaction():
            if self.user_id(request)!=user: fail(401,'请重新登录')
            file = self.file(key, user, True, True)
            member = self.member(file['team_id'], user, edit=True)
            if member['role'] not in ('owner', 'admin') and file['owner_id'] != user:
                fail(403, '只有文件创建者或团队管理员可以永久删除')
            if not file['deleted']: fail(409, '仅可永久删除回收站中的文件')
            paths = {file['original_path'], file['binary_path']}
            paths.update(v['binary_path'] for v in self.db.all('SELECT binary_path FROM versions WHERE file_id=?',(key,)))
            self.db.execute('UPDATE files SET parent_id=NULL WHERE parent_id=?', (key,))
            for table in ('favorites','access','links','comments','versions','local_imports'):
                self.db.execute(f'DELETE FROM {table} WHERE file_id=?', (key,))
            self.db.execute('DELETE FROM invite_cutoffs WHERE team_id=? AND file_id=?',(file['team_id'],key))
            removed = self.db.execute('DELETE FROM files WHERE id=? AND deleted=1', (key,))
            if removed.rowcount != 1: fail(404, '文件不存在')
            self.event(file['team_id'], user, f'永久删除了「{file["name"]}」')
            for raw in paths - {None, ''}:
                path = Path(raw).resolve()
                referenced = self.db.one('SELECT id FROM files WHERE binary_path=? OR original_path=? UNION ALL SELECT id FROM versions WHERE binary_path=? LIMIT 1',(raw,raw,raw))
                if not referenced and path.parent == (self.db.directory/'files').resolve():
                    self.db.execute('INSERT OR IGNORE INTO discarded_files(path) VALUES (?)', (raw,))
        await self.collab.evict(key)
        self.db.cleanup_discarded_files()
        return response()

    async def access(self, request):
        role=None
        if request.method=='PATCH':
            b=await self.body(request); role=choice(b.get('role'),('view','edit'))
        file=self.file(request.match_info['id'],request[USER_KEY]['id'],True)
        if request.method in ('GET','HEAD'): return response(self.db.all('SELECT u.id,u.name,u.demo,a.role FROM access a JOIN users u ON u.id=a.user_id WHERE a.file_id=?',(file['id'],)))
        target=request.match_info['uid']
        with self.db.transaction():
            prior=self.db.one('SELECT role FROM access WHERE file_id=? AND user_id=?',(file['id'],target))
            if role:
                self.db.execute('UPDATE access SET role=? WHERE file_id=? AND user_id=?',(role,file['id'],target))
            else: self.db.execute('DELETE FROM access WHERE file_id=? AND user_id=?',(file['id'],target))
            if prior and prior['role']!=role and role!='edit':
                self.restrict_invitations(file['team_id'],target,file['id'])
        await self.collab.refresh_access(file['id'],target); return response()

    async def favorite(self, request):
        key,user=request.match_info['id'],request[USER_KEY]['id']; self.file(key,user)
        prior=self.db.one('SELECT * FROM favorites WHERE file_id=? AND user_id=?',(key,user))
        if prior: self.db.execute('DELETE FROM favorites WHERE file_id=? AND user_id=?',(key,user))
        else: self.db.insert('favorites',dict(file_id=key,user_id=user))
        return response({'favorite':not prior})

    async def duplicate(self, request):
        user=request[USER_KEY]['id']; key=request.match_info['id']
        with self.db.transaction():
            if self.user_id(request)!=user: fail(401,'请重新登录')
            f=self.file(key,user); self.member(f['team_id'],user,True)
            parent=f['parent_id']
            if parent and not self.db.one('SELECT id FROM files WHERE id=? AND deleted=0',(parent,)):
                parent=None
            created=self.create_file(f['team_id'],user,f['type'],f['name']+' · 副本',parent,content=json.loads(f['content']))
        return response(file_info(created))

    async def upload(self, request):
        user=request[USER_KEY]['id']
        reader=await request.multipart(); fields={}; data=None; filename=''
        total=0
        async for part in reader:
            if part.name=='file':
                if data is not None: fail(400,'一次只能上传一个文件')
                if 'teamId' in fields:
                    if self.user_id(request)!=user: fail(401,'请重新登录')
                    self.member(string(fields['teamId']),user,True)
                filename=part.filename or 'file'; chunks=[]
                while chunk:=await part.read_chunk():
                    total+=len(chunk)
                    if total>MAX_UPLOAD_BYTES: fail(413,'文件不能超过 25 MB')
                    chunks.append(chunk)
                data=b''.join(chunks)
            else:
                if not part.name or len(fields)>=MAX_UPLOAD_FIELDS: fail(400,'参数过多或格式不正确')
                chunks=[]; size=0
                while chunk:=await part.read_chunk():
                    size+=len(chunk)
                    if size>MAX_FIELD_BYTES: fail(400,'参数过长')
                    chunks.append(chunk)
                fields[part.name]=b''.join(chunks).decode('utf-8')
        if self.user_id(request)!=user: fail(401,'请重新登录')
        team=string(fields.get('teamId')); self.member(team,user,True)
        parent=fields.get('parentId') or None; self.parent(parent,user,team)
        if data is None: fail(400,'请选择文件')
        ext=Path(filename).suffix.lower()
        if ext not in IMPORT_EXTENSIONS:
            fail(400,'不支持的文件格式')
        if not quota.check_fit(self.db,user,len(data)):
            fail(507,QUOTA_ERROR,code=quota.FULL)
        try: kind,content=await asyncio.to_thread(import_file,data,filename)
        except Exception:
            logging.exception('Office import failed'); fail(400,'无法读取此文件，请确认文件格式正确且未加密')
        if self.user_id(request)!=user: fail(401,'请重新登录')
        self.member(team,user,True)
        self.parent(parent,user,team)
        try:
            content_text,ystate=await asyncio.to_thread(lambda: (encode(content), make_doc(kind,content).get_update()))
        except (ValueError,TypeError,KeyError):
            logging.exception('Imported document serialization failed')
            fail(400,'无法读取此文件，请确认文件格式正确且未加密')
        projected=len(data)+len(content_text.encode('utf-8'))+len(ystate)
        if not quota.check_fit(self.db,user,projected):
            fail(507,QUOTA_ERROR,code=quota.FULL)
        name=Path(filename).stem[:120] or '未命名文件'
        files_root=(self.db.directory/'files').resolve()
        path=(files_root/(uid()+'-original'+ext)).resolve()
        if path.parent!=files_root: fail(400,'文件名无效')
        cancel_event=threading.Event()
        write_state={'placed':False}
        write_lock=threading.Lock()
        try:
            try:
                wrote=await asyncio.to_thread(_write_file_atomic,path,data,files_root,cancel_event,write_state,write_lock)
            except OSError as exc:
                logging.exception('Upload disk write failed (errno=%s)',exc.errno)
                if exc.errno in (errno.ENOSPC,errno.EDQUOT):
                    fail(507,'服务器磁盘空间不足，上传未完成，请稍后重试')
                fail(500,'文件写入失败，请稍后重试')
            if not wrote:
                fail(500,'文件写入未完成，请重试')
            with self.db.transaction():
                if self.user_id(request)!=user: fail(401,'请重新登录')
                self.member(team,user,True)
                self.parent(parent,user,team)
                file=self.create_file(
                    team,user,kind,name,parent,content=content,
                    content_text=content_text,ystate=ystate,
                    original_path=str(path),original_bytes=len(data),
                )
                self.event(team,user,f'上传了「{name}」')
        except BaseException:
            with write_lock:
                cancel_event.set()
                placed=write_state['placed']
            if placed:
                self._discard_file(path)
            raise
        return response(file_info(file))

    async def download(self, request):
        file=self.file(request.match_info['id'],request[USER_KEY]['id'])
        if file['type']=='folder': fail(400,'文件夹不支持下载')
        original=request.query.get('original')=='1' and file['original_path']
        if original:
            files_root=(self.db.directory/'files').resolve()
            path=Path(original).resolve()
            if path.parent!=files_root or not path.is_file(): fail(404,'原文件不存在')
            try:
                data=await asyncio.to_thread(path.read_bytes)
            except FileNotFoundError:
                fail(404,'原文件不存在')
            ext=path.suffix; content_type='application/octet-stream'
        else:
            room=self.collab.rooms.get(file['id']) if request.query.get('draft')=='1' else None
            content=serialize(file['type'],room.doc) if room else json.loads(file['content'])
            data=await asyncio.to_thread(export_file,file['type'],content)
            ext='.'+EXTENSIONS[file['type']]; content_type=MIME[file['type']]
        if self.user_id(request)!=request[USER_KEY]['id']: fail(401,'请重新登录')
        self.file(file['id'],request[USER_KEY]['id'])
        filename = file['name'] if file['name'].lower().endswith(ext.lower()) else file['name']+ext
        return web.Response(body=data,content_type=content_type,headers={'Content-Disposition':"attachment; filename*=UTF-8''"+quote(filename,safe='')})

    async def office(self, request):
        self.file(request.match_info['id'],request[USER_KEY]['id']); fail(400,'完整 Office 编辑服务尚未启用')

    async def comments(self, request):
        b=await self.body(request) if request.method in ('POST','PATCH') else None
        user,key=request[USER_KEY]['id'],request.match_info['id']
        if request.method in ('GET','HEAD'):
            self.file(key,user,False)
            return response(self.db.all('SELECT c.*,u.name FROM comments c JOIN users u ON c.user_id=u.id WHERE c.file_id=? ORDER BY c.created_at',(key,)))
        if request.method=='POST':
            file=self.file(key,user,False)
            cid=uid()
            self.db.insert('comments',dict(id=cid,file_id=key,user_id=user,body=string(b.get('body'),1,3000),created_at=now()))
            self.event(file['team_id'],user,f'评论了「{file["name"]}」')
            return response(dict(id=cid))
        cid=request.match_info['cid']
        if request.method=='DELETE':
            file=self.file(key,user,False)
            row=self.db.one('SELECT * FROM comments WHERE id=? AND file_id=?',(cid,key))
            if not row: fail(404,'评论不存在')
            member=self.db.one('SELECT role FROM members WHERE team_id=? AND user_id=?',(file['team_id'],user))
            role=member['role'] if member else None
            if row['user_id']!=user and file['owner_id']!=user and role not in ('owner','admin'):
                fail(403,'只能删除自己发表的评论')
            self.db.execute('DELETE FROM comments WHERE id=? AND file_id=?',(cid,key))
            return response()
        # PATCH: support editing own comment body and/or toggling resolved status (requires edit permission)
        row=self.db.one('SELECT * FROM comments WHERE id=? AND file_id=?',(cid,key))
        if 'body' in b and 'resolved' not in b:
            self.file(key,user,False)
            if not row: fail(404,'评论不存在')
            if row['user_id']!=user: fail(403,'只能编辑自己发表的评论')
            self.db.execute('UPDATE comments SET body=? WHERE id=? AND file_id=?',(string(b.get('body'),1,3000),cid,key))
            return response()
        self.file(key,user,True)
        if not row: fail(404,'评论不存在')
        if 'body' in b:
            if row['user_id']!=user: fail(403,'只能编辑自己发表的评论')
            self.db.execute('UPDATE comments SET body=?,resolved=? WHERE id=? AND file_id=?',(string(b.get('body'),1,3000),int(boolean(b.get('resolved'))),cid,key))
        else:
            self.db.execute('UPDATE comments SET resolved=? WHERE id=? AND file_id=?',(int(boolean(b.get('resolved'))),cid,key))
        return response()

    def version(self, file, user, label):
        self.db.insert('versions',dict(id=uid(),file_id=file['id'],user_id=user,label=label,content=file['content'],ystate=file['ystate'],binary_path=file['binary_path'],created_at=now()))

    async def versions(self, request):
        vid=request.match_info.get('vid')
        b=await self.body(request) if not vid and request.method=='POST' else None
        user,key=request[USER_KEY]['id'],request.match_info['id']; file=self.file(key,user,request.method=='POST')
        if not vid:
            if request.method in ('GET','HEAD'): return response(self.db.all('SELECT v.id,v.label,v.created_at,u.name FROM versions v LEFT JOIN users u ON v.user_id=u.id WHERE v.file_id=? ORDER BY v.created_at DESC LIMIT 80',(key,)))
            label=string(b.get('label') or '手动保存的版本',0,80) or '手动保存的版本'
            if self.user_id(request)!=user: fail(401,'请重新登录')
            room=self.collab.rooms.get(key)
            if room:
                try:
                    self.collab.save(room,user,version=label)
                except AccessRevoked:
                    fail(403,'没有访问或编辑权限')
                except FileUnavailable:
                    fail(404,'文件不存在')
                if self.collab.rooms.get(key) is room:
                    await self.collab.status(room)
            else:
                with self.db.transaction():
                    if self.user_id(request)!=user: fail(401,'请重新登录')
                    fresh=self.file(key,user,True)
                    self.version(fresh,user,label)
            return response()
        v=self.db.one('SELECT * FROM versions WHERE id=? AND file_id=?',(vid,key))
        if not v: fail(404,'版本不存在')
        if request.method in ('GET','HEAD'): return response(dict(id=v['id'],label=v['label'],created_at=v['created_at'],preview=json.loads(v['content'] or '{}'),office=bool(v['binary_path'])))
        if file['engine']!='native': fail(409,'此版本暂不支持恢复 Office 文件')
        current = self.collab.rooms.get(key)
        backup_content = self.collab.content(current) if current and current.dirty else None
        with self.db.transaction():
            if self.user_id(request)!=user: fail(401,'请重新登录')
            fresh=self.file(key,user,True)
            if fresh['engine']!='native': fail(409,'此版本暂不支持恢复 Office 文件')
            v=self.db.one('SELECT * FROM versions WHERE id=? AND file_id=?',(vid,key))
            if not v: fail(404,'版本不存在')
            use_draft=backup_content is not None and self.collab.rooms.get(key) is current
            self.version({**fresh,**backup_content} if use_draft else fresh,user,'恢复前自动备份')
            updated=self.db.execute(
                'UPDATE files SET content=?,ystate=?,updated_at=?,office_revision=? WHERE id=? AND deleted=0',
                (v['content'],v['ystate'],now(),fresh['office_revision']+1,key),
            )
            if updated.rowcount!=1: fail(404,'文件不存在')
        await self.collab.evict(key)
        return response()

    def restrict_invitations(self, team, user, file_id=None, *, block_old=True):
        # Called in the same transaction as the membership or direct grant change.
        if block_old:
            self.db.execute('INSERT OR REPLACE INTO invite_cutoffs(team_id,file_id,user_id) VALUES(?,?,?)',
                            (team,file_id or '',user))
        scope = ' AND file_id=?' if file_id else ''
        args = (team,user,file_id) if file_id else (team,user)
        self.db.execute(f'UPDATE links SET revoked=1 WHERE team_id=? AND created_by=? AND revoked=0{scope} AND NOT {ISSUER_CAN_SHARE}',args)

    async def links(self, request):
        user=request[USER_KEY]['id']; key=request.match_info.get('id')
        if key:
            link=self.db.one('SELECT * FROM links WHERE id=?',(key,))
            if not link: fail(404,'链接不存在')
            if request.method=='DELETE':
                if link['file_id']: self.file(link['file_id'],user,True)
                else: self.member(link['team_id'],user,admin=True)
                self.db.update('links',key,{'revoked':1}); return response()
            available=self.db.one(f'''SELECT 1 FROM links WHERE id=? AND revoked=0 AND expires_at>?
                AND {ISSUER_CAN_SHARE} AND NOT EXISTS (
                    SELECT 1 FROM invite_cutoffs c WHERE c.team_id=links.team_id AND c.user_id=?
                    AND c.file_id IN ('',coalesce(links.file_id,'')) AND c.revision>links.revision)''',
                (key,now(),user))
            if not available: fail(404,'邀请已过期或撤销')
            file=self.db.one('SELECT * FROM files WHERE id=? AND deleted=0',(link['file_id'],)) if link['file_id'] else None
            if link['file_id'] and not file: fail(404,'文件已删除')
            if request.method in ('GET','HEAD'):
                team=self.db.one('SELECT * FROM teams WHERE id=?',(link['team_id'],))
                return response(dict(team=team['name'],role=link['role'],**({'file':file['name'],'fileId':file['id']} if file else {})))
            if file:
                granted=self.permission(file,user)
                if granted is None or (granted=='view' and link['role']=='edit'):
                    self.db.execute('''INSERT INTO access(file_id,user_id,role) VALUES(?,?,?)
                        ON CONFLICT(file_id,user_id) DO UPDATE SET role=excluded.role''',(file['id'],user,link['role']))
            elif not self.db.one('SELECT * FROM members WHERE team_id=? AND user_id=?',(link['team_id'],user)):
                self.db.insert('members',dict(team_id=link['team_id'],user_id=user,role='editor' if link['role']=='edit' else 'viewer'))
                self.event(link['team_id'],user,'加入了团队')
            return response({'teamId':link['team_id'],'fileId':link['file_id']})
        if request.method in ('GET','HEAD'):
            file_id=request.query.get('fileId'); team=request.query.get('teamId')
            if file_id:
                self.file(file_id,user,True); rows=self.db.all(f'SELECT id,role,expires_at FROM links WHERE file_id=? AND revoked=0 AND expires_at>? AND {ISSUER_CAN_SHARE}',(file_id,now()))
            else:
                self.member(team,user,admin=True); rows=self.db.all(f'SELECT id,role,expires_at FROM links WHERE team_id=? AND file_id IS NULL AND revoked=0 AND expires_at>? AND {ISSUER_CAN_SHARE}',(team,now()))
            return response(rows)
        b=await self.body(request); team=b.get('teamId'); file_id=b.get('fileId'); role=choice(b.get('role','view'),('edit','view'))
        if file_id: team=self.file(file_id,user,True)['team_id']
        else: self.member(string(team),user,admin=True)
        key=secrets.token_hex(24); expires=(datetime.now(timezone.utc)+timedelta(days=7)).isoformat(timespec='milliseconds').replace('+00:00','Z')
        self.db.execute('''INSERT INTO links(id,team_id,file_id,role,created_by,expires_at,revision)
            SELECT ?,?,?,?,?,?,coalesce(max(revision),0) FROM invite_cutoffs''',(key,team,file_id,role,user,expires))
        return response({'id':key,'path':'/join/'+key})


def create_app():
    service=Service()
    console = admin.Console(service)
    console_paths = ('/admin', '/admin/', '/admin/index.html', admin.API)

    @web.middleware
    async def middleware(request, handler):
        try:
            # Operators need the console and its local assets to end maintenance.
            if (service.owner.maintenance and request.path not in (owner.PATH, owner.PATH+'/key', '/favicon.svg', *console_paths)
                    and not request.path.startswith('/assets/')):
                if request.path == '/api/health':
                    return web.json_response({'ok':False, 'maintenance':True}, status=503,
                                             headers={'X-Togedoc-Maintenance':'1','Cache-Control':'no-store'})
                if request.path.startswith(('/api/','/collab/')): fail(503,'网站维护中，请稍后再来')
                return web.Response(text='网站维护中，请稍后再来。',status=503,headers={'Cache-Control':'no-store'})
            api=request.path.startswith('/api/')
            collab=request.path.startswith('/collab/')
            if api or collab:
                if request.path.startswith('/api/auth/') and request.method=='POST':
                    # Legacy avatar registration accepts a 64 KiB data URL.
                    size=96*1024 if request.path=='/api/auth/register' else 8192
                    if (request.content_length or 0)>size: fail(413,'登录请求过大')
                    request=request.clone(client_max_size=size)
                origin=request.headers.get('Origin')
                if (request.method not in ('GET','HEAD','OPTIONS') or collab) and origin:
                    expected=service.github.origin or (request.scheme+'://'+request.host)
                    if origin!=expected: fail(403,'请求来源不允许')
                if not (request.path in ('/api/health','/api/bootstrap') or request.path.startswith('/api/auth/')):
                    user=service.db.one('SELECT * FROM users WHERE id=?',(service.user_id(request),))
                    if not user: fail(401,'请先登录')
                    request[USER_KEY]=user
            result=await handler(request)
        except APIError as exc:
            payload = {'error': exc.message}
            if exc.code:
                payload['code'] = exc.code
            result = web.json_response(payload, status=exc.status, dumps=encode)
        except (json.JSONDecodeError,UnicodeError,KeyError,TypeError,ValueError) as exc:
            logging.warning('Invalid request: %s',type(exc).__name__)
            result=web.json_response({'error':'参数或文件格式不正确'},status=400,dumps=encode)
        except web.HTTPException as exc: result=exc
        except sqlite3.IntegrityError as exc:
            full = str(exc) == quota.FULL
            payload = {'error':QUOTA_ERROR,'code':quota.FULL} if full else {'error':'数据已存在，请刷新后重试'}
            result=web.json_response(payload,status=507 if full else 409,dumps=encode)
        except sqlite3.OperationalError as exc:
            logging.exception('Database operational failure')
            detail = str(exc).lower()
            if 'disk is full' in detail or 'database is full' in detail:
                result=web.json_response({'error':'服务器磁盘空间不足，写入未完成，请稍后重试或联系管理员'},status=507,dumps=encode)
            else:
                result=web.json_response({'error':'数据库暂时繁忙或不可用，请稍后重试'},status=503,dumps=encode)
        except Exception:
            logging.exception('Request failed'); result=web.json_response({'error':'服务暂时出现问题，请重试'},status=500,dumps=encode)
        if not result.prepared:
            result.headers['X-Content-Type-Options']='nosniff'
            result.headers.setdefault('Referrer-Policy', 'no-referrer')
            result.headers.setdefault('X-Frame-Options', 'DENY')
            # Never resolve embedded document media or fonts on a third-party server.
            # Explicit model requests use fetch. Python has its own isolated worker policy.
            result.headers.setdefault('Content-Security-Policy',
                "base-uri 'none'; object-src 'none'; frame-ancestors 'none'; "
                "img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; "
                "style-src 'self' 'unsafe-inline'; form-action 'self'")
            if request.path.startswith('/api/'): result.headers['Cache-Control']='no-store'
            if request.path in console_paths:
                result.headers['Cache-Control'] = 'no-store'
                result.headers['Content-Security-Policy'] = (
                    "default-src 'none'; script-src 'self'; connect-src 'self'; "
                    "img-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; "
                    "base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'")
                result.headers['Cross-Origin-Opener-Policy'] = 'same-origin'
                result.headers['Cross-Origin-Resource-Policy'] = 'same-origin'

        return result
    app=web.Application(middlewares=[middleware],client_max_size=26*1024*1024)
    personal.register(app,service)
    quota.install(service.db)
    app.router.add_post(admin.API, console.handle)
    app.router.add_post(owner.PATH,service.owner.handle)
    app.router.add_get(owner.PATH+'/key',service.owner.public_key)
    index=Path(os.getenv('DIST_DIR','dist'))/'index.html'
    entry_match=re.search(r'<script(?=[^>]*\btype="module")[^>]*src="(/assets/[^"]+)"',index.read_text(encoding='utf-8')) if index.exists() else None
    def site_policy():
        return dict(ok=True, selfHosted=True, organization=settings.organization_name(), localCaptcha=service.registration_mode=='local', githubBound=service.github_bound, githubOnly=service.registration_mode in ('github','github-and-email') and not service.verified_email_open, emailCaptcha=service.verified_email_open, humanVerification=service.registration_mode != 'legacy', githubLogin=service.github.enabled, entry=entry_match.group(1) if entry_match else None, office=False, demo=service.demo and not service.owner.invite_only and not service.owner.registration_closed, emailVerification=service.email_codes.enabled, inviteOnly=service.owner.invite_only, registrationClosed=service.owner.registration_closed, secureCookies=os.getenv('COOKIE_SECURE') == 'true')
    async def health(request):
        return response(site_policy())
    async def bootstrap(request):
        user_id=service.user_id(request)
        user=service.db.one('SELECT * FROM users WHERE id=?',(user_id,)) if user_id else None
        return response({'policy':site_policy(),'session':service.account_summary(user) if user else None})
    installers = settings.INSTALLERS
    downloads = service.db.directory / 'downloads'

    def available_installer(platform):
        name = installers.get(platform)
        if not name or downloads.is_symlink():
            return None
        path = downloads / name
        return path if not path.is_symlink() and path.is_file() else None

    async def desktop_packages(request):
        return response({key: name for key, name in installers.items() if available_installer(key)})

    async def desktop_package(request):
        path = available_installer(request.match_info['platform'])
        if not path:
            fail(404, '请联系站点管理员获取安装包')
        return web.FileResponse(path, headers={'Content-Disposition': f'attachment; filename="{path.name}"'})

    app.router.add_get('/api/desktop-packages', desktop_packages)
    app.router.add_get('/api/desktop-packages/{platform}', desktop_package)

    # A desktop launch receipt contains no account data and expires after one minute.
    desktop_receipts = {}
    launch_id = re.compile(r'[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}')
    async def desktop_opened(request):
        service.limit_auth(request)
        key = (await service.body(request)).get('id')
        if not isinstance(key,str) or not launch_id.fullmatch(key): fail(400,'打开请求无效')
        current = time.monotonic()
        while desktop_receipts:
            oldest=next(iter(desktop_receipts))
            if desktop_receipts[oldest]>current and len(desktop_receipts)<2048: break
            del desktop_receipts[oldest]
        desktop_receipts.pop(key,None)
        desktop_receipts[key]=current+60
        return response()
    async def desktop_status(request):
        return response({'opened':desktop_receipts.pop(request.match_info['id'],0)>time.monotonic()})
    app.router.add_post('/api/auth/desktop-opened',desktop_opened)
    app.router.add_get('/api/desktop-launch/{id}',desktop_status)
    app.router.add_get('/api/health',health)
    app.router.add_get('/api/bootstrap',bootstrap)
    app.router.add_get(HUMAN_PATH+'/signup',service.human.signup)
    app.router.add_get(HUMAN_PATH+'/email',service.human.email)
    app.router.add_get(HUMAN_PATH+'/login',service.human.login)
    app.router.add_get(HUMAN_PATH+'/{purpose:github|email|signup|login}/{id}/{kind:image|audio}',service.human.media)
    app.router.add_get(GITHUB_PATH+'/start',service.github.start)
    app.router.add_post(GITHUB_PATH+'/start',service.github.start)
    app.router.add_get(GITHUB_PATH+'/callback',service.github.callback)
    app.router.add_get(GITHUB_PATH+'/confirm',service.github.confirm)
    app.router.add_post(GITHUB_PATH+'/confirm',service.github.confirm)
    app.router.add_post(GITHUB_PATH+'/exchange',service.github.exchange)
    app.router.add_post('/api/auth/{action}',service.auth)
    app.router.add_get('/api/me',service.me)
    app.router.add_get('/api/me/profile',service.profile)
    app.router.add_post('/api/me/profile',service.profile)
    app.router.add_post('/api/me/profile/email-code',service.profile)
    app.router.add_post('/api/teams',service.teams)
    app.router.add_get('/api/teams/{id}/{resource}',service.team_resource)
    app.router.add_patch('/api/teams/{id}/members/{uid}',service.team_member)
    app.router.add_delete('/api/teams/{id}/members/{uid}',service.team_member)
    app.router.add_get('/api/shared',service.shared)
    app.router.add_post('/api/files',service.new_file)
    app.router.add_post('/api/upload',service.upload)
    app.router.add_get('/api/files/{id}',service.file_resource)
    app.router.add_patch('/api/files/{id}',service.file_resource)
    app.router.add_delete('/api/files/{id}',service.purge)
    app.router.add_get('/api/files/{id}/access',service.access)
    app.router.add_patch('/api/files/{id}/access/{uid}',service.access)
    app.router.add_delete('/api/files/{id}/access/{uid}',service.access)
    for route,handler in [('favorite',service.favorite),('duplicate',service.duplicate)]: app.router.add_post('/api/files/{id}/'+route,handler)
    app.router.add_get('/api/files/{id}/download',service.download)
    app.router.add_get('/api/files/{id}/office',service.office)
    app.router.add_get('/api/files/{id}/comments',service.comments)
    app.router.add_post('/api/files/{id}/comments',service.comments)
    app.router.add_patch('/api/files/{id}/comments/{cid}',service.comments)
    app.router.add_delete('/api/files/{id}/comments/{cid}',service.comments)
    app.router.add_get('/api/files/{id}/versions',service.versions)
    app.router.add_post('/api/files/{id}/versions',service.versions)
    app.router.add_get('/api/files/{id}/versions/{vid}',service.versions)
    app.router.add_post('/api/files/{id}/versions/{vid}/restore',service.versions)
    app.router.add_get('/api/links',service.links)
    app.router.add_post('/api/links',service.links)
    app.router.add_get('/api/links/{id}',service.links)
    app.router.add_delete('/api/links/{id}',service.links)
    app.router.add_post('/api/links/{id}/join',service.links)
    app.router.add_get('/collab/{id}',service.collab.handle)
    dist=Path(os.getenv('DIST_DIR','dist')).resolve()
    async def static(request):
        if request.path in console_paths[:3]:
            entry = dist / 'admin' / 'index.html'
            if not entry.is_file():
                raise web.HTTPNotFound()
            return web.FileResponse(entry)
        if request.path.startswith('/admin/'):
            raise web.HTTPNotFound()
        path=(dist/request.match_info['path']).resolve()
        if request.path.startswith(('/api/','/collab/')) or not path.is_relative_to(dist): raise web.HTTPNotFound()
        if path.is_file():
            hashed = path.parent==dist/'assets' and re.fullmatch(r'.+-[A-Za-z0-9_-]{8}\.(?:js|css|wasm|woff2)',path.name)
            headers={'Cache-Control':'public, max-age=31536000, immutable' if hashed else 'no-cache','Vary':'Accept-Encoding'}
            if path.parent==dist/'assets' and path.suffix in ('.js','.css','.wasm','.svg'):
                accept = request.headers.get('Accept-Encoding', '')
                content_type = mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
                if path.suffix == '.js':
                    content_type = 'application/javascript; charset=utf-8'
                elif path.suffix == '.css':
                    content_type = 'text/css; charset=utf-8'
                for enc, ext in (('br', '.br'), ('gzip', '.gz')):
                    if enc in accept:
                        compressed = path.with_name(path.name + ext)
                        if compressed.is_file():
                            return web.FileResponse(compressed, headers={**headers, 'Content-Encoding': enc, 'Content-Type': content_type})
            return web.FileResponse(path,headers=headers)
        if request.path.startswith('/assets/'):
            raise web.HTTPNotFound()
        if (dist/'index.html').is_file(): return web.FileResponse(dist/'index.html',headers={'Cache-Control':'no-cache'})
        raise web.HTTPNotFound()
    app.router.add_get('/{path:.*}',static)
    async def shutdown(app):
        await service.collab.close()
    async def close(app):
        await asyncio.to_thread(service.password_pool.shutdown,wait=True,cancel_futures=True)
        service.db.close()
    app.on_shutdown.append(shutdown)
    app.on_cleanup.append(close)
    return app


if __name__=='__main__':
    settings.configure()
    logging.basicConfig(level=logging.INFO,format='%(asctime)s %(levelname)s %(message)s')
    web.run_app(create_app(),host=os.getenv('HOST','127.0.0.1'),port=int(os.getenv('PORT','5180')),access_log=None)
