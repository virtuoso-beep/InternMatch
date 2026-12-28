# Restore a backup from the admin page (FR-19, NFR-10)

**Why:** NFR-10 asks that authorized administrators can restore. Until now only an operator script could, and only
into a separate database. **Approved 2026-12-27:** option A, administrators only, 7-day undo.

## Approaches
- **A. Request and helper (chosen).** The page writes a request file; a helper on the host runs it. The website never controls Docker.
- B. Laravel replaces its own database. If it fails midway, the page needed to fix it is down too.
- C. Command only. Does not give administrators a restore.

## Behavior
1. The page: *Test backup*, *Restore* (tested backups only; password, the word RESTORE, counts of what would be removed), *Undo restore*.
2. The helper (`deploy/restore.py process`, every minute) loads the backup into a separate database, migrates and checks it.
3. It makes a new backup of the current data.
4. It pauses the site and stops the worker and scheduler.
5. It moves the tables: current ones to an undo database, tested ones to the live database, in one atomic `RENAME TABLE`.
6. It puts back missing or changed documents. A changed newer file is set aside first; no newer file is deleted.
7. It checks through Laravel, signs everyone out, writes the audit entry and reopens the site.
8. A failure after step 4 switches back. If the computer stops midway, the next helper run does that.
9. Undo swaps back for 7 days, then the undo database is dropped. Files set aside are kept.

## Limits
Whole system only (real and test records). Not a protection against losing the computer. `.env` is not in backups.
Requests expire after 10 minutes, so a request never runs unexpectedly later.
Never tried on live data during development: drills use a separate Docker project and databases.

## Builder's calls
- Migrations run on the separate copy before the switch, so a failed migration never reaches the live system.
- Queued jobs, cache, sessions and reset links in the backup are cleared; old jobs must not run twice.
- Operation records live in `storage/app/backups/restores/*.json`, outside the database, so a restore cannot erase them.
- The daily backup and a restore share one lock and never overlap.
