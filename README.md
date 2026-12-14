# Freemoji for Valenced

Sends custom emojis and stickers you can't use without Nitro as image links.
Inspired by maisy's Freemoji for Vendetta, rewritten from scratch for Valenced, with sticker support added.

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

## Showing them like the real thing

Like FakeNitro, Freemoji can show its links as real emojis and sticker-sized images on your
own device. It rewrites the chat rows Discord sends to its native renderer. Emoji links turn
into emoji nodes, cloned from a real custom emoji seen in your chat, and go jumbo in emoji-only
messages. Sticker-only messages turn into real stickers: 160 on screen, loaded at 320px.
People without the plugin still see links.

## Settings

Emojis and stickers can be switched on and off separately. You can pick masked
links (`[name](url)`) or plain URLs, and choose the emoji and sticker image size.
Stickers are sent at 160px, the size of a real sticker.
The Status section shows which Discord modules the plugin found on your version, and
**Copy diagnostics** copies a report for debugging.

### Emoji size

Use **48px** for emoji. Discord draws emoji-only Freemoji messages at the size of the
image that was sent, and 48 matches its real big emoji. Smaller sizes look tiny, bigger
ones look huge, for you and for people without the plugin.

## Limits

- Other people see an image, not a real emoji. It doesn't animate inline with text.
- Animated Discord stickers (Lottie format) have no image form, so they're blocked with a toast.
- APNG stickers are sent as PNG and may show as a still image.
- The channel needs the Embed Links permission for images to show.
- Client mods break Discord's Terms of Service.

## Credits

- [Freemoji](https://github.com/maisymoe/strife) by maisy, the Vendetta plugin this one is inspired by.
  No code is shared with it.
- [FakeNitro](https://github.com/Vendicated/Vencord/tree/main/src/plugins/fakeNitro) from Vencord,
  for the idea of showing fake emojis and stickers as real ones to plugin users.
- [nexpid's Bunny plugins](https://github.com/nexpid/BunnyPlugins), for how mobile Discord
  passes chat rows to its native renderer.

## Build

```sh
bun install
bun run build   # plugins/freemoji/build/js/index.js
bun run test    # unit tests, plus the built bundle against a fake Discord
```

Run the build before the tests, since one test suite loads the built bundle.
Then zip `plugins/freemoji/manifest.json` and `plugins/freemoji/build/js/index.js`
together at the ZIP root.
