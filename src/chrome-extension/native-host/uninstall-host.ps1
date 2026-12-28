# Removes what install-host.ps1 registered for the Wisenet UDP native
# messaging host (current user, HKCU). Usage:
#   powershell -ExecutionPolicy Bypass -File uninstall-host.ps1
# or double-click uninstall-host.cmd.
#
# Undoes exactly the two things install-host.ps1 writes, for both Chrome
# and Edge, and nothing else:
#   - HKCU\Software\{Google\Chrome,Microsoft\Edge}\NativeMessagingHosts\com.wisenet.ipinstaller
#   - %LOCALAPPDATA%\WisenetIPInstaller\native-host\com.wisenet.ipinstaller.json
# The extension itself is removed from chrome://extensions / edge://extensions,
# and the folder this script sits in is yours to delete afterwards. Safe to
# run more than once: anything already gone is reported and skipped.

$ErrorActionPreference = 'Stop'

$hostName = 'com.wisenet.ipinstaller'

$registryRoots = @(
    'HKCU:\Software\Google\Chrome\NativeMessagingHosts',
    'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts'
)
foreach ($root in $registryRoots) {
    $regPath = Join-Path $root $hostName
    if (Test-Path $regPath) {
        Remove-Item -Path $regPath -Recurse -Force
        Write-Host "Removed:   $regPath"
    } else {
        Write-Host "Not found: $regPath"
    }
}

$stableDir = Join-Path $env:LOCALAPPDATA 'WisenetIPInstaller\native-host'
$manifestPath = Join-Path $stableDir "$hostName.json"
if (Test-Path $manifestPath) {
    Remove-Item -Path $manifestPath -Force
    Write-Host "Removed:   $manifestPath"
} else {
    Write-Host "Not found: $manifestPath"
}

# Remove the directories install-host.ps1 created, but only when empty, so
# nothing else that might live there is touched.
foreach ($d in @($stableDir, (Split-Path -Parent $stableDir))) {
    if ((Test-Path $d) -and -not (Get-ChildItem -Force $d)) {
        Remove-Item -Path $d -Force
        Write-Host "Removed:   $d"
    }
}

Write-Host "Restart Chrome/Edge (fully close every window) so the browser forgets the host."
