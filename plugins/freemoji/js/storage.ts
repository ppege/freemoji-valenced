import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import type { JsonStorage } from '@valenced/json-storage'
import type { LinkStyle } from './convert'

export const PLUGIN_ID = 'freemoji.valenced'

/** Bumped when defaults change in a way saved settings should pick up. */
const SCHEMA = 4

export interface Settings {
	schema: number
	emojis: boolean
	stickers: boolean
	emojiSize: number
	stickerSize: number
	linkStyle: LinkStyle
	/** Shows Freemoji links as emojis and sticker-sized images on this device. */
	render: boolean
	/** A real emoji node from Discord's chat rows, cloned for fake emojis. */
	emojiTemplate?: unknown
	/** A real sticker entry from Discord's chat rows, cloned for fake stickers. */
	stickerTemplate?: unknown
	/** Emoji image sizes Discord uses for inline and jumbo emojis. */
	emojiSizes?: { inline: number; jumbo: number }
}

export const defaults: Settings = {
	schema: SCHEMA,
	emojis: true,
	stickers: true,
	emojiSize: 48,
	stickerSize: 160,
	linkStyle: 'masked',
	render: true,
}

let instance: JsonStorage<Settings> | undefined

/** Creates the storage on first use, after the Valenced API is ready. */
export function getStorage(): JsonStorage<Settings> {
	instance ??= getJsonStorage<Settings>(pluginStoragePathFor(PLUGIN_ID), {
		default: defaults,
		load: true,
	})
	return instance
}

/** Current settings, falling back to defaults until the file loads. */
export const settings = (): Settings => ({
	...defaults,
	...(getStorage().cache as Partial<Settings> | undefined),
})

/** Moves settings saved by older versions to current defaults. */
export async function migrate() {
	const storage = getStorage()
	const saved = (await storage.get()) as Partial<Settings>
	if ((saved.schema ?? 1) >= SCHEMA) return

	// Discord draws emoji-only messages at the sent image size, and 48 matches
	// its real big emojis. Stickers go out at real sticker size.
	await storage.set({ schema: SCHEMA, emojiSize: 48, stickerSize: 160 })
}
