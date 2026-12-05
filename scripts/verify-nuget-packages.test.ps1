$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
$tempParent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)
$testRoot = Join-Path $tempParent ('aqvenor-nuget-tests-' + [guid]::NewGuid().ToString('N'))
$version = '0.3.4-alpha'
$sourceSha = 'a' * 40
$verifier = Join-Path $PSScriptRoot 'verify-nuget-packages.ps1'
$passed = 0

function New-PackageFixture([string]$Directory, [string]$Id, [string]$Commit = $sourceSha, [string]$License = 'MIT', [bool]$Readme = $true, [string]$DomainVersion = $version) {
    $archive = [IO.Compression.ZipFile]::Open((Join-Path $Directory "$Id.$version.nupkg"), [IO.Compression.ZipArchiveMode]::Create)
    try {
        $dependencies = if ($Id -eq 'Aqvenor.Application') { "<dependencies><group targetFramework=`"net10.0`"><dependency id=`"Aqvenor.Domain`" version=`"$DomainVersion`" /></group></dependencies>" } else { '' }
        $entries = @{
            "$Id.nuspec" = "<package><metadata><id>$Id</id><version>$version</version><license type=`"expression`">$License</license><readme>README.md</readme><repository type=`"git`" url=`"https://github.com/rwarx/aqvenor`" commit=`"$Commit`" />$dependencies</metadata></package>"
            "lib/net10.0/$($Id.Replace('Aqvenor.', 'AIClient.')).dll" = 'fixture assembly'
        }
        if ($Readme) { $entries['README.md'] = 'Package fixture' }
        foreach ($name in $entries.Keys) {
            $writer = [IO.StreamWriter]::new($archive.CreateEntry($name).Open())
            try { $writer.Write($entries[$name]) } finally { $writer.Dispose() }
        }
    } finally { $archive.Dispose() }
}

function New-Fixture([string]$Name) {
    $directory = Join-Path $testRoot $Name
    $null = New-Item -ItemType Directory -Path $directory
    return $directory
}

function Assert-Rejected([scriptblock]$Action, [string]$Expected) {
    try { & $Action } catch {
        if ($_.Exception.Message -notlike "*$Expected*") { throw "Wrong failure: $($_.Exception.Message)" }
        return
    }
    throw "Expected rejection: $Expected"
}

try {
    $null = New-Item -ItemType Directory -Path $testRoot
    $valid = New-Fixture 'valid'
    New-PackageFixture $valid 'Aqvenor.Domain'
    New-PackageFixture $valid 'Aqvenor.Application'
    & $verifier -PackageDirectory $valid -Version $version -SourceSha $sourceSha
    & $verifier -PackageDirectory $valid -Version $version -SourceSha $sourceSha -VerifyChecksums
    $passed++

    Assert-Rejected { & $verifier -PackageDirectory $valid -Version $version -SourceSha 'bad' } 'full source commit'
    $passed++
    Assert-Rejected { & $verifier -PackageDirectory $valid -Version '0.3.3-alpha' -SourceSha $sourceSha } 'exactly the two release packages'
    $passed++

    foreach ($scenario in @('commit', 'license', 'readme', 'dependency', 'missing', 'extra')) {
        $directory = New-Fixture $scenario
        $options = @{}
        $expected = switch ($scenario) {
            'commit' { $options.Commit = 'b' * 40; 'Repository identity' }
            'license' { $options.License = 'Unlicense'; 'MIT license' }
            'readme' { $options.Readme = $false; 'Missing readme' }
            'dependency' { $options.DomainVersion = '0.3.3-alpha'; 'depend on this release' }
            'missing' { 'exactly the two release packages' }
            'extra' { 'exactly the two release packages' }
        }
        New-PackageFixture $directory 'Aqvenor.Domain'
        if ($scenario -ne 'missing') { New-PackageFixture $directory 'Aqvenor.Application' @options }
        if ($scenario -eq 'extra') { New-PackageFixture $directory 'Unexpected' }
        Assert-Rejected { & $verifier -PackageDirectory $directory -Version $version -SourceSha $sourceSha } $expected
        $passed++
    }

    [IO.File]::AppendAllText((Join-Path $valid "Aqvenor.Domain.$version.nupkg"), 'tampered after upload')
    Assert-Rejected { & $verifier -PackageDirectory $valid -Version $version -SourceSha $sourceSha -VerifyChecksums } 'checksums do not match'
    $passed++
    Write-Host "NuGet validation: $passed/10 checks passed."
} finally {
    $resolved = [IO.Path]::GetFullPath($testRoot)
    if ([IO.Path]::GetDirectoryName($resolved) -cne $tempParent -or
        -not [IO.Path]::GetFileName($resolved).StartsWith('aqvenor-nuget-tests-')) { throw 'Unsafe test cleanup path.' }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
