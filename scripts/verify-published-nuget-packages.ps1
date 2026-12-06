param(
    [Parameter(Mandatory)][string]$PackageDirectory,
    [Parameter(Mandatory)][string]$Version,
    [Parameter(Mandatory)][string]$SourceSha,
    [Parameter(Mandatory)][string]$PackageOwner,
    [string]$RegistrySource
)

$ErrorActionPreference = 'Stop'
if ($PackageOwner -notmatch '^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$') { throw 'Invalid GitHub package owner.' }
$packageRoot = (Resolve-Path -LiteralPath $PackageDirectory).Path
& (Join-Path $PSScriptRoot 'verify-nuget-packages.ps1') -PackageDirectory $packageRoot -Version $Version -SourceSha $SourceSha -VerifyChecksums
if ([string]::IsNullOrWhiteSpace($RegistrySource)) {
    $RegistrySource = "https://nuget.pkg.github.com/$PackageOwner/index.json"
}

# Keep repository build props, central versions and user caches out of the probe.
$tempParent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)
$probeRoot = Join-Path $tempParent ('aqvenor-package-probe-' + [guid]::NewGuid().ToString('N'))
$cache = Join-Path $probeRoot 'packages'
$project = Join-Path $probeRoot 'probe.csproj'
$config = Join-Path $probeRoot 'NuGet.Config'
$previousCredentials = [Environment]::GetEnvironmentVariable('NuGetPackageSourceCredentials_github')

try {
    $null = New-Item -ItemType Directory -Path $probeRoot
    $escapedSource = [Security.SecurityElement]::Escape($RegistrySource)
    [IO.File]::WriteAllText($config, @"
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <packageSources>
    <clear />
    <add key="github" value="$escapedSource" />
    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" />
  </packageSources>
  <packageSourceMapping>
    <clear />
    <packageSource key="github"><package pattern="Aqvenor.*" /></packageSource>
    <packageSource key="nuget.org"><package pattern="*" /></packageSource>
  </packageSourceMapping>
</configuration>
"@, [Text.UTF8Encoding]::new($false))
    [IO.File]::WriteAllText($project, @"
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Aqvenor.Domain" Version="$Version" />
    <PackageReference Include="Aqvenor.Application" Version="$Version" />
  </ItemGroup>
</Project>
"@, [Text.UTF8Encoding]::new($false))
    if (-not [string]::IsNullOrWhiteSpace($env:PACKAGE_TOKEN)) {
        # Credentials live only in the child process environment, never in config.
        $env:NuGetPackageSourceCredentials_github = "Username=$PackageOwner;Password=$env:PACKAGE_TOKEN"
    }
    dotnet restore $project --configfile $config --packages $cache --force --no-cache --verbosity minimal
    if ($LASTEXITCODE -ne 0) { throw 'Could not restore the published package versions.' }
    foreach ($id in @('Aqvenor.Domain', 'Aqvenor.Application')) {
        $lowerId = $id.ToLowerInvariant()
        $lowerVersion = $Version.ToLowerInvariant()
        $restored = Join-Path $cache "$lowerId/$lowerVersion/$lowerId.$lowerVersion.nupkg"
        if (-not (Test-Path -LiteralPath $restored -PathType Leaf)) { throw "Restored archive is missing for $id." }
        $stagedHash = (Get-FileHash -LiteralPath (Join-Path $packageRoot "$id.$Version.nupkg") -Algorithm SHA256).Hash
        $restoredHash = (Get-FileHash -LiteralPath $restored -Algorithm SHA256).Hash
        if ($stagedHash -cne $restoredHash) { throw "Published archive differs from the staged package: $id $Version." }
    }
    Write-Host "Verified 2 published NuGet archives: $Version at $SourceSha."
} finally {
    [Environment]::SetEnvironmentVariable('NuGetPackageSourceCredentials_github', $previousCredentials)
    $resolved = [IO.Path]::GetFullPath($probeRoot)
    if ([IO.Path]::GetDirectoryName($resolved) -cne $tempParent -or
        -not [IO.Path]::GetFileName($resolved).StartsWith('aqvenor-package-probe-')) { throw 'Unsafe probe cleanup path.' }
    if (Test-Path -LiteralPath $resolved) { Remove-Item -LiteralPath $resolved -Recurse -Force }
}
