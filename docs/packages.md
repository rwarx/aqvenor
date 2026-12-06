# Aqvenor .NET packages

The release workflow publishes two reusable libraries to
[GitHub Packages](https://github.com/rwarx/aqvenor/packages):

- `Aqvenor.Domain`: provider-neutral conversation, model, graph and agent contracts.
- `Aqvenor.Application`: host-neutral chat orchestration, agent services and abstractions;
  it depends on the matching `Aqvenor.Domain` version.

Both target .NET 10 and use the MIT license. They contain the existing `AIClient.*`
namespaces and assembly names. They are alpha APIs and may change between releases.
Concrete persistence, provider clients, Windows integration and desktop hosts remain
in the repository. To install the desktop application, use the Windows installer on
the [releases page](https://github.com/rwarx/aqvenor/releases).

## Install

GitHub's NuGet registry requires authentication, including for public packages.
Use a GitHub token with `read:packages` and configure the source locally:

```powershell
dotnet nuget add source https://nuget.pkg.github.com/rwarx/index.json --name aqvenor --username YOUR_GITHUB_USERNAME --password YOUR_TOKEN
dotnet add package Aqvenor.Application --version 0.3.5-alpha --source https://nuget.pkg.github.com/rwarx/index.json
```

The application package brings in the domain library automatically. Add
`Aqvenor.Domain` directly if only the shared contracts are needed. Keep credentials
in your user-level NuGet configuration rather than committing them to a project.

## Publish

Version tags drive the release workflow. It packs both libraries from the tested
tag commit, verifies package identities, license, readme, dependency and repository
commit, and stages a SHA-256 manifest. After the desktop release is published, a
separate job publishes those exact archives with a job-scoped GitHub token.
Existing package versions are not overwritten. The workflow restores both packages
from GitHub Packages to verify that the registry can serve the published version.
