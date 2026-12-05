param(
    [Parameter(Mandatory)][string]$PackageDirectory,
    [Parameter(Mandatory)][string]$Version,
    [Parameter(Mandatory)][string]$SourceSha,
    [switch]$VerifyChecksums
)

$ErrorActionPreference = 'Stop'
if ($Version -notmatch '^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$') { throw 'Invalid package version.' }
if ($SourceSha -notmatch '^[a-fA-F0-9]{40}$') { throw 'The full source commit is required.' }
$packageRoot = (Resolve-Path -LiteralPath $PackageDirectory).Path
$ids = @('Aqvenor.Domain', 'Aqvenor.Application')
$expected = @($ids | ForEach-Object { "$_.$Version.nupkg" })
$actual = @(Get-ChildItem -LiteralPath $packageRoot -File -Filter '*.nupkg' | ForEach-Object Name)
if (@(Compare-Object $expected $actual).Count -ne 0) { throw 'The package directory must contain exactly the two release packages.' }

Add-Type -AssemblyName System.IO.Compression
foreach ($id in $ids) {
    $file = Join-Path $packageRoot "$id.$Version.nupkg"
    $archive = [IO.Compression.ZipFile]::OpenRead($file)
    try {
        $entry = $archive.GetEntry("$id.nuspec")
        if (-not $entry) { throw "Missing nuspec for $id." }
        $reader = [IO.StreamReader]::new($entry.Open())
        try { [xml]$spec = $reader.ReadToEnd() } finally { $reader.Dispose() }
        $metadata = $spec.package.metadata
        if ($metadata.id -cne $id -or $metadata.version -cne $Version) { throw "Package identity does not match $id $Version." }
        if ($metadata.repository.url -cne 'https://github.com/rwarx/aqvenor' -or
            $metadata.repository.commit -cne $SourceSha.ToLowerInvariant()) { throw "Repository identity does not match for $id." }
        if ($metadata.license.type -cne 'expression' -or $metadata.license.InnerText -cne 'MIT') { throw "Missing MIT license for $id." }
        if ($metadata.readme -cne 'README.md' -or -not $archive.GetEntry('README.md')) { throw "Missing readme for $id." }
        $assembly = $id.Replace('Aqvenor.', 'AIClient.')
        if (-not $archive.GetEntry("lib/net10.0/$assembly.dll")) { throw "Missing .NET 10 assembly for $id." }
        if ($id -eq 'Aqvenor.Application') {
            $dependencies = @($metadata.dependencies.group | ForEach-Object { $_.dependency })
            $domain = @($dependencies | Where-Object { $_.id -ceq 'Aqvenor.Domain' })
            if ($domain.Count -ne 1 -or $domain[0].version -cne $Version) { throw 'Application must depend on this release of Aqvenor.Domain.' }
        }
    } finally { $archive.Dispose() }
}

$sums = @($expected | Sort-Object | ForEach-Object {
    $hash = (Get-FileHash -LiteralPath (Join-Path $packageRoot $_) -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $_"
})
$manifest = Join-Path $packageRoot 'SHA256SUMS.txt'
if ($VerifyChecksums) {
    if (-not (Test-Path -LiteralPath $manifest) -or
        @(Compare-Object $sums @(Get-Content -LiteralPath $manifest)).Count -ne 0) { throw 'NuGet package checksums do not match.' }
} else {
    [IO.File]::WriteAllText($manifest, (($sums -join "`n") + "`n"), [Text.UTF8Encoding]::new($false))
}
Write-Host "Verified $($ids.Count) NuGet packages: $Version at $SourceSha."
