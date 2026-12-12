import { ToastActionCreators } from '@valenced/discord/actions'
import { Stores } from '@valenced/discord/flux'
import { before, instead } from '@valenced/patcher'
import { appendLinks, formatLink, rewriteEmojis, stickerUrl } from './convert'
import { onContainers } from './find'
import { findEmojiTemplate, mayNeedTransform, transformRows } from './render'
import { getStorage, settings } from './storage'
import type { EmojiRef, StickerRef } from './convert'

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

/** Emoji lock checks known from Discord's shared code, with their unlocked return value. */
const emojiLockChecks: [name: string, unlocked: unknown][] = [
	['isEmojiPremiumLocked', false],
	['getEmojiUnavailableReason', null],
	['isEmojiDisabled', false],
	['isEmojiFilteredOrLocked', false],
]

export function applyPatches(cleanup: (...fns: Cleanup[]) => void) {
	const enabled = (key: 'emojis' | 'stickers') => settings()[key]

	const allow = (key: 'emojis' | 'stickers') =>
		function (this: unknown, args: any[], original: Fn) {
			return enabled(key) || original.apply(this, args)
		}

	// Premium checks: let the picker and autocomplete offer every emoji and sticker
	cleanup(
		onContainers(
			['canUseEmojisEverywhere', 'canUseAnimatedEmojis'],
			(mod, where) => {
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

				status.premiumChecks.push(where)
			},
		),
	)

	// Emoji lock checks: the picker may ask these directly instead of the premium checks
	for (const [name, unlocked] of emojiLockChecks)
		cleanup(
			onContainers([name], (mod, where) => {
				cleanup(
					instead(mod, name, function (args, original) {
						return enabled('emojis') ? unlocked : original.apply(this, args)
					}),
				)
				status.emojiLocks.push(`${name} ${where}`)
			}),
		)

	// Sticker checks: make locked stickers tappable in the picker
	cleanup(
		onContainers(['getStickerSendability'], (mod, where) => {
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

			status.stickerChecks.push(where)
		}),
	)

	// Message sending: rewrite content before it leaves the client
	cleanup(
		onContainers(['sendMessage', 'receiveMessage'], (Messages, where) => {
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
				status.sendStickers.push(where)
			}

			status.messages.push(where)
		}),
	)

	// Messages sent with attachments go through the uploader instead
	cleanup(
		onContainers(['uploadLocalFiles'], (Uploads, where) => {
			cleanup(
				before(Uploads, 'uploadLocalFiles', args => {
					const opts = args[0]
					processMessage(opts?.channelId, opts?.parsedMessage)
					return args
				}),
			)
			status.uploads.push(where)
		}),
	)

	patchChatRows(cleanup)

	cleanup(() => {
		for (const list of Object.values(status)) list.length = 0
		realCanUseEmojisEverywhere = realCanUseAnimatedEmojis = undefined
		realGetStickerSendability = realIsSendableSticker = undefined
	})
}

/// CHAT RENDERING

function getChatModule(): Record<string, Fn> | undefined {
	for (const name of ['NativeChatModule', 'DCDChatManager']) {
		try {
			const mod = (globalThis.__turboModuleProxy?.(name) ??
				globalThis.nativeModuleProxy?.[name]) as Record<string, Fn> | undefined
			if (typeof mod?.updateRows === 'function') return mod
		} catch {}
	}
}

function patchChatRows(cleanup: (...fns: Cleanup[]) => void) {
	const Chat = getChatModule()
	if (!Chat) return

	// Fresh template from this session, so it follows Discord's current row format
	let liveTemplate: unknown

	cleanup(
		// updateRows(listId, rowsJson)
		before(Chat, 'updateRows', args => {
			const s = settings()
			const json = args[1]
			if (!s.render || typeof json !== 'string' || !mayNeedTransform(json))
				return args

			try {
				const rows = JSON.parse(json)
				if (!Array.isArray(rows)) return args

				if (!liveTemplate) {
					liveTemplate = findEmojiTemplate(rows)
					if (liveTemplate) getStorage().set({ emojiTemplate: liveTemplate })
				}
				const template = liveTemplate ?? s.emojiTemplate

				if (
					transformRows(rows, {
						emojis: s.emojis,
						stickers: s.stickers,
						template,
					})
				)
					args[1] = JSON.stringify(rows)
			} catch (e) {
				console.error('[Freemoji] row transform failed', e)
			}
			return args
		}),
	)
	status.rows.push('NativeChatModule.updateRows')
}
