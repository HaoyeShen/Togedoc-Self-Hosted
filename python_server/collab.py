import asyncio
import json
import logging
import os
import time
import sqlite3
from .keys import SESSION_CLAIMS_KEY, SESSION_KEY, USER_KEY
from .quota import FULL
from dataclasses import dataclass, field

from aiohttp import WSMsgType, web
from pycrdt import Doc

from .db import encode, now, uid
from .models import make_doc, serialize


def _autosave_debounce_seconds():
    try:
        ms = int(os.getenv('TOGEDOC_AUTOSAVE_DEBOUNCE_MS', '180'))
    except ValueError:
        ms = 180
    return max(0.0, min(ms, 10000) / 1000.0)


def varuint(value):
    result = bytearray()
    while value > 127:
        result.append((value & 127) | 128)
        value >>= 7
    result.append(value)
    return bytes(result)


def buffer(data):
    return varuint(len(data)) + data


MAX_DOC_STATE = 24 * 1024 * 1024


class ProtocolError(ValueError):
    pass


class AccessRevoked(Exception):
    pass


class FileUnavailable(Exception):
    pass


class SocketBudget:
    """Allow short sync bursts while bounding sustained per-connection work."""
    message_burst = 180
    byte_burst = 32 * 1024 * 1024

    def __init__(self, now):
        self.updated = now
        self.messages = self.message_burst
        self.bytes = self.byte_burst

    def accept(self, size, now):
        elapsed = now - self.updated
        self.updated = now
        self.messages = min(self.message_burst, self.messages + 60 * elapsed)
        self.bytes = min(self.byte_burst, self.bytes + 2 * 1024 * 1024 * elapsed)
        if self.messages < 1 or self.bytes < size:
            return False
        self.messages -= 1
        self.bytes -= size
        return True


class Reader:
    def __init__(self, data):
        self.data, self.pos = data, 0

    def integer(self):
        value = 0
        for shift in range(0, 56, 7):
            if self.pos >= len(self.data):
                raise ProtocolError('Truncated message')
            byte = self.data[self.pos]
            self.pos += 1
            value |= (byte & 127) << shift
            if byte < 128:
                return value
        raise ProtocolError('Invalid integer')

    def bytes(self):
        length = self.integer()
        end = self.pos + length
        if end > len(self.data):
            raise ProtocolError('Truncated message')
        result = self.data[self.pos:end]
        self.pos = end
        return result


def awareness_updates(data):
    if len(data) > 256 * 1024:
        raise ProtocolError('Presence message too large')
    reader = Reader(data)
    count = reader.integer()
    if count > 1000:
        raise ProtocolError('Too many presence entries')
    result = []
    for _ in range(count):
        client_id, clock = reader.integer(), reader.integer()
        try:
            state = json.loads(reader.bytes().decode('utf-8'))
            # Validate the same JSON and UTF-8 constraints used by the broadcaster.
            encode(state).encode('utf-8')
        except (ValueError, RecursionError) as exc:
            raise ProtocolError('Invalid presence state') from exc
        if state is not None and not isinstance(state, dict):
            raise ProtocolError('Invalid presence state')
        result.append((client_id, clock, state))
    return result


@dataclass(frozen=True)
class SocketSession:
    user: str
    key: str
    expires: int


@dataclass
class Room:
    file: dict
    doc: Doc
    clients: dict = field(default_factory=dict)
    awareness: dict = field(default_factory=dict)
    clocks: dict = field(default_factory=dict)
    owners: dict = field(default_factory=dict)
    last_version: float = field(default_factory=time.monotonic)
    dirty: bool = False
    save_clients: set = field(default_factory=set)
    sessions: dict = field(default_factory=dict)
    approx_size: int = 0
    auto_save_task: asyncio.Task | None = None
    pending_user: str | None = None

    def active(self, ws):
        session = self.sessions.get(ws)
        return session is not None and session.expires > time.time() and not ws.closed

    async def send(self, ws, data):
        if self.active(ws):
            await ws.send_bytes(data)


