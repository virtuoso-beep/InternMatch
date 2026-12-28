"""Restore helper (FR-19, NFR-10): runs what an administrator asked for on the Backup page.

`process` runs every minute (deploy/install-restore-helper.ps1 or .sh). It reads one request written by the
website, tests or restores that backup, and records each step in backups/restores/*.json, outside the database.
The live tables are only ever moved, in one atomic statement, never dropped or overwritten: the replaced ones
stay in an undo database for UNDO_DAYS. See docs/LOCAL_BACKUP_RECOVERY.md.
"""
import argparse, datetime as dt, gzip, hashlib, json, os, re, shutil, sys, tarfile, tempfile, uuid
from pathlib import PurePosixPath
import recovery as r

APP = r.ROOT / 'backend/storage/app'
OPS = r.STORE / 'restores'
REQUEST = APP / 'restore-requests/request.json'
UNDO_DAYS = 7
REQUEST_MINUTES = 10  # an older request is refused, so it never runs unexpectedly later
OWN_DATABASE = re.compile(r'internmatch_(staged|undo|redo)_[a-f0-9]{12}')
NAME = re.compile(r'[A-Za-z0-9_]+')
OPERATION_ID = re.compile(r'[a-z0-9-]{8,64}')


def now():
    return dt.datetime.now(dt.timezone.utc)


# --- operation records ---------------------------------------------------------------------------------------

def save(op, **changes):
    op.update(changes, updated_at=now().isoformat())
    OPS.mkdir(parents=True, exist_ok=True)
    temp = OPS / (op['id'] + '.tmp')
    temp.write_text(json.dumps(op, indent=2), encoding='utf-8')
    temp.replace(OPS / (op['id'] + '.json'))


def phase(op, text):
    print(now().isoformat(timespec='seconds'), op['id'], text)
    save(op, phase=text)


def operations():
    found = []
    for path in sorted(OPS.glob('*.json')) if OPS.is_dir() else []:
        if path.name == 'helper.json':
            continue
        try:
            found.append(json.loads(path.read_text(encoding='utf-8')))
        except (OSError, ValueError):
            print('Unreadable operation record:', path.name)
    return found


# --- MySQL and Laravel ---------------------------------------------------------------------------------------

def checked(*args, **kwargs):
    """compose(), with what the command printed kept in the error."""
    try:
        result = r.compose(*args, capture_output=True, **kwargs)
    except r.subprocess.CalledProcessError as error:
        text = ((error.stderr or b'') + b' ' + (error.stdout or b'')).decode('utf-8', 'replace').strip()
        raise RuntimeError(f'{" ".join(str(a) for a in args[:6])} failed: {text[-400:]}') from None
    return result.stdout.decode('utf-8', 'replace').strip()


