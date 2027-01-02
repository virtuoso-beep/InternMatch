param([Parameter(Mandatory = $true)][string]$PythonPath)
# Registers the restore helper (deploy/restore.py): every minute it looks for a request from the Backup page.
$ErrorActionPreference = 'Stop'
$projectPath = Split-Path $PSScriptRoot -Parent
$scriptPath = Join-Path $PSScriptRoot 'restore.py'
$taskName = 'InternMatch Restore Helper'
if (-not (Test-Path -LiteralPath $PythonPath -PathType Leaf)) { throw 'Python executable not found.' }
# pythonw.exe has no console window. Messages go to backups/restore.log.
$windowless = Join-Path (Split-Path $PythonPath -Parent) 'pythonw.exe'
if (Test-Path -LiteralPath $windowless -PathType Leaf) { $PythonPath = $windowless }
$action = New-ScheduledTaskAction -Execute $PythonPath -Argument ('"' + $scriptPath + '" process') -WorkingDirectory $projectPath
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 4) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$principal = New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'Tests or restores an InternMatch backup when an administrator asks for it on the Backup page. Does nothing without a request.' -Force | Out-Null
Get-ScheduledTask -TaskName $taskName | Select-Object TaskName, State
