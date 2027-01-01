"""Personal cloud replicas are isolated from team files and collaboration rooms."""
import asyncio
import base64
import binascii
import json
import re
from aiohttp import web
from pycrdt import Doc, Map
from .db import now
from .keys import USER_KEY

LIMIT = 16 * 1024 * 1024
VECTOR_LIMIT = 65536
MAX_UPDATE_B64 = 4 * ((LIMIT + 2) // 3)
MAX_VECTOR_B64 = 4 * ((VECTOR_LIMIT + 2) // 3)
MAX_POST_BODY = MAX_UPDATE_B64 + MAX_VECTOR_B64 + 65536
MAX_DELETE_BODY = 8192
MAX_RETRIES = 5
KINDS = ('word', 'sheet', 'slide', 'mind', 'board', 'python')


def _fail(service, status, message):
    if hasattr(service, 'fail'):
        service.fail(status, message)
    exc_map = {
        400: web.HTTPBadRequest,
        401: web.HTTPUnauthorized,
        403: web.HTTPForbidden,
        404: web.HTTPNotFound,
        409: web.HTTPConflict,
        413: web.HTTPRequestEntityTooLarge,
    }
    exc = exc_map.get(status, web.HTTPBadRequest)
    if status == 413:
        raise web.HTTPRequestEntityTooLarge(max_size=LIMIT, actual_size=0)
    raise exc(text=message)


async def _read_payload(req, service, max_bytes):
    if (req.content_length or 0) > max_bytes:
        _fail(service, 413, '同步数据过大')
    raw = bytearray()
    async for chunk in req.content.iter_chunked(65536):
        raw.extend(chunk)
        if len(raw) > max_bytes:
            _fail(service, 413, '同步数据过大')
    try:
        payload = json.loads(raw.decode('utf-8'))
    except (UnicodeDecodeError, json.JSONDecodeError):
        _fail(service, 400, '参数格式不正确')
    if not isinstance(payload, dict):
        _fail(service, 400, '参数格式不正确')
    return payload


def _decode_b64(service, value, max_b64, max_raw, label):
    if not isinstance(value, str):
        _fail(service, 400, '参数格式不正确')
    if len(value) > max_b64:
        _fail(service, 413, f'{label}过大')
    try:
        decoded = base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError):
        _fail(service, 400, '同步数据编码无效')
    if len(decoded) > max_raw:
        _fail(service, 413, f'{label}过大')
    return decoded


def register(app, service):
    db = service.db
    db.execute('''CREATE TABLE IF NOT EXISTS replicas(
        owner TEXT, id TEXT, team TEXT NOT NULL, kind TEXT NOT NULL, state BLOB,
        name TEXT NOT NULL, trashed INTEGER DEFAULT 0, updated TEXT NOT NULL, revision INTEGER NOT NULL,
        PRIMARY KEY(owner,id))''')
    if 'parent' not in {row['name'] for row in db.all('PRAGMA table_info(replicas)')}:
        db.execute('ALTER TABLE replicas ADD COLUMN parent TEXT')
    db.execute('CREATE INDEX IF NOT EXISTS replica_team ON replicas(owner,team)')

    def check_session(req, owner):
        if service.user_id(req) != owner:
            _fail(service, 401, '请重新登录')

    async def listing(req):
        owner, team = req[USER_KEY]['id'], req.match_info['team']
        service.member(team, owner)
        return web.json_response(db.all('SELECT id,kind,name,trashed,updated,revision,parent FROM replicas WHERE owner=? AND team=? AND state IS NOT NULL',(owner,team)))

    async def info(req):
        row = db.one('SELECT id,team,kind,name,trashed,updated,revision,parent FROM replicas WHERE owner=? AND id=? AND state IS NOT NULL',(req[USER_KEY]['id'],req.match_info['id']))
        if not row: _fail(service, 404, '云端文档不存在')
        service.member(row['team'],req[USER_KEY]['id'])
        return web.json_response(row)

    async def exchange(req):
        owner, key = req[USER_KEY]['id'], req.match_info['id']
        if not re.fullmatch(r'personal-[a-f0-9-]{36}', key): _fail(service, 400, '文档标识无效')
        payload = await _read_payload(req, service, MAX_DELETE_BODY if req.method == 'DELETE' else MAX_POST_BODY)
        check_session(req, owner)
        if payload.get('owner') != owner: _fail(service, 403, '无权操作此云端文档')
        team, kind = payload.get('team'), payload.get('kind')
        if not isinstance(team, str) or not team or not isinstance(kind, str) or kind not in KINDS:
            _fail(service, 400, '参数格式不正确')
        service.member(team, owner)
        if req.method == 'DELETE':
            with db.transaction():
                check_session(req, owner)
                service.member(team, owner)
                row = db.one(
                    'SELECT team,kind,trashed,state IS NOT NULL AS has_state FROM replicas WHERE owner=? AND id=?',
                    (owner, key),
                )
                if row and (row['team'] != team or row['kind'] != kind):
                    _fail(service, 403, '云端文档类型或团队不匹配')
                if row and not row['has_state']:
                    return web.json_response({'removed': True})
                if not row or not row['trashed']:
                    _fail(service, 409, '请先移入回收站')
                cursor = db.execute(
                    'UPDATE replicas SET state=NULL,name=?,updated=?,revision=revision+1 '
                    'WHERE owner=? AND id=? AND trashed=1 AND state IS NOT NULL',
                    ('', now(), owner, key),
                )
                if cursor.rowcount != 1:
                    _fail(service, 409, '云端文档状态已变更，请刷新后重试')
            return web.json_response({'removed': True})

        update = _decode_b64(service, payload.get('update', ''), MAX_UPDATE_B64, LIMIT, '同步数据')
        vector = _decode_b64(service, payload.get('vector', 'AA=='), MAX_VECTOR_B64, VECTOR_LIMIT, '状态向量')

        for attempt in range(MAX_RETRIES):
            if attempt > 0:
                await asyncio.sleep(0.02 * attempt)
            snapshot = db.one('SELECT team,kind,state,revision FROM replicas WHERE owner=? AND id=?', (owner, key))
            if snapshot and (snapshot['team'] != team or snapshot['kind'] != kind):
                _fail(service, 403, '云端文档类型或团队不匹配')
            if snapshot and snapshot['state'] is None:
                return web.json_response({'removed': True})
            if not snapshot and not update:
                _fail(service, 404, '云端文档不存在')

            def _merge_crdt(prior_state):
                doc = Doc()
                if prior_state:
                    doc.apply_update(prior_state)
                if update:
                    try:
                        doc.apply_update(update)
                    except (ValueError, RuntimeError):
                        return ('error', 400, '同步更新数据无效')
                try:
                    delta = doc.get_update(vector)
                except (ValueError, RuntimeError):
                    return ('error', 400, '状态向量无效')
                state = doc.get_update()
                if len(state) > LIMIT:
                    return ('error', 413, '云端文档超过 16 MB 上限')
                meta = doc.get('file-meta', type=Map)
                name = meta.get('name')
                if not isinstance(name, str) or not 0 < len(name) <= 120:
                    return ('error', 400, '文档名称无效')
                parent = meta.get('parent')
                if parent is not None and (not isinstance(parent, str) or len(parent) > 120 or '\0' in parent):
                    return ('error', 400, '父目录标识无效')
                trashed = int(bool(meta.get('deleted')))
                state_vector = doc.get_state()
                return ('ok', delta, state, name, parent, trashed, state_vector)

            merged = await asyncio.to_thread(_merge_crdt, snapshot['state'] if snapshot else None)
            if merged[0] == 'error':
                _fail(service, merged[1], merged[2])
            _, delta, state, name, parent, trashed, state_vector = merged
            needs_write = not snapshot or (bool(update) and state != snapshot['state'])
            next_revision = (snapshot['revision'] if snapshot else 0) + (1 if needs_write else 0)

            with db.transaction():
                check_session(req, owner)
                service.member(team, owner)
                current = db.one(
                    'SELECT team,kind,revision,state IS NOT NULL AS has_state FROM replicas WHERE owner=? AND id=?',
                    (owner, key),
                )
                if current and (current['team'] != team or current['kind'] != kind):
                    _fail(service, 403, '云端文档类型或团队不匹配')
                if current and not current['has_state']:
                    return web.json_response({'removed': True})
                if (current is None) != (snapshot is None) or (current and current['revision'] != snapshot['revision']):
                    continue
                if needs_write:
                    if current is None:
                        db.execute(
                            'INSERT INTO replicas(owner,id,team,kind,state,name,trashed,updated,revision,parent) '
                            'VALUES(?,?,?,?,?,?,?,?,?,?)',
                            (owner, key, team, kind, state, name, trashed, now(), next_revision, parent),
                        )
                    else:
                        cursor = db.execute(
                            'UPDATE replicas SET state=?,name=?,trashed=?,updated=?,revision=?,parent=? '
                            'WHERE owner=? AND id=? AND revision=? AND state IS NOT NULL',
                            (state, name, trashed, now(), next_revision, parent, owner, key, current['revision']),
                        )
                        if cursor.rowcount != 1:
                            continue
            return web.json_response(dict(
                update=base64.b64encode(delta).decode(),
                revision=next_revision,
                vector=base64.b64encode(state_vector).decode(),
            ))
        _fail(service, 409, '云端文档正在被其他设备同时写入，请重试')

    app.router.add_get('/api/personal/team/{team}',listing)
    app.router.add_get('/api/personal/{id}',info)
    app.router.add_post('/api/personal/{id}',exchange)
    app.router.add_delete('/api/personal/{id}',exchange)
