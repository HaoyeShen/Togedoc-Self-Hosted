import json
import logging
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4


def now():
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def uid():
    return str(uuid4())


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


class Database:
    def __init__(self, directory):
        self.directory = Path(directory).resolve()
        self.directory.mkdir(parents=True, exist_ok=True)
        (self.directory / 'files').mkdir(exist_ok=True)
        self.conn = sqlite3.connect(self.directory / 'togedoc.sqlite', isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute('PRAGMA journal_mode=WAL')
        self.conn.execute('PRAGMA busy_timeout=5000')
        self.conn.executescript('''
CREATE TABLE IF NOT EXISTS discarded_files(path TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS revoked_sessions(session_key TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS revoked_sessions_expiry ON revoked_sessions(expires);
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,name TEXT NOT NULL,password TEXT,demo INTEGER DEFAULT 0,created_at TEXT);
CREATE TABLE IF NOT EXISTS teams(id TEXT PRIMARY KEY,name TEXT,created_at TEXT);
CREATE TABLE IF NOT EXISTS members(team_id TEXT,user_id TEXT,role TEXT,PRIMARY KEY(team_id,user_id));
CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,team_id TEXT,owner_id TEXT,parent_id TEXT,name TEXT,type TEXT,engine TEXT DEFAULT 'native',content TEXT,ystate BLOB,binary_path TEXT,original_path TEXT,office_revision INTEGER DEFAULT 1,deleted INTEGER DEFAULT 0,created_at TEXT,updated_at TEXT);
CREATE INDEX IF NOT EXISTS files_team_index ON files(team_id);
CREATE TABLE IF NOT EXISTS favorites(file_id TEXT,user_id TEXT,PRIMARY KEY(file_id,user_id));
CREATE TABLE IF NOT EXISTS access(file_id TEXT,user_id TEXT,role TEXT,PRIMARY KEY(file_id,user_id));
CREATE TABLE IF NOT EXISTS links(id TEXT PRIMARY KEY,team_id TEXT,file_id TEXT,role TEXT,created_by TEXT,expires_at TEXT,revoked INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS links_scope ON links(team_id,file_id);
CREATE INDEX IF NOT EXISTS links_issuer ON links(created_by,team_id);
CREATE TABLE IF NOT EXISTS invite_cutoffs(
    revision INTEGER PRIMARY KEY AUTOINCREMENT, team_id TEXT NOT NULL,
    file_id TEXT NOT NULL, user_id TEXT NOT NULL, UNIQUE(team_id,file_id,user_id));
CREATE TABLE IF NOT EXISTS comments(id TEXT PRIMARY KEY,file_id TEXT,user_id TEXT,body TEXT,resolved INTEGER DEFAULT 0,created_at TEXT);
CREATE INDEX IF NOT EXISTS comments_file_index ON comments(file_id);
CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY,file_id TEXT,user_id TEXT,label TEXT,content TEXT,ystate BLOB,binary_path TEXT,created_at TEXT);
CREATE INDEX IF NOT EXISTS versions_file_index ON versions(file_id);
CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,team_id TEXT,user_id TEXT,body TEXT,created_at TEXT);
CREATE INDEX IF NOT EXISTS events_team_index ON events(team_id);
CREATE TABLE IF NOT EXISTS local_imports(team_id TEXT,source_key TEXT,source_file_id TEXT,file_id TEXT,imported_at TEXT,PRIMARY KEY(team_id,source_key,source_file_id));
''')
        if 'auto_save' not in {row[1] for row in self.conn.execute('PRAGMA table_info(files)')}:
            self.conn.execute('ALTER TABLE files ADD COLUMN auto_save INTEGER NOT NULL DEFAULT 0')
        if 'avatar' not in {row[1] for row in self.conn.execute('PRAGMA table_info(users)')}:
            self.execute("ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT ''")
        if 'revision' not in {row[1] for row in self.conn.execute('PRAGMA table_info(links)')}:
            self.execute('ALTER TABLE links ADD COLUMN revision INTEGER NOT NULL DEFAULT 0')
        self.cleanup_discarded_files(cleanup_temp=True)
        secret_file = self.directory / 'session-secret'
        self.secret = os.getenv('SESSION_SECRET')
        if not self.secret:
            if not secret_file.exists():
                secret_file.write_text(secrets.token_hex(48), encoding='utf-8')
                secret_file.chmod(0o600)
            self.secret = secret_file.read_text(encoding='utf-8')

    def cleanup_discarded_files(self, *, cleanup_temp=False):
        root = (self.directory / 'files').resolve()
        for row in self.all('SELECT path FROM discarded_files'):
            raw = row['path']
            try:
                path = Path(raw).resolve()
            except (OSError, ValueError):
                logging.warning('Skipping invalid discarded file record')
                self.execute('DELETE FROM discarded_files WHERE path=?', (raw,))
                continue
            referenced = self.one(
                'SELECT id FROM files WHERE binary_path=? OR original_path=? '
                'UNION ALL SELECT id FROM versions WHERE binary_path=? LIMIT 1',
                (raw, raw, raw),
            )
            if not referenced and path.parent == root:
                try:
                    path.unlink(missing_ok=True)
                except OSError:
                    logging.warning('Deferred cleanup of a deleted attachment')
                    continue
            self.execute('DELETE FROM discarded_files WHERE path=?', (raw,))
        if cleanup_temp and root.is_dir():
            for entry in root.glob('*.upload.tmp'):
                try:
                    if entry.resolve().parent == root and entry.is_file():
                        entry.unlink(missing_ok=True)
                except OSError:
                    logging.warning('Deferred cleanup of a temporary upload file')

    def all(self, sql, args=()):
        return [dict(row) for row in self.conn.execute(sql, args)]

    def one(self, sql, args=()):
        row = self.conn.execute(sql, args).fetchone()
        return dict(row) if row else None

    def execute(self, sql, args=()):
        return self.conn.execute(sql, args)

    def insert(self, table, values):
        keys = list(values)
        self.conn.execute(f"INSERT INTO {table} ({','.join(keys)}) VALUES ({','.join('?' for _ in keys)})", tuple(values.values()))

    def update(self, table, key, values):
        self.conn.execute(f"UPDATE {table} SET {','.join(k+'=?' for k in values)} WHERE id=?", (*values.values(), key))

    @contextmanager
    def transaction(self):
        self.conn.execute('BEGIN IMMEDIATE')
        try:
            yield
            self.conn.execute('COMMIT')
        except BaseException:
            if self.conn.in_transaction:
                try:
                    self.conn.execute('ROLLBACK')
                except sqlite3.Error:
                    logging.exception('Rollback failed after transaction error')
            raise

    def close(self):
        self.conn.execute('PRAGMA wal_checkpoint(TRUNCATE)')
        self.conn.close()
