# HDMI Scaler for webOS

Shrink the picture of an HDMI input on an LG webOS TV, so you can play
games on a big TV while sitting close to it and still see the whole screen.

The picture of the chosen HDMI input is shown centered at, for example, 60% of
the screen, with black around it. On an OLED TV the black area is fully off.

> Not affiliated with or endorsed by LG Electronics. "LG" and "webOS" are
> trademarks of their respective owners.

## Features

- Shows any HDMI input (1–4) scaled from 30% to 100% of the screen
- Remembers the last input and a separate size for each input
- Left/Right only cycles through HDMI ports that have something connected
- Shows the device name the TV reports (e.g. "HDMI 3 - XBOX Game Console")
- Keeps the TV's screensaver away while the app is in front
- OLED care: the picture moves a few pixels every 2 minutes (not at 100%)
- No noticeable input lag in testing (the TV does the scaling)

## Remote control

| Key            | Action                              |
|----------------|-------------------------------------|
| Up / Down      | Bigger / smaller (5% steps)         |
| Left / Right   | Previous / next connected HDMI      |
| OK             | Show current input and size         |
| OK (hold ~2 s) | Diagnostics panel (OK again closes) |
| Home           | Leave the app                       |

## Tested on

| TV                 | webOS          | Result |
|--------------------|----------------|--------|
| LG OLED48G5 (2025) | webOS 25 (10.2)| Works  |

It will probably work on many other LG webOS TVs, but this is not tested yet.
Please open an issue with your model and a photo of the diagnostics panel
(hold OK) - working or not.

## Installation

The app is not in the LG Content Store. It is installed with LG's official
**Developer Mode**.

### 1. Developer Mode on the TV

1. Create a free account at <https://webostv.developer.lge.com/login>.
   - **Outside the USA:** sign in on exactly this page. Other LG pages may
     redirect you to the US login ("It is an account registered in ...") or
     to webOS Pay asking for a credit card - neither is needed.
   - The account country must match the TV's country.
   - One developer account can be signed in on only one TV at a time.
2. On the TV open the LG Content Store, install **Developer Mode**, open it
   and sign in with that account.
3. Turn on **Dev Mode Status** (the TV restarts), open the app again and turn
   on **Key Server**. Note the TV's IP address and the passphrase.

### 2a. Install with webOS Dev Manager (easiest, no command line)

1. Download [webOS Dev Manager](https://github.com/webosbrew/dev-manager-desktop/releases)
   (Windows, macOS, Linux) - a community tool from webosbrew.
2. Add your TV: enter its IP address and the passphrase shown in the
   Developer Mode app.
3. Download `io.github.casualculated.hdmiscaler_<version>_all.ipk` from
   [Releases](../../releases) and install it from the Dev Manager's apps page.

Dev Manager can also renew the Developer Mode session on a schedule (see
*Keep Developer Mode alive* below).

### 2b. Install with the webOS CLI

Requires [Node.js](https://nodejs.org/).

```bash
npm install -g @webos-tools/cli

# add the TV (leave the password empty, username stays "prisoner")
ares-setup-device -a tv -i "host=<TV_IP>" -i "port=9922" -i "username=prisoner"

# fetch the SSH key - asks for the passphrase shown on the TV
ares-novacom --device tv --getkey

# check the connection
ares-device -i -d tv
```

Then download the `.ipk` from [Releases](../../releases) and install it:

```bash
ares-install -d tv io.github.casualculated.hdmiscaler_0.1.0_all.ipk
ares-launch -d tv io.github.casualculated.hdmiscaler
```

After that it is in the TV's app list as **HDMI Scaler**.

Or build it yourself from this repository:

```bash
ares-package app
ares-install -d tv io.github.casualculated.hdmiscaler_*.ipk
```

### Keep Developer Mode alive

Developer Mode runs for a limited time (shown as *Remain Session* in the
Developer Mode app). When it runs out, apps installed through it are removed.
Open the Developer Mode app now and then and press **Extend**, or let
webOS Dev Manager renew it on a schedule. If it expired anyway, enable it
again and install the app again.

## Limitations

- Only external inputs (HDMI). Apps running on the TV itself (YouTube,
  Netflix, ...) cannot be scaled. Streaming sticks and consoles on HDMI work.
- One input at a time.
- Uses undocumented webOS services (see below). A firmware update could
  change or block them.

## OLED and burn-in

Playing in a smaller window wears the middle of the panel slightly more than
the edges. This is the same as watching letterboxed movies, and the TV's own
pixel compensation handles it when it is in standby. To help it:

- don't unplug the TV after turning it off (compensation runs in standby),
- change the size now and then,
- use a sensible brightness.

The app also shifts the picture by up to 8 pixels every 2 minutes, so the
edge of the window is not always on the same pixels.

## How it works

The app is plain HTML, CSS and JavaScript with no dependencies. All the logic
is in [app/app.js](app/app.js).

- **Picture:** a web app on webOS can embed an external input in a `<video>`
  element:
  `<source type="service/webos-external" src="ext://hdmi:2">`.
  The element stays full screen and is shrunk with a CSS `transform`.
- **Screensaver:** `luna://com.webos.service.tvpower/power/registerScreenSaverRequest`
  (subscribe) and `responseScreenSaverRequest` with `ack: false`. The same
  approach is used by Kodi, RetroArch and other webOS apps.
- **Connected ports and names:** `luna://com.webos.service.eim/getAllInputStatus`
  (`connected`, `hdmiPlugIn`, `hdmiSignalExist`, `label`).

None of this needs root.

## Troubleshooting

Hold **OK** for about 2 seconds to open the diagnostics panel. It shows the
app version, the screensaver status, the video events of the current input
and everything the TV reports about each HDMI port. A photo of it is the most
useful thing to attach to an issue.

| Problem | What to try |
|---|---|
| Black picture | Is the device on? Check the diagnostics panel for `ERROR`. |
| Left/Right skips a device | The TV reports the port as not connected - see `hdmiPlugIn` / `connected` in diagnostics (e.g. device in deep sleep). |
| Screensaver still appears | Check the `screensaver:` line in diagnostics. |
| App disappeared | Developer Mode expired - see *Keep Developer Mode alive*. |

## Releasing

Releases are built by GitHub Actions ([.github/workflows/build.yml](.github/workflows/build.yml)):

1. Set the new version in `app/appinfo.json` (and `VERSION` in `app/app.js`), commit.
2. Tag and push: `git tag v0.1.1 && git push origin v0.1.1`

The workflow packages the app and attaches the `.ipk` to a GitHub Release.
Every other push builds the `.ipk` as a downloadable workflow artifact.

## License

[MIT](LICENSE)
