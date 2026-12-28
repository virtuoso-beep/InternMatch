# Local Windows backup and recovery

The operator tool is `deploy/recovery.py` (Python 3.12+ and Docker Compose). Backups are stored in `backend/storage/app/backups`, outside public web storage and ignored by Git. They contain sensitive records and private documents: retain Windows account access restrictions and keep any additional copies in restricted storage.

Run `python deploy/recovery.py backup` from the project. It creates a unique backup folder containing a compressed SQL snapshot, an archive of **both private and public uploads**, and an atomic JSON manifest with sizes and SHA-256 checksums. Failed jobs are marked failed; they are not accepted for restore verification. Database snapshots and documents are captured sequentially: stop application writes in a planned maintenance window for coordinated production consistency.

Run `python deploy/recovery.py verify BACKUP_ID` for a recovery drill. It validates checksums, creates a **new uniquely named recovery testing database**, imports SQL, checks that tables exist, and extracts documents into a separate folder. It never overwrites the application database or documents. It retains the recovery database and extracted files for inspection. It does not run migrations or change application configuration. Operator application-level acceptance (login, permissions, placements, reports and downloads) is separate from this storage recovery check.

`deploy/backup.sh` and `deploy/restore.sh` delegate to these commands. Neither of them changes live data; only the restore below does. On a production Docker Compose installation, explicitly set `INTERNMATCH_PRODUCTION=1`; the local Windows installation does not use that overlay.

## Restore from the admin page

An administrator opens **Backup & recovery**, tests a backup, then restores it. A restore needs the administrator's password and the word RESTORE, and shows how many records it would remove. The website only writes a request; `deploy/restore.py` on the host does the work, checking for a request every minute. Install it with `deploy/install-restore-helper.ps1 -PythonPath ABSOLUTE_PYTHON_PATH` (Windows) or `deploy/install-restore-helper.sh` (Linux). Without the helper the buttons are off. The Linux installer has not been tried on a real server yet.

A restore: loads, updates and checks the backup in a separate database; makes a new backup of the current data; pauses the site; swaps all tables in one step; puts back missing or changed documents (a newer version is set aside, newer files stay); checks the result; signs everyone out and reopens. Real and test records are restored together.

- **Undo** is offered for 7 days. The replaced database (`internmatch_undo_...`) is then dropped. Replaced documents stay in `backups/restores/<operation>/replaced`.
- **If a step fails,** the previous data is put back automatically. If the computer stops midway, the next helper run does that and tries again every minute until it works.
- **Records** of every operation: `backups/restores/*.json` and `backups/restore.log`, outside the database, so a restore cannot erase them. The audit log gets an entry too.
- **If the site stays paused:** read `backups/restore.log` and check that Docker is running. Do not run `php artisan up` or drop an `internmatch_undo_...` database before the helper has finished; that database may hold the current data.
- Queued jobs, sessions and password-reset links from the backup are cleared. `.env` is not in the backups.

## Local schedule

`deploy/install-local-backup.ps1 -PythonPath ABSOLUTE_PYTHON_PATH` registers **InternMatch Local Daily Backup**, daily at **18:00 Windows local time**. It runs as the signed-in user with limited privileges. Docker Desktop must be running. Missed runs start when available; overlapping instances are ignored. Re-run the installer if Python or the project moves. Check Windows Task Scheduler for live task state and exit results; Filament displays the recorded configuration and actual manifests, not a live scheduler heartbeat.

The task runs without a window; its messages are in `backend/storage/app/backups/backup.log`. While it runs, the backup keeps Windows from sleeping through inactivity. If it still fails (lid closed, Docker starting), it tries again after 2 minutes, up to 3 times; the reason is kept in the manifest as `error`. It stops before writing if the disk has too little space. When the documents have not changed, the new backup shares the previous archive on disk (a hard link), so it adds only the database size.

No automatic deletion is enabled. Review disk usage and retain/remove old backups through an operator process after confirming recovery needs. No off-device protection is implied by this local setup. Preserve the application version, encryption key and deployment configuration separately with restricted access; secrets are deliberately not embedded in UI responses or manifests.

## Verified on 2026-10-26

Backup `20261026T063234Z-721c978f` passed checksum validation, SQL import (60 tables) and document extraction. Its isolated database is `internmatch_recovery_314f9ad403fd_testing`. Live accounts and records were not restored or replaced.
