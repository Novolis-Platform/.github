# Org landing status matrices

The [organization profile README](../profile/README.md) includes generated **Repository CI** and **Package versions** tables.

## Regenerate

```powershell
pwsh -File scripts/Update-OrgLandingStatus.ps1
```

Requires `gh` authenticated to `Novolis-Platform`. Then **commit and push** to `main` so https://github.com/Novolis-Platform updates.

Do **not** hand-edit content between:

```text
<!-- novolis-org-status:start -->
<!-- novolis-org-status:end -->
```

## What the script does

1. Lists public non-archived org repos and their `.github/workflows/*`
2. Records the latest completed `merge.yml` and `release.yml` run that was not cancelled only because a newer run superseded it. Libraries publish packages from merge, so Failed lists that merge when it failed or was cancelled. Apps publish APKs and installers from release, so a failed app release is listed too. Shipped lists an app GitHub Release only when it published assets. A library tag with no installers is not a ship.
3. Records the latest GitHub Release per repository, the downloadable assets on shipped app releases, plus the highest GPR and nuget.org versions
4. Writes that snapshot to `site/status.json` and into `profile/README.md` as failed runs, shipped releases, latest app downloads, and the inventory

Merge and release workflows call `dispatch-org-landing`. Organization secret `NOVOLIS_LANDING_TOKEN` is a write deploy key on `Novolis-Platform/.github`, available to all org repositories. The action pushes an empty commit to `landing-refresh`; `refresh-org-landing.yml` then rewrites `site/status.json` on `main`. A commit that only changes that file does not rebuild the docs site. The daily schedule is the backup when no workflow asked.

When the docs home opens, `site/assets/site.js` replaces the baked cards:

- nuget.org versions come from one NuGet search (`azuresearch-usnc.nuget.org`, prerelease included). A package is filed under the repository named by its `projectUrl`.
- Workflow pass, fail, and cancel come from the public workflow badge (`merge.yml` on `main`, and `release.yml` for `novolis-apps`). The page does not call `api.github.com`.
- GitHub Packages versions come from `site/status.json` on `main`. Listing those versions returns 401 without a token, so the landing refresh is what reads the Packages API and publishes the numbers. The browser loads that file from raw GitHub instead of the HTML baked at the last Pages deploy.

Cursor agents: see workspace skill `novolis-org-landing`.

Profile tokens, repo banners, and `site/repo-catalog.json` are generated — do not hand-edit them:

```powershell
pwsh -File d:\novolis\novolis-governance\scripts\Export-GraphicalProfile.ps1
pwsh -File d:\novolis\novolis-governance\scripts\Upgrade-RepoMarketingReadmes.ps1 -SkipReadmes
pwsh -File d:\novolis\novolis-governance\scripts\verify-graphical-profile.ps1
```