class Collaboration:
    def __init__(self, db, permission, user_id):
        self.db, self.permission = db, permission
        self.user_id = user_id
        self.rooms = {}

    def room(self, file):
        if file['id'] not in self.rooms:
            doc = Doc() if file['ystate'] else make_doc(file['type'], json.loads(file['content']))
            if file['ystate']:
                doc.apply_update(file['ystate'])
                approx = len(file['ystate'])
            else:
                approx = len(doc.get_update())
            self.rooms[file['id']] = Room(file, doc, approx_size=approx)
        return self.rooms[file['id']]

    def _cancel_autosave(self, room):
        task = room.auto_save_task
        room.auto_save_task = None
        if task is not None and not task.done():
            task.cancel()

    def _schedule_autosave(self, room, user):
        room.pending_user = user
        self._cancel_autosave(room)
        delay = _autosave_debounce_seconds()
        if delay <= 0:
            return False

        async def _flush_later():
            try:
                await asyncio.sleep(delay)
                if room.auto_save_task is asyncio.current_task():
                    room.auto_save_task = None
                await self._flush_autosave(room)
            except asyncio.CancelledError:
                pass
            except Exception:
                logging.exception('Debounced auto-save failed')
                await self.evict(room.file['id'])

        room.auto_save_task = asyncio.create_task(_flush_later())
        return True

    async def _flush_autosave(self, room, *, require_editor=True):
        if self.rooms.get(room.file['id']) is not room:
            return
        if not room.dirty or not room.file.get('auto_save'):
            return
        user = room.pending_user or room.file['owner_id']
        was_dirty = room.dirty
        quota_full = False
        label = '自动保存' if time.monotonic() - room.last_version > 120 else None
        try:
            self.save(room, user, version=label, require_editor=require_editor)
            if label:
                room.last_version = time.monotonic()
        except AccessRevoked:
            await self._disconnect([room], user)
            return
        except FileUnavailable:
            await self.evict(room.file['id'])
            return
        except sqlite3.IntegrityError as exc:
            if str(exc) != FULL:
                raise
            if label:
                try:
                    self.save(room, user, version=None, require_editor=require_editor)
                except AccessRevoked:
                    await self._disconnect([room], user)
                    return
                except FileUnavailable:
                    await self.evict(room.file['id'])
                    return
                except sqlite3.IntegrityError as inner:
                    if str(inner) != FULL:
                        raise
                    quota_full = True
            else:
                quota_full = True
        if self.rooms.get(room.file['id']) is room:
            if quota_full:
                await self.status(room, ack=6)
            elif room.dirty != was_dirty:
                await self.status(room)

    async def broadcast(self, room, message):
        await asyncio.gather(*(room.send(ws, message) for ws in list(room.clients)), return_exceptions=True)

    def content(self, room):
        return dict(ystate=room.doc.get_update(), content=encode(serialize(room.file['type'], room.doc)))

    def save(self, room, user, *, automatic=None, version=None, require_editor=True):
        should_clear_dirty = room.dirty or bool(version)
        changes = self.content(room) if should_clear_dirty else {}
        if changes:
            changes['updated_at'] = now()
        if automatic is not None:
            changes['auto_save'] = int(automatic)
        if not changes:
            return
        with self.db.transaction():
            fresh = self.db.one('SELECT * FROM files WHERE id=?', (room.file['id'],))
            if not fresh or fresh['deleted'] or fresh['engine'] != 'native':
                raise FileUnavailable()
            if require_editor:
                active = self.db.one('SELECT 1 FROM users WHERE id=? AND disabled=0', (user,))
                if not active or self.permission(fresh, user) != 'edit':
                    raise AccessRevoked()
            assignments = ','.join(k + '=?' for k in changes)
            cursor = self.db.execute(
                f'UPDATE files SET {assignments} WHERE id=? AND deleted=0',
                (*changes.values(), room.file['id']),
            )
            if cursor.rowcount != 1:
                raise FileUnavailable()
            if version:
                self.db.insert('versions', dict(id=uid(), file_id=room.file['id'], user_id=user,
                    label=version, ystate=changes['ystate'], content=changes['content'], created_at=now()))
        room.file.update({**fresh, **changes})
        if 'ystate' in changes:
            room.approx_size = len(changes['ystate'])
        if should_clear_dirty:
            room.dirty = False

    def set_auto_save(self, room, user, enabled):
        with self.db.transaction():
            fresh = self.db.one('SELECT * FROM files WHERE id=?', (room.file['id'],))
            if not fresh or fresh['deleted'] or fresh['engine'] != 'native':
                raise FileUnavailable()
            active = self.db.one('SELECT 1 FROM users WHERE id=? AND disabled=0', (user,))
            if not active or self.permission(fresh, user) != 'edit':
                raise AccessRevoked()
            cursor = self.db.execute(
                'UPDATE files SET auto_save=? WHERE id=? AND deleted=0',
                (int(enabled), room.file['id']),
            )
            if cursor.rowcount != 1:
                raise FileUnavailable()
        room.file.update({**fresh, 'auto_save': int(enabled)})

    async def status(self, room, target=None, ack=0, sequence=0):
        packet = bytes([4, int(bool(room.file['auto_save'])), int(room.dirty), ack]) + varuint(sequence)
        clients = [target] if target else list(room.save_clients)
        await asyncio.gather(*(room.send(ws, packet) for ws in clients), return_exceptions=True)

    def awareness_packet(self, room, ids):
        body = varuint(len(ids))
        for client_id in ids:
            body += varuint(client_id) + varuint(room.clocks.get(client_id, 0))
            body += buffer(encode(room.awareness.get(client_id)).encode('utf-8'))
        return b'\x01' + buffer(body)

    async def refresh_access(self, file_id, user):
        room = self.rooms.get(file_id)
        if room:
            await self._disconnect([room], user)

    async def refresh_team_access(self, team_id, user):
        rooms = [room for room in self.rooms.values() if room.file['team_id'] == team_id]
        await self._disconnect(rooms, user)

    async def revoke_sessions(self, user, key=None, *, preserve_drafts=False):
        await self._disconnect(list(self.rooms.values()), user, key, preserve_drafts=preserve_drafts)

    async def _disconnect(self, rooms, user, key=None, *, preserve_drafts=False):
        closing = []
        for room in rooms:
            matches = [ws for ws, session in room.sessions.items()
                       if session.user == user and (key is None or session.key == key)]
            for ws in matches:
                del room.sessions[ws]
            closing.extend(matches)
            if matches and preserve_drafts and room.dirty:
                self._cancel_autosave(room)
                try:
                    self.save(room, room.file['owner_id'], version='账号会话变更前保存', require_editor=False)
                except Exception:
                    logging.exception('Could not save draft during session revocation')
        await asyncio.gather(*(ws.close(code=4003, message='访问权限已更新'.encode())
                               for ws in closing), return_exceptions=True)

    async def evict(self, file_id):
        room = self.rooms.pop(file_id, None)
        if room:
            self._cancel_autosave(room)
            room.sessions.clear()
            await asyncio.gather(*(ws.close(code=4001, message='文档已更新，请刷新'.encode()) for ws in list(room.clients)), return_exceptions=True)

    async def handle(self, request):
        user = request[USER_KEY]['id']
        key = request.match_info['id']
        file = self.db.one('SELECT id,team_id,deleted,type,engine FROM files WHERE id=?', (key,))
        if not self.permission(file, user) or file['type'] == 'folder' or file['engine'] != 'native':
            raise web.HTTPForbidden()
        ws = web.WebSocketResponse(heartbeat=30, max_msg_size=16*1024*1024)
        await ws.prepare(request)
        # Older browser builds advertise automatic persistence and have no Save button.
        if request.query.get('save') != '1' and request.headers.get('User-Agent','').startswith('Mozilla/'):
            await ws.close(code=4001, message='请刷新页面以更新编辑器'.encode())
            return ws
        file = self.db.one('SELECT * FROM files WHERE id=?', (key,))
        if (self.user_id(request) != user or not self.permission(file, user)
                or file['type'] == 'folder' or file['engine'] != 'native'):
            await ws.close(code=4003, message='请重新登录'.encode())
            return ws
        room = self.room(file)
        session = SocketSession(user, request[SESSION_KEY], request[SESSION_CLAIMS_KEY]['exp'])
        room.clients[ws] = set()
        room.sessions[ws] = session
        try:
            async with asyncio.timeout(max(0, session.expires - time.time())):
                await self.sync(request, room, ws)
        except TimeoutError:
            await ws.close(code=4003, message='登录已过期'.encode())
        finally:
            await self.leave(room, ws)
        return ws

    async def sync(self, request, room, ws):
        file, user = room.file, request[USER_KEY]['id']
        if request.query.get('save') == '1':
            room.save_clients.add(ws)
            await self.status(room, ws)
        await room.send(ws, b'\x00\x00' + buffer(room.doc.get_state()))
        if room.awareness:
            await room.send(ws, self.awareness_packet(room, list(room.awareness)))
        budget = SocketBudget(time.monotonic())
        async for message in ws:
            if not room.active(ws):
                break
            if message.type != WSMsgType.BINARY:
                await ws.close(code=1003, message=b'Binary messages required')
                break
            if not budget.accept(len(message.data), time.monotonic()):
                await ws.close(code=1013, message=b'Please reconnect after a short pause')
                break
            if self.rooms.get(file['id']) is not room: break
            if self.user_id(request) != user:
                await ws.close(code=4003, message='请重新登录'.encode())
                break
            fresh = self.db.one('SELECT id,team_id,deleted,type,engine FROM files WHERE id=?', (file['id'],))
            permission = self.permission(fresh, user)
            if not permission or fresh['type'] == 'folder' or fresh['engine'] != 'native':
                await ws.close(code=4003, message='权限已撤销'.encode())
                break
            try:
                reader = Reader(message.data)
                kind = reader.integer()
                if kind == 0:
                    subtype, data = reader.integer(), reader.bytes()
                    if subtype == 0:
                        try:
                            delta = room.doc.get_update(data)
                        except (ValueError, RuntimeError) as exc:
                            raise ProtocolError('Invalid state vector') from exc
                        await room.send(ws, b'\x00\x01' + buffer(delta))
                    elif subtype in (1, 2) and permission == 'edit':
                        near_limit = room.approx_size + len(data) > MAX_DOC_STATE - 256 * 1024
                        before = room.doc.get_update() if near_limit else None
                        applied = []
                        sub = room.doc.observe(lambda event: applied.append(len(event.update)))
                        try:
                            room.doc.apply_update(data)
                        except (ValueError, RuntimeError) as exc:
                            raise ProtocolError('Invalid update') from exc
                        finally:
                            room.doc.unobserve(sub)
                        changed_doc = bool(applied)
                        if near_limit and changed_doc:
                            state = room.doc.get_update()
                            if len(state) > MAX_DOC_STATE:
                                rebuilt = Doc()
                                rebuilt.apply_update(before)
                                room.doc = rebuilt
                                await ws.close(code=1009, message='文档超过大小上限'.encode())
                                break
                            room.approx_size = len(state)
                        elif changed_doc:
                            room.approx_size += sum(applied)
                        if changed_doc:
                            was_dirty = room.dirty
                            room.dirty = True
                            flush_now = room.file['auto_save'] and not self._schedule_autosave(room, user)
                            await self.broadcast(room, b'\x00\x02' + buffer(data))
                            if flush_now:
                                await self._flush_autosave(room)
                            elif self.rooms.get(file['id']) is room and room.dirty != was_dirty:
                                await self.status(room)
                elif kind == 4:
                    command = reader.integer()
                    if command == 0:
                        await self.status(room, ws, 5, reader.integer())
                    elif command in (1, 2, 3, 4) and permission == 'edit':
                        try:
                            if command == 3:
                                self.set_auto_save(room, user, False)
                            else:
                                self.save(room, user, automatic=True if command == 2 else None,
                                          version='手动保存的版本' if command == 4 else None)
                        except AccessRevoked:
                            await ws.close(code=4003, message='权限已撤销'.encode())
                            break
                        except FileUnavailable:
                            await self.evict(file['id'])
                            break
                        except sqlite3.IntegrityError as exc:
                            if str(exc)!=FULL: raise
                            await self.status(room, ws, 6)
                            continue
                        self._cancel_autosave(room)
                        if self.rooms.get(file['id']) is room:
                            await self.status(room)
                            await self.status(room, ws, command)
                elif kind == 1:
                    updates = awareness_updates(reader.bytes())
                    changed = []
                    for client_id, clock, state in updates:
                        owner = room.owners.get(client_id)
                        if owner is not None and owner is not ws:
                            continue
                        if owner is None:
                            if state is None:
                                continue
                            if len(room.clients[ws]) >= 16:
                                continue
                        prior = room.clocks.get(client_id, -1)
                        if clock > prior or (clock == prior and state is None and client_id in room.awareness):
                            room.clocks[client_id] = clock
                            if state is None:
                                room.awareness.pop(client_id, None)
                                room.owners.pop(client_id, None)
                                room.clients[ws].discard(client_id)
                            else:
                                if 'user' in state:
                                    details = state['user'] if isinstance(state['user'], dict) else {}
                                    state['user'] = {**details, 'id': user, 'name': request[USER_KEY]['name']}
                                room.awareness[client_id] = state
                                room.owners[client_id] = ws
                                room.clients[ws].add(client_id)
                            changed.append(client_id)
                    if changed:
                        packet = self.awareness_packet(room, changed)
                        for client_id in changed:
                            if client_id not in room.owners:
                                room.clocks.pop(client_id, None)
                        await self.broadcast(room, packet)
                elif kind == 3:
                    await room.send(ws, self.awareness_packet(room, list(room.awareness)))
            except ProtocolError:
                await ws.close(code=1002, message=b'Invalid collaboration message')
                break
            except Exception:
                logging.exception('Collaboration message/save failed')
                # Discard the in-memory document after any failure so a failed
                # database write can never be acknowledged on a later update.
                await self.evict(file['id'])
                break

    async def leave(self, room, ws):
        room.save_clients.discard(ws)
        room.sessions.pop(ws, None)
        removed = list(room.clients.pop(ws, set()))
        for client_id in removed:
            room.awareness.pop(client_id, None)
            room.owners.pop(client_id, None)
            room.clocks[client_id] = room.clocks.get(client_id, 0) + 1
        if removed:
            packet = self.awareness_packet(room, removed)
            for client_id in removed:
                room.clocks.pop(client_id, None)
            await self.broadcast(room, packet)
        if not room.clients and self.rooms.get(room.file['id']) is room:
            if room.auto_save_task is not None and room.dirty and room.file.get('auto_save'):
                self._cancel_autosave(room)
                try:
                    await self._flush_autosave(room, require_editor=False)
                except Exception:
                    logging.exception('Could not flush pending auto-save on room close')
            self._cancel_autosave(room)
            self.rooms.pop(room.file['id'], None)

    async def close(self):
        for room in list(self.rooms.values()):
            if room.auto_save_task is not None and room.dirty and room.file.get('auto_save'):
                self._cancel_autosave(room)
                try:
                    await self._flush_autosave(room, require_editor=False)
                except Exception:
                    logging.exception('Could not flush pending auto-save during shutdown')
        for file_id in list(self.rooms):
            await self.evict(file_id)
