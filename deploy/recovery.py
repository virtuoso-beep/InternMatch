"""Docker backups and isolated recovery drills; never restores the live database (deploy/restore.py does)."""
import argparse, contextlib, datetime as dt, gzip, hashlib, json, os, re, shutil, subprocess, sys, tarfile, time, uuid
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / 'backend/storage/app/backups'
LOG = None  # set when there is no console (pythonw.exe, the Windows task)

def compose(*args, **kwargs):
    files = ['-f', str(ROOT / 'docker-compose.yml')]
    if os.environ.get('INTERNMATCH_PRODUCTION') == '1':
        files += ['-f', str(ROOT / 'docker-compose.production.yml')]
    if LOG is not None:  # no console: never open a window that someone could close, and keep Docker's messages
        kwargs.setdefault('creationflags', getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        if 'input' not in kwargs:
            kwargs.setdefault('stdin', subprocess.DEVNULL)
        if not kwargs.get('capture_output'):
            kwargs.setdefault('stdout', LOG)
            kwargs.setdefault('stderr', LOG)
    return subprocess.run(['docker', 'compose', *files, *args], cwd=ROOT, check=True, **kwargs)

def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

def manifest(folder, record):
    temp = folder / 'manifest.tmp'
    temp.write_text(json.dumps(record, indent=2), encoding='utf-8')
    temp.replace(folder / 'manifest.json')

@contextlib.contextmanager
def keep_awake():
    """Ask Windows not to go to sleep from inactivity while a backup runs. Closing the lid or pressing the power
    button still sleeps; run_backup() then tries again after the computer wakes."""
    if os.name != 'nt':
        yield
        return
    import ctypes
    continuous, system, display = 0x80000000, 0x1, 0x2
    kernel = ctypes.windll.kernel32
    kernel.SetThreadExecutionState.argtypes = [ctypes.c_uint]
    kernel.SetThreadExecutionState(continuous | system | display)
    try:
        yield
    finally:
        kernel.SetThreadExecutionState(continuous)

@contextlib.contextmanager
def exclusive(wait=0):
    """One backup or restore at a time. Waits up to `wait` seconds, then raises BlockingIOError. The system frees
    the lock when the process ends, also after a crash."""
    STORE.mkdir(parents=True, exist_ok=True)
    if os.name == 'nt':
        import msvcrt
    else:
        import fcntl
    deadline = time.monotonic() + wait
    with (STORE / 'operation.lock').open('a+b') as handle:
        while True:
            try:
                handle.seek(0)
                if os.name == 'nt':
                    msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise BlockingIOError('Another backup or restore is still running') from None
                time.sleep(5)
        try:
            yield
        finally:
            if os.name == 'nt':
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)

def last_completed():
    """(folder, record) of the newest completed backup, or None."""
    for folder in sorted((p for p in STORE.iterdir() if p.is_dir() and BACKUP_ID.fullmatch(p.name)), key=lambda p: p.name, reverse=True):
        try:
            record = json.loads((folder / 'manifest.json').read_text(encoding='utf-8'))
        except (OSError, ValueError):
            continue
        if record.get('status') == 'completed' and all((folder / x['name']).is_file() for x in record.get('files', [])):
            return folder, record
    return None

def check_space(previous):
    """Stop before writing when the disk cannot hold a backup the size of the last one, plus 1 GB to spare."""
    needed = sum(x.get('bytes', 0) for x in previous[1]['files']) + 1024**3 if previous else 1024**3
    free = shutil.disk_usage(STORE).free
    if free < needed:
        raise RuntimeError(f'Not enough disk space: {free / 1024**3:.1f} GB free, {needed / 1024**3:.1f} GB needed')

def share_unchanged(folder, item, previous):
    """When the documents did not change, keep one copy on disk shared by both backups (a hard link). Each
    backup folder still holds the full file, and deleting one backup does not affect the other."""
    old = next((x for x in previous[1]['files'] if x['name'] == item['name']), None) if previous else None
    if old is None or old['sha256'] != item['sha256'] or digest(previous[0] / item['name']) != item['sha256']:
        return
    link = folder / (item['name'] + '.link')
    try:
        os.link(previous[0] / item['name'], link)
        os.replace(link, folder / item['name'])
        item['shared_with'] = previous[0].name
    except OSError:
        link.unlink(missing_ok=True)  # the file system has no hard links: keep the separate copy

def run_backup(attempts=1, wait=120):
    """Run a backup; when it fails (for example the computer slept or Docker was still starting), try again."""
    with keep_awake():
        for attempt in range(1, attempts + 1):
            try:
                return backup()
            except Exception as error:
                print(f'Backup attempt {attempt} of {attempts} failed: {error}')
                if attempt == attempts:
                    raise
                time.sleep(wait)

