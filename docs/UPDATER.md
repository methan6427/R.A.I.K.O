# Updates: how RAIKO will update itself (SP06, v0.6.x)

RAIKO is not on the Play Store or the Microsoft Store. Every app updates itself from the
**GitHub releases** that CD publishes (see `docs/RELEASING.md`). The design is the one
GeoReminder already runs in production. This file describes that design and how each part maps
to RAIKO.

## 1. How GeoReminder does it

### Where the update comes from

- CD publishes a GitHub release per version, `v0.12.3`, with the asset `georeminder-v0.12.3.apk`
  and the notes from `docs/releases/v0.12.3.md`.
- The repo is public, so the app calls `GET /repos/<owner>/<repo>/releases/latest` **with no
  token**. It sets a 15 s timeout and a `User-Agent`. `releases/latest` never returns drafts or
  pre-releases, so a release is published to phones the moment it is made public.
- **One signing key for every release.** Android installs an APK over the old app only when both
  are signed with the same key. The key's SHA-256 is pinned in `android/release-cert.sha256`, and
  CD fails when the built APK has another certificate. A key mismatch on the phone shows up as the
  `conflict` outcome below, never as a crash.

### The pieces (all in `lib/updates/` plus one vendored plugin)

| File | Job |
|---|---|
| `releases.dart` | `AppVersion` parses `v1.2.3` / `1.2.3+45` and compares number by number. `GitHubReleases` reads `releases/latest`, picks the `https` APK asset named for the version with size > 0, and pulls the `## What is new` section out of the notes for the dialog. |
| `updater.dart` | `Updater`, a `ChangeNotifier` state machine, one per app. The Updates screen and the note on opening share it. |
| `system_downloads.dart` | Wraps Android's **DownloadManager**: the download keeps going with the app closed, resumes after a broken connection, and a relaunched app picks it up again. |
| `app_installer.dart` | A `MethodChannel` with `version`, `canInstall`, `openInstallSettings` and `install`. It returns an `InstallOutcome`: `installed`, `cancelled`, `conflict`, `storage` or `failed`. |
| `packages/app_update` (Java) | Installs through a **PackageInstaller session**, not the old `ACTION_VIEW` intent. Receivers: `InstallStatusReceiver` (the session result), `DownloadDoneReceiver` (a download finished), `UpdatedReceiver` (`MY_PACKAGE_REPLACED`: the new version started). Permissions: `REQUEST_INSTALL_PACKAGES` and `DOWNLOAD_WITHOUT_NOTIFICATION`. |
| `app/store_build.dart` | `selfUpdates()` is true only on Android and only in builds without `--dart-define=PLAY_STORE=true`. A store build never self-updates, because stores forbid it. |
| `screens/settings/update_prompt.dart` | A snackbar on opening when a newer version is out. It stays **silent** on first run, when up to date and when offline. |
| `screens/settings/updates_screen.dart` | The Settings screen: installed and latest version, what is new, Download / Install, progress, and the problem in plain words. |

### The state machine

```
idle → checking → upToDate
                → available → (needsPermission →) downloading → installing → [app restarts]
                → failed(problem)
```

`UpdateProblem`: `offline`, `badAnswer`, `noApk`, `unknownVersion`, `download`, `cancelled`,
`conflict`, `storage`, `installFailed`. Each one has its own message, so "no internet" never
reads like "the release is broken".

The details that make it reliable:

1. **Permission first.** Before downloading 50 MB it checks `canInstall`. If the user has not
   allowed "install unknown apps" for this app, it opens that settings page and waits.
2. **The download outlives the app.** DownloadManager owns it. Its file name carries the version
   (`georeminder-v0.10.7.apk`), so a relaunched app knows what it is and picks it up. Without
   DownloadManager (turned off, or in tests) the app downloads over HTTP itself, with a timeout
   between bytes.