def sql(statement):
    return checked('exec', '-T', 'mysql', 'sh', '-c', 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N', input=statement.encode())


def artisan(*args, database=None):
    # A separate database needs the settings from the environment, not a cached production config.
    options = ['-e', 'DB_DATABASE=' + database, '-e', 'APP_CONFIG_CACHE=/tmp/internmatch-restore-config.php'] if database else []
    return checked('exec', '-T', *options, 'backend', 'php', 'artisan', *args, '--no-interaction', '--no-ansi')


def live_database():
    name = checked('exec', '-T', 'mysql', 'printenv', 'MYSQL_DATABASE')
    if not NAME.fullmatch(name) or OWN_DATABASE.fullmatch(name):
        raise RuntimeError('Unexpected live database name')
    return name


def tables(database):
    found = sql(f"SELECT table_name FROM information_schema.tables WHERE table_schema='{database}' AND table_type='BASE TABLE' ORDER BY table_name").split()
    if any(not NAME.fullmatch(name) for name in found):
        raise RuntimeError('Unexpected table name in ' + database)
    return found


def create_database(kind):
    name = f'internmatch_{kind}_{uuid.uuid4().hex[:12]}'
    sql(f'CREATE DATABASE `{name}`')
    # Production's application account may only use its own database; let it migrate and check this one.
    account = checked('exec', '-T', 'mysql', 'sh', '-c', 'printf %s "${MYSQL_USER:-}"')
    if account:
        if not re.fullmatch(r'[A-Za-z0-9_.-]+', account):
            raise RuntimeError('Unexpected database account name')
        sql(f"GRANT ALL PRIVILEGES ON `{name}`.* TO '{account}'@'%'")
    return name


def drop_database(name):
    if not name:
        return
    if not OWN_DATABASE.fullmatch(name):
        raise RuntimeError('Refusing to drop a database this helper did not create')
    sql(f'DROP DATABASE IF EXISTS `{name}`')


def switch(live, incoming, outgoing):
    """Move every live table to `outgoing` and every `incoming` table to `live` in one atomic statement."""
    current, new = tables(live), tables(incoming)
    if not current or not new:
        raise RuntimeError('A database to switch is empty')
    if tables(outgoing):
        raise RuntimeError('The database for the replaced tables is not empty')
    names = f"'{live}','{incoming}'"
    others = sql(f"SELECT (SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema IN ({names})) + (SELECT COUNT(*) FROM information_schema.views WHERE table_schema IN ({names})) + (SELECT COUNT(*) FROM information_schema.routines WHERE routine_schema IN ({names}))")
    if int(others) != 0:
        raise RuntimeError('Triggers, views or routines exist; they cannot be moved safely')
    moves = [f'`{live}`.`{t}` TO `{outgoing}`.`{t}`' for t in current] + [f'`{incoming}`.`{t}` TO `{live}`.`{t}`' for t in new]
    sql('SET SESSION lock_wait_timeout=60; RENAME TABLE ' + ', '.join(moves))


# --- backup contents -----------------------------------------------------------------------------------------

def open_backup(identifier):
    if not r.BACKUP_ID.fullmatch(identifier or ''):
        raise ValueError('Invalid backup identifier')
    folder = r.STORE / identifier
    record = json.loads((folder / 'manifest.json').read_text(encoding='utf-8'))
    if record.get('status') != 'completed' or {x['name'] for x in record['files']} != {'database.sql.gz', 'documents.tar.gz'}:
        raise ValueError('Incomplete backup')
    for item in record['files']:
        if r.digest(folder / item['name']) != item['sha256']:
            raise ValueError('Backup checksum mismatch: ' + item['name'])
    return folder, record


def load_database(folder, database):
    with tempfile.TemporaryFile() as plain:
        with gzip.open(folder / 'database.sql.gz', 'rb') as source:
            shutil.copyfileobj(source, plain, 1024 * 1024)
        plain.seek(0)
        checked('exec', '-T', 'mysql', 'sh', '-c', 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot ' + database, stdin=plain)
    if not tables(database):
        raise RuntimeError('The backup database is empty')


def prepare(database):
    """Bring a separate copy up to the running version and check it through Laravel, before it can go live."""
    artisan('migrate', '--force', database=database)
    artisan('internmatch:restore-step', 'prepare', '--expect-database=' + database, database=database)


def document_members(archive):
    """The archive's files, after checking that each one stays inside private/ or public/."""
    for member in archive:
        path = PurePosixPath(member.name)
        if (not (member.isfile() or member.isdir()) or path.is_absolute() or '..' in path.parts
                or not path.parts or path.parts[0] not in ('private', 'public') or '\\' in member.name or ':' in member.name):
            raise ValueError('Unsafe archive entry')
        if member.isfile():
            yield member


def read_documents(folder, staging=None):
    """Read every document in the archive. With `staging`, copy there those missing from or different to the live files."""
    count, changed = 0, []
    with tarfile.open(folder / 'documents.tar.gz', 'r|gz') as archive:
        for member in document_members(archive):
            count += 1
            source = archive.extractfile(member)
            if staging is None:
                while source.read(1024 * 1024):
                    pass
                continue
            live, target = APP / member.name, staging / member.name
            target.parent.mkdir(parents=True, exist_ok=True)
            content = hashlib.sha256()
            with target.open('wb') as copy:
                for chunk in iter(lambda: source.read(1024 * 1024), b''):
                    content.update(chunk)
                    copy.write(chunk)
            if live.is_file() and live.stat().st_size == member.size and r.digest(live) == content.hexdigest():
                target.unlink()
                continue
            if os.name != 'nt':
                os.chmod(target, member.mode & 0o777)
                os.chown(target, member.uid, member.gid)
            changed.append(member.name)
    return count, changed


def swap_files(names, incoming, outgoing):
    """Put incoming files in place; a live file that is replaced is moved to `outgoing` first. Safe to repeat."""
    for name in names:
        if not (incoming / name).is_file():
            continue
        live = APP / name
        if live.is_file() and not (outgoing / name).exists():
            (outgoing / name).parent.mkdir(parents=True, exist_ok=True)
            os.replace(live, outgoing / name)
        live.parent.mkdir(parents=True, exist_ok=True)
        os.replace(incoming / name, live)


# --- pausing and switching -----------------------------------------------------------------------------------

def pause(op):
    running = checked('ps', '--services', '--status', 'running').split()
    save(op, stopped=[s for s in ('worker', 'scheduler') if s in running], paused=True)
    artisan('down', '--retry=30')
    if op['stopped']:
        checked('stop', *op['stopped'])


def reopen(op):
    if op.get('stopped'):
        checked('start', *op['stopped'])
    artisan('up')
    # Not /up: Laravel answers there even while the site is paused.
    checked('exec', '-T', 'backend', 'php', '-r', "exit(@file_get_contents('http://127.0.0.1:8000/api/v1/csrf') === false ? 1 : 0);")
    save(op, paused=False)


def go_live(op, incoming, outgoing, files, files_in, files_out):
    """Switch database and documents to `incoming`; on any failure put everything back and reopen."""
    save(op, incoming=incoming, outgoing=outgoing, files=files,
         files_in=files_in.relative_to(r.STORE).as_posix(), files_out=files_out.relative_to(r.STORE).as_posix())
    try:
        phase(op, 'Pausing the system')
        pause(op)
        phase(op, 'Switching to the restored data')
        switch(op['live'], incoming, outgoing)
        swap_files(files, files_in, files_out)
        phase(op, 'Checking the restored system')
        artisan('internmatch:restore-step', 'finish', '--expect-database=' + op['live'], '--operation=' + op['id'],
                '--for=' + op['action'], '--backup=' + op['backup_id'], '--actor-email=' + op['requested_by']['email'])
        reopen(op)
    except BaseException:
        roll_back(op)
        raise


def roll_back(op):
    """Return to the data that was live before this operation. Works from the recorded state, so it can be repeated."""
    phase(op, 'Something failed; putting the previous data back')
    stopped = op.get('stopped')
    pause(op)
    if stopped:  # already stopped by the first pause: remember to start them again
        save(op, stopped=stopped)
    if tables(op['outgoing']):  # the switch happened: the previous live tables are there
        switch(op['live'], op['outgoing'], op['incoming'])
    swap_files(op['files'], r.STORE / op['files_out'], r.STORE / op['files_in'])
    reopen(op)
    save(op, rolled_back=True)


# --- actions -------------------------------------------------------------------------------------------------

def test(op):
    phase(op, 'Checking the backup files')
    folder, record = open_backup(op['backup_id'])
    documents, _ = read_documents(folder)
    phase(op, 'Loading the backup into a separate database')
    staged = create_database('staged')
    save(op, staged=staged)
    load_database(folder, staged)
    phase(op, 'Checking the loaded data')
    prepare(staged)
    count = len(tables(staged))
    record['verified_at'] = now().isoformat()
    record['verification'] = dict(database=None, tables=count, documents=documents,
        scope='Checksums, database loaded and updated in a separate database, checked by the application, every document read.')
    r.manifest(folder, record)
    drop_database(staged)
    save(op, staged=None, message=f'The backup works: {count} tables and {documents} documents were read.')


def restore(op):
    op['live'] = live_database()
    phase(op, 'Testing the backup in a separate database')
    folder, _ = open_backup(op['backup_id'])
    staged = create_database('staged')
    save(op, staged=staged)
    load_database(folder, staged)
    prepare(staged)
    phase(op, 'Comparing the documents')
    work = OPS / op['id']
    files_in, files_out = work / 'incoming', work / 'replaced'
    files_in.mkdir(parents=True)
    _, changed = read_documents(folder, files_in)
    phase(op, 'Saving the current data in a new backup')
    r.run_backup()
    save(op, safety_backup=r.last_completed()[0].name)
    outgoing = create_database('undo')
    go_live(op, staged, outgoing, changed, files_in, files_out)
    save(op, staged=None, documents_restored=len(changed),
         undo=dict(database=outgoing, expires_at=(now() + dt.timedelta(days=UNDO_DAYS)).isoformat(), closed=False),
         message=f'The backup was restored. {len(changed)} documents were put back.')
    for older in operations():  # only the newest restore can be undone
        if older['id'] != op['id'] and older.get('undo') and not older['undo'].get('closed'):
            older['undo']['closed'] = True
            save(older)
    drop_database(staged)


def undo(op):
    target = next((x for x in operations() if x['id'] == op.get('undo_of')), None)
    offer = (target or {}).get('undo') or {}
    if not target or target['status'] != 'completed' or offer.get('closed', True) or dt.datetime.fromisoformat(offer['expires_at']) <= now():
        raise ValueError('This restore can no longer be undone')
    op.update(live=live_database(), backup_id=target['backup_id'])
    if not tables(offer['database']):
        raise RuntimeError('The data to go back to is missing')
    phase(op, 'Checking the data from before the restore')
    prepare(offer['database'])
    replaced = r.STORE / target['files_out']
    names = [n for n in target['files'] if (replaced / n).is_file()]
    outgoing = create_database('redo')
    go_live(op, offer['database'], outgoing, names, replaced, OPS / op['id'] / 'replaced')
    # What the undo replaced is kept for the same time, for an operator; the page offers no second undo.
    save(op, undo=dict(database=outgoing, expires_at=(now() + dt.timedelta(days=UNDO_DAYS)).isoformat(), closed=True),
         message='The restore was undone. The system has the data from before the restore again.')
    offer['closed'] = True
    save(target, undone_at=now().isoformat())


def clean_up():
    """Drop databases kept for undo once their time is over. Backups and files set aside stay."""
    for op in operations():
        offer = op.get('undo')
        if offer and offer.get('database') and dt.datetime.fromisoformat(offer['expires_at']) <= now():
            drop_database(offer['database'])
            offer.update(database=None, closed=True)
            save(op)


def recover():
    """Finish what an interrupted run (power loss, closed computer) left: go back to the data before it."""
    for op in operations():
        if op['status'] != 'running':
            continue
        print('Recovering interrupted operation', op['id'])
        if op.get('undo'):  # everything was done and recorded; only the last note was missing
            if op['action'] == 'undo':
                for target in operations():
                    if target['id'] == op['undo_of']:
                        target['undo']['closed'] = True
                        save(target, undone_at=now().isoformat())
            save(op, status='completed', phase='Done', finished_at=now().isoformat())
            continue
        if op.get('outgoing') and not op.get('rolled_back'):
            roll_back(op)
        fail(op, 'The computer or the helper stopped before this was finished.')


def fail(op, reason):
    if op.get('outgoing') and not op.get('rolled_back'):
        # Could not put the previous data back yet (for example Docker stopped): keep every database and stay
        # "running", so recover() tries again on the next run.
        save(op, error=reason[:500], message='Putting the previous data back is not finished; it is tried again every minute.')
        return
    save(op, status='failed', error=reason[:500], finished_at=now().isoformat(), message='The system has the same data as before.')
    try:
        drop_database(op.get('staged'))
        if op.get('outgoing') and not tables(op['outgoing']):
            drop_database(op['outgoing'])
    except Exception as error:
        print('Clean-up after failure:', error)


ACTIONS = dict(test=test, restore=restore, undo=undo)


def take_request():
    """Read and remove the pending request, so it can never run twice."""
    if not REQUEST.is_file():
        return None
    taken = REQUEST.with_suffix('.taken')
    os.replace(REQUEST, taken)
    try:
        asked = json.loads(taken.read_text(encoding='utf-8'))
    finally:
        taken.unlink()
    if asked.get('action') not in ACTIONS or not OPERATION_ID.fullmatch(str(asked.get('id'))) or (OPS / (asked['id'] + '.json')).exists():
        raise ValueError('Invalid request')
    by = asked['requested_by']
    op = dict(id=asked['id'], action=asked['action'], backup_id=str(asked.get('backup_id') or ''), undo_of=asked.get('undo_of'),
              requested_by=dict(name=str(by['name']), email=str(by['email'])),
              requested_at=asked['requested_at'], started_at=now().isoformat(), finished_at=None, status='running')
    age = now() - dt.datetime.fromisoformat(asked['requested_at'])
    save(op)
    if not dt.timedelta(minutes=-1) <= age <= dt.timedelta(minutes=REQUEST_MINUTES):
        fail(op, f'The request was older than {REQUEST_MINUTES} minutes and was not run.')
        return None
    return op


def run(op):
    try:
        ACTIONS[op['action']](op)
        save(op, status='completed', phase='Done', finished_at=now().isoformat())
    except Exception as error:
        print('Failed:', op['id'], error)
        fail(op, str(error))
        raise


def beat():
    OPS.mkdir(parents=True, exist_ok=True)
    temp = OPS / 'helper.tmp'
    temp.write_text(json.dumps(dict(seen_at=now().isoformat())), encoding='utf-8')
    temp.replace(OPS / 'helper.json')


def process():
    beat()
    try:
        with r.exclusive():
            recover()
            clean_up()
            op = take_request()
            if op:
                with r.keep_awake():
                    run(op)
    except BlockingIOError:
        pass  # a backup is running; the request waits for the next minute


if __name__ == '__main__':
    if sys.stdout is None:
        r.STORE.mkdir(parents=True, exist_ok=True)
        r.LOG = sys.stdout = sys.stderr = (r.STORE / 'restore.log').open('a', encoding='utf-8', buffering=1)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['process'])
    parser.parse_args()
    process()
