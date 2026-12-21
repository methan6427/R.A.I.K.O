# Releasing RAIKO

Releases come only from `main`, which only Adam merges (the `review` -> `main` pull request).
`.github/workflows/cd.yml` then runs CI once more and asks `scripts/release.mjs` whether this
is a release. It is when:

1. the version in `package.json` equals the one in `apps/mobile/pubspec.yaml` (`x.y.z+build`),
2. its sprint is done in `docs/sprints/sprints.json` (0.N.x is sprint N),
3. `docs/releases/v<version>.md` exists, and
4. no tag `v<version>` exists yet.

It then publishes the GitHub release `v<version>` with six files. The first four are what people download:

- `raiko-v<version>.apk`: the phone app, signed with the release key;
- `raiko-desktop-setup-v<version>.exe`: installs the desktop app;
- `raiko-agent-setup-v<version>.exe`: installs the Windows agent;
- `raiko-agent-v<version>.deb`: installs the Linux agent (x64: Mint, Ubuntu, Debian);
- `raiko-agent-v<version>.exe` and `raiko-agent-linux-v<version>`: the agents without an
  installer. The Windows one is what the agent downloads to update itself (SP06-C04).

Every build has the server's address in it, from the repository variable `RAIKO_SERVER_URL`
(an `https://` address). Without it the release stops. The installers are not code-signed, so
Windows SmartScreen warns until someone chooses More info -> Run anyway.

## The release key (once)

Every release APK must be signed by the same key. Android only installs an update over the
installed app when the keys match, and the in-app updater (SP06) relies on that. Lose the key
and every phone has to uninstall RAIKO (and lose its data) to get the next version.

1. Make the key, outside the repo, and keep a backup of the file and the passwords somewhere
   safe (a password manager):

   ```sh
   keytool -genkeypair -v -keystore raiko-release.jks -keyalg RSA -keysize 4096 \
     -validity 10000 -alias raiko
   ```

2. Put its certificate fingerprint in the repo. It is public, and cd.yml checks every APK
   against it. Take the `SHA256:` line, drop the colons, make it lower case:

   ```sh
   keytool -list -v -keystore raiko-release.jks -alias raiko
   ```

   Save it as the only line of `apps/mobile/android/release-cert.sha256` and commit it on `adam`.

3. Add four repository secrets (GitHub: Settings -> Secrets and variables -> Actions, or `gh`):

   | Secret | Value |
   |---|---|
   | `ANDROID_KEYSTORE_BASE64` | the `.jks` file in base64 |
   | `ANDROID_KEYSTORE_PASSWORD` | the keystore password |
   | `ANDROID_KEY_ALIAS` | `raiko` |
   | `ANDROID_KEY_PASSWORD` | the key password |

   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("raiko-release.jks")) | gh secret set ANDROID_KEYSTORE_BASE64
   gh secret set ANDROID_KEYSTORE_PASSWORD
   gh secret set ANDROID_KEY_ALIAS --body raiko
   gh secret set ANDROID_KEY_PASSWORD
   ```

Never commit the `.jks` file or `key.properties`; both are in `apps/mobile/android/.gitignore`.
To build a signed APK locally, write `apps/mobile/android/key.properties` with `storeFile`,
`storePassword`, `keyAlias` and `keyPassword`. Without it, release builds use the debug key.

## Each release

On `adam`, as the last commit of the sprint:

1. `npm run versions -- <version>` sets it in every package.json, lockfile, pubspec.yaml and
   installer script, with the build number derived from it (0.3.0 is build 300). CI runs
   `npm run versions:check` and fails if any file disagrees;
2. write `docs/releases/v<version>.md` (see `docs/releases/README.md`);
3. mark the commit done in the plan, `npm run sprints`, commit, push.

When the pipeline has moved `review`, open the `review` -> `main` pull request. Merging it
releases.
