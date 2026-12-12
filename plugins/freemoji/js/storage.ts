import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import type { JsonStorage } from '@valenced/json-storage'
import type { LinkStyle } from './convert'

export const PLUGIN_ID = 'freemoji.valenced'

/** Bumped when defaults change in a way saved settings should pick up. */
const SCHEMA = 2

export interface Settings {
	schema: number
	emojis: boolean
	stickers: boolean
	emojiSize: number
	stickerSize: number
	linkStyle: LinkStyle
}

export const defaults: Settings = {
	schema: SCHEMA,
	emojis: true,
	stickers: true,
	emojiSize: 48,
	stickerSize: 320,
	linkStyle: 'masked',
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

	// 1.0.0 saved 160px stickers, which looked worse than real ones
	await storage.set({ schema: SCHEMA, stickerSize: 320 })
}
