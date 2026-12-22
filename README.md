<p align="center">
  <img src="assets/aster-icon-128.png" width="72" height="72" alt="">
</p>
<h1 align="center">Aster</h1>
<p align="center"><strong>A desktop browser that works with your local AI model.</strong><br>
Give it a task, watch it work, and check the result against the sources.</p>
<p align="center">
  <strong>Download Aster</strong><br>
  <a href="https://github.com/thingsbyt/Aster/releases/latest/download/Aster-Windows-x64.exe"><strong>Windows x64</strong></a> &nbsp; / &nbsp;
  <a href="https://github.com/thingsbyt/Aster/releases/latest/download/Aster-Mac-arm64.dmg"><strong>Mac (Apple Silicon)</strong></a> &nbsp; / &nbsp;
  <a href="https://github.com/thingsbyt/Aster/releases/latest/download/Aster-Mac-x64.dmg"><strong>Mac (Intel)</strong></a>
</p>
<p align="center">
  <a href="#install-aster">Installation</a> &nbsp; / &nbsp;
  <a href="#connect-your-model">Connect a model</a> &nbsp; / &nbsp;
  <a href="#meet-pip">Meet Pip</a> &nbsp; / &nbsp;
  <a href="docs/SETUP.md">Setup &amp; help</a>
</p>

![Aster home with the Director and Defender around the particle portrait, and a draft question about train schedules](docs/images/desk.png)

**Try it with a real decision.** Attach two train timetables and ask which trip gives you the most time in the city. Ask for the rows that support the answer. The Director plans the work, the Defender checks permissions and progress, and the task receipt shows what Aster verified.

## Install Aster

Choose your computer below. No GitHub account, Git or Node.js required. Your model runs separately.

| Computer | Download | Open |
| --- | --- | --- |
| Windows 64-bit (Intel or AMD) | [**Download EXE**](https://github.com/thingsbyt/Aster/releases/latest/download/Aster-Windows-x64.exe) | Double-click to install for your account. |
| Mac with Apple Silicon | [**Download DMG**](https://github.com/thingsbyt/Aster/releases/latest/download/Aster-Mac-arm64.dmg) | Open and drag Aster into Applications. |
| Mac with Intel | [**Download DMG**](https://github.com/thingsbyt/Aster/releases/latest/download/Aster-Mac-x64.dmg) | Open and drag Aster into Applications. |

On a Mac, **Apple menu > About This Mac** shows the chip or processor. The Windows installer is unsigned. The Mac apps are ad-hoc signed and have no Apple notarization.

[Release notes](https://github.com/thingsbyt/Aster/releases/latest) / [SHA-256 checksums](https://github.com/thingsbyt/Aster/releases/latest/download/SHA256SUMS.txt) / [Verify a download](docs/SETUP.md#verify-your-download) / [Run from source](#start-from-source)

### If your Mac says it cannot verify Aster

Only continue if you trust the download and have [checked its checksum](docs/SETUP.md#verify-your-download). If macOS reports malware, damage or tampering, stop.

1. Try opening **Aster** from Applications once, then dismiss the verification warning.
2. Open **System Settings > Privacy & Security**. Scroll down to **Security**.
3. If macOS lists Aster, choose **Open Anyway**, then **Open**. Your Mac remembers this exception for the app.

If the button is missing, see [Apple's instructions](https://support.apple.com/en-us/102445) or [run from source](#start-from-source). Leave system-wide security settings enabled.

### Start from source

1. Install [Node.js 24 with npm](https://nodejs.org/en/download) once.
2. Choose **Code > Download ZIP** on GitHub. Extract it and open the folder containing `package.json`.
3. Double-click **Start_Aster.bat** on Windows or **Start_Aster.command** on Mac. The first launch downloads dependencies. Later launches reuse them.

To try Aster with a separate profile, use **Start_Practice** with the same extension. [Terminal instructions and troubleshooting](docs/SETUP.md)

## Connect your model

Start an OpenAI-compatible model server on this computer. Aster looks at **127.0.0.1 on port 8081** and retries while the server loads. For a different port or more than one model, open **Models > Find models**, choose the model and click **Connect model**.

> **First check** &nbsp; Ask Aster to calculate 18% of 250 with the worksheet. Look for **45** and the calculation in the activity. Press **F1** for the offline handbook.

## Meet Pip

Pip learns from local exercises. In Arena, choose which event you want to see first when reviewing a task. In Training, inspect what improved and what still needs practice.

![Arena at night, choosing between highlighting an intervention and highlighting a strategy](docs/images/pip-arena.png)

**Can Pip get through the door?** A gold plate has to stay pressed. In the run below, Pip left a copy on the plate and reached the exit. The first attempt took **351 actions**. A replay with memory took **33**. Both runs used the same maze. This measures recall on one layout. Everyday tasks need their own comparisons.

![Pip and a copy solving the locked door puzzle, with the run history visible](docs/images/pip-gate.png)

[See the training dashboard](docs/images/pip-training.png) · [How the screenshots were captured](docs/SETUP.md#screenshots)

## Keep your learning

**This edition starts empty.** It leaves earlier Aster profiles alone. Your first chat, site permissions, workspace and Pip history start fresh. Later launches keep what you do here.

Open **Preferences > Move your profile > Export Aster** in the previous app to create an encrypted backup. Import it on another computer to bring over memories, skills, chat text and Pip's saved learning. Keep the file private. [What moves and what stays behind](docs/SETUP.md#move-your-profile)

Model requests go to the server you choose. Visiting a site still contacts that site. Review site access and keep credentials, personal files and backups out of Git.

---

[Clone, update and build](docs/MAINTAINERS.md#clone-and-pull) · [Setup and updates](docs/SETUP.md) · [MIT + NO CLAUDE (MITNC-1.0)](LICENSE) · [Third-party notices](THIRD_PARTY.md)
