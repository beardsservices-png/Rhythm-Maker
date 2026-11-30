# StudioView — the Android TV app

A full-screen window onto `tv.html` on the live Rhythm Shop site, for Brian's Hisense
Android TV (Android 10): the TV's screen and the controller. By default the TV page runs
its own Studio, hidden, so the sound comes from the TV; its Songs screen switches to the
Studio on the PC instead (sound from the PC). Everything StudioView does lives in the site
(`public/js/tv/`), so the app rarely needs rebuilding.

What the app itself does (`src/com/bhs/studioview/`):

- `MainActivity` — WebView on `https://rhythm-maker-production.up.railway.app/tv.html`
  (the address can be changed from its menu, or with
  `adb shell am start -n com.bhs.studioview/.MainActivity --es url <address>`).
  Screen kept on; Back never closes it; hold Back / ○ (or the remote's menu key) for
  Reload / Change address / Close; a failed load shows a plain page and retries every 6 s.
- Once the TV page is loaded, remote keys, controller buttons, the left stick and the
  D-pad hat are turned into StudioView actions and handed to the page with
  `TvInput.press(action, repeat)`. The page sees `window.StudioViewApp` and does not
  poll the Gamepad API, so a press never arrives twice. Any other page (the sign-in
  page) gets normal browser keys.
- `Keys` — the mapping, pure Java (Android constants only).

## Build

    ./build.sh                 # -> ../public/apps/StudioView.apk
    ./check/run.sh             # button-mapping check, plain JVM

Needs a JDK and an Android SDK with `platforms;android-35` and `build-tools;35.0.0`
(`ANDROID_HOME`, default `~/android-sdk`). No Gradle: in the cloud sessions Gradle's
Maven Central downloads fail through the proxy, and the plain SDK tools need nothing
downloaded. Bump `versionCode` / `versionName` in `AndroidManifest.xml` for a new build.

Signing: `STUDIOVIEW_KEYSTORE` + `STUDIOVIEW_KEYSTORE_PASSWORD` sign with a kept key;
without them each build gets a throwaway key, and installing it over an older copy means
removing the old one first (the installer does that; the TV then asks for the Studio
password once). Never commit a keystore: this repo is public.

## Install on the TV

From the laptop, TV on and on the same network:

    irm https://rhythm-maker-production.up.railway.app/apps/install-tv-app.ps1 | iex

(`public/apps/install-tv-app.ps1`: finds or installs ADB, finds the TV, installs, opens.)
After pushing a new APK, wait for Railway to deploy before running it.
