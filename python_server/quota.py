"""Account for per-account document storage in the same transaction as each write."""
from pathlib import Path

MIB = 1024 * 1024
FULL = 'cloud_storage_full'


def format_bytes(n):
    for unit, size in [('TiB', 1024**4), ('GiB', 1024**3), ('MiB', 1024**2), ('KiB', 1024)]:
        if n >= size:
            return f"{n / size:,.2f}".rstrip('0').rstrip('.') + ' ' + unit
    return f'{n} B'


def usage(db, owner):
    row = db.one('''SELECT coalesce(a.used,0) used, coalesce(a.cap,d.cap) cap
        FROM storage_defaults d LEFT JOIN account_storage a ON a.owner=? WHERE d.id=1''',(owner,))
    used, cap = row['used'], row['cap']
    return dict(scope='account',usedBytes=used, limitBytes=cap, usedLabel=format_bytes(used),
                limitLabel=format_bytes(cap) if cap else '无上限')


def check_fit(db, owner, added_bytes):
    if added_bytes <= 0:
        return True
    row = usage(db, owner)
    limit = row['limitBytes']
    return not (limit > 0 and row['usedBytes'] + added_bytes > limit)


def install(db):
    tables = {
        'files': ('owner_id', ('content', 'ystate', 'original_bytes')),
        'versions': ('file_id', ('content', 'ystate')),
        'replicas': ('owner', ('state',)),
    }

    def size(columns, prefix=''):
        return '('+'+'.join(prefix+c if c=='original_bytes' else
            f'coalesce(length(cast({prefix}{c} as blob)),0)' for c in columns)+')'

    def owner(table, prefix):
        col=tables[table][0]
        return (f'(SELECT owner_id FROM files WHERE id={prefix}{col})' if table=='versions'
                else prefix+col)

    with db.transaction():
        if db.one("SELECT name FROM sqlite_master WHERE type='table' AND name='account_storage'"):
            return
        if 'original_bytes' not in {r['name'] for r in db.all('PRAGMA table_info(files)')}:
            db.execute('ALTER TABLE files ADD COLUMN original_bytes INTEGER NOT NULL DEFAULT 0')
            for item in db.all('SELECT id,original_path FROM files WHERE original_path IS NOT NULL'):
                path=Path(item['original_path'])
                if path.is_file(): db.update('files',item['id'],{'original_bytes':path.stat().st_size})
        legacy = db.one("SELECT name FROM sqlite_master WHERE type='table' AND name='cloud_storage'")
        default = db.one('SELECT cap FROM cloud_storage WHERE id=1')['cap'] if legacy else 0
        db.execute('CREATE TABLE storage_defaults(id INTEGER PRIMARY KEY CHECK(id=1), cap INTEGER NOT NULL CHECK(cap>=0))')
        db.execute('INSERT INTO storage_defaults VALUES(1,?)',(default,))
        db.execute('''CREATE TABLE account_storage(owner TEXT PRIMARY KEY NOT NULL,
            used INTEGER NOT NULL DEFAULT 0 CHECK(used>=0), cap INTEGER CHECK(cap>=0))''')
        for table,(col,columns) in tables.items():
            for event in ('insert','update','delete'):
                db.execute(f'DROP TRIGGER IF EXISTS storage_{table}_{event}')
            db.execute(f'''INSERT INTO account_storage(owner,used)
                SELECT {owner(table,table+'.')} AS account,sum({size(columns)}) FROM {table}
                GROUP BY account HAVING account IS NOT NULL
                ON CONFLICT(owner) DO UPDATE SET used=used+excluded.used''')
        if legacy: db.execute('DROP TABLE cloud_storage')

        db.execute("""CREATE TRIGGER check_account_growth AFTER UPDATE OF used ON account_storage
            WHEN NEW.used>OLD.used AND coalesce(NEW.cap,(SELECT cap FROM storage_defaults))>0
            AND NEW.used>coalesce(NEW.cap,(SELECT cap FROM storage_defaults))
            BEGIN SELECT RAISE(ABORT,'cloud_storage_full'); END""")
        for table,(col,columns) in tables.items():
            old, new = owner(table,'OLD.'), owner(table,'NEW.')
            prev, after = size(columns,'OLD.'), size(columns,'NEW.')
            ensure=f'INSERT INTO account_storage(owner) VALUES({new}) ON CONFLICT(owner) DO NOTHING;'
            def trigger(event, body):
                label=event.split()[0].lower()
                db.execute(f'CREATE TRIGGER account_{table}_{label} AFTER {event} ON {table} BEGIN {body} END')
            trigger('INSERT',f'{ensure} UPDATE account_storage SET used=used+{after} WHERE owner={new};')
            trigger('DELETE',f'UPDATE account_storage SET used=used-{prev} WHERE owner={old};')
            history = ('(SELECT coalesce(sum('+size(tables['versions'][1])+'),0) FROM versions WHERE file_id=NEW.id)'
                       if table=='files' else '0')
            # Same owner: apply the net change once, so an over-quota account can shrink.
            # Moving a file also moves the charge for its existing versions.
            trigger('UPDATE OF '+','.join((col,*columns)),f'''
                {ensure}
                UPDATE account_storage SET used=used+{after}-{prev} WHERE owner={new} AND {old}={new};
                UPDATE account_storage SET used=used-{prev}-{history} WHERE owner={old} AND {old}!={new};
                UPDATE account_storage SET used=used+{after}+{history} WHERE owner={new} AND {old}!={new};
            ''')
