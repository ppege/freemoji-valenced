import { ToastActionCreators } from '@valenced/discord/actions'
import { Stores } from '@valenced/discord/flux'
import { before, instead } from '@valenced/patcher'
import { appendLinks, formatLink, rewriteEmojis, stickerUrl } from './convert'
import { watchContainers } from './find'
import {
	captureFakeJumbo,
	captureRealJumbo,
	collectAfter,
	collectSamples,
	defaultEmojiSizes,
	findEmojiTemplate,
	findStickerTemplate,
	learnEmojiSizes,
	mayNeedTransform,
	transformRows,
	unlockResult,
} from './render'
import { getStorage, settings } from './storage'
import type { EmojiRef, StickerRef } from './convert'
import type { Watch } from './find'
import type { EmojiSizes, JumboCompare, RowSamples } from './render'

type Fn = (...args: any[]) => any
type Cleanup = () => unknown

/** Where each patch attached, as `#moduleId path`. Shown on the settings page. */
export const status = {
	premiumChecks: [] as string[],
	emojiLocks: [] as string[],
	stickerChecks: [] as string[],
	messages: [] as string[],
	sendStickers: [] as string[],
	uploads: [] as string[],
	rows: [] as string[],
	/** Patches that threw, such as writes to frozen objects. */
	errors: [] as string[],
}

/// ORIGINAL CHECKS
// Kept unpatched so the plugin can still ask "does this user really have Nitro?"

let realCanUseEmojisEverywhere: Fn | undefined
let realCanUseAnimatedEmojis: Fn | undefined
let realGetStickerSendability: Fn | undefined
let realIsSendableSticker: Fn | undefined
let SENDABLE = 0

const store = <T>(name: string) => Stores[name] as T | undefined

const currentUser = () =>
	store<{ getCurrentUser(): any }>('UserStore')?.getCurrentUser()

const getChannel = (id: string) =>
	store<{ getChannel(id: string): any }>('ChannelStore')?.getChannel(id)

/** Calls a real check, falling back to the user's Nitro tier when the check is missing or throws. */
function realCheck(fn: Fn | undefined, ...args: unknown[]): boolean {
	try {
		if (fn) return Boolean(fn(...args))
	} catch (e) {
		console.warn('[Freemoji] check failed, using fallback', e)
	}
	return Boolean(currentUser()?.premiumType)
}

/// EMOJIS

function resolveUnusableEmoji(
	token: EmojiRef,
	guildId: string | undefined,
): EmojiRef | null {
	const user = currentUser()
	const emoji = store<{ getCustomEmojiById(id: string): any }>(
		'EmojiStore',
	)?.getCustomEmojiById(token.id)

	const animated = emoji?.animated ?? token.animated
	const sameGuild = emoji?.guildId != null && emoji.guildId === guildId

	const usable =
		emoji?.available !== false &&
		(!animated || realCheck(realCanUseAnimatedEmojis, user)) &&
		(sameGuild || realCheck(realCanUseEmojisEverywhere, user))

	if (usable) return null
	return { id: token.id, name: emoji?.name ?? token.name, animated }
}

/** Rewrites unusable emojis in a message object in place. */
function processMessage(channelId: string | undefined, message: any) {
	const s = settings()
	if (!s.emojis || typeof message?.content !== 'string') return

	const guildId = channelId ? getChannel(channelId)?.guild_id : undefined
	const { content, replaced } = rewriteEmojis(
		message.content,
		token => resolveUnusableEmoji(token, guildId ?? undefined),
		s.emojiSize,
		s.linkStyle,
	)

	if (!replaced) return
	message.content = content
	// Stops Discord from blocking the send with a Nitro upsell
	if (Array.isArray(message.invalidEmojis)) message.invalidEmojis = []
}

/// STICKERS

