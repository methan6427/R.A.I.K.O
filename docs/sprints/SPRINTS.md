# RAIKO sprints

Generated from `docs/sprints/sprints.json` by `npm run sprints`. Do not edit by hand.

Sprint N ships as version 0.N.x. A commit subject starts with its ID (`SP03-C02 add ...`),
and its tests start their name with the ID in brackets (`[SP03-C02] ...`).

| Sprint | Version | Title | Status | Done |
|---|---|---|---|---|
| [SP01](#sp01) | 0.1.0 | Foundation | done | 8/8 |
| [SP02](#sp02) | 0.2.1 | Voice and remote power | done | 11/11 |
| [SP03](#sp03) | 0.3.0 | Pipeline and sprint tracking | done | 8/8 |
| [SP04](#sp04) | 0.4.0 | Accounts | planned | 0/13 |
| [SP05](#sp05) | 0.5.0 | Always online | planned | 0/6 |
| [SP06](#sp06) | 0.6.0 | Updates | planned | 0/5 |
| [SP07](#sp07) | 0.7.0 | RAIKO's own brain | planned | 0/5 |
| [SP08](#sp08) | 0.8.0 | Remote desktop | planned | 0/4 |

## SP01

**Foundation**, v0.1.0, done.

A phone and a desktop app that see Windows PCs through one backend and send them commands.

| ID | Area | Status | Work | Tests | Tagged tests |
|---|---|---|---|---|---|
| SP01-C01 | shared | done | Shared Flutter UI system and theme for the phone and desktop apps ([428c43e](https://github.com/methan6427/R.A.I.K.O/commit/428c43e)) | raiko_ui_test.dart and shared_theme_test.dart: the scaffold, the voice orb and the theme colours. | 0 |
| SP01-C02 | backend | done | Backend modules (devices, commands, activity) and the mobile app scaffold ([7a78853](https://github.com/methan6427/R.A.I.K.O/commit/7a78853)) | device-registry.test.ts and commands.module.test.ts: agents register, commands are validated and routed. | 0 |
| SP01-C03 | backend | done | Postgres-backed backend, agent registration and the dry-run command flow ([7c89838](https://github.com/methan6427/R.A.I.K.O/commit/7c89838)) | persistence.integration.test.ts: a dispatched command and its result survive the app being recreated. | 0 |
| SP01-C04 | backend | done | Full MVP across backend, agent, mobile and desktop, with production hardening ([e86a9e2](https://github.com/methan6427/R.A.I.K.O/commit/e86a9e2)) | command-handlers.test.ts: open_app arguments are validated and dry-run executes nothing. | 0 |
| SP01-C05 | backend | done | Stable WebSocket with several clients at once, and a modern mobile UI ([bb9bf3d](https://github.com/methan6427/R.A.I.K.O/commit/bb9bf3d)) | Manual: a phone and the desktop app connected together both see live agent status. | 0 |
| SP01-C06 | ops | done | Backend container for Coolify, with deploy docs ([a3cfa4f](https://github.com/methan6427/R.A.I.K.O/commit/a3cfa4f)) | Manual: docker compose up boots the backend and its health check passes. | 0 |
| SP01-C07 | agent | done | Windows agent installer (Inno Setup) with a setup wizard ([bdb7582](https://github.com/methan6427/R.A.I.K.O/commit/bdb7582)) | Manual: the installer writes config.json to AppData and the agent connects after setup. | 0 |
| SP01-C08 | desktop | done | Windows installer for the desktop app ([9232ddc](https://github.com/methan6427/R.A.I.K.O/commit/9232ddc)) | Manual: install, start from the Start menu, uninstall cleanly. | 0 |

## SP02

**Voice and remote power**, v0.2.1, done.

Talk to RAIKO: speech in, a parsed command to the right PC, a spoken answer back. Wake a sleeping PC.

| ID | Area | Status | Work | Tests | Tagged tests |
|---|---|---|---|---|---|
| SP02-C01 | mobile | done | Voice assistant shell: engine, relay modal, response display and orb ([02ab13f](https://github.com/methan6427/R.A.I.K.O/commit/02ab13f)) | Manual: the orb listens, shows the transcript and the response. | 0 |
| SP02-C02 | backend | done | Backend text-to-speech endpoint (Piper) ([6be1c32](https://github.com/methan6427/R.A.I.K.O/commit/6be1c32)) | Manual: POST /api/tts returns playable audio. | 0 |
| SP02-C03 | backend | done | Rule-based intent parsing on the backend; the Gemini key is removed from the app ([1d65865](https://github.com/methan6427/R.A.I.K.O/commit/1d65865)) | Manual: common phrases map to the right command and target PC. | 0 |
| SP02-C04 | mobile | done | Live connection status and error recovery in the app ([52eae58](https://github.com/methan6427/R.A.I.K.O/commit/52eae58)) | Manual: stopping the backend shows offline, restarting reconnects. | 0 |
| SP02-C05 | mobile | done | UI redesign, on-device speech-to-text and the Docker deploy ([9d68301](https://github.com/methan6427/R.A.I.K.O/commit/9d68301)) | Manual: speech is transcribed on the phone without a cloud key. | 0 |
| SP02-C06 | mobile | done | Voice works without any API key: built-in STT, backend parsing, Piper TTS ([c07f343](https://github.com/methan6427/R.A.I.K.O/commit/c07f343)) | Manual: a fresh install answers a spoken command with no keys configured. | 0 |
| SP02-C07 | backend | done | Wake-on-LAN for offline Windows agents ([6cbbfb4](https://github.com/methan6427/R.A.I.K.O/commit/6cbbfb4)) | Manual: a sleeping PC with a known MAC address wakes from the app. | 0 |
| SP02-C08 | backend | done | Harder auth: timing-safe token compare, WebSocket refused before upgrade, rate limit ([00259c6](https://github.com/methan6427/R.A.I.K.O/commit/00259c6)) | Manual: a wrong token is refused on HTTP and on the WebSocket handshake. | 0 |
| SP02-C09 | backend | done | Companion agents: commands routed through the parent device's socket ([b9762bd](https://github.com/methan6427/R.A.I.K.O/commit/b9762bd)) | Manual: a command to a companion agent runs on its parent PC. | 0 |
| SP02-C10 | mobile | done | Intent and TTS calls upgrade to HTTPS behind the proxy (fixes HTTP 301) ([0d1aa18](https://github.com/methan6427/R.A.I.K.O/commit/0d1aa18)) | Manual: voice works against the hosted backend behind HTTPS. | 0 |
| SP02-C11 | ops | done | Piper TTS fixed in the container: beta 0.2.1 ([958a460](https://github.com/methan6427/R.A.I.K.O/commit/958a460)) | Manual: the container answers /api/tts with audio. | 0 |

## SP03

**Pipeline and sprint tracking**, v0.3.0, done.

Every push to adam is checked and promoted to test and review; main publishes a release; a portal shows the plan against real commits and tests.

| ID | Area | Status | Work | Tests | Tagged tests |
|---|---|---|---|---|---|
| SP03-C01 | mobile | done | Fix the voice teardown crash and the analyzer warning that fail the checks | intent_parser_test.dart: dispose before and after initialize is safe, parse before initialize fails clearly; the dashboard widget test passes again. | 1 |
| SP03-C02 | tooling | done | Sprint plan, SPRINTS.md and a registry that ties commits and tests to it | sprints.test.mjs: IDs and versions (sprint N is 0.N.x), statuses agree, tags and commit subjects must be in the plan, done work needs a tagged test, rendering is stable. | 2 |
| SP03-C03 | tooling | done | Repo rules in AGENTS.md, with git hooks that refuse attribution and pushes to main, test and review | hooks.test.mjs: commit-msg refuses Co-authored-by and AI mentions and accepts a plain message; pre-push refuses main, test and review and lets adam through. | 2 |
| SP03-C04 | ci | done | CI: check (Node build and tests, sprint registry, Flutter analyze and tests) and build (debug APK, agent exe) | workflows.test.mjs: jobs are named check and build, no paths-ignore, tool versions pinned, every Dart package is checked. | 1 |
| SP03-C05 | ci | done | Pipeline: a push to adam is merged into test, checked, then test and review move together | merge.test.mjs on throwaway repos: up-to-date, fast-forward, a merge commit with a pinned author and the same SHA twice, a conflict that lists its files. | 1 |
| SP03-C06 | ci | done | CD: main publishes a GitHub release with the APK and the agent, signed with one fixed key | release.test.mjs: the version is read from package.json and must match the app, the notes file must exist, a released version is refused. | 1 |
| SP03-C07 | portal | done | Sprints portal: the plan matched to real commits, their pipeline state, tests and releases | match.test.ts: commits matched by ID across branches, legacy SHAs, plan and git disagreeing, releases by major.minor, tests from tests.json. | 4 |
| SP03-C08 | release | done | One version in every package and app, then release 0.3.0 | versions.test.mjs: every package.json and pubspec.yaml has the same version, the build number is major*10000+minor*100+patch, docs/releases/v0.3.0.md exists. | 1 |

## SP04

**Accounts**, v0.4.0, planned.

Each person signs up, verifies their email and sees only their own PCs. The code exists from the auth work (docs/CRITICAL_FIXES.md); each commit reviews, tests and lands one part of it.

| ID | Area | Status | Work | Tests | Tagged tests |
|---|---|---|---|---|---|
| SP04-C01 | backend | planned | Migrations 0003 to 0006: user credentials, API keys, email verification tokens, agent owners | Migrations run on an empty database and on a 0.3 database; running them twice changes nothing. | 3 |
| SP04-C02 | backend | planned | Password hashing, JWT and API-key helpers, and the auth middleware | Hashes verify and differ per user; expired, tampered and missing tokens are refused; an API key only reaches its own agent. | 3 |
| SP04-C03 | backend | planned | Sign up, log in and verify email (Gmail SMTP from env, never in code) | Sign up, verify and log in end to end with a fake mailer; a used or expired link is refused; login is rate limited. | 5 |
| SP04-C04 | backend | planned | Devices and agent registration belong to their owner | A user lists and commands only their own agents; another user's agent ID returns 404; heartbeats keep the owner. | 3 |
| SP04-C05 | mobile | planned | Sign in and sign up screens, token in secure storage, signed-out start | Widget tests: the form validates, errors show, a stored token skips sign-in, signing out clears it. | 5 |
| SP04-C06 | agent | planned | Claim a PC by QR code: the agent shows a code, the phone scans it | A claim code works once and expires; the scanned PC appears in the user's list. | 10 |
| SP04-C07 | backend | planned | Per-user activity log and settings, rate limits and clear error messages | Activity is filtered by user; limits answer 429 with a retry time; the app shows each error in plain words. | 8 |
| SP04-C08 | tooling | planned | Format all Dart code and make the format check block CI | dart format --set-exit-if-changed passes on every Dart package; workflows.test.mjs checks the step is no longer a warning. | 1 |
| SP04-C09 | backend | planned | No shared token: people use their own sign-in, and each PC gets its own secret | A PC enrolls by itself and only a hash of its secret is stored; any other token is refused; a PC speaks only for itself; removing a PC ends its secret; opening the app renews the sign-in. | 9 |
| SP04-C10 | agent | planned | The agent sets itself up: no address, token or config file, and its secret is encrypted on disk | A first start enrolls and shows a code; a second start reuses the saved secret; a removed PC enrolls again; an outage never drops the secret; the secret is not readable in the file. | 13 |
| SP04-C11 | mobile | planned | The app needs only a sign-in and a scan: no address or token fields, and plain words everywhere | Widget tests: no address or token field is shown; an empty list offers Add a PC; restart and shutdown ask first; a PC that is off says so. | 0 |
| SP04-C12 | desktop | planned | The desktop app signs in with an account and controls the same PCs as the phone | Widget tests: signed out shows the sign-in form; a stored sign-in skips it; signing out clears it. | 0 |
| SP04-C13 | release | planned | Installers ask no questions: one click on Windows, one file on Linux | installer tests: no address or token prompt and no config with a token is shipped; starting at sign-in is a choice that is off by default. | 0 |

## SP05

**Always online**, v0.5.0, planned.

The backend runs on Supabase Postgres and a free host that keeps WebSockets open, so RAIKO works away from home.

| ID | Area | Status | Work | Tests | Tagged tests |
|---|---|---|---|---|---|
| SP05-C01 | backend | planned | Supabase Postgres: SSL required, pooler URL, migrations on first boot | The backend boots against a TLS Postgres, runs migrations once, and refuses to start without TLS when required. | 8 |
| SP05-C02 | ops | planned | A free, always-on host that keeps WebSockets open (no Fly.io), with the choice written down | Health check green; an agent stays connected for 24 hours; a restart reconnects every agent within a minute. | 0 |
| SP05-C03 | ci | planned | The backend deploys from main once CD has passed | release.test.mjs: deploy runs only after the release job; a failed deploy leaves the old version serving. | 0 |
| SP05-C04 | mobile | planned | Apps and agent point at the hosted backend, with a server setting and a connection test | Widget test: a wrong URL shows why it failed; a right one shows connected. | 0 |
| SP05-C05 | agent | planned | The agent rides out host restarts: backoff, resume, no lost commands | A command sent while the agent reconnects runs once after it is back; backoff grows and resets. | 14 |
| SP05-C06 | agent | planned | The agent runs on Linux: a linux-x64 binary with lock, sleep, restart and shutdown | agent-platform.test.mjs: Linux commands, fallbacks, refusals, config path and plain connection errors; CI starts the real binary on Ubuntu and sends it a dry-run lock. | 13 |

## SP06

**Updates**, v0.6.0, planned.

The phone app, the Windows agent and the desktop app update themselves from GitHub releases. Same design as GeoReminder's updater: docs/UPDATER.md.

| ID | Area | Status | Work | Tests | Tagged tests |
|---|---|---|---|---|---|
| SP06-C01 | mobile | planned | Read the latest release from GitHub and tell whether it is newer | Versions compare by number; the raiko-v<version>.apk asset is picked; drafts, missing APKs, bad answers and offline are reported apart. | 0 |
| SP06-C02 | mobile | planned | Download in the background and install over the old app (DownloadManager, PackageInstaller) | Updater state machine with fakes: permission, download, resume after the app is closed, install outcomes installed, cancelled, conflict, storage, failed; old downloads are cleaned up. | 0 |
| SP06-C03 | mobile | planned | Updates screen in Settings and a note on opening when a new version is out | Widget tests: silent on first run, when up to date and offline; the note opens the Updates screen; the check can be turned off. | 0 |
| SP06-C04 | agent | planned | The Windows agent updates itself and keeps the old exe to roll back | A newer release is downloaded, its size and SHA-256 checked, swapped on restart; a failed start rolls back. | 0 |
| SP06-C05 | desktop | planned | CD builds the desktop installer; the desktop app offers new versions | release.test.mjs: the release has the APK, the agent and the desktop installer; widget test for the update banner. | 0 |

## SP07

**RAIKO's own brain**, v0.7.0, planned.

A spoken or typed request goes brain, then action, then a spoken answer, on a local Ollama model behind one provider interface. Always RAIKO, never Jarvis.

| ID | Area | Status | Work | Tests | Tagged tests |
|---|---|---|---|---|---|
| SP07-C01 | backend | planned | One brain interface; today's rule-based parser becomes its first provider | The rule provider answers exactly as the old parser did for the known phrases. | 0 |
| SP07-C02 | backend | planned | Local Ollama provider (qwen3:14b) with a timeout and a fall back to the rules | With a fake Ollama: a good answer is used, a slow or broken one falls back, a stopped Ollama is reported. | 0 |
| SP07-C03 | backend | planned | The brain picks from the existing commands only, and asks before power actions | Unknown commands are refused; shutdown and restart need a yes; the chosen PC must belong to the user. | 0 |
| SP07-C04 | mobile | planned | End to end in the voice shell, with a short memory of the conversation | A typed and a spoken request each run an action and speak the answer; a follow-up uses the previous turn. | 0 |
| SP07-C05 | tooling | planned | RAIKO's own persona and prompts; a check that no Jarvis name ships | A registry rule fails when the shipped code or UI names Jarvis. | 0 |

## SP08

**Remote desktop**, v0.8.0, planned.

See and control a PC from the phone through AnyDesk unattended access, with no one at the PC to accept.

| ID | Area | Status | Work | Tests | Tagged tests |
|---|---|---|---|---|---|
| SP08-C01 | agent | planned | The agent reads its AnyDesk ID and reports it when it registers | The ID is parsed from AnyDesk --get-id; no AnyDesk installed is reported, not an error. | 0 |
| SP08-C02 | backend | planned | The backend keeps each agent's AnyDesk ID | Registration stores the ID; it is visible only to the PC's owner. | 0 |
| SP08-C03 | mobile | planned | Remote control button: starts AnyDesk on the PC, then opens it on the phone | Widget test: the button shows only with an ID; it opens anydesk:<id>; no AnyDesk app on the phone shows how to get it. | 0 |
| SP08-C04 | docs | planned | Guide: set up unattended access on each PC | None: a written guide, checked by following it on a second PC. | none: Documentation only. |