3. **Never install from the background.** Android will not open its install screen for an app
   that is not on screen. A download that finishes in the background waits, and
   `AppLifecycleListener(onResume: updater.resumed)` in `main.dart` hands it over when the user
   comes back.
4. **Files go in the app support folder** (`<support>/updates`), never the cache folder. A phone
   short of space empties caches and deleted the APK mid-download on the emulator.
5. **Leftovers are cleaned on start.** `clearLeftovers` deletes old APKs. It keeps a finished
   download only while its version is still newer than the installed one, so a user who left the
   install screen can tap Install later without downloading again.
6. **The outcome comes back.** `InstallStatusReceiver` reports cancelled, conflict, storage or
   failed. A `cancelled` result is not shown as an error.

Tests: `test/app/updates_test.dart` drives the `Updater` with fake releases, fake downloads and a
fake installer, so every state and problem is covered without a phone.

## 2. The RAIKO design

The same design applies to RAIKO's three apps. The release that CD already publishes (SP03-C06)
carries what they need.

| Release asset | Built by | Updated by |
|---|---|---|
| `raiko-v<version>.apk` | `cd.yml` job `apk`, signed with the pinned key | the phone app (SP06-C01..C03) |
| `raiko-agent-v<version>.exe` | `cd.yml` job `agent` | the Windows agent itself (SP06-C04) |
| `raiko-desktop-setup-v<version>.exe` | `cd.yml` job `desktop` | the desktop app offers it (SP06-C05) |
| `raiko-agent-setup-v<version>.exe`, `raiko-agent-v<version>.deb` | `cd.yml` jobs `agent` and `agent-linux` | first installs only |
| `SHA256SUMS` | added to `cd.yml` in SP06-C04 | the agent checks its download against it |

### Phone app (`apps/mobile`, SP06-C01..C03)

The GeoReminder files are ported one for one, renamed:

- `lib/src/core/updates/releases.dart`, `updater.dart`, `system_downloads.dart` and
  `app_installer.dart`, with the asset `raiko-v<version>.apk` and the `User-Agent` `RAIKO-app`.
- A vendored plugin `packages/app_update` (package `com.raiko.app_update`), the same Java. The
  manifest gains `REQUEST_INSTALL_PACKAGES` and `DOWNLOAD_WITHOUT_NOTIFICATION`.
- An Updates row in the Settings tab, and the note on opening.
- `selfUpdates()` with the same `PLAY_STORE` define, in case RAIKO is ever listed on a store.

### Windows agent (`tools/standalone-agent.mjs`, SP06-C04)

The agent runs unattended, so it updates without asking:

1. On start, then every 6 hours, it reads `releases/latest` and compares it with its own version.
2. It downloads `raiko-agent-v<version>.exe` next to itself as `raiko-agent.new.exe` and checks
   the size and the SHA-256 from `SHA256SUMS`. On any mismatch it deletes the file and keeps
   running.
3. On the next restart a small launcher step renames `raiko-agent.exe` to `raiko-agent.old.exe`,
   moves the new file into place and starts it.
4. If the new exe does not report healthy to the backend within 60 s, the launcher puts
   `raiko-agent.old.exe` back. That is the rollback.

Starting at sign-in is the person's choice: a switch on the agent's page, off until they turn it
on. The installers and the updater never touch it. The updater only replaces the exe.

### Desktop app (`apps/desktop`, SP06-C05)

The desktop app shows a banner when a newer release exists and opens the installer download.
It does not replace itself in place: the Inno Setup installer handles that.

## 3. What must stay true

- **One key, forever.** Losing the keystore means every phone has to uninstall and reinstall.
  Keep two offline backups of it, and keep the secrets only in GitHub (`docs/RELEASING.md`).
- **Releases are immutable.** A broken release is fixed by a new patch version, never by
  replacing the asset of an existing tag: phones may already have the old file.
- **Version numbers only go up.** The build number is derived from the version (SP03-C08), so
  Android always sees the new APK as newer.
