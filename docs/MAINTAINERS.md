# GitHub and releases

[Home](../README.md) / [Install and move data](SETUP.md)

## First push

Start with the **Aster_GitHub** folder prepared for upload. It has a fresh Git history and no remote. Keep the installed app, old repositories, profile exports and Windows shortcuts outside this folder.

1. Install [Git](https://git-scm.com/downloads). Sign in to GitHub and [create an empty repository](https://github.com/new) under **thingsbyt** called **Aster**. Choose **Public** only for a reviewed copy intended for everyone. Leave README, .gitignore and license unchecked. The custom license is already in the project.
2. Open the folder containing this README in Command Prompt or Terminal. On Windows you can type `cmd` in File Explorer's address bar. Run these checks with [Node.js 24](https://nodejs.org/en/download) installed.

```sh
git status --short
git log --oneline --all
git remote -v
node scripts/check-upload.cjs
```

The prepared folder should show a clean working tree, one commit, no remote and zero flags. Review the files, including pictures and any changes you made. The local scanner checks the index and current branch history for common credential patterns and private filenames. It reports counts and paths without printing possible secrets. It cannot recognize every personal detail. See [Before every push](#before-every-push).

3. Check the repository owner and visibility. When ready to upload, run these two commands and sign in through the Git credential prompt if asked.

```sh
git remote add origin https://github.com/thingsbyt/Aster.git
git push -u origin main
```

4. Refresh [the repository](https://github.com/thingsbyt/Aster). Check the visibility, the README images and **main**. The first push includes the installer workflow and starts checks for all three builds. It does not publish a release.

### Starting with the Git bundle instead

In the folder with the bundle, run the following. Unlike a source ZIP, the bundle includes the clean Git history.

```sh
git clone Aster_0.31.1.bundle Aster
cd Aster
git remote set-url origin https://github.com/thingsbyt/Aster.git
git remote -v
node scripts/check-upload.cjs
```

Review the files, then use only the push command from step 3. If a remote already exists, check its URL before changing it. Stop and compare histories if the destination has unexpected commits. Never put a token in the URL.

## Clone and pull

On another computer, install Git and Node.js 24. Sign in with access to the repo. In the folder where you want the project, run the following once.

```sh
git clone https://github.com/thingsbyt/Aster.git
cd Aster
```

Open **Start_Aster.bat** on Windows or **Start_Aster.command** on macOS. For a clean test use **Start_Practice** with the same extension. [Connect a local model](SETUP.md#connect-a-model)

To update, quit Aster. In the clone, check `git status` and save any changes. With a clean working tree, run `git pull --ff-only` and open the launcher again. A failed fast-forward means you should review the branches. A pull updates the code. [Move your own data separately](SETUP.md#move-your-profile).

## Before every push

Check your Git author name and email with `git config user.name` and `git config user.email`. They travel with commits. Use your GitHub no-reply address if you want to keep your email private. Keep site data, credentials, screenshots of real work, workspace files, models, profiles, logs and backups out of the repo.

For example, after editing the README, run these commands. Stage only the files you intended to change.

```sh
git status --short
git diff
git add README.md
git diff --cached
node scripts/check-upload.cjs
git commit -m "Clarify installation steps"
node scripts/check-upload.cjs
git push
```

Stop on a flag or incomplete review. If a credential was committed, remove it from the history you intend to share. Rotate it if exposed. Deleting a file in a later commit leaves earlier copies in history. The redaction tests contain fictional credentials. The scanner recognizes the reviewed sets of test strings in `test/privacy-fixtures.json` by file and digest. Changed matches need review, even in those files.

## Build and check installers

1. Open **Actions > Desktop installers**. Changes to the workflow, package files, staging script or build checks on **main** start a test build. To test any other revision manually, choose **Run workflow** and select the branch. Treat logs and artifacts in a public repository as public. These jobs must use synthetic data only.
2. Wait for Windows x64, Apple Silicon and Intel Mac. Each job installs its own native dependencies, runs desktop checks and tests the packaged app in a disposable profile. Both Mac jobs also try a synthetic profile exported by the Windows job with simulated device keys.
3. Open the run and scroll to **Artifacts**. Choose **Aster-Windows-x64**, **Aster-Mac-arm64** or **Aster-Mac-x64**. Extract the archive and keep its checksum alongside the installer. The synthetic profile is a test fixture.
4. [Install](SETUP.md#get-the-app) on a clean account on each platform. Confirm the correct icon, launch, connection on port 8081, PDF opening, restart, profile transfer and return to the original profile. Check both Mac chips. The launch test alone cannot prove the downloaded installer works.

A Windows publisher certificate and Apple Developer ID signing and notarization are still outstanding. The Mac build uses an ad-hoc signature. Keep builds for development until you have verified the download experience. Never commit signing keys.

## Prepare a release

Only after reviewing all three builds, tag the tested commit on main. For this version, run the following.

```sh
git tag v0.31.1
git push origin v0.31.1
```

The version must match `package.json`. The workflow checks the three installers against their hashes and creates a **draft** with `SHA256SUMS.txt`. Check the draft files and notes before clicking **Publish release**. Manual runs never create a release. The Releases page shows installers to readers only after publication.

To compare a Windows download, run `Get-FileHash .\Aster-Windows-x64.exe -Algorithm SHA256` in PowerShell. On a Mac run `shasum -a 256 Aster-Mac-arm64.dmg` or substitute the Intel filename. Compare with the matching line in the release checksums.

## Local checks

- Run `npm ci --include=optional` in a fresh clone, then `npm run test:desktop`. Run `npm run check` for the broader suite.
- Use `npm run test:native` to check the Electron UI with an isolated profile. Optional Chromium tests need Playwright, pngjs, jpeg-js and a local Chrome executable in `CHROME`. The switches are `ASTER_WALLET_BROWSER`, `ASTER_FIELD_CHROMIUM`, `ASTER_TEAM_CHROMIUM` and `ASTER_ARCADE_CHROMIUM`. Set each to `1` for the offline browser cases.
- Use `npm run dist:win` on Windows or `npm run dist:mac` on a Mac matching the target processor. Packaging fetches a pinned build tool. On Windows, `npm run stage:win` can assemble a portable folder in `dist` using an installed Electron runtime. It leaves existing builds alone.
