param(
    [Parameter(Mandatory)][ValidateRange(1, 2147483647)][int]$Build,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$Commit,
    [Parameter(Mandatory)][string]$OutFile
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$archive = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutFile)
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($archive)) | Out-Null
$stage = Join-Path ([IO.Path]::GetTempPath()) ('rbx-package-' + [guid]::NewGuid())
[IO.Directory]::CreateDirectory($stage) | Out-Null
try {
    foreach ($path in @('dist', 'package.json', 'package-lock.json', 'scripts/windows/rbx-launcher.cjs', 'scripts/windows/install-rbx.mjs')) {
        Copy-Item -LiteralPath (Join-Path $repo $path) -Destination $stage -Recurse
    }
    @{ build = $Build; commit = $Commit } | ConvertTo-Json -Compress |
        Set-Content -LiteralPath (Join-Path $stage 'rbx-release.json') -Encoding Ascii
    Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $archive -Force
} finally {
    Remove-Item -LiteralPath $stage -Recurse -Force
}
