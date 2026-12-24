import importlib.util
from pathlib import Path
import sqlite3
import tempfile
import unittest
import zipfile

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/check_backup_sqlite.py'
spec = importlib.util.spec_from_file_location('check_backup_sqlite', SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class CheckBackupSqliteTests(unittest.TestCase):
    def test_extracts_only_to_fixed_temporary_path_and_checks_sqlite(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            database = root / 'original.db'
            with sqlite3.connect(database) as db:
                db.execute('CREATE TABLE sample (value TEXT)')
                db.execute("INSERT INTO sample VALUES ('sensitive')")
            zpath = root / 'test.zip'
            with zipfile.ZipFile(zpath, 'w') as archive:
                archive.write(database, '../../outside/state.db')
            dest = root / 'isolated.db'
            with zipfile.ZipFile(zpath) as archive:
                mod.inspect_database(archive, archive.infolist()[0], dest)
            self.assertFalse(dest.exists())
            self.assertFalse((root.parent / 'outside' / 'state.db').exists())

    def test_invalid_database_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            zpath = root / 'test.zip'
            with zipfile.ZipFile(zpath, 'w') as archive:
                archive.writestr('state.db', 'not a database')
            with zipfile.ZipFile(zpath) as archive, self.assertRaises(sqlite3.Error):
                mod.inspect_database(archive, archive.infolist()[0], root / 'isolated.db')


if __name__ == '__main__': unittest.main()
