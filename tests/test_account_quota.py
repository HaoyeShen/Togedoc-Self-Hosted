import os
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from aiohttp import web
from python_server.app import Service
from python_server.db import Database
from python_server import personal, quota


class AccountQuotaTest(unittest.IsolatedAsyncioTestCase):
    async def test_migrate_then_edit_as_collaborator(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ,{'REGISTRATION_MODE':'legacy', 'DATA_DIR':folder}):
            db=Database(folder)
            db.execute('CREATE TABLE replicas(owner TEXT,state BLOB)')
            db.execute('ALTER TABLE files ADD COLUMN original_bytes INTEGER NOT NULL DEFAULT 0')
            db.execute('CREATE TABLE cloud_storage(id INTEGER PRIMARY KEY, used INTEGER, cap INTEGER)')
            db.execute('INSERT INTO cloud_storage VALUES(1,12,20)')
            db.execute("INSERT INTO files(id,owner_id,content,original_bytes) VALUES('f','alice','你好',2)")
            db.execute("INSERT INTO versions(id,file_id,user_id,content) VALUES('v','f','bob','12')")
            db.execute("INSERT INTO replicas VALUES('bob',x'0000')")
            quota.install(db);quota.install(db)
            def stats(account):
                u=quota.usage(db,account)
                return u['usedBytes'],u['limitBytes']
            self.assertEqual(stats('alice'),(10,20))
            self.assertEqual(stats('bob'),(2,20))
            self.assertEqual(stats('new'),(0,20))
            db.execute("UPDATE account_storage SET cap=8 WHERE owner='alice'")
            db.execute("UPDATE files SET content='你好' WHERE id='f'")
            db.execute("UPDATE versions SET content='1' WHERE id='v'")
            with self.assertRaisesRegex(sqlite3.IntegrityError,'cloud_storage_full'):
                db.execute("INSERT INTO versions(id,file_id,user_id,content) VALUES('v2','f','bob','new')")
            db.execute("UPDATE replicas SET state=x'000000' WHERE owner='bob'")
            self.assertEqual(stats('alice'),(9,8))
            self.assertEqual(stats('bob'),(3,20))
            db.execute("UPDATE files SET deleted=1 WHERE id='f'")
            self.assertEqual(stats('alice'),(9,8))
            db.execute("UPDATE files SET owner_id='bob' WHERE id='f'")
            self.assertEqual(stats('alice'),(0,8))
            self.assertEqual(stats('bob'),(12,20))
            db.execute("DELETE FROM versions WHERE file_id='f'")
            db.execute("DELETE FROM files WHERE id='f'")
            self.assertEqual(stats('bob'),(3,20))
            db.close()

    async def test_owner_limits(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ,{'REGISTRATION_MODE':'legacy', 'DATA_DIR':folder}):
            service=Service()
            db=service.db
            personal.register(web.Application(),service)
            quota.install(db)
            for key in ['a','b']:
                db.execute('INSERT INTO users(id,name,email) VALUES(?,?,?)',(key,key,key+'@test.invalid'))
            command=service.owner.command
            await command('account_default_limit',{'mib':2})
            await command('account_limit',{'id':'a','mib':0})
            self.assertEqual(quota.usage(db,'a')['limitLabel'],'无上限')
            self.assertEqual(quota.usage(db,'b')['limitLabel'],'2 MiB')
            self.assertEqual(len(await command('accounts',{})),2)
            await command('account_limit',{'id':'a','inherit':True,'mib':0})
            self.assertEqual(quota.usage(db,'a')['limitBytes'],2*1048576)
            db.close()
