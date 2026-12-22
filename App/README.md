# SyncStream app (Fire TV, Android phones and tablets, Samsung DeX)

One codebase and one APK. The app checks what kind of device it is running on and loads the
matching interface. The website and `server.py` are not part of it.

| Device | Interface |
| --- | --- |
| Fire TV / Android TV | Remote: highlighted focus, large text, full screen |
| Phone and tablet | Touch: bottom tabs, tap and double-tap in the player |
| Samsung DeX / desktop | Mouse and keyboard: top navigation, resizable window, volume and full screen |

Needs Android 5.1 or newer (Fire OS devices included, Vega OS devices not).

## Build and install

Needs JDK 17 or newer and the Android SDK (platform 34, build-tools 34.0.0).

```bash
cd App
echo "sdk.dir=$HOME/Android/Sdk" > local.properties
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

For a Fire TV, first turn on ADB debugging on the TV and run `adb connect TV_IP:5555`.
With more than one device connected, add `-s DEVICE_ID` after `adb`.

The app id is `com.syncstream.tv`, the same as the first Fire TV build, so it updates that
install and keeps its server address and sign-in. The separate phone build
(`com.syncstream.mobile`) is a different app and can be uninstalled.

On first start, enter the address of the computer running `python server.py`
(port 5000 is added for you). Change it later in **Settings**.

## Controls

**Remote:** arrows move; in the player, left/right skip 10 s, Select plays or pauses,
Play/Pause, Rewind and Fast forward work, Menu shows the controls.

**Touch:** tap shows the controls, double-tap a side skips 10 s, drag the seek bar.

**Keyboard and mouse:** Space or K play/pause · ← → or J L skip 10 s · ↑ ↓ volume · M mute ·
F full screen · C subtitles · N / P next and previous episode · S skip intro · Esc back ·
`/` search. Click the video to play or pause, double-click for full screen, right-click a
show for options.

## Where things are (`app/src/main/assets/app/`)

| Path | Contents |
| --- | --- |
| `js/shared/` | Screens, player, accounts, progress and room sync. Most changes go here. |
| `js/tv/input.js` | Remote navigation and the TV keyboard dialog |
| `js/web/input.js` | Touch, mouse and keyboard |
| `css/base.css` | Theme and common pieces |
| `css/tv.css`, `css/web.css` | Layout per interface; `web.css` rearranges itself on wide windows |

`MainActivity.java` decides the device type and handles remote keys, rotation, full screen
and downloads. To preview the interfaces in a desktop browser, serve this folder from the
server's origin and add `?device=tv`, `phone` or `desktop`. In a debug build,
`adb shell am start -n com.syncstream.tv/com.syncstream.app.MainActivity --es device tv`
forces an interface on any device.
