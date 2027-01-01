"""Shared owner operations and the paired command-line console transport."""
import asyncio
import logging
import base64
import hashlib
import json
import os
import re
import secrets
import shutil
import sqlite3
import time
from pathlib import Path
from aiohttp import web
from .db import encode, now, uid

PATH = '/owner/control'
PAIR_FILE = 'owner-pair.json'


def pair(directory, public):
    from nacl.public import PrivateKey, PublicKey
    PublicKey(base64.b64decode(public,validate=True))
    target = Path(directory) / PAIR_FILE
    if not target.exists():
        key = PrivateKey.generate()
        with os.fdopen(os.open(target,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600),'w') as out:
            json.dump({'server':base64.b64encode(bytes(key)).decode(),'client':public},out)
    config = json.loads(target.read_text())
    if config['client'] != public: raise RuntimeError('Another owner key is already paired')
    server = PrivateKey(base64.b64decode(config['server'])).public_key
    print('SERVER PUBLIC KEY  '+base64.b64encode(bytes(server)).decode())
    print('PAIR FINGERPRINT   '+hashlib.sha256(bytes(server)).hexdigest()[:32])


def generate_invite(connection):
    # The caller commits the invitation and the audit record together.
    alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
    raw = ''.join(secrets.choice(alphabet) for _ in range(20))
    code = '-'.join(raw[i:i+5] for i in range(0, len(raw), 5))
    created = int(time.time())
    key = uid()
    connection.execute('INSERT INTO registration_invites(id,digest,hint,created,expires) VALUES(?,?,?,?,?)',
                       (key, Owner.invite_digest(raw), raw[-5:], created, created + 7*86400))
    connection.execute('INSERT INTO owner_audit VALUES(?,?,?,?)', (uid(), 'generate_invite', key, now()))
    return {'code': code, 'id': key}


