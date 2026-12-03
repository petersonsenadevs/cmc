# cmc — try the plugin from this checkout without installing it. Author: Peterson Sena (r3v3rs3).
#
#   .\scripts\try-hub.ps1 [hub] [-Folder <project>]  this terminal as cmc's: it opens on a session (the latest in the
#                                                    background, or a new one in -Folder) and you start, and switch
#                                                    to, the others from the hub (/cmc, Sessions)
#   .\scripts\try-hub.ps1 open [-Folder <project>]   Claude Code in a project, with cmc from this checkout
#   .\scripts\try-hub.ps1 bg   [-Folder <project>]   the same, as a background session (to switch to)
#   .\scripts\try-hub.ps1 restore                    back to the installed cmc
#
# While trying, the installed cmc (cmc@r3v3rs3) is disabled, so it does not load twice; "restore" enables it again.
# Sessions started from the hub (+ New session, Resume) load this checkout's cmc too.
param(
  [Parameter(Position = 0)][ValidateSet('hub', 'home', 'open', 'bg', 'restore')][string]$Action = 'hub',
  [string]$Folder = (Get-Location).Path
)
$ErrorActionPreference = 'Stop'
$plugin = (Resolve-Path (Join-Path $PSScriptRoot '..\plugins\cmc')).Path
$installed = 'cmc@r3v3rs3'
$Folder = (Resolve-Path $Folder).Path

function Disable-Installed {
  # Through cmd, so "already disabled" or "not installed" is only a non-zero exit code, not a PowerShell error.
  cmd /c "claude plugin disable $installed >nul 2>&1"
  if ($LASTEXITCODE -eq 0) {
    Write-Host "cmc: the installed $installed is disabled while you try this one. Run '.\scripts\try-hub.ps1 restore' when you are done." -ForegroundColor DarkGray
  }
}

switch ($Action) {
  { $_ -in 'hub', 'home' } {
    Disable-Installed
    Push-Location $Folder
    try { node (Join-Path $plugin 'bin\cmc.ts') home --plugin-dir $plugin } finally { Pop-Location }
  }
  'open' {
    Disable-Installed
    Push-Location $Folder
    try { claude --plugin-dir $plugin } finally { Pop-Location }
  }
  'bg' {
    Disable-Installed
    Push-Location $Folder
    try { claude --bg --plugin-dir $plugin --name (Split-Path $Folder -Leaf) } finally { Pop-Location }
  }
  'restore' {
    cmd /c "claude plugin enable $installed >nul 2>&1"
    Write-Host "cmc: $installed is enabled again. Restart your sessions to load it." -ForegroundColor DarkGray
  }
}