function isStickerUsable(sticker: any, channel: any): boolean {
	const user = currentUser()
	try {
		if (realGetStickerSendability)
			return realGetStickerSendability(sticker, user, channel) === SENDABLE
		if (realIsSendableSticker)
			return Boolean(realIsSendableSticker(sticker, user, channel))
	} catch (e) {
		console.warn('[Freemoji] sticker check failed, using fallback', e)
	}

	// Fallback: standard stickers are free, guild stickers need the same guild or Nitro
	if (sticker.type === 1) return true
	return sticker.guild_id === channel?.guild_id || Boolean(user?.premiumType)
}

interface StickerSplit {
	usable: string[]
	links: string[]
	/** Lottie stickers, which can't be sent as images. */
	skipped: number
}

function splitStickers(
	channelId: string,
	ids: readonly string[],
): StickerSplit {
	const s = settings()
	const split: StickerSplit = { usable: [], links: [], skipped: 0 }
	const channel = getChannel(channelId)
	const stickerStore = store<{ getStickerById(id: string): any }>(
		'StickersStore',
	)

	for (const id of ids) {
		const sticker = stickerStore?.getStickerById(id)
		if (!s.stickers || !sticker || isStickerUsable(sticker, channel)) {
			split.usable.push(id)
			continue
		}

		const url = stickerUrl(sticker as StickerRef, s.stickerSize)
		if (url) split.links.push(formatLink(url, sticker.name, s.linkStyle))
		else split.skipped++
	}

	if (split.skipped)
		ToastActionCreators.open('freemoji-lottie', {
			text: "Animated Discord stickers (Lottie) can't be sent as images",
			variant: 'critical',
		})

	return split
}

/** Moves unusable stickers in `options.stickerIds` into the message content. */
function processMessageStickers(channelId: string, message: any, options: any) {
	const ids = options?.stickerIds
	if (
		!Array.isArray(ids) ||
		!ids.length ||
		typeof message?.content !== 'string'
	)
		return

	const { usable, links } = splitStickers(channelId, ids)
	if (!links.length) return

	message.content = appendLinks(message.content, links)
	options.stickerIds = usable
}

/// PATCHES

type Feature = 'emojis' | 'stickers'

/**
 * Lock checks the picker uses, with what an unlocked answer looks like.
 * `unlockResult` rewrites lock flags inside objects and arrays the check returns.
 */
const lockChecks: [
	name: string,
	feature: Feature,
	unlocked: (original: unknown) => unknown,
][] = [
	['isEmojiPremiumLocked', 'emojis', () => false],
	['isEmojiCategoryNitroLocked', 'emojis', () => false],
	['isEmojiFilteredOrLocked', 'emojis', () => false],
	['isEmojiDisabled', 'emojis', () => false],
	['getEmojiUnavailableReason', 'emojis', () => null],
	['getEmojiUnavailableReasons', 'emojis', unlockResult],
	['isStickerCategoryNitroLocked', 'stickers', () => false],
	['getStickerCategoriesWithNitroLockState', 'stickers', unlockResult],
]

/**
 * Patches Discord modules as they load. Runs in `preInit`, so modules that copy
 * these functions when they load get the patched versions.
 */