def backup():
    STORE.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + uuid.uuid4().hex[:8]
    folder = STORE / stamp
    folder.mkdir(mode=0o700)
    record = dict(id=stamp, created_at=dt.datetime.now(dt.timezone.utc).isoformat(), status='running', verified_at=None, files=[])
    manifest(folder, record)
    try:
        previous = last_completed()
        check_space(previous)
        with (folder / 'database.sql.gz').open('wb') as target:
            compose('exec', '-T', 'mysql', 'sh', '-c', 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -uroot --single-transaction --quick --routines --events --triggers --no-tablespaces --set-gtid-purged=OFF "$MYSQL_DATABASE" | gzip', stdout=target)
        with gzip.open(folder / 'database.sql.gz', 'rb') as source:
            tail = b''
            for chunk in iter(lambda: source.read(1024*1024), b''):
                tail = (tail + chunk)[-4096:]
            if b'Dump completed' not in tail:
                raise RuntimeError('Database dump did not complete')
        with (folder / 'documents.tar.gz').open('wb') as target:
            compose('exec', '-T', 'backend', 'tar', '--sort=name', '-czf', '-', '-C', '/var/www/html/storage/app', 'private', 'public', stdout=target)
        with tarfile.open(folder / 'documents.tar.gz', 'r:gz') as archive:
            for member in archive:
                if not (member.isfile() or member.isdir()):
                    raise RuntimeError('Document archive contains unsupported links')
        record['files'] = [dict(name=name, bytes=(folder/name).stat().st_size, sha256=digest(folder/name)) for name in ['database.sql.gz', 'documents.tar.gz']]
        share_unchanged(folder, record['files'][1], previous)
        record['status'] = 'completed'
        record['consistency'] = 'Sequential database snapshot and document archive; use a production maintenance window for coordinated consistency.'
        manifest(folder, record)
        print('Backup completed:', stamp)
        # Retention only where it was asked for: on the production server (INTERNMATCH_PRODUCTION=1, keep 14 by
        # default) or when INTERNMATCH_BACKUP_KEEP is set. Local backups (the Windows task) are never deleted.
        keep = os.environ.get('INTERNMATCH_BACKUP_KEEP') or ('14' if os.environ.get('INTERNMATCH_PRODUCTION') == '1' else None)
        if keep is not None:
            prune(int(keep))
    except Exception as error:
        record['status'] = 'failed'
        record['error'] = str(error)[:500]
        record['files'] = []
        for name in ['database.sql.gz', 'documents.tar.gz']:  # this attempt's own unusable partial files
            (folder / name).unlink(missing_ok=True)
        manifest(folder, record)
        raise

BACKUP_ID = re.compile(r'\d{8}T\d{6}Z-[a-f0-9]{8}')

def prune(keep):
    """Keep the newest `keep` completed backups; delete older backups (completed or failed). Runs only after a
    successful backup, never deletes the newest completed ones, and touches only folders named like a backup."""
    if keep < 1:
        raise ValueError('INTERNMATCH_BACKUP_KEEP must be at least 1')
    folders = sorted((p for p in STORE.iterdir() if p.is_dir() and BACKUP_ID.fullmatch(p.name)), key=lambda p: p.name, reverse=True)
    def status(folder):
        try:
            return json.loads((folder / 'manifest.json').read_text()).get('status')
        except (OSError, ValueError):
            return None
    completed = [p for p in folders if status(p) == 'completed']
    if not completed:
        return []
    kept = set(completed[:keep])
    oldest_kept = min(p.name for p in kept)
    removed = [p for p in folders if p not in kept and p.name < oldest_kept]
    for folder in removed:
        shutil.rmtree(folder)
    if removed:
        print('Removed old backups:', ', '.join(p.name for p in removed))
    return [p.name for p in removed]

def verify(identifier):
    if not re.fullmatch(r'\d{8}T\d{6}Z-[a-f0-9]{8}', identifier):
        raise ValueError('Invalid backup identifier')
    folder = STORE / identifier
    record = json.loads((folder/'manifest.json').read_text())
    if record['status'] != 'completed' or {x['name'] for x in record['files']} != {'database.sql.gz', 'documents.tar.gz'}:
        raise ValueError('Incomplete backup')
    for item in record['files']:
        if digest(folder/item['name']) != item['sha256']:
            raise ValueError('Backup checksum mismatch')
    database = 'internmatch_recovery_' + uuid.uuid4().hex[:12] + '_testing'
    compose('exec', '-T', 'mysql', 'sh', '-c', 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -e "CREATE DATABASE ' + database + '"')
    # Stream through a temporary plain SQL file rather than keeping the database in memory.
    import tempfile
    with tempfile.TemporaryFile() as plain:
        with gzip.open(folder/'database.sql.gz', 'rb') as source:
            shutil.copyfileobj(source, plain)
        plain.seek(0)
        compose('exec', '-T', 'mysql', 'sh', '-c', 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot ' + database, stdin=plain)
    result = compose('exec', '-T', 'mysql', 'sh', '-c', 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=\'' + database + '\'"', capture_output=True)
    count = int(result.stdout.strip())
    if count == 0:
        raise RuntimeError('Restored database is empty')
    destination = folder / ('verification-' + database)
    destination.mkdir()
    with tarfile.open(folder/'documents.tar.gz', 'r:gz') as archive:
        for member in archive:
            if not (member.isfile() or member.isdir()) or not (destination/member.name).resolve().is_relative_to(destination.resolve()):
                raise ValueError('Unsafe archive entry')
        archive.extractall(destination, filter='data')
    record['verified_at'] = dt.datetime.now(dt.timezone.utc).isoformat()
    record['verification'] = dict(database=database, tables=count, scope='Checksums, SQL import and document extraction; application acceptance remains an operator check.')
    manifest(folder, record)
    print('Verified isolated restore:', identifier, 'tables:', count)
    print('Retained recovery database:', database)

if __name__ == '__main__':
    if sys.stdout is None:
        STORE.mkdir(parents=True, exist_ok=True)
        LOG = sys.stdout = sys.stderr = (STORE / 'backup.log').open('a', encoding='utf-8', buffering=1)
        print('---', dt.datetime.now().isoformat(timespec='seconds'), *sys.argv[1:])
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['backup', 'verify'])
    parser.add_argument('identifier', nargs='?')
    parser.add_argument('--attempts', type=int, default=3 if os.name == 'nt' else 1, help='backup: tries before giving up')
    args = parser.parse_args()
    if args.action == 'backup':
        with exclusive(wait=3600):  # a restore may be running; deploy/restore.py uses the same lock
            run_backup(max(1, args.attempts))
    else:
        verify(args.identifier or '')
