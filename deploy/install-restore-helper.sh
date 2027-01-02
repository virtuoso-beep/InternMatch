#!/bin/bash
# install-restore-helper.sh - run the restore helper (deploy/restore.py) every minute for the current user.
# It does nothing until an administrator asks for a backup test or restore on the Backup page. The user must be
# able to run Docker and to write backend/storage/app (use the account that makes the backups).
set -euo pipefail
REPO=$(cd "$(dirname "$0")/.." && pwd)
LINE="* * * * * cd $REPO && INTERNMATCH_PRODUCTION=1 python3 deploy/restore.py process >> $REPO/backend/storage/app/backups/restore.log 2>&1"
(crontab -l 2>/dev/null | grep -v "deploy/restore.py"; echo "$LINE") | crontab -
crontab -l | grep "deploy/restore.py"
