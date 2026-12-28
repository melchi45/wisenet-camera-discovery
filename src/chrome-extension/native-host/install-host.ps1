# Registers the Wisenet UDP native messaging host for Google Chrome
# (current user, HKCU). Usage:
#   powershell -ExecutionPolicy Bypass -File install-host.ps1 [extension-id]
# or double-click install-host.cmd.
param(
    # The ID that the "key" in manifest.json gives this extension on every PC.
    [string]$ExtensionId = 'ihcdpceodailngfjicepeliafblopphg'
)

# Without this a failed step is only printed, and the script reports success.
$ErrorActionPreference = 'Stop'

$hostName = 'com.wisenet.ipinstaller'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path

# The executable has Node.js inside; it is in the Windows zip of a release.
# Without it, the .bat starts wisenet-udp-host.js with the installed Node.js.
$hostPath = Join-Path $dir 'wisenet-udp-host.exe'
if (-not (Test-Path $hostPath)) {
    $hostPath = Join-Path $dir 'wisenet-udp-host.bat'
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        Write-Warning 'node was not found in PATH; the host needs Node.js to run.'
    }
}

$manifest = [ordered]@{
    name            = $hostName
    description     = 'Wisenet IP Installer UDP discovery native host'
    path            = $hostPath
    type            = 'stdio'
    allowed_origins = @("chrome-extension://$ExtensionId/")
}

# The manifest itself is written outside this script's own directory —
# when run from dist/chrome-extension/native-host/ (the built output,
# not this checked-in source copy), that directory gets wiped and
# recreated by every `npm run build`, which would delete this file and
# silently break the registry entry below (its (default) value would
# point at a manifest that no longer exists). $manifest.path above still
# points *into* dist/ — that's fine, since build.js recreates
# wisenet-udp-host.bat at that same path every time (but not the .exe); only the manifest
# registration itself needs to live somewhere stable. Mirrors
# install-host.sh's use of a stable OS-standard directory
# (~/.config/google-chrome/NativeMessagingHosts) instead of writing next
# to itself, for the same reason.
$stableDir = Join-Path $env:LOCALAPPDATA 'WisenetIPInstaller\native-host'
New-Item -Path $stableDir -ItemType Directory -Force | Out-Null
$manifestPath = Join-Path $stableDir "$hostName.json"
$manifest | ConvertTo-Json | Set-Content -Encoding UTF8 $manifestPath

Write-Host "Installed: $manifestPath"
Write-Host "Host:      $hostPath"

# Both browsers this extension targets (see repo README's title) read
# native messaging host registrations from their OWN, separate
# HKCU\...\NativeMessagingHosts key — registering only Chrome's silently
# leaves Edge unable to find the host ("Access to the specified native
# messaging host is forbidden"/"not found") even though the manifest
# itself is correct and up to date. Both keys point at the exact same
# manifest file above; nothing else differs between the two browsers.
$registryRoots = @(
    'HKCU:\Software\Google\Chrome\NativeMessagingHosts',
    'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts'
)
foreach ($root in $registryRoots) {
    $regPath = Join-Path $root $hostName
    New-Item -Path $regPath -Force | Out-Null
    Set-ItemProperty -Path $regPath -Name '(default)' -Value $manifestPath
    Write-Host "Registry:  $regPath"
}

Write-Host "Restart Chrome/Edge (fully close every window, not just this tab), then click 'Start Discovery' in the extension window."