class Owner:
    def __init__(self, service):
        self.service, self.db = service, service.db
        self.started = time.time()
        self.db.conn.executescript('''
        CREATE TABLE IF NOT EXISTS owner_settings(name TEXT PRIMARY KEY,value INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS registration_invites(
            id TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, hint TEXT NOT NULL, created INTEGER NOT NULL,
            expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, used_by TEXT);
        CREATE TABLE IF NOT EXISTS owner_receipts(id TEXT PRIMARY KEY,ts INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS owner_audit(id TEXT PRIMARY KEY,action TEXT NOT NULL,target TEXT NOT NULL,created TEXT NOT NULL);
        ''')
        columns = {r['name'] for r in self.db.all('PRAGMA table_info(users)')}
        for name in ('disabled','session_epoch'):
            if name not in columns:
                self.db.execute('ALTER TABLE users ADD COLUMN '+name+' INTEGER NOT NULL DEFAULT 0')
        default = 'open' if service.registration_mode == 'legacy' else 'invite'
        initial = os.getenv('INITIAL_REGISTRATION', default)
        if initial not in ('invite', 'open', 'closed'):
            raise ValueError('INITIAL_REGISTRATION must be invite, open or closed')
        with self.db.transaction():
            self.db.execute("INSERT OR IGNORE INTO owner_settings VALUES('invite_only',?)", (int(initial == 'invite'),))
            self.db.execute("INSERT OR IGNORE INTO owner_settings VALUES('registration_closed',?)", (int(initial == 'closed'),))
        self.maintenance = self.setting('maintenance')
        self.registration_closed = self.setting('registration_closed')
        self.invite_only = self.setting('invite_only')
        self.box = None
        self.public = None
        config = self.db.directory / PAIR_FILE
        if config.exists():
            from nacl.public import Box, PrivateKey, PublicKey
            pair_data = json.loads(config.read_text())
            server = PrivateKey(base64.b64decode(pair_data['server']))
            self.public = base64.b64encode(bytes(server.public_key)).decode()
            self.box = Box(server,PublicKey(base64.b64decode(pair_data['client'])))

    @staticmethod
    def invite_digest(code):
        normalized=code.strip().upper().replace('-','') if isinstance(code,str) else ''
        return hashlib.sha256(normalized.encode()).hexdigest()

    def setting(self,name):
        row=self.db.one('SELECT value FROM owner_settings WHERE name=?',(name,))
        return bool(row and row['value'])

    async def public_key(self,request):
        if not self.public: raise web.HTTPNotFound()
        return web.json_response({'public':self.public},headers={'Cache-Control':'no-store'})

    async def handle(self,request):
        if not self.box or request.headers.get('Origin'): raise web.HTTPForbidden()
        raw=bytearray()
        async for chunk in request.content.iter_chunked(2048):
            raw.extend(chunk)
            if len(raw)>8192: raise web.HTTPBadRequest()
        try:
            packet=json.loads(self.box.decrypt(bytes(raw)))
            nonce=packet['id']
            if packet['purpose']!='owner-request-v1' or not re.fullmatch('[a-f0-9]{32}',nonce) or abs(time.time()-packet['time'])>180:
                raise ValueError()
        except Exception: raise web.HTTPForbidden() from None
        self.db.execute('DELETE FROM owner_receipts WHERE ts<?',(int(time.time())-370,))
        if not self.db.execute('INSERT OR IGNORE INTO owner_receipts VALUES(?,?)',(nonce,int(time.time()))).rowcount:
            raise web.HTTPConflict()
        try:
            value=await self.command(packet['action'],packet.get('args',{}))
            result={'value':value}
        except (ValueError,KeyError) as e: result={'error':str(e)}
        reply={'purpose':'owner-response-v1','id':nonce,**result}
        return web.Response(body=bytes(self.box.encrypt(encode(reply).encode())),content_type='application/octet-stream',headers={'Cache-Control':'no-store'})

    async def command(self,action,args):
        if action=='status':
            count=lambda sql:self.db.conn.execute(sql).fetchone()[0]
            usage=shutil.disk_usage(self.db.directory)
            rooms=self.service.collab.rooms
            return dict(website='维护中' if self.maintenance else '开放',registration='关闭' if self.registration_closed else ('仅限邀请' if self.invite_only else '开放'),invite_only=self.invite_only,
                github_login=self.service.github.enabled,uptime_minutes=int((time.time()-self.started)/60),registered=count('SELECT count(*) FROM users WHERE demo=0'),
                disabled=count('SELECT count(*) FROM users WHERE disabled=1'),teams=count('SELECT count(*) FROM teams'),
                team_documents=count("SELECT count(*) FROM files WHERE deleted=0 AND type!='folder'"),
                cloud_documents=count('SELECT count(*) FROM replicas WHERE trashed=0 AND state IS NOT NULL'),
                editing_connections=sum(len(room.clients) for room in rooms.values()),active_documents=len(rooms),
                storage=self.db.one('SELECT (SELECT coalesce(sum(used),0) FROM account_storage) used, cap defaultCap FROM storage_defaults'),
                disk_free_mb=usage.free//1048576,server_time=now())
        if action=='accounts':
            term='%'+str(args.get('query',''))[:120]+'%'; offset=max(0,int(args.get('offset',0)))
            return self.db.all('SELECT u.id,name,email,disabled,created_at,coalesce(a.used,0) used,a.cap overrideCap,coalesce(a.cap,d.cap) effectiveCap FROM users u CROSS JOIN storage_defaults d LEFT JOIN account_storage a ON a.owner=u.id WHERE demo=0 AND (name LIKE ? OR email LIKE ?) ORDER BY created_at DESC,u.id LIMIT 30 OFFSET ?',(term,term,offset))
        if action=='audit': return self.db.all('SELECT action,target,created FROM owner_audit ORDER BY rowid DESC LIMIT 50')
        if action=='invites':
            rows=self.db.all('SELECT id,hint,created,expires,revoked,used_by IS NOT NULL AS used FROM registration_invites ORDER BY rowid DESC LIMIT 200')
            return {'required':self.invite_only,'closed':self.registration_closed,'items':rows}
        if action=='generate_invite':
            with self.db.transaction():
                return generate_invite(self.db.conn)
        target=''
        if action=='registration':
            # Apply both flags in one transaction. Never briefly open a closed site.
            mode = args.get('mode')
            if mode not in ('open', 'closed', 'invite'):
                raise ValueError('Invalid registration mode')
            closed, invite = mode == 'closed', mode == 'invite'
            with self.db.transaction():
                self.db.execute("INSERT OR REPLACE INTO owner_settings VALUES('invite_only',?)", (int(invite),))
                self.db.execute("INSERT OR REPLACE INTO owner_settings VALUES('registration_closed',?)", (int(closed),))
                self.db.execute('INSERT INTO owner_audit VALUES(?,?,?,?)', (uid(), action, mode, now()))
            self.registration_closed, self.invite_only = closed, invite
            return {'done': True}
        if action=='configure_github':
            self.service.github.configure(args)
        elif action in ('account_default_limit','account_limit'):
            mb=args.get('mib')
            if type(mb) is not int or not 0<=mb<=2**30: raise ValueError('请输入有效的 MiB 整数')
            with self.db.transaction():
                if action=='account_default_limit':
                    self.db.execute('UPDATE storage_defaults SET cap=? WHERE id=1',(mb*1048576,))
                    target=str(mb)+' MiB / 账号'
                else:
                    key=args['id']
                    if not self.db.one('SELECT id FROM users WHERE id=? AND demo=0',(key,)): raise ValueError('账号不存在')
                    cap=None if args.get('inherit') is True else mb*1048576
                    self.db.execute('INSERT INTO account_storage(owner,cap) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET cap=excluded.cap',(key,cap))
                    target=key+' · '+('跟随默认' if cap is None else str(mb)+' MiB')
                self.db.execute('INSERT INTO owner_audit VALUES(?,?,?,?)',(uid(),action,target,now()))
            return {'done':True,'target':target}
        elif action=='revoke_invite':
            target=args['id']
            changed=self.db.execute('UPDATE registration_invites SET revoked=1 WHERE id=? AND used_by IS NULL AND revoked=0',(target,))
            if not changed.rowcount:raise ValueError('邀请码已使用、已撤销或不存在')
        elif action in ('maintenance','registration_closed','invite_only'):
            enabled=args['enabled']
            if not isinstance(enabled,bool): raise ValueError('开关值无效')
            unsaved=[]
            if action=='maintenance' and enabled:
                for room in list(self.service.collab.rooms.values()):
                    self.service.collab._cancel_autosave(room)
                    if room.dirty:
                        try:
                            self.service.collab.save(room,room.file['owner_id'],version='进入维护前保存',require_editor=False)
                        except sqlite3.IntegrityError:
                            try:
                                self.service.collab.save(room,room.file['owner_id'],version=None,require_editor=False)
                            except Exception:
                                logging.exception('Failed to save room %s before maintenance', room.file['id'])
                                unsaved.append(room.file['id'])
                        except Exception:
                            logging.exception('Failed to save room %s before maintenance', room.file['id'])
                            unsaved.append(room.file['id'])
            self.db.execute('INSERT OR REPLACE INTO owner_settings VALUES(?,?)',(action,int(enabled)))
            setattr(self,action,enabled)
            if action=='maintenance' and enabled: await self.service.collab.close()
            target='on' if enabled else 'off'
            if unsaved:
                self.db.execute('INSERT INTO owner_audit VALUES(?,?,?,?)',(uid(),action,target,now()))
                return {'done':True,'target':target,'unsaved':unsaved}
        elif action in ('disable','enable','revoke'):
            target=args['id']
            if not self.db.one('SELECT id FROM users WHERE id=? AND demo=0',(target,)):raise ValueError('账号不存在')
            if action=='revoke': self.db.execute('UPDATE users SET session_epoch=session_epoch+1 WHERE id=?',(target,))
            else:
                with self.db.transaction():
                    if action=='disable':
                        self.db.execute('UPDATE links SET revoked=1 WHERE created_by=? AND revoked=0',(target,))
                    self.db.execute('UPDATE users SET disabled=?,session_epoch=session_epoch+1 WHERE id=?',(int(action=='disable'),target))
            await self.service.collab.revoke_sessions(target,preserve_drafts=True)
        elif action=='backup':
            directory=self.db.directory/'owner-backups';directory.mkdir(exist_ok=True)
            target='documents-'+uid()+'.sqlite'
            src_path=self.db.directory/'togedoc.sqlite'
            dst_path=directory/target
            def _run_backup():
                src=sqlite3.connect(src_path.as_uri()+'?mode=ro',uri=True)
                dst=sqlite3.connect(dst_path)
                try:
                    src.backup(dst)
                    if dst.execute('PRAGMA quick_check').fetchone()[0]!='ok':
                        raise ValueError('备份完整性检查未通过')
                finally:
                    dst.close()
                    src.close()
            await asyncio.to_thread(_run_backup)
        else:raise ValueError('未知操作')
        self.db.execute('INSERT INTO owner_audit VALUES(?,?,?,?)',(uid(),action,target,now()))
        return {'done':True,'target':target}