export function applyModulePatches(cleanup: (...fns: Cleanup[]) => void) {
	const enabled = (key: Feature) => settings()[key]

	const allow = (key: Feature) =>
		function (this: unknown, args: any[], original: Fn) {
			return enabled(key) || original.apply(this, args)
		}

	const watch = (
		props: string[],
		list: string[],
		onMatch: (mod: any, where: string) => void,
	): Watch => ({
		props,
		onMatch: (mod, where) => {
			onMatch(mod, where)
			list.push(where)
		},
		onError: (where, e) => {
			status.errors.push(`${props.join('+')} at ${where}: ${String(e)}`)
			console.error('[Freemoji] patch failed', where, e)
		},
	})

	const watches: Watch[] = [
		// Premium checks. Often frozen, so the lock checks below cover the picker too.
		watch(
			['canUseEmojisEverywhere', 'canUseAnimatedEmojis'],
			status.premiumChecks,
			mod => {
				realCanUseEmojisEverywhere ??= mod.canUseEmojisEverywhere
				realCanUseAnimatedEmojis ??= mod.canUseAnimatedEmojis
				cleanup(
					instead(mod, 'canUseEmojisEverywhere', allow('emojis')),
					instead(mod, 'canUseAnimatedEmojis', allow('emojis')),
				)
				if (typeof mod.canUseCustomStickersEverywhere === 'function')
					cleanup(
						instead(mod, 'canUseCustomStickersEverywhere', allow('stickers')),
					)
			},
		),

		...lockChecks.map(([name, feature, unlocked]) =>
			watch([name], status.emojiLocks, mod => {
				cleanup(
					instead(mod, name, function (args, original) {
						const result = original.apply(this, args)
						if (!enabled(feature)) return result
						try {
							return unlocked(result)
						} catch (e) {
							console.error(`[Freemoji] could not unlock ${name}`, e)
							return result
						}
					}),
				)
			}),
		),

		// Sticker sendability: make locked stickers tappable
		watch(['getStickerSendability'], status.stickerChecks, mod => {
			realGetStickerSendability ??= mod.getStickerSendability
			if (typeof mod.isSendableSticker === 'function')
				realIsSendableSticker ??= mod.isSendableSticker
			SENDABLE = mod.StickerSendability?.SENDABLE ?? SENDABLE

			cleanup(
				instead(mod, 'getStickerSendability', function (args, original) {
					return enabled('stickers') ? SENDABLE : original.apply(this, args)
				}),
			)
			if (typeof mod.isSendableSticker === 'function')
				cleanup(instead(mod, 'isSendableSticker', allow('stickers')))
		}),

		// Message sending: rewrite content before it leaves the client
		watch(['sendMessage', 'receiveMessage'], status.messages, Messages => {
			cleanup(
				// sendMessage(channelId, message, waitForChannelReady?, options?)
				before(Messages, 'sendMessage', args => {
					processMessage(args[0], args[1])
					processMessageStickers(args[0], args[1], args[3])
					return args
				}),
			)

			if (typeof Messages.editMessage === 'function')
				cleanup(
					// editMessage(channelId, messageId, message)
					before(Messages, 'editMessage', args => {
						processMessage(args[0], args[2])
						return args
					}),
				)

			if (typeof Messages.sendStickers === 'function') {
				cleanup(
					// sendStickers(channelId, stickerIds, content?, options?, tts?)
					instead(Messages, 'sendStickers', function (args, original) {
						const [channelId, ids, content, options, tts] = args
						if (!Array.isArray(ids)) return original.apply(this, args)

						const { usable, links } = splitStickers(channelId, ids)
						if (!links.length)
							return usable.length
								? original.call(this, channelId, usable, content, options, tts)
								: Promise.resolve()

						return Messages.sendMessage(
							channelId,
							{
								content: appendLinks(
									typeof content === 'string' ? content : '',
									links,
								),
								tts: Boolean(tts),
								invalidEmojis: [],
								validNonShortcutEmojis: [],
							},
							undefined,
							{ ...options, stickerIds: usable },
						)
					}),
				)
				status.sendStickers.push('sendStickers')
			}
		}),

		// Messages sent with attachments go through the uploader instead
		watch(['uploadLocalFiles'], status.uploads, Uploads => {
			cleanup(
				before(Uploads, 'uploadLocalFiles', args => {
					const opts = args[0]
					processMessage(opts?.channelId, opts?.parsedMessage)
					return args
				}),
			)
		}),
	]

	cleanup(watchContainers(watches))

	cleanup(() => {
		for (const list of Object.values(status)) list.length = 0
		realCanUseEmojisEverywhere = realCanUseAnimatedEmojis = undefined
		realGetStickerSendability = realIsSendableSticker = undefined
	})
}

