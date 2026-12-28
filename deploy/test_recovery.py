import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import recovery


class RecoveryGuards(unittest.TestCase):
    def test_invalid_identifier_never_calls_docker(self):
        with patch.object(recovery, 'compose') as docker:
            with self.assertRaises(ValueError):
                recovery.verify('../live')
            docker.assert_not_called()

    def test_corrupt_archive_never_starts_restore(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(recovery, 'STORE', Path(temp)), patch.object(recovery, 'compose') as docker:
            identifier = '20261026T000000Z-12345678'
            folder = Path(temp) / identifier
            folder.mkdir()
            (folder / 'database.sql.gz').write_bytes(b'corrupted')
            (folder / 'manifest.json').write_text(json.dumps({'status': 'completed', 'files': [
                {'name': 'database.sql.gz', 'sha256': 'invalid'},
                {'name': 'documents.tar.gz', 'sha256': 'invalid'},
            ]}))
            with self.assertRaises(ValueError):
                recovery.verify(identifier)
            docker.assert_not_called()

    def test_prune_keeps_the_newest_completed_backups_and_only_backup_folders(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(recovery, 'STORE', Path(temp)):
            def make(name, status):
                (Path(temp) / name).mkdir()
                (Path(temp) / name / 'manifest.json').write_text(json.dumps({'status': status}))
            make('20261101T020000Z-aaaaaaaa', 'completed')
            make('20261102T020000Z-bbbbbbbb', 'failed')
            make('20261103T020000Z-cccccccc', 'completed')
            make('20261104T020000Z-dddddddd', 'completed')
            make('20261105T020000Z-eeeeeeee', 'failed')   # newer than the kept ones: left for inspection
            (Path(temp) / 'notes').mkdir()                 # not a backup folder: never touched
            removed = recovery.prune(2)
            self.assertEqual(sorted(removed), ['20261101T020000Z-aaaaaaaa', '20261102T020000Z-bbbbbbbb'])
            self.assertEqual(sorted(p.name for p in Path(temp).iterdir()),
                             ['20261103T020000Z-cccccccc', '20261104T020000Z-dddddddd', '20261105T020000Z-eeeeeeee', 'notes'])
            with self.assertRaises(ValueError):
                recovery.prune(0)

    def test_local_backups_are_never_pruned_unless_asked(self):
        """Retention runs only in production or with INTERNMATCH_BACKUP_KEEP; a local backup never deletes."""
        import os
        cases = [({}, None), ({'INTERNMATCH_PRODUCTION': '1'}, 14), ({'INTERNMATCH_BACKUP_KEEP': '30'}, 30)]
        for env, expected in cases:
            with tempfile.TemporaryDirectory() as temp, patch.object(recovery, 'STORE', Path(temp)), \
                    patch.object(recovery, 'compose') as docker, patch.object(recovery, 'prune') as prune, \
                    patch.object(recovery.gzip, 'open'), patch.object(recovery.tarfile, 'open'), \
                    patch.object(recovery, 'digest', return_value='x'), patch.dict(os.environ, env, clear=False):
                for name in ('INTERNMATCH_PRODUCTION', 'INTERNMATCH_BACKUP_KEEP'):
                    if name not in env:
                        os.environ.pop(name, None)
                recovery.gzip.open.return_value.__enter__.return_value.read.side_effect = [b'-- Dump completed', b'']
                recovery.tarfile.open.return_value.__enter__.return_value.__iter__.return_value = iter([])
                docker.side_effect = lambda *args, **kwargs: kwargs['stdout'].write(b'data') if 'stdout' in kwargs else None
                recovery.backup()
                if expected is None:
                    prune.assert_not_called()
                else:
                    prune.assert_called_once_with(expected)

    def test_a_failed_backup_is_tried_again(self):
        with patch.object(recovery, 'backup', side_effect=[RuntimeError('slept'), None]) as run, patch.object(recovery.time, 'sleep') as sleep:
            recovery.run_backup(attempts=3, wait=5)
            self.assertEqual(run.call_count, 2)
            sleep.assert_called_once_with(5)
        with patch.object(recovery, 'backup', side_effect=RuntimeError('down')) as run, patch.object(recovery.time, 'sleep'):
            with self.assertRaises(RuntimeError):
                recovery.run_backup(attempts=3, wait=5)
            self.assertEqual(run.call_count, 3)

    def test_failure_records_the_reason_and_leaves_no_partial_files(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(recovery, 'STORE', Path(temp)), \
                patch.object(recovery, 'compose', side_effect=RuntimeError('mysql is not running')):
            with self.assertRaises(RuntimeError):
                recovery.backup()
            folder = next(Path(temp).iterdir())
            record = json.loads((folder / 'manifest.json').read_text())
            self.assertEqual((record['status'], record['error']), ('failed', 'mysql is not running'))
            self.assertEqual([p.name for p in folder.iterdir()], ['manifest.json'])

    def test_low_disk_space_stops_before_writing(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(recovery, 'STORE', Path(temp)), \
                patch.object(recovery.shutil, 'disk_usage') as disk, patch.object(recovery, 'compose') as docker:
            disk.return_value.free = 1000
            with self.assertRaisesRegex(RuntimeError, 'Not enough disk space'):
                recovery.backup()
            docker.assert_not_called()

    def test_unchanged_documents_share_one_copy_and_survive_deleting_the_other(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(recovery, 'STORE', Path(temp)):
            old, new = Path(temp) / '20261101T020000Z-aaaaaaaa', Path(temp) / '20261102T020000Z-bbbbbbbb'
            for folder in (old, new):
                folder.mkdir()
                (folder / 'documents.tar.gz').write_bytes(b'same')
            sha = recovery.digest(old / 'documents.tar.gz')
            item = {'name': 'documents.tar.gz', 'sha256': sha}
            recovery.share_unchanged(new, item, (old, {'files': [{'name': 'documents.tar.gz', 'sha256': sha}]}))
            self.assertEqual(item['shared_with'], old.name)
            self.assertTrue((old / 'documents.tar.gz').samefile(new / 'documents.tar.gz'))
            recovery.shutil.rmtree(old)
            self.assertEqual((new / 'documents.tar.gz').read_bytes(), b'same')
            changed = {'name': 'documents.tar.gz', 'sha256': 'other'}
            recovery.share_unchanged(new, changed, (new, {'files': [{'name': 'documents.tar.gz', 'sha256': sha}]}))
            self.assertNotIn('shared_with', changed)


if __name__ == '__main__':
    unittest.main()
