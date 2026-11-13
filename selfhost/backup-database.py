#!/usr/bin/env python3
"""Create a consistent private SQLite snapshot, including active WAL writes."""
import os
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

os.umask(0o077)
source = Path(sys.argv[1] if len(sys.argv) > 1 else '/var/lib/pigpig/pigpig.sqlite').resolve()
directory = Path(sys.argv[2] if len(sys.argv) > 2 else '/var/backups/pigpig')
directory.mkdir(mode=0o700, parents=True, exist_ok=True)
stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S.%fZ')
target = directory / f'pigpig-{stamp}.sqlite'
partial = target.with_suffix('.sqlite.partial')
with sqlite3.connect(source.as_uri() + '?mode=ro', uri=True) as database:
    with sqlite3.connect(partial) as snapshot:
        database.backup(snapshot)
        if snapshot.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
            raise RuntimeError('Database backup validation failed')
os.replace(partial, target)
print(f'Validated database snapshot: {target.name}')
