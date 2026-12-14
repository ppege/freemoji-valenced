/**
 * Runs the built bundle (build/js/index.js) against a fake Valenced runtime
 * and fake Discord modules. Checks the patch wiring end to end.
 */
import { beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const code = readFileSync(`${import.meta.dir}/../build/js/index.js`, 'utf8')

type Fn = (...a: any[]) => any

// Minimal patcher with the same call shapes as @valenced/patcher
function before(obj: any, key: string, hook: Fn) {
	const orig = obj[key]
	obj[key] = function (this: any, ...args: any[]) {
		return orig.apply(this, hook(args))
	}
	return () => (obj[key] = orig)
}
function instead(obj: any, key: string, hook: Fn) {
	const orig = obj[key]
	obj[key] = function (this: any, ...args: any[]) {
		return hook.call(this, args, orig)
	}
	return () => (obj[key] = orig)
}

let sent: any[]
let stickerCalls: any[]
let toasts: any[]
let premiumType = 0
let modules: Record<string, any>
let storageCache: any
let storageSaved: any
/** Settings file contents before the plugin starts. */
let initialSaved: any = { schema: 1, stickerSize: 160 }
let getterTouched = false
const proxyWrites: string[] = []
const rowCalls: string[] = []

function setup() {
	sent = []
	stickerCalls = []
	toasts = []
	storageCache = undefined
	storageSaved = { ...initialSaved }

	const Messages = {
		receiveMessage() {},
		sendMessage(channelId: string, message: any, _w?: any, options?: any) {
			sent.push({
				channelId,
				content: message.content,
				invalidEmojis: message.invalidEmojis,
				stickerIds: options?.stickerIds,
			})
		},
		editMessage(channelId: string, _id: string, message: any) {
			sent.push({ channelId, edit: true, content: message.content })
		},
		sendStickers(channelId: string, ids: string[]) {
			stickerCalls.push({ channelId, ids })
		},
	}
	const Premium = {
		canUseEmojisEverywhere: (u: any) => u.premiumType === 2,
		canUseAnimatedEmojis: (u: any) => u.premiumType === 2,
		canUseCustomStickersEverywhere: (u: any) => u.premiumType === 2,
	}
	// Shape suspected on current Discord: checks live on a named object export
	const PremiumModule = { UserPremiumUtils: Premium, somethingElse: 1 }
	getterTouched = false
	const Decoy = Object.defineProperty({}, 'lazy', {
		enumerable: true,
		get() {
			getterTouched = true
			return Premium
		},
	})
	const StickerUtils = {
		StickerSendability: {
			SENDABLE: 0,
			SENDABLE_WITH_PREMIUM: 1,
			NONSENDABLE: 2,
		},
		getStickerSendability: (s: any, u: any, c: any) =>
			s.type === 1 || s.guild_id === c?.guild_id || u.premiumType === 2 ? 0 : 1,
		isSendableSticker: (s: any, u: any, c: any) =>
			StickerUtils.getStickerSendability(s, u, c) === 0,
	}
	const Uploads = {
		uploadLocalFiles(o: any) {
			sent.push({ upload: true, content: o.parsedMessage.content })
		},
	}
	modules = { Messages, Premium, StickerUtils, Uploads }

	const emojis: Record<string, any> = {
		'1': { id: '1', name: 'home', guildId: 'G1', animated: false },
		'2': { id: '2', name: 'other', guildId: 'G2', animated: false },
		'3': { id: '3', name: 'dance', guildId: 'G1', animated: true },
	}
	const stickers: Record<string, any> = {
		s1: { id: 's1', name: 'free', type: 1, format_type: 1 },
		s2: { id: 's2', name: 'here', type: 2, guild_id: 'G1', format_type: 1 },
		s3: { id: 's3', name: 'away', type: 2, guild_id: 'G2', format_type: 4 },
		s4: { id: 's4', name: 'lottie', type: 2, guild_id: 'G2', format_type: 3 },
	}

	// Lazy-module style proxy that claims every property, like the ones 1.1.0 matched
	proxyWrites.length = 0
	const CatchAll = new Proxy(
		{},
		{
			get: () => () => true,
			has: () => true,
			getOwnPropertyDescriptor: () => ({
				value: () => true,
				writable: true,
				enumerable: true,
				configurable: true,
			}),
			set: (_t, key) => {
				proxyWrites.push(String(key))
				return true
			},
			defineProperty: (_t, key) => {
				proxyWrites.push(String(key))
				return true
			},
		},
	)
	const EmojiUtils = {
		isEmojiPremiumLocked: () => true,
		getEmojiUnavailableReason: () => 2,
		isEmojiDisabled: () => true,
		isEmojiCategoryNitroLocked: () => true,
		getEmojiUnavailableReasons: () => [2, 4],
	}
	const StickerCategories = {
		getStickerCategoriesWithNitroLockState: () => [
			{ id: 'a', isNitroLocked: true, name: 'pack' },
		],
	}
	modules.StickerCategories = StickerCategories
	// Frozen like Discord's real premium utils seem to be
	modules.FrozenPremium = Object.freeze({
		canUseEmojisEverywhere: () => false,
		canUseAnimatedEmojis: () => false,
	})
	modules.EmojiUtils = EmojiUtils

	// StickerUtils as a default export, the rest as plain namespaces
	const all = [
		CatchAll,
		{ default: CatchAll, real: Decoy },
		Decoy,
		Messages,
		PremiumModule,
		{ default: StickerUtils },
		Uploads,
		{ EmojiUtils },
		{ default: modules.FrozenPremium },
		StickerCategories,
	]
	;(globalThis as any).valenced = {
		modules: {
			finders: {
				getModules(filter: any, cb: Fn) {
					all.forEach((exports, id) => {
						if (filter.fn(filter.args, id, exports, true)) cb(exports, id)
					})
					return () => {}
				},
				filters: {
					FilterScopes: { Initialized: 1 },
					createFilterGenerator:
						(fn: Fn) =>
						(...args: any[]) => ({ fn, args }),
				},
			},
		},
		patcher: { before, instead },
		discord: {
			flux: {
				Stores: {
					UserStore: { getCurrentUser: () => ({ id: 'me', premiumType }) },
					ChannelStore: {
						getChannel: (id: string) => ({
							id,
							guild_id: id === 'dm' ? null : 'G1',
						}),
					},
					EmojiStore: { getCustomEmojiById: (id: string) => emojis[id] },
					StickersStore: { getStickerById: (id: string) => stickers[id] },
				},
			},
			actions: {
				ToastActionCreators: {
					open: (k: string, o: any) => toasts.push([k, o]),
				},
			},
			design: { Design: {} },
		},
		jsonStorage: {
			pluginStoragePathFor: (id: string) => `plugins/${id}/storage.json`,
			getJsonStorage: (_p: string, o: any) => ({
				get cache() {
					return storageCache ?? o.default
				},
				get: async () => storageSaved,
				set: async (v: any) => {
					storageSaved = { ...storageSaved, ...v }
				},
			}),
		},
		react: { ReactJSXRuntime: {}, ReactNative: {} },
	}
	rowCalls.length = 0
	;(globalThis as any).nativeModuleProxy = {
		NativeChatModule: {
			updateRows(_id: string, json: string) {
				rowCalls.push(json)
			},
		},
	}
	;(globalThis as any).plugin = (o: any) => o

	const result: any = new Function(`return ${code}`)()
	const plugin = result.default
	const cleanups: Fn[] = []
	const api = { cleanup: (...f: Fn[]) => cleanups.push(...f) }
	plugin.preInit(api)
	plugin.start(api)
	return { plugin, cleanups }
}

let ctx: ReturnType<typeof setup>
beforeEach(() => {
	premiumType = 0
	ctx = setup()
})

const msg = (content: string) => ({
	content,
	invalidEmojis: [{ id: 'x' }],
	validNonShortcutEmojis: [],
})

test('bundle exports a plugin with start and SettingsComponent', () => {
	expect(typeof ctx.plugin.start).toBe('function')
	expect(typeof ctx.plugin.SettingsComponent).toBe('function')
})

test('picker checks report unlocked', () => {
	const u = { premiumType: 0 }
	expect(modules.Premium.canUseEmojisEverywhere(u)).toBe(true)
	expect(modules.Premium.canUseAnimatedEmojis(u)).toBe(true)
	expect(modules.Premium.canUseCustomStickersEverywhere(u)).toBe(true)
	expect(
		modules.StickerUtils.getStickerSendability(
			{ type: 2, guild_id: 'G2' },
			u,
			{},
		),
	).toBe(0)
})

test('same-guild static emoji is kept, other-guild and animated are replaced', () => {
	modules.Messages.sendMessage(
		'c1',
		msg('hey <:home:1> <:other:2> <a:dance:3>'),
	)
	const out = sent[0]
	expect(out.content).toContain('<:home:1>')
	expect(out.content).toContain(
		'[other](https://cdn.discordapp.com/emojis/2.webp?size=48',
	)
	expect(out.content).toContain(
		'[dance](https://cdn.discordapp.com/emojis/3.gif?size=48',
	)
	expect(out.invalidEmojis).toEqual([])
})

test('in DMs every custom emoji is replaced', () => {
	modules.Messages.sendMessage('dm', msg('<:home:1>'))
	expect(sent[0].content).toContain('emojis/1.webp')
})

test('real Nitro users are left alone', () => {
	premiumType = 2
	modules.Messages.sendMessage('c1', msg('<:other:2> <a:dance:3>'))
	expect(sent[0].content).toBe('<:other:2> <a:dance:3>')
})

test('edits and uploads are rewritten too', () => {
	modules.Messages.editMessage('c1', 'm1', { content: '<:other:2>' })
	modules.Uploads.uploadLocalFiles({
		channelId: 'c1',
		parsedMessage: { content: '<:other:2>' },
	})
	expect(sent[0].content).toContain('emojis/2.webp')
	expect(sent[1].content).toContain('emojis/2.webp')
})

test('sendStickers: usable stickers go through, unusable become links', () => {
	modules.Messages.sendStickers('c1', ['s1', 's2'])
	expect(stickerCalls).toEqual([{ channelId: 'c1', ids: ['s1', 's2'] }])
	expect(sent).toEqual([])

	modules.Messages.sendStickers('c1', ['s2', 's3'])
	expect(sent[0].content).toBe(
		'[away](https://media.discordapp.net/stickers/s3.gif?size=160&quality=lossless&name=away)',
	)
	expect(sent[0].stickerIds).toEqual(['s2'])
})

test('lottie stickers show a toast and are not sent', () => {
	modules.Messages.sendStickers('c1', ['s4'])
	expect(sent).toEqual([])
	expect(stickerCalls).toEqual([])
	expect(toasts[0][0]).toBe('freemoji-lottie')
})

test('sticker suggestions attached to a message are converted', () => {
	modules.Messages.sendMessage('c1', msg('lol'), undefined, {
		stickerIds: ['s3', 's1'],
	})
	expect(sent[0].content).toBe(
		'lol [away](https://media.discordapp.net/stickers/s3.gif?size=160&quality=lossless&name=away)',
	)
	expect(sent[0].stickerIds).toEqual(['s1'])
})

test('settings: plain links, custom size, and switches off', () => {
	storageCache = { linkStyle: 'plain', emojiSize: 96 }
	modules.Messages.sendMessage('c1', msg('<:other:2>'))
	expect(sent[0].content).toBe(
		'https://cdn.discordapp.com/emojis/2.webp?size=96&quality=lossless',
	)

	storageCache = { emojis: false, stickers: false }
	expect(modules.Premium.canUseEmojisEverywhere({ premiumType: 0 })).toBe(false)
	modules.Messages.sendMessage('c1', msg('<:other:2>'))
	expect(sent[1].content).toBe('<:other:2>')
	modules.Messages.sendStickers('c1', ['s3'])
	expect(stickerCalls.at(-1).ids).toEqual(['s3'])
})

test('stopping the plugin restores the originals', () => {
	for (const c of ctx.cleanups.reverse()) c()
	expect(modules.Premium.canUseEmojisEverywhere({ premiumType: 0 })).toBe(false)
	modules.Messages.sendMessage('c1', msg('<:other:2>'))
	expect(sent[0].content).toBe('<:other:2>')
})

test('nested and default-export containers get patched, getters are not read', () => {
	expect(getterTouched).toBe(false)
	expect(modules.Premium.canUseEmojisEverywhere({ premiumType: 0 })).toBe(true)
	expect(
		modules.StickerUtils.isSendableSticker(
			{ type: 2, guild_id: 'G2' },
			{ premiumType: 0 },
			{},
		),
	).toBe(true)
})

test('old settings move to 48px emojis and 160px stickers', async () => {
	await new Promise(r => setTimeout(r, 0))
	expect(storageSaved).toEqual({ schema: 4, emojiSize: 48, stickerSize: 160 })
})

test('catch-all proxies are skipped', () => {
	expect(proxyWrites).toEqual([])
})

test('emoji lock checks are unlocked, and restored when switched off', () => {
	const { EmojiUtils } = modules
	expect(EmojiUtils.isEmojiPremiumLocked()).toBe(false)
	expect(EmojiUtils.getEmojiUnavailableReason()).toBe(null)
	expect(EmojiUtils.isEmojiDisabled()).toBe(false)

	storageCache = { emojis: false }
	expect(EmojiUtils.isEmojiPremiumLocked()).toBe(true)
	expect(EmojiUtils.getEmojiUnavailableReason()).toBe(2)
})

test('chat rows: emoji links render as emojis once a real emoji was seen', () => {
	const Chat = (globalThis as any).nativeModuleProxy.NativeChatModule
	const real = {
		type: 'customEmoji',
		id: '1',
		alt: ':a:',
		src: 'https://cdn.discordapp.com/emojis/1.webp?size=44',
		frozenSrc: 'https://cdn.discordapp.com/emojis/1.webp?size=44',
	}
	const link = {
		type: 'link',
		target: 'https://cdn.discordapp.com/emojis/2.webp?size=48',
		content: [{ type: 'text', content: 'other' }],
	}

	// No template yet: unchanged
	Chat.updateRows(
		'l',
		JSON.stringify([{ type: 1, message: { content: [link] } }]),
	)
	expect(JSON.parse(rowCalls[0]!)[0].message.content[0].type).toBe('link')

	Chat.updateRows(
		'l',
		JSON.stringify([
			{ type: 1, message: { content: [real] } },
			{ type: 1, message: { content: [link] } },
		]),
	)
	const rows = JSON.parse(rowCalls[1]!)
	expect(rows[1].message.content[0]).toMatchObject({
		type: 'customEmoji',
		id: '2',
		alt: 'other',
	})
	expect(storageSaved.emojiTemplate).toMatchObject({ type: 'customEmoji' })

	// Switched off: passes through untouched
	storageCache = { render: false }
	const raw = JSON.stringify([{ type: 1, message: { content: [real, link] } }])
	Chat.updateRows('l', raw)
	expect(rowCalls[2]).toBe(raw)
})

test('chat rows: unrelated rows are passed through without parsing', () => {
	const Chat = (globalThis as any).nativeModuleProxy.NativeChatModule
	const raw = '{"not":"json array'
	Chat.updateRows('l', raw)
	expect(rowCalls[0]).toBe(raw)
})

test('frozen modules are reported as errors and do not stop other patches', () => {
	expect(modules.FrozenPremium.canUseEmojisEverywhere()).toBe(false)
	// The writable premium module and the lock checks still got patched
	expect(modules.Premium.canUseEmojisEverywhere({ premiumType: 0 })).toBe(true)
	expect(modules.EmojiUtils.isEmojiPremiumLocked()).toBe(false)
})

test('category and plural lock checks are unlocked', () => {
	expect(modules.EmojiUtils.isEmojiCategoryNitroLocked()).toBe(false)
	expect(modules.EmojiUtils.getEmojiUnavailableReasons()).toEqual([])
	expect(
		modules.StickerCategories.getStickerCategoriesWithNitroLockState(),
	).toEqual([{ id: 'a', isNitroLocked: false, name: 'pack' }])
	storageCache = { emojis: false, stickers: false }
	expect(modules.EmojiUtils.getEmojiUnavailableReasons()).toEqual([2, 4])
	expect(
		modules.StickerCategories.getStickerCategoriesWithNitroLockState()[0]
			.isNitroLocked,
	).toBe(true)
})

test('chat rows passed as objects are edited in place', () => {
	const Chat = (globalThis as any).nativeModuleProxy.NativeChatModule
	const real = {
		type: 'customEmoji',
		id: '1',
		src: 'https://cdn.discordapp.com/emojis/1.webp?size=44',
	}
	const link = {
		type: 'link',
		target: 'https://cdn.discordapp.com/emojis/3.gif?size=48',
		content: [{ type: 'text', content: 'x' }],
	}
	const rows = [
		{ type: 1, message: { content: [real] } },
		{ type: 1, message: { content: [link] } },
	]
	Chat.updateRows('l', rows)
	const received: any = rowCalls[0]
	expect(received[1].message.content[0]).toMatchObject({
		type: 'customEmoji',
		id: '3',
	})
	expect(received[1].message.content[0].src).toContain(
		'/emojis/3.webp?size=160&animated=true',
	)
})

test('emoji size saved by 1.6.0 moves to 48px, other settings stay', async () => {
	initialSaved = {
		schema: 3,
		emojiSize: 32,
		stickerSize: 160,
		linkStyle: 'plain',
	}
	ctx = setup()
	await new Promise(r => setTimeout(r, 0))
	expect(storageSaved).toEqual({
		schema: 4,
		emojiSize: 48,
		stickerSize: 160,
		linkStyle: 'plain',
	})

	// Already migrated: a size picked after 1.6.1 stays
	initialSaved = { schema: 4, emojiSize: 64, stickerSize: 160 }
	ctx = setup()
	await new Promise(r => setTimeout(r, 0))
	expect(storageSaved.emojiSize).toBe(64)
	initialSaved = { schema: 1, stickerSize: 160 }
})
