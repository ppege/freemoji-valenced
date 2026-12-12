import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import type { JsonStorage } from '@valenced/json-storage'
import type { LinkStyle } from './convert'

export const PLUGIN_ID = 'freemoji.valenced'

export interface Settings {
	emojis: boolean
	stickers: boolean
	emojiSize: number
	stickerSize: number
	linkStyle: LinkStyle
}

export const defaults: Settings = {
	emojis: true,
	stickers: true,
	emojiSize: 48,
	stickerSize: 160,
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
