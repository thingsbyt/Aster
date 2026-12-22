# Setup and updates

[Home](../README.md) / [Builds and releases](MAINTAINERS.md#build-and-check-installers)

## Get the app

These links download the latest release directly. You can install without signing in to GitHub or installing Git or Node.js. Your model runs separately.

- **Windows x64** - Download and run [Aster-Windows-x64.exe](https://github.com/thingsbyt/Aster/releases/latest/download/Aster-Windows-x64.exe). It installs for your account.
- **Apple Silicon** - If **Apple menu > About This Mac** lists an Apple chip, open [Aster-Mac-arm64.dmg](https://github.com/thingsbyt/Aster/releases/latest/download/Aster-Mac-arm64.dmg) and drag Aster into Applications.
- **Intel Mac** - If **About This Mac** lists an Intel processor, open [Aster-Mac-x64.dmg](https://github.com/thingsbyt/Aster/releases/latest/download/Aster-Mac-x64.dmg) and drag Aster into Applications.

The Windows installer is unsigned. Mac apps use an ad-hoc signature and lack Apple Developer ID and notarization. For a Mac verification warning, see [the first-open instructions](../README.md#if-your-mac-says-it-cannot-verify-aster). Managed computers may prevent this exception. Contact your administrator if so.

## Verify your download

Get [SHA256SUMS.txt](https://github.com/thingsbyt/Aster/releases/latest/download/SHA256SUMS.txt) for the latest release. For an older installer, use the checksum file from its [matching release](https://github.com/thingsbyt/Aster/releases). In the downloads folder, run the command for your file.

| Computer | Command |
| --- | --- |
| Apple Silicon | `shasum -a 256 Aster-Mac-arm64.dmg` |
| Intel Mac | `shasum -a 256 Aster-Mac-x64.dmg` |
| Windows PowerShell | `Get-FileHash .\Aster-Windows-x64.exe -Algorithm SHA256` |

Compare the result with the full hash on the matching line. For an Actions artifact, use the adjacent .sha256 file. A checksum verifies file integrity against the release list. It cannot establish the publisher's identity. Stop if the values differ. Never override a malware, damage or tampering warning. [Apple's guidance](https://support.apple.com/en-us/102445)

## Run the source

Get [Node.js 24 with npm](https://nodejs.org/en/download). Choose the native installer for your processor. Use **Code > Download ZIP** and extract it to a writable folder. You can also [clone with Git](MAINTAINERS.md#clone-and-pull). On a Mac, a Git clone preserves executable permissions.

| Launch | Windows | Mac |
| --- | --- | --- |
| Normal profile | `Start_Aster.bat` | `Start_Aster.command` |
| Separate test profile | `Start_Practice.bat` | `Start_Practice.command` |

Open a launcher and leave its terminal open. The first launch needs internet for npm packages and Electron. Existing installations get checked at startup. A replacement is prepared separately so an interrupted download leaves the previous dependencies in place. If you see a setup error, check the network, available disk space and Node version. Reopen the launcher after fixing the problem.

If your computer cannot run the launcher, use Command Prompt on Windows or Terminal on macOS in the folder containing `package.json`. For a fresh checkout, run these commands one at a time.

```sh
node --version
npm ci --include=optional
npm start
```

Use `npm run practice` in place of the last line for a test profile. In PowerShell use `npm.cmd` if needed. On a Mac, choose native Node for your chip. Never copy `node_modules` between computers. Practice keeps a separate history and permissions. Visits to real sites are still real visits.

## Connect a model

Start your local model server separately. The default is `http://127.0.0.1:8081/v1`. The app does not download model weights. It can find a sole available model automatically. If you use a different port, open **Models**, enter the port, choose **Find models**, select the model ID and click **Connect model**. A manual selection stays pinned.

- **Waiting for a model** - Open [the local model list](http://127.0.0.1:8081/v1/models) on the same computer. If it cannot connect, start the server or check its port. If it is still loading, Aster will retry. If you see a model list, check the selected model.
- **Switched models** - Refresh the list and choose the new model if you previously selected one manually.
- **Slow or busy** - Check whether another program is using your server's available slots. Try a short chat when one is free.
- **New Mac** - Start a compatible server locally on the Mac. The Windows WSL sandbox and Strata launcher are optional Windows features. The browser reader can work without those helpers.

## A clean first launch

This edition creates separate profiles for Aster, Practice and Pip Arcade. It uses a new workspace under **Documents > Aster Desktop**. It never imports your earlier data automatically. Start without importing for an empty profile. The offline lessons and examples that come with the app are shared course material. Pip begins with a new identity and zero prior interactions. Built-in skills are available immediately. Idle training can start new local learning after launch.

Opening another copy of this edition on the same account reuses its new profile. Reinstalling the app does not erase your work.

## Move your profile

![Preferences with the Export Aster and Import Aster controls](images/preferences.png)

1. Open the app with the history you want to move. Let active tasks finish. Save open work. In **Preferences > Move your profile**, click **Export Aster**. Choose a new file outside your Git and workspace folders. Enter a passphrase of at least 12 characters twice. You will need it to import.
2. Move the encrypted `.aster` file privately. In the destination app choose **Import Aster**. Enter the passphrase and check the source, date and counts.
3. Click **Import and restart**. Open Models and confirm the server. Use **Switch back** to return to a previous profile. Each import opens a separate copy with a fresh browser session and workspace.

**Included** - memories, custom skills, chat text, selected preferences, wiki pages, reading subscriptions, reference entries, Pip's identity and saved learning. Model-specific statistics can differ. Aster asks before omitting chats flagged for credentials or local paths.

**Left on the original machine** - site logins and permissions, wallet access, the private About you card, server settings, attachments and workspace files. Copy your own project files separately if you need them. Library references need a fresh check.

This is a snapshot. Copies do not sync or merge. Keep your passphrase separate and your original profile until you have checked the import. Even filtered chats can contain private text.

## Update

Export a backup first, then quit Aster. [Download the latest installer](#get-the-app) for your computer and install it. For a Git checkout, [pull the latest code](MAINTAINERS.md#clone-and-pull) and open the launcher. On the same account, later versions of this edition reuse its profile. Choose Practice to try a new version separately.

## Screenshots

These are direct Chromium captures of Aster's shipped interface. A temporary test bridge stood in for Electron's desktop services. The home screen shows an unsent example with a demo connection. No private profile or live model was used. Arena shows a preference exercise. The Playground history comes from two runs on the same maze. The [training dashboard](images/pip-training.png) shows three offline practice rounds with a fresh local store.

Press **F1** in Aster for the built-in handbook. A source checkout also includes [Aster_Guide.html](../Aster_Guide.html) for offline reading.