/// CHAT RENDERING

const lookupSticker = (id: string) => {
	const sticker = store<{ getStickerById(id: string): any }>(
		'StickersStore',
	)?.getStickerById(id)
	return sticker
		? { name: sticker.name, format_type: sticker.format_type }
		: undefined
}

/** Shape of the last `updateRows` call with Freemoji content, for diagnostics. */
export const rowSamples: RowSamples & { args?: string } = {}
/** A real and a Freemoji single-emoji row, for finding why jumbo sizes differ. */
export const jumboCompare: JumboCompare = {}

function getChatModule(): Record<string, Fn> | undefined {
	for (const name of ['NativeChatModule', 'DCDChatManager']) {
		try {
			const mod = (globalThis.__turboModuleProxy?.(name) ??
				globalThis.nativeModuleProxy?.[name]) as Record<string, Fn> | undefined
			if (typeof mod?.updateRows === 'function') return mod
		} catch {}
	}
}

/** Describes call arguments without dumping whole chats. */
function describeArgs(args: unknown[]): string {
	return args
		.map((a, i) => {
			if (typeof a === 'string') return `[${i}] string(${a.length})`
			if (Array.isArray(a)) return `[${i}] array(${a.length})`
			return `[${i}] ${a === null ? 'null' : typeof a}`
		})
		.join(' ')
}

export function patchChatRows(cleanup: (...fns: Cleanup[]) => void) {
	const Chat = getChatModule()
	if (!Chat) return

	// Fresh template from this session, so it follows Discord's current row format
	let liveTemplate: unknown
	let liveStickerTemplate: unknown
	const sizes: EmojiSizes = { ...defaultEmojiSizes, ...settings().emojiSizes }

	cleanup(
		before(Chat, 'updateRows', args => {
			const s = settings()
			if (!s.render) return args

			// Older builds pass (listId, json). Newer ones may pass objects.
			const index = args.findIndex(
				a => typeof a === 'string' && (a.startsWith('[') || a.startsWith('{')),
			)
			const objIndex =
				index === -1
					? args.findIndex(a => a !== null && typeof a === 'object')
					: -1
			const at = index !== -1 ? index : objIndex
			if (at === -1) return args

			try {
				const raw = args[at]
				if (typeof raw === 'string' && !mayNeedTransform(raw)) return args

				const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
				const rows: any[] | undefined = Array.isArray(parsed)
					? parsed
					: Array.isArray(parsed?.rows)
						? parsed.rows
						: undefined
				if (!rows) return args

				rowSamples.args ??= describeArgs(args)
				collectSamples(rows, rowSamples)

				if (!liveTemplate) {
					liveTemplate = findEmojiTemplate(rows)
					if (liveTemplate) getStorage().set({ emojiTemplate: liveTemplate })
				}
				if (!liveStickerTemplate) {
					liveStickerTemplate = findStickerTemplate(rows)
					if (liveStickerTemplate)
						getStorage().set({ stickerTemplate: liveStickerTemplate })
				}
				if (learnEmojiSizes(rows, sizes))
					getStorage().set({ emojiSizes: { ...sizes } })

				captureRealJumbo(rows, jumboCompare)
				const emojiMessageIds = new Set<string>()
				const changed = transformRows(rows, {
					emojis: s.emojis,
					stickers: s.stickers,
					template: liveTemplate ?? s.emojiTemplate,
					stickerTemplate: liveStickerTemplate ?? s.stickerTemplate,
					sizes,
					lookupSticker,
					emojiMessageIds,
				})
				captureFakeJumbo(rows, emojiMessageIds, jumboCompare)
				if (changed) collectAfter(rows, rowSamples)
				if (changed && typeof raw === 'string')
					args[at] = JSON.stringify(parsed)
			} catch (e) {
				console.error('[Freemoji] row transform failed', e)
			}
			return args
		}),
	)
	status.rows.push('NativeChatModule.updateRows')
}
