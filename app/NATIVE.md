# The Steadfast Code admin app (Android)

A **Capacitor** shell around the live admin at steadfastcode.tech/admin, opening on the Inbox: the
same pattern as Tethered (`~/repos/tethered/web/app/NATIVE.md`). The web pages are the app, so
**web changes reach the app with no new build**. A new APK is only needed when this folder changes
(plugins, the config, the Android project).

What the shell adds: push notifications (Firebase Cloud Messaging), an in-app browser (`@capacitor/browser`, Chrome Custom Tabs: the project page's **Open in the app** buttons for the site and the mock-up, and **View as them in the app** for the client link (with a pass, so it isn't counted as the client's visit), drawn only in a build that has it) and an app icon (the logo from
`public/logo.svg` on the site's dark background, rendered into `android/app/src/main/res` by
`docs/brand/app-icons.cjs` whenever the logo changes). The pages detect
the app (`public/admin/app.js`), register the phone for push, and open a tapped notification's page.
Sign-in is the same Cloudflare Access one-time code as the browser (never Google sign-in).

## How notifications flow

The site queues what should reach Daniel in the `notifications` table (migration 0014): a new lead,
a signed contract or care plan, a card added, a payment paid or failed, a plan ending. The build
service on the box (`steadfast-ai/scripts/client-builds.mjs`) sends each one within a few seconds,
along with its own (client messages, flags, finished and failed builds). It pushes to every phone
in `devices` when the Firebase key is on the box, and falls back to Signal when it isn't or no phone
is registered, so Signal pings end on their own once push works.

## One-time setup (Daniel)

1. **Firebase:** console.firebase.google.com → add a project (e.g. "Steadfast Code"; Analytics not
   needed) → add an **Android app** with package name `tech.steadfastcode.admin` → download
   `google-services.json` → put it at `app/android/app/google-services.json` on the machine that
   builds the app. It's ignored by git; this repo is public.
2. **The sending key, on the box:** Firebase → Project settings → Service accounts → Generate new
   private key. Save the file on the box as `~/.config/steadfast-ai/fcm-service-account.json`
   (`chmod 600`). Then `systemctl --user restart client-builds.service`.
3. **Stay signed in:** Cloudflare Zero Trust → Access → Applications → Steadfast Code admin →
   Session duration: 1 month, so the app doesn't ask for a code every day.
4. **Build and install, on the box** (no Android Studio needed): `app/build-on-box.sh` builds the
   APK with the box's own Android toolchain, the one the routine builds Tethered and Plumb with
   (`JAVA_HOME`/`ANDROID_HOME` in `~/.config/orchestrator/env`: `~/opt/jdk-21`,
   `~/opt/android-sdk`; Capacitor 8 needs JDK 21, and Gradle 8.14 can't run on the system Java 25),
   then serves it on the tailnet only for an hour at
   `http://100.88.32.7:8790/steadfast-code.apk`. Open that on the phone with Tailscale on, and allow
   the browser to install apps the first time. Builds are signed with the box's debug key
   (`~/.android/debug.keystore`), so each one installs over the last; keep that file. For push,
   `google-services.json` goes at `app/android/app/google-services.json` on the box first.
   Android Studio on another machine still works (`npx cap open android`), but that machine's
   debug key is different: uninstall the box's build before installing one from there.
5. **Check:** open the app, sign in, allow notifications. The Inbox shows "Notifications are on for
   this phone"; press **Send a test**.

## After a change in this folder

Bump `versionCode`/`versionName` in `android/app/build.gradle`, then `npx cap sync android` and
build again. Web changes need none of this.

## Updates (in-app, like Plumb's)

The app updates itself from inside, as Plumb does (`~/repos/plumb/web/app/NATIVE.md`, "Updating the
APK over the air"), with no Play Store and no cable. Web changes still need nothing at all.

| Piece | Where |
|---|---|
| Publish | `app/build-on-box.sh --publish`: builds (versionCode = minutes since 2026-01-01, so always higher), then puts `app/steadfast-code-<code>.apk` and `app/apk.json` (version, size, SHA-256, signer) in R2 |
| Serve | `/api/admin/app-apk` (behind Access) returns the manifest and a ten-minute signed link; `/api/app-apk/<file>?t=…` streams the APK (`server/apk.js`, key derived from `LINK_KEY`) |
| Decide + download | `public/admin/app.js`: newer versionCode, same signer, install permission; `Filesystem.downloadFile` natively |
| Install | `android/app/src/main/java/tech/steadfastcode/admin/ApkUpdatePlugin.java`, ported from Plumb: Android's own `PackageInstaller` |
| UI | The Inbox's app line (build, Install), and a banner on opening the app when an update is ready |

Android asks once for "install unknown apps" for Steadfast Code (the app sends you to that screen),
and confirms each update with its own dialog; no code can remove that tap. A build signed with a
different key can't update in place, so the app refuses it before downloading. The first build with
the updater has to be installed by hand once (the plain `build-on-box.sh` link).
