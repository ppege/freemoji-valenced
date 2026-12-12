# Freemoji for Valenced

Sends custom emojis and stickers you can't use without Nitro as image links.
It's a port of maisy's Freemoji for Vendetta, with sticker support added.

## Install

1. Download `freemoji.valenced@<version>.zip` from Releases, or build it (see below), and copy it to your phone.
2. In Discord, open Settings, then Valenced plugins, then Advanced.
3. Tap **Install from file** and pick the ZIP.
4. Enable Freemoji and restart Discord if Valenced asks you to.

## What it does

- Unlocks the emoji and sticker pickers, so locked items can be tapped.
- On send, replaces each emoji you can't use with a link to its image.
  Emojis from the current server stay as real emojis, unless they're animated.
- Works on normal sends, edits and messages with attachments.
- Stickers you can't use become image links. Stickers you can use are sent normally.
- Leaves everything alone if you actually have Nitro.

## Settings

Emojis and stickers can be switched on and off separately. You can pick masked
links (`[name](url)`) or plain URLs, and choose the emoji and sticker image size.
Stickers default to 320px lossless, the size Discord stores them at.
The Status section shows which Discord modules the plugin found on your version, and
**Copy diagnostics** copies a report for debugging.

## Limits

- Other people see an image, not a real emoji. It doesn't animate inline with text.
- Animated Discord stickers (Lottie format) have no image form, so they're blocked with a toast.
- APNG stickers are sent as PNG and may show as a still image.
- The channel needs the Embed Links permission for images to show.
- Client mods break Discord's Terms of Service.

## Build

```sh
bun install
bun run build   # plugins/freemoji/build/js/index.js
bun run test    # unit tests, plus the built bundle against a fake Discord
```

Run the build before the tests, since one test suite loads the built bundle.
Then zip `plugins/freemoji/manifest.json` and `plugins/freemoji/build/js/index.js`
together at the ZIP root.
