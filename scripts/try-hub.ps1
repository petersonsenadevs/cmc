# cmc — try the plugin from this checkout without installing it. Author: Peterson Sena (r3v3rs3).
#
#   .\scripts\try-hub.ps1 open [-Folder <project>]   Claude Code in a project, with cmc from this checkout
#   .\scripts\try-hub.ps1 bg   [-Folder <project>]   the same, as a background session (to switch to)
#   .\scripts\try-hub.ps1 home                       this terminal as cmc's: shows a background session, switches from the hub
#   .\scripts\try-hub.ps1 restore                    back to the installed cmc
#
# While trying, the installed cmc (cmc@r3v3rs3) is disabled, so it does not load twice; "restore" enables it again.
# Sessions started from the hub (+ New session, Resume) load this checkout's cmc too.
param(
  [Parameter(Position = 0)][ValidateSet('open', 'bg', 'home', 'restore')][string]$Action = 'open',
  [string]$Folder = (Get-Location).Path
)
$ErrorActionPreference = 'Stop'
$plugin = (Resolve-Path (Join-Path $PSScriptRoot '..\plugins\cmc')).Path
$installed = 'cmc@r3v3rs3'

function Disable-Installed {
  # Quiet when it is not installed, or already disabled.
  $listed = (claude plugin list 2>$null | Out-String)
  if ($listed -match [regex]::Escape($installed)) {
    claude plugin disable $installed 2>$null | Out-Null
    Write-Host "cmc: the installed $installed is disabled while you try this one. Run '.\scripts\try-hub.ps1 restore' when you are done." -ForegroundColor DarkGray
  }
}

switch ($Action) {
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
  'home' {
    Disable-Installed
    node (Join-Path $plugin 'bin\cmc.ts') home
  }
  'restore' {
    claude plugin enable $installed
    Write-Host "cmc: $installed is enabled again. Restart your sessions to load it." -ForegroundColor DarkGray
  }
}
