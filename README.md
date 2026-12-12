# Freemoji for Valenced

Sends custom emojis and stickers you can't use without Nitro as image links.
A port of maisy's Freemoji for Vendetta to the Valenced Discord client mod.

## Build

```sh
bun install
bun run build   # plugins/freemoji/build/js/index.js
bun run test    # unit tests, plus the built bundle against a fake Discord
```

Run the build before the tests, since one test suite loads the built bundle.
Then zip `plugins/freemoji/manifest.json` and `plugins/freemoji/build/js/index.js`
together at the ZIP root.
