# Use only on a clean, disposable Windows runner.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:PAGES_RUNNER -ne 'github-hosted') {
    throw 'This test installs software. Run it on a disposable GitHub-hosted Windows runner.'
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$env:PAGES_TEST_PROFILE = Join-Path $env:RUNNER_TEMP ('pages-test-' + [Guid]::NewGuid().ToString('N'))
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
function Get-PagesInstall {
    Get-ItemProperty -Path $uninstallKey -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName -like 'PIMS Pages*' }
}
function Invoke-PagesSetup([string]$file, [int]$expected = 0) {
    $process = Start-Process -FilePath (Resolve-Path -LiteralPath $file).Path -ArgumentList '/S','/currentuser' -WindowStyle Hidden -PassThru
    if (!$process.WaitForExit(150000) -or $process.ExitCode -ne $expected) {
        throw "Unexpected installer result for $file ($($process.ExitCode))"
    }
}
function Test-PagesInstall([string]$expected) {
    $entry = @(Get-PagesInstall)
    if ($entry.Count -ne 1 -or $entry[0].DisplayVersion -ne $expected) { throw "Expected one Pages $expected registration." }
    $icon = ($entry[0].DisplayIcon -replace ',0$','').Trim('"')
    $exe = Join-Path (Split-Path $icon) 'PIMS Pages.exe'
    if (!(Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Missing installed executable at $exe" }
    $env:PAGES_TEST_APP = Join-Path (Split-Path $exe) 'resources\app.asar\app'
    return $exe
}
if (Get-PagesInstall) { throw 'Use a fresh runner.' }
$setup = 'dist\PIMS-Pages-Setup.exe'
$previous = 'dist\baseline\PIMS-Pages-Setup.exe'
# Generate an earlier installer version without changing the candidate app.
node node_modules/electron-builder/out/cli/cli.js --win nsis --x64 --publish never --config.extraMetadata.version=0.0.0 --config.directories.output=dist/baseline --config.compression=store
if ($LASTEXITCODE) { throw 'Baseline packaging failed.' }
Invoke-PagesSetup $previous
$before = Test-PagesInstall '0.0.0'
node test/run.mjs write
if ($LASTEXITCODE) { throw 'Could not persist a note in the baseline.' }
Invoke-PagesSetup $setup
$after = Test-PagesInstall $version
if ($after -ne $before) { throw 'Upgrade changed the installation path.' }
if ((Get-FileHash -LiteralPath $after).Hash -ne (Get-FileHash -LiteralPath 'dist\win-unpacked\PIMS Pages.exe').Hash) {
    throw 'Installed executable differs from the candidate.'
}
Invoke-PagesSetup $previous 3
$null = Test-PagesInstall $version
node test/run.mjs read login
if ($LASTEXITCODE) { throw 'Installed app failed upgrade or login checks.' }
# Boot the installed executable itself as well as the instrumented archive.
# The disposable runner has no real credentials, notes, or other Pages users.
$app = Start-Process -FilePath $after -WindowStyle Hidden -PassThru
if ($app.WaitForExit(6500)) { throw 'Installed Pages quit during startup.' }
if (!(Get-ChildItem -LiteralPath (Join-Path $env:APPDATA 'PIMS Pages') -Force)) {
    throw 'The installed executable did not initialize its own profile.'
}
Invoke-PagesSetup $setup 2
if ($app.HasExited) { throw 'Setup closed a running Pages instance.' }
Write-Output "Fresh setup, upgrade to $version, downgrade refusal, note, favorite, session and open-app protection passed."
