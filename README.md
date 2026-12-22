<p align="center">
  <img src="docs/hero.png" alt="Hermes Meet: a saved meeting, the week's meetings and a summary, in a black and white popup" width="100%">
</p>

<h1 align="center">Hermes Meet</h1>

<p align="center"><i>Consent first. Transcribed on your Mac. Summarized into a note you can paste anywhere.</i></p>

<p align="center">
  <img alt="Chrome MV3" src="https://img.shields.io/badge/Chrome-MV3-000000?style=flat-square&labelColor=000000">
  <img alt="whisper.cpp" src="https://img.shields.io/badge/whisper.cpp-local-000000?style=flat-square&labelColor=000000">
  <img alt="Claude Code" src="https://img.shields.io/badge/Claude%20Code-claude%20%2Dp-000000?style=flat-square&labelColor=000000">
  <img alt="Obsidian" src="https://img.shields.io/badge/Obsidian-Markdown-000000?style=flat-square&labelColor=000000">
  <img alt="macOS" src="https://img.shields.io/badge/macOS-Apple%20Silicon-000000?style=flat-square&labelColor=000000">
</p>

---

Hermes Meet is a Chrome extension for Google Meet that writes a private Markdown note of the call. Audio is transcribed on your Mac with [whisper.cpp](https://github.com/ggml-org/whisper.cpp). Speaker names come from Meet's own live captions. When the call ends, the [Claude Code CLI](https://code.claude.com/docs/en/headless) (`claude -p`, signed in with your Claude subscription) turns the transcript into a structured summary. The popup lists your week's meetings and copies any summary in one click.

No server. No cloud transcription. No audio files on disk.

## How it flows

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#000000", "primaryTextColor": "#ffffff", "primaryBorderColor": "#ffffff", "lineColor": "#9a9a9a", "secondaryColor": "#111111", "tertiaryColor": "#000000", "clusterBkg": "#0b0b0b", "clusterBorder": "#3a3a3a", "fontFamily": "Didot, Bodoni 72, Georgia, serif"}}}%%
flowchart LR
  subgraph REC["Recording Mac"]
    direction LR
    MEET["Google Meet tab"] -->|"tab audio + optional mic"| EXT["Extension<br/>offscreen audio"]
    MEET -.->|"live caption names"| EXT
    EXT -->|"20 s PCM blocks<br/>native messaging"| HOST["host.py"]
    HOST -->|"whisper-cli"| WHISPER["whisper.cpp<br/>ggml-base"]
    WHISPER --> HOST
    HOST -->|"append"| NOTE[("Markdown note<br/>Obsidian vault")]
  end
  subgraph SUM["Summarizing Mac (or the same one)"]
    direction LR
    CRON["launchd<br/>every 60 s"] --> PY["summarize.py"]
    PY -->|"claude -p, no tools"| CLAUDE["Claude Code CLI"]
  end
  NOTE <-->|"notes_remote.py<br/>over SSH, hash-checked"| PY
  POPUP["Popup<br/>week · summary · copy"] -->|"read-only ops"| HOST
```

<details>
<summary><b>One meeting, start to finish</b></summary>

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#000000", "primaryTextColor": "#ffffff", "primaryBorderColor": "#ffffff", "lineColor": "#9a9a9a", "actorBkg": "#000000", "actorTextColor": "#ffffff", "actorBorder": "#ffffff", "signalColor": "#9a9a9a", "signalTextColor": "#9a9a9a", "noteBkgColor": "#111111", "noteTextColor": "#ffffff", "noteBorderColor": "#3a3a3a", "fontFamily": "Futura, Avenir Next, sans-serif"}}}%%
sequenceDiagram
  participant You
  participant Ext as Extension
  participant Host as host.py
  participant Md as Markdown note
  participant Sum as summarize.py
  participant Claude as claude -p
  You->>Ext: Everyone agreed. Confirm consent and start
  Ext->>Host: start (title, language)
  Host->>Md: title, date, Transcript heading
  loop every 20 seconds
    Ext->>Host: audio block + caption speakers
    Host->>Md: MM:SS Name: text
  end
  You->>Ext: Leave the call, or Stop
  Ext->>Host: end
  Host->>Md: Duration line, Complete.
  Sum->>Md: finished, no summary yet?
  Sum->>Claude: transcript, as untrusted data
  Claude-->>Sum: summary in the template
  Sum->>Sum: every section present, in order?
  Sum->>Md: insert Summary above Transcript
  You->>Ext: Summary, Copy to clipboard
```

</details>

## What you get

| | |
|---|---|
| **Consent first** | Nothing records until you press *Confirm consent and start* or the shortcut. A reminder appears when you join a call. It never records on its own. |
| **Local transcription** | 20 second mono blocks, held in memory, through `whisper-cli`. English, Indonesian or automatic. |
| **Speaker names** | Read from Meet live captions, which Hermes Meet turns on for you only. Your own mic is labelled *Me*. |
| **Pause, mute aware** | Pause for private talk. Your mic is cut while Meet shows you as muted. |
| **Structured summary** | TL;DR, main content, key concerns, decisions, action items, open questions and a section written for you. Rejected and retried if any section is missing. |
| **Your week** | Every meeting, newest first, with its length and summary status. Browse earlier weeks. |
| **One click copy** | Copies the summary as clean Markdown, never the transcript. |
| **Obsidian native** | Notes are plain Markdown in your vault, with an *Open in Obsidian* link. |

<table>
  <tr>
    <td width="33%" valign="top"><img src="docs/reminder.png" alt="In-call reminder"><br><sub><b>JOIN</b> · a quiet reminder, nothing recorded</sub></td>
    <td width="33%" valign="top"><img src="docs/setup.png" alt="Setup with the consent button"><br><sub><b>ASK</b> · audio source, language, consent</sub></td>
    <td width="33%" valign="top"><img src="docs/pending.png" alt="Summary pending"><br><sub><b>WAIT</b> · the summary appears on its own</sub></td>
  </tr>
</table>

## The summary

Every summary has the same shape. **Copy to clipboard** produces exactly this:

```markdown
# Project Alpha Demo
**21 December 2026 | 1 hour 12 minutes**
Participants: Alex, Sam, Riley and you.

## TL;DR
The demo worked, but **data privacy remains unresolved before rollout.**

## What has been built
- Request form in chat.

## Key concerns raised by Riley
| Concern | Details |
|---|---|
| **Data privacy** | Personal data sits in a shared spreadsheet. |

## Agreed rules and decisions
- ...

## Action items
| Owner | Action |
|---|---|
| Sam | Remove unused fields. |

## Still open
- ...

## What concerns you as Team Lead
There was **no explicit action item assigned to you**.
1. **Storage:** Move records to an access-controlled database.

My take: prioritize data security first.
```

The reader's name, role and organization, and so the last heading, come from your `config.json`.

## Install

You need an Apple Silicon Mac, Chrome 116 or newer, [Homebrew](https://brew.sh), and optionally Obsidian. Notes are plain Markdown either way.

**1. Code and model**

```sh
git clone <this repository> ~/HermesMeet && cd ~/HermesMeet
brew install python whisper-cpp
curl -L -o ggml-base.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin
```

The [multilingual base model](https://huggingface.co/ggerganov/whisper.cpp) is about 141 MB and stays out of git. `install.py` downloads it if it is missing and refuses to continue unless its SHA-256 is
`60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe`.

**2. Configure**

```sh
cp config.example.json config.json
```

Unchanged, the example works for one Mac that both records and summarizes. Fill in `owner` and `role` to personalize summaries, and `remote` only when summarizing on a second Mac.

| Key | Used on | Meaning |
|---|---|---|
| `vault` | recording Mac | Obsidian vault folder. Default `~/Documents/ObsidianVault` |
| `vault_name` | recording Mac | The vault's name in Obsidian, for *Open in Obsidian* links |
| `notes_folder` | both | Folder inside the vault. Default `Meetings`. Must be private (mode 700) |
| `owner`, `role`, `org` | summarizing Mac | Who summaries are written for. All optional |
| `remote` | summarizing Mac | `user@host` of the recording Mac. Empty means this Mac |
| `remote_key`, `remote_python`, `remote_script` | summarizing Mac | SSH key, Python and the `notes_remote.py` path on the recording Mac |
| `mirror` | summarizing Mac | Optional folder that receives a copy of each summarized note |
| `claude` | summarizing Mac | Path to the Claude Code CLI. Default `~/.local/bin/claude` |

`config.json` is git-ignored. An unknown key stops the helper with an error instead of being silently ignored.

**3. Helper and extension**

```sh
bash Install.command
```

This registers a [native messaging host](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) for this extension only. It starts no server and changes no Chrome settings. Then open `chrome://extensions`, turn on Developer mode, choose *Load unpacked* and select the `extension` folder. Pin Hermes Meet and reload any open Meet tabs. If <kbd>⇧</kbd><kbd>⌘</kbd><kbd>Y</kbd> does nothing, assign it at `chrome://extensions/shortcuts`.

If your vault is a git repository, exclude the notes folder (for example in `.git/info/exclude`) so transcripts are never committed.

**4. Summaries**

Install the [Claude Code CLI](https://code.claude.com/docs/en/setup) and sign in. `summarize.py` removes `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL` and other provider variables before calling `claude -p`, so it always uses the subscription the CLI is signed in with. It runs with no tools and no saved session.

Run it every minute with [launchd](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html):

```sh
mkdir -m 700 -p run   # launchd writes its log here, so it must exist first
sed "s#__REPO__#$PWD#g; s#__HOME__#$HOME#g" launchd/local.hermes.meet-summary.plist \
  > ~/Library/LaunchAgents/local.hermes.meet-summary.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.hermes.meet-summary.plist
```

Check it with `launchctl print gui/$(id -u)/local.hermes.meet-summary` (look for `last exit code = 0`). `run/summarize.log` records summaries, skipped copies and, once per distinct error, why notes could not be reached. Crashes, such as a mistyped config key, go to `run/launchd.log`.

Summarizing on a second Mac keeps Claude off the machine you record on. Clone the repository on both, set `remote` on the summarizing Mac, and give it SSH key access to the recording Mac. The recording Mac's own `config.json` decides where the notes live.

To regenerate summaries after changing the prompt, back up the notes, then:

```sh
python3 summarize.py --redo "2026-12-21 10.01.44 Project Alpha Demo a1b2c3.md"
```

## Use it

1. Tell everyone before you record and get their agreement, late arrivals included. Hermes Meet does not notify anyone. Follow your organization's policies.
2. Join a Meet call in Chrome. Click the pinned icon and pick the audio source and language once. The popup remembers both.
3. Press **Confirm consent and start** or <kbd>⇧</kbd><kbd>⌘</kbd><kbd>Y</kbd>. The badge shows **REC**. The first block can take over 20 seconds.
4. Pause for private talk. Use headphones. Meet's mute detection reads visible controls and can lag, so do not rely on it for privacy.
5. Leave the call or press **Stop and save**. Wait for **OK** on the badge before quitting Chrome.
6. About a minute later, open the popup and press **Summary**.

Badges: **REC** recording, **II** paused, **SAVE** finishing, **OK** saved, **!** something needs attention.

## Under the hood

| File | Role |
|---|---|
| `extension/manifest.json` | MV3. Meet-only host permission, `tabCapture`, `offscreen`, `nativeMessaging` |
| `extension/meet.js` | Detects the call, mute state and caption speakers. Shows the reminder |
| `extension/worker.js` | Session state, badge, capture lifecycle, shortcut |
| `extension/audio.js` | Offscreen document. Mixes tab and mic audio into 16 kHz PCM blocks |
| `extension/popup.*` | Setup, live, saved, week and summary views. Note text is rendered as text, never as HTML |
| `host.py` | Native host. Writes the note, runs whisper, labels speakers, records duration. Read-only `meetings`, `summary` and `config` ops for the popup |
| `summarize.py` | Finds finished notes, calls `claude -p`, validates the template, writes back only if the note is unchanged |
| `notes_remote.py` | `list`, `get` and `write` for notes on the recording Mac |
| `settings.py` | Loads `config.json` over safe defaults |
| `install.py`, `Install.command` | Model check and native host registration |

Safety details: note names must match a strict pattern, symlinks and files over 2 MB are refused, the notes folder must be private, and a summary is written only if the note's hash still matches what was read.

## Tests

```sh
say -o sample.wav --data-format=LEI16@16000 "We agreed on the budget"
python3 test_host.py sample.wav
python3 test_summarize.py
NODE_PATH=<folder with playwright> PW_CHROME=<Chrome for Testing binary> node test_popup.cjs
HOME=$(mktemp -d) HM_WAV=sample.wav NODE_PATH=... PW_CHROME=... node smoke.cjs
```

The Python tests use a stubbed `claude` and no network. The browser tests use [Playwright](https://playwright.dev) with an isolated profile and fixture notes in a temporary folder. Never point them at your real browser profile or vault.

## Limits

- Transcripts can be wrong, especially names, numbers, clipped words and language switches. Review before relying on them.
- Speaker labels and call detection depend on Meet's page. If Meet changes it, they may fail. Stop manually if in doubt.
- The *Possible decisions* and *Possible actions* lists at the end of each note are keyword matches, not verified commitments.
- Closing Chrome abruptly can lose the last unsaved block. A note without the final `Complete.` line may be partial.
- Durations for notes recorded before duration tracking are estimates, shown with `~`.
- Use full-disk encryption. Notes are plain text.

## Remove

Remove Hermes Meet in `chrome://extensions`, then delete only its registration at `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/local.hermes.meet.json`. To stop summaries, run `launchctl bootout gui/$(id -u)/local.hermes.meet-summary` and delete the plist. Your notes stay where they are.

## Useful links

- whisper.cpp: [github.com/ggml-org/whisper.cpp](https://github.com/ggml-org/whisper.cpp) · Homebrew [whisper.cpp](https://formulae.brew.sh/formula/whisper.cpp)
- Models: [huggingface.co/ggerganov/whisper.cpp](https://huggingface.co/ggerganov/whisper.cpp) · [ggml-base.bin](https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin)
- Chrome: [native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) · [tabCapture](https://developer.chrome.com/docs/extensions/reference/api/tabCapture) · [offscreen documents](https://developer.chrome.com/docs/extensions/reference/api/offscreen)
- Claude Code: [setup](https://code.claude.com/docs/en/setup) · [headless mode, `claude -p`](https://code.claude.com/docs/en/headless)
- Obsidian: [Obsidian URI](https://obsidian.md/help/Concepts/Obsidian+URI)
- Google Meet: [live captions](https://support.google.com/meet/answer/15077804)
- macOS: [launchd jobs](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html)

<p align="center"><sub>PRIVATE · LOCAL · OBSIDIAN</sub></p>
