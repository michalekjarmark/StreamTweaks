# StreamTweaks

A standalone [BetterDiscord](https://betterdiscord.app/) plugin that improves screen sharing:
unlocked stream quality, custom resolution / FPS / bitrate, a quick quality switcher in the
Go Live modal, a forced video codec and per-user stream sharpening.

It's a single readable JavaScript file. There's no build step, no dependencies and no
third-party services.

> **Origin.** StreamTweaks is a derivative work of
> [YABDP4Nitro](https://github.com/riolubruh/YABDP4Nitro) by Riolubruh and contributors,
> licensed under OSL-3.0. Only the streaming features were extracted from YABDP4Nitro 7.0.11
> (commit `83f70a7`) and adapted. StreamTweaks is **not affiliated with or endorsed by** the
> YABDP4Nitro authors. Please report issues with this plugin here, not upstream.

Requires BetterDiscord 1.14 or newer.

## Features

| Feature | Upstream source file |
| --- | --- |
| High quality screen sharing (1080p / Source, 60 FPS and more) | `streamBypass.ts`, `goLiveModal.tsx` |
| Custom stream and camera bitrate (min / target / max) and voice bitrate | `streamBypass.ts` |
| Quick quality switcher in the Go Live modal: resolution up to 4K, frame rate up to 360 FPS, bitrates | `goLiveModal.tsx` |
| Hide the Nitro upsell in the Go Live modal | `goLiveModal.tsx` |
| Force a video codec (AV1 / H.265 / H.264 / VP8) | `videoCodecs.ts` |
| Stream sharpening: a slider in the stream context menu, remembered per user | `sharpenStreams.tsx`, `streamContext.tsx` |

**Not included:** emoji, stickers, profile customisation, clips, FFmpeg, badges, client themes,
experiments, OAuth, or the UsrBG / UserPFP databases.

## Installation

1. Download [`StreamTweaks.plugin.js`](https://raw.githubusercontent.com/michalekjarmark/StreamTweaks/main/StreamTweaks.plugin.js).
2. Put it in your BetterDiscord plugins folder. On Windows that's
   `%APPDATA%\BetterDiscord\plugins`. You can also open it from
   *User Settings → Plugins → Open Plugins Folder*.
3. Enable **StreamTweaks** in *User Settings → Plugins*.

Don't run it together with YABDP4Nitro. Both patch the same Discord functions.

## Usage

- Open the **Go Live** modal. A shield button appears in its footer and opens the quality
  settings. Pick a resolution and frame rate, or type any other value into the field next to
  them. Set the bitrates (an empty field means Discord's default) and click **Apply**. If
  you're already streaming, bitrate changes take effect immediately.
- Discord loads the Go Live modal lazily, so the button appears from the **first** time you
  open it in a session.
- Stream sharpening: enable it under *Advanced*, then right-click someone's stream and use
  the **Sharpness** slider. It needs hardware acceleration to be enabled in Discord.

### High frame rates and resolutions

You can enter any resolution (for example 1440 or 2160) and any frame rate (for example
144, 240 or 360). StreamTweaks passes them to Discord unchanged. Frame rates above 60 only
help if:

- the captured screen or game actually refreshes that fast (a 60 Hz monitor yields 60 unique frames),
- your GPU can encode that resolution and frame rate in real time,
- the bitrate is high enough. Raise *Max bitrate* for high FPS and 4K, or the image will be blurry,
- viewers can download that bitrate and their decoders and screens can keep up.

Discord's encoder may still cap the frame rate. Ask a viewer to confirm what they actually
receive.

## Settings

| Section | Options |
| --- | --- |
| Stream quality | High quality screen sharing, Go Live quality switcher, default resolution and FPS, hide the Nitro upsell |
| Bitrate | Custom bitrate toggle, min / target / max bitrate, voice bitrate |
| Advanced | Forced video codec, stream sharpening |
| Updates & diagnostics | Plugin update check, upstream watcher, "Check now" button, module status |

**Module status** shows which patches were applied. ❌ usually means a Discord update
changed internal code.

The forced codec is for advanced users. Mobile and web clients can only view H.264 and
VP8. With any other codec the stream will load forever for them.

## Updates

Each of these checks runs at most once a day, and each can be turned off in the settings.

1. **Plugin updates.** The plugin compares its `@version` with the copy in this repository
   and asks before installing anything. It only installs a file whose `@name` is
   `StreamTweaks`.
2. **Upstream watcher.** The plugin asks the GitHub API whether YABDP4Nitro changed any of
   the source files this plugin is based on. If so, it shows a notice with a link to the
   diff. It never downloads code from upstream.

Changes from upstream reach users only through this repository, after they've been
reviewed and ported by hand.

## Development

### Testing

```sh
node test/plugin.test.js
```

The test loads the plugin the way BetterDiscord does, against a mocked `BdApi` and fake
Discord modules. It checks every patch, the settings, and `stop()`. It can't prove that the
webpack filters still match the real client. Use *Module status* in Discord for that.

### Syncing with upstream

When the upstream watcher reports changes, or a module shows ❌:

```sh
git clone https://github.com/riolubruh/YABDP4Nitro   # once
cd YABDP4Nitro && git pull
git diff <UPSTREAM_SYNCED_COMMIT> HEAD -- \
  src/patches/modules/streamBypass.ts src/patches/modules/videoCodecs.ts \
  src/patches/modules/goLiveModal.tsx src/patches/modules/sharpenStreams.tsx \
  src/patches/contextMenus/streamContext.tsx
```

Then:

1. Port the relevant changes. The comment at the top of `StreamTweaks.plugin.js` maps each
   upstream file to the functions that come from it.
2. Set `UPSTREAM_SYNCED_COMMIT` to the new upstream commit (`git rev-parse HEAD`).
3. Bump `VERSION` and `@version`, and run the tests.
4. Push. Installed copies will offer the update.

## License

StreamTweaks is licensed under the **Open Software License 3.0**, the same license as
YABDP4Nitro. See [`LICENSE.md`](LICENSE.md). By installing, using or distributing
StreamTweaks you agree to the terms of that license.

The plugin file keeps the original YABDP4Nitro attribution notice unchanged, as the license
requires. It also adds a modification notice describing what changed. Forks must keep both
notices and stay under OSL-3.0.

This software is provided on an "AS IS" BASIS and WITHOUT WARRANTY, either express or
implied. The entire risk as to the quality of this software is with you.

## Trademark notice

"Discord", "Nitro" and related trademarks are the property of Discord Inc. This project is
not affiliated with, endorsed by, or monetarily benefiting from Discord Inc., and does not
provide official Discord Nitro services.
