$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
$tempParent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)
$testRoot = Join-Path $tempParent ('aqvenor-package-restore-tests-' + [guid]::NewGuid().ToString('N'))
$version = '0.3.4-alpha'
$sourceSha = 'a' * 40
$verifier = Join-Path $PSScriptRoot 'verify-published-nuget-packages.ps1'
$metadataVerifier = Join-Path $PSScriptRoot 'verify-nuget-packages.ps1'
$previousCache = [Environment]::GetEnvironmentVariable('NUGET_PACKAGES')
$passed = 0

function New-PackageFixture([string]$Directory, [string]$Id) {
    $archive = [IO.Compression.ZipFile]::Open((Join-Path $Directory "$Id.$version.nupkg"), [IO.Compression.ZipArchiveMode]::Create)
    try {
        $dependencies = if ($Id -eq 'Aqvenor.Application') { "<dependencies><group targetFramework=`"net10.0`"><dependency id=`"Aqvenor.Domain`" version=`"$version`" /></group></dependencies>" } else { '' }
        $entries = @{
            "$Id.nuspec" = "<package><metadata><id>$Id</id><version>$version</version><authors>Aqvenor</authors><description>Restore fixture</description><license type=`"expression`">MIT</license><readme>README.md</readme><repository type=`"git`" url=`"https://github.com/rwarx/aqvenor`" commit=`"$sourceSha`" />$dependencies</metadata></package>"
            "lib/net10.0/$($Id.Replace('Aqvenor.', 'AIClient.')).dll" = 'fixture assembly'
            'README.md' = 'Package fixture'
        }
        foreach ($name in $entries.Keys) {
            $writer = [IO.StreamWriter]::new($archive.CreateEntry($name).Open())
            try { $writer.Write($entries[$name]) } finally { $writer.Dispose() }
        }
    } finally { $archive.Dispose() }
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
    $checkout = Join-Path $testRoot 'checkout'
    $staged = Join-Path $checkout 'nuget-packages'
    $feed = Join-Path $testRoot 'registry & fixture'
    $null = New-Item -ItemType Directory -Path $staged, $feed
    foreach ($id in @('Aqvenor.Domain', 'Aqvenor.Application')) { New-PackageFixture $staged $id }
    & $metadataVerifier -PackageDirectory $staged -Version $version -SourceSha $sourceSha
    Copy-Item -LiteralPath (Join-Path $staged "Aqvenor.Domain.$version.nupkg"), (Join-Path $staged "Aqvenor.Application.$version.nupkg") -Destination $feed

    # A probe inside this checkout would fail before it could verify the registry.
    $props = '<Project><PropertyGroup><ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally><TreatWarningsAsErrors>true</TreatWarningsAsErrors></PropertyGroup></Project>'
    $targets = '<Project><Target Name="RejectInheritedProbe" BeforeTargets="Restore"><Error Text="Probe inherited checkout targets" /></Target></Project>'
    [IO.File]::WriteAllText((Join-Path $checkout 'Directory.Build.props'), $props)
    [IO.File]::WriteAllText((Join-Path $checkout 'Directory.Build.targets'), $targets)
    [IO.File]::WriteAllText((Join-Path $checkout 'Directory.Packages.props'), '<Project><PropertyGroup><ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally></PropertyGroup></Project>')
    $env:NUGET_PACKAGES = Join-Path $checkout 'inherited-cache'
    Push-Location $checkout
    try {
        & $verifier -PackageDirectory $staged -Version $version -SourceSha $sourceSha -PackageOwner 'rwarx' -RegistrySource $feed
        if (Test-Path -LiteralPath $env:NUGET_PACKAGES) { throw 'Verifier used the inherited cache.' }
        if ([IO.File]::ReadAllText((Join-Path $checkout 'Directory.Build.props')) -cne $props) { throw 'Verifier changed checkout props.' }
        if (Test-Path -LiteralPath (Join-Path $checkout 'package-probe')) { throw 'Verifier created its probe in the checkout.' }
        $passed++

        [IO.File]::AppendAllText((Join-Path $feed "Aqvenor.Domain.$version.nupkg"), 'registry archive differs')
        Assert-Rejected { & $verifier -PackageDirectory $staged -Version $version -SourceSha $sourceSha -PackageOwner 'rwarx' -RegistrySource $feed } 'Published archive differs from the staged package'
        $passed++
        Assert-Rejected { & $verifier -PackageDirectory $staged -Version $version -SourceSha $sourceSha -PackageOwner '../other' -RegistrySource $feed } 'Invalid GitHub package owner'
        $passed++
    } finally {
        Pop-Location
    }
    Write-Host "Published NuGet verification: $passed/3 checks passed."
} finally {
    [Environment]::SetEnvironmentVariable('NUGET_PACKAGES', $previousCache)
    $resolved = [IO.Path]::GetFullPath($testRoot)
    if ([IO.Path]::GetDirectoryName($resolved) -cne $tempParent -or
        -not [IO.Path]::GetFileName($resolved).StartsWith('aqvenor-package-restore-tests-')) { throw 'Unsafe test cleanup path.' }
    if (Test-Path -LiteralPath $resolved) { Remove-Item -LiteralPath $resolved -Recurse -Force }
}
