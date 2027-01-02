"""Guards of the restore helper, without Docker: python -m unittest deploy/test_restore.py (from deploy/)."""
import datetime as dt, io, json, tarfile, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
import recovery
import restore

BACKUP = '20261226T100000Z-0a1b2c3d'


class RestoreGuards(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.app = root / 'app'
        store = self.app / 'backups'
        for target, name, value in [(recovery, 'STORE', store), (restore, 'APP', self.app), (restore, 'OPS', store / 'restores'),
                                    (restore, 'REQUEST', self.app / 'restore-requests/request.json')]:
            patcher = patch.object(target, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        restore.OPS.mkdir(parents=True)
        restore.REQUEST.parent.mkdir(parents=True)

    def ask(self, minutes_ago=0, **changes):
        at = restore.now() - dt.timedelta(minutes=minutes_ago)
        restore.REQUEST.write_text(json.dumps({'id': '20261227t100000z-aaaaaaaa', 'action': 'restore', 'backup_id': BACKUP,
            'undo_of': None, 'requested_at': at.isoformat(), 'requested_by': {'name': 'Admin', 'email': 'a@example.test'}, **changes}))

    def record(self, **changes):
        op = {'id': '20261227t090000z-bbbbbbbb', 'action': 'restore', 'backup_id': BACKUP, 'status': 'running', 'live': 'live',
              'requested_by': {'name': 'Admin', 'email': 'a@example.test'}, **changes}
        restore.save(op)
        return op

    def test_a_request_runs_once_and_never_late(self):
        with patch.dict(restore.ACTIONS, restore=lambda op: ran.append(op['id'])):
            ran = []
            self.ask()
            restore.process()
            restore.process()
            self.assertEqual(['20261227t100000z-aaaaaaaa'], ran)
            self.assertEqual('completed', restore.operations()[0]['status'])
            self.ask(minutes_ago=11, id='20261227t110000z-cccccccc')
            restore.process()
            self.assertEqual(1, len(ran))
            self.assertEqual('failed', restore.operations()[-1]['status'])

    def test_invalid_requests_never_reach_docker(self):
        with patch.object(recovery, 'compose') as docker:
            for changes in ({'action': 'drop'}, {'id': '../../x/..'}, {'id': None}):
                self.ask(**changes)
                with self.assertRaises(ValueError):
                    restore.process()
            self.ask(action='test', backup_id='../live')
            with self.assertRaises(ValueError):
                restore.process()
            docker.assert_not_called()

    def test_a_request_waits_while_a_backup_runs(self):
        self.ask()
        with recovery.exclusive(), patch.dict(restore.ACTIONS, restore=lambda op: self.fail('must wait')):
            restore.process()
        self.assertTrue(restore.REQUEST.is_file())

    def test_only_databases_of_this_helper_are_dropped(self):
        with patch.object(restore, 'sql') as sql:
            for name in ('internmatchlaravel', 'internmatch_testing', 'internmatch_undo_1; DROP'):
                with self.assertRaises(RuntimeError):
                    restore.drop_database(name)
            sql.assert_not_called()

    def test_documents_replaced_by_a_restore_are_set_aside_and_come_back(self):
        live = self.app / 'private'
        live.mkdir()
        (live / 'same.txt').write_text('same')
        (live / 'changed.txt').write_text('new version')
        (live / 'newer.txt').write_text('added after the backup')
        folder = recovery.STORE / BACKUP
        folder.mkdir()
        with tarfile.open(folder / 'documents.tar.gz', 'w:gz') as archive:
            for name, text in (('same', 'same'), ('changed', 'old version'), ('missing', 'was deleted')):
                info = tarfile.TarInfo(f'private/{name}.txt')
                info.size = len(text)
                archive.addfile(info, io.BytesIO(text.encode()))
        incoming, replaced = restore.OPS / 'x/incoming', restore.OPS / 'x/replaced'
        count, changed = restore.read_documents(folder, incoming)
        self.assertEqual((3, ['private/changed.txt', 'private/missing.txt']), (count, changed))
        for _ in range(2):  # repeating it changes nothing
            restore.swap_files(changed, incoming, replaced)
        self.assertEqual('old version', (live / 'changed.txt').read_text())
        self.assertEqual('was deleted', (live / 'missing.txt').read_text())
        self.assertEqual('added after the backup', (live / 'newer.txt').read_text())
        restore.swap_files(changed, replaced, incoming)
        self.assertEqual('new version', (live / 'changed.txt').read_text())

    def test_an_archive_cannot_write_outside_the_document_folders(self):
        folder = recovery.STORE / BACKUP
        folder.mkdir()
        for name in ('../escape.txt', '/etc/x', 'backups/x', 'private/../../x', 'private\\..\\x', 'C:/x'):
            with tarfile.open(folder / 'documents.tar.gz', 'w:gz') as archive:
                archive.addfile(tarfile.TarInfo(name), io.BytesIO())
            with self.assertRaises(ValueError, msg=name):
                restore.read_documents(folder, restore.OPS / 'x')

    def test_an_interrupted_restore_goes_back_and_is_retried_until_it_works(self):
        op = self.record(outgoing='internmatch_undo_aaaaaaaaaaaa', incoming='internmatch_staged_aaaaaaaaaaaa')
        with patch.object(restore, 'roll_back', side_effect=RuntimeError('Docker is not running')):
            with self.assertRaises(RuntimeError):
                restore.recover()
        self.assertEqual('running', restore.operations()[0]['status'])
        restore.fail(op, 'x')  # not back yet: stays running and keeps the databases
        self.assertEqual('running', restore.operations()[0]['status'])
        with patch.object(restore, 'roll_back', side_effect=lambda op: restore.save(op, rolled_back=True)), \
                patch.object(restore, 'tables', return_value=['users']), patch.object(restore, 'drop_database'):
            restore.recover()
        self.assertEqual('failed', restore.operations()[0]['status'])


if __name__ == '__main__':
    unittest.main()
