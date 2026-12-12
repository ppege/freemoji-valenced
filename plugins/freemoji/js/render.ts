/**
 * Turns Freemoji links back into real emojis and stickers when Discord renders chat rows.
 * Like FakeNitro, this only changes what plugin users see. Others still see links.
 *
 * Pure functions over the rows Discord sends to `NativeChatModule.updateRows`.
 * Shapes follow real rows from Discord 352 for Android:
 *
 * - Emoji: `{ type: 'customEmoji', id, alt, src, frozenSrc, jumboable }`, where `src` is
 *   `.../emojis/ID.webp?size=N` plus `&animated=true` for animated ones.
 * - Sticker: entries in `message.stickers`, such as
 *   `{ id, name, format_type, asset, url, width: 160, height: 160, renderMode, ... }`.
 */

type Node = any

/** Matches Discord CDN emoji URLs. Groups: id, extension. */
const EMOJI_URL =
	/^https:\/\/(?:cdn|media)\.discordapp\.(?:com|net)\/emojis\/(\d+)\.(webp|png|gif|avif)/
/** Matches Discord sticker URLs. Groups: id, extension. */
const STICKER_URL =
	/^https:\/\/(?:cdn|media)\.discordapp\.(?:com|net)\/stickers\/(\d+)\.(png|gif|webp|avif)/

/** On-screen size of a real sticker, in dp. */
export const STICKER_DISPLAY = 160
/** Pixel size Discord itself loads stickers at. */
export const STICKER_SOURCE = 320

/** Emoji image sizes Discord uses, learned from real rows. */
export interface EmojiSizes {
	inline: number
	jumbo: number
}

export const defaultEmojiSizes: EmojiSizes = { inline: 64, jumbo: 160 }

export interface StickerInfo {
	name?: string
	format_type?: number
}

export interface RenderOptions {
	emojis: boolean
	stickers: boolean
	/** A real custom emoji node from Discord, cloned for fake emojis. */
	template?: Node
	/** A real sticker entry from Discord, cloned for fake stickers. */
	stickerTemplate?: Node
	sizes?: EmojiSizes
	/** Looks up a sticker's name and format, such as from StickersStore. */
	lookupSticker?: (id: string) => StickerInfo | undefined
	/** Gets the IDs of messages whose emojis were changed. */
	emojiMessageIds?: Set<string>
}

const emojiId = (url: unknown) =>
	typeof url === 'string' ? url.match(EMOJI_URL)?.[1] : undefined

const isWhitespaceText = (n: Node) =>
	n?.type === 'text' && typeof n.content === 'string' && !n.content.trim()

/** Link target of a content node, under whichever key this Discord version uses. */
function linkTarget(n: Node): string | undefined {
	if (n?.type !== 'link') return undefined
	if (typeof n.target === 'string') return n.target
	if (typeof n.url === 'string') return n.url
	return undefined
}

/** True for a custom emoji node: an emoji-ish type holding an emoji CDN URL. */
const isCustomEmojiNode = (n: Node) =>
	typeof n?.type === 'string' &&
	/emoji/i.test(n.type) &&
	Object.values(n).some(v => typeof v === 'string' && EMOJI_URL.test(v))

const sizeOf = (url: unknown) => {
	if (typeof url !== 'string') return undefined
	const size = Number(new URLSearchParams(url.split('?')[1] ?? '').get('size'))
	return size > 0 ? size : undefined
}

function walkNodes(nodes: unknown, visit: (n: Node) => void) {
	if (!Array.isArray(nodes)) return
	for (const n of nodes) {
		visit(n)
		walkNodes(n?.content, visit)
		walkNodes(n?.items, visit)
	}
}

/** Finds the first real custom emoji node in some rows, to use as a template. */
export function findEmojiTemplate(rows: Node[]): Node | undefined {
	let found: Node
	for (const row of rows)
		walkNodes(row?.message?.content, n => {
			if (!found && isCustomEmojiNode(n)) found = n
		})
	return found ? JSON.parse(JSON.stringify(found)) : undefined
}

/** Learns the inline and jumbo emoji image sizes from real emoji nodes. */
export function learnEmojiSizes(rows: Node[], sizes: EmojiSizes): boolean {
	let changed = false
	for (const row of rows)
		walkNodes(row?.message?.content, n => {
			if (!isCustomEmojiNode(n)) return
			const size = sizeOf(n.src)
			if (!size) return
			const key = n.jumboable ? 'jumbo' : 'inline'
			if (sizes[key] !== size) {
				sizes[key] = size
				changed = true
			}
		})
	return changed
}

/** Finds a real sticker entry in some rows, to use as a template. */
export function findStickerTemplate(rows: Node[]): Node | undefined {
	for (const row of rows) {
		const stickers = row?.message?.stickers
		if (!Array.isArray(stickers)) continue
		const real = stickers.find(
			s => typeof s?.url === 'string' && STICKER_URL.test(s.url),
		)
		if (real) return JSON.parse(JSON.stringify(real))
	}
	return undefined
}

/** Builds an emoji image URL the way Discord does: always webp, animation as a flag. */
function emojiUrl(id: string, size: number, animated: boolean) {
	return `https://cdn.discordapp.com/emojis/${id}.webp?size=${size}${animated ? '&animated=true' : ''}`
}

function emojiNode(
	template: Node,
	id: string,
	animated: boolean,
	name: string,
	size: number,
): Node {
	const node = JSON.parse(JSON.stringify(template))
	if ('id' in node) node.id = id
	if ('emojiId' in node) node.emojiId = id
	if ('alt' in node) node.alt = name
	if ('name' in node) node.name = name
	if ('animated' in node) node.animated = animated
	if ('jumboable' in node) node.jumboable = false
	for (const [key, value] of Object.entries(node)) {
		if (typeof value !== 'string' || !EMOJI_URL.test(value)) continue
		// Frozen sources are the still frame of animated emojis
		const still = /frozen|static/i.test(key)
		node[key] = emojiUrl(id, size, animated && !still)
	}
	return node
}

const linkText = (n: Node): string =>
	Array.isArray(n?.content)
		? n.content
				.map((c: Node) => (typeof c?.content === 'string' ? c.content : ''))
				.join('')
		: ''

/** Reads an emoji or sticker name from a link's `name` param or its masked text. */
function nameFromLink(n: Node, target: string): string | undefined {
	const fromParam = new URLSearchParams(target.split('?')[1] ?? '').get('name')
	if (fromParam) return fromParam
	const text = linkText(n).trim()
	return text && !text.startsWith('http')
		? text.replace(/^:|:$/g, '')
		: undefined
}

/** Replaces emoji link nodes with emoji nodes. Records the replaced emoji IDs. */
function transformEmojiLinks(
	nodes: Node[],
	template: Node,
	sizes: EmojiSizes,
	replaced: Set<string>,
): Node[] {
	return nodes.map(n => {
		const target = linkTarget(n)
		const m = target?.match(EMOJI_URL)
		if (target && m) {
			replaced.add(m[1]!)
			const animated =
				m[2] === 'gif' ||
				new URLSearchParams(target.split('?')[1] ?? '').get('animated') ===
					'true'
			const name = nameFromLink(n, target) ?? 'emoji'
			return emojiNode(template, m[1]!, animated, name, sizes.inline)
		}
		if (Array.isArray(n?.content))
			n.content = transformEmojiLinks(n.content, template, sizes, replaced)
		return n
	})
}

const isEmojiLike = (n: Node) => n?.type === 'emoji' || isCustomEmojiNode(n)

/** Makes emojis jumbo when a message is only emojis, matching Discord's own rule. */
function applyJumbo(nodes: Node[], fakeIds: Set<string>, sizes: EmojiSizes) {
	const flat =
		nodes.length === 1 &&
		nodes[0]?.type === 'paragraph' &&
		Array.isArray(nodes[0].content)
			? nodes[0].content
			: nodes
	const emojis = flat.filter(isEmojiLike)
	const onlyEmojis = flat.every(
		(n: Node) => isEmojiLike(n) || isWhitespaceText(n),
	)
	if (!onlyEmojis || !emojis.length || emojis.length > 30) return

	for (const e of emojis) {
		e.jumboable = true
		// Jumbo emojis load a bigger image. Only Freemoji's own nodes are resized.
		if (!isCustomEmojiNode(e) || !fakeIds.has(String(e.id ?? e.emojiId)))
			continue
		for (const [key, value] of Object.entries(e)) {
			if (typeof value !== 'string' || !EMOJI_URL.test(value)) continue
			const [base, query = ''] = value.split('?')
			const params = new URLSearchParams(query)
			params.set('size', String(sizes.jumbo))
			e[key] = `${base}?${params.toString()}`
		}
	}
}

/** Collects sticker links if the content is only sticker links, or empty. */
function stickerOnlyContent(nodes: Node[]): Node[] | null {
	const links: Node[] = []
	const ok = (list: Node[]): boolean =>
		list.every(n => {
			if (isWhitespaceText(n)) return true
			const target = linkTarget(n)
			if (target && STICKER_URL.test(target)) {
				links.push(n)
				return true
			}
			if (n?.type === 'paragraph' && Array.isArray(n.content))
				return ok(n.content)
			return false
		})
	return ok(nodes) ? links : null
}

const FORMAT_BY_EXT: Record<string, number> = { png: 1, gif: 4 }

function stickerEntry(
	template: Node | undefined,
	id: string,
	ext: string,
	name: string,
	info: StickerInfo | undefined,
): Node {
	const format = info?.format_type ?? FORMAT_BY_EXT[ext] ?? 1
	const url = `https://media.discordapp.net/stickers/${id}.${format === 4 ? 'gif' : 'png'}?size=${STICKER_SOURCE}`
	const base = template
		? JSON.parse(JSON.stringify(template))
		: {
				renderMode: 0,
				accessibilityHint: 'Double-tap for more details',
			}
	return {
		...base,
		id,
		name,
		format_type: format,
		asset: id,
		url,
		width: STICKER_DISPLAY,
		height: STICKER_DISPLAY,
		accessibilityLabel: `Sticker, ${name}`,
	}
}

/**
 * Turns sticker-only Freemoji messages into real stickers.
 * Matches on the embeds, since Discord drops the link text of media-only messages.
 */
function transformStickers(message: Node, opts: RenderOptions): boolean {
	const embeds: Node[] | undefined = Array.isArray(message.embeds)
		? message.embeds
		: undefined
	if (!embeds?.length) return false

	const content: Node[] = Array.isArray(message.content) ? message.content : []
	const links = stickerOnlyContent(content)
	if (!links) return false

	const stickerEmbeds = embeds.filter(
		e => typeof e?.url === 'string' && STICKER_URL.test(e.url),
	)
	if (!stickerEmbeds.length) return false

	const linkById = new Map<string, Node>()
	for (const l of links) {
		const id = linkTarget(l)?.match(STICKER_URL)?.[1]
		if (id) linkById.set(id, l)
	}

	const seen = new Set<string>()
	const added: Node[] = []
	for (const e of stickerEmbeds) {
		const [, id, ext] = (e.url as string).match(STICKER_URL)!
		if (!id || seen.has(id)) continue
		seen.add(id)
		const info = opts.lookupSticker?.(id)
		const link = linkById.get(id)
		const name =
			info?.name ??
			(link ? nameFromLink(link, linkTarget(link)!) : undefined) ??
			new URLSearchParams(e.url.split('?')[1] ?? '').get('name') ??
			'Sticker'
		added.push(stickerEntry(opts.stickerTemplate, id, ext!, name, info))
	}

	message.stickers = [
		...(Array.isArray(message.stickers) ? message.stickers : []),
		...added,
	]
	message.embeds = embeds.filter(
		e => !seen.has((e?.url ?? '').match(STICKER_URL)?.[1]),
	)
	message.content = []
	return true
}

/** Mutates chat rows in place. Returns true if anything changed. */
export function transformRows(rows: Node[], opts: RenderOptions): boolean {
	let changed = false
	const sizes = opts.sizes ?? defaultEmojiSizes

	for (const row of rows) {
		const message = row?.message
		if (!message || typeof message !== 'object') continue

		let touched = false
		if (opts.stickers && transformStickers(message, opts)) touched = true

		if (
			opts.emojis &&
			opts.template &&
			Array.isArray(message.content) &&
			message.content.length
		) {
			const replaced = new Set<string>()
			message.content = transformEmojiLinks(
				message.content,
				opts.template,
				sizes,
				replaced,
			)
			if (replaced.size) {
				opts.emojiMessageIds?.add(String(message.id))
				applyJumbo(message.content, replaced, sizes)
				if (Array.isArray(message.embeds))
					message.embeds = message.embeds.filter(
						(e: Node) => !replaced.has(emojiId(e?.url) ?? ''),
					)
				touched = true
			}
		}

		if (touched) {
			fixMediaLayout(message)
			changed = true
		}
	}

	return changed
}

const hasItems = (v: unknown) => Array.isArray(v) && v.length > 0

/**
 * Discord turns on grid layout for messages with image embeds, and grid layout
 * draws emojis small. Turns it off once Freemoji removed the last embed.
 */
function fixMediaLayout(message: Node) {
	if (message.useAttachmentGridLayout !== true) return
	if (hasItems(message.embeds) || hasItems(message.attachments)) return
	message.useAttachmentGridLayout = false
}

/** Cheap check before parsing row JSON. */
export const mayNeedTransform = (json: string) =>
	json.includes('/emojis/') || json.includes('/stickers/')

/** Lock-like flag names inside results of picker lock checks. */
const LOCK_KEY =
	/lock|disabled|unavailable|requiresPremium|premiumRequired|nitroOnly/i

const isPlainObject = (v: object) => {
	const proto = Object.getPrototypeOf(v)
	return proto === Object.prototype || proto === null
}

/**
 * Rewrites a lock check result to its unlocked form, keeping its type.
 *
 * Sets, Maps and arrays of reasons come back empty but of the same kind.
 * Lock flags inside objects become false. Copies keep the original prototype,
 * so methods like `has` still work. Anything else is returned untouched.
 */
export function unlockResult(value: unknown, depth = 0): unknown {
	if (depth > 4 || value === null || typeof value !== 'object') return value

	if (value instanceof Set) return new Set()
	if (value instanceof Map) return new Map()
	if (Array.isArray(value)) {
		if (value.every(v => v === null || typeof v !== 'object')) return []
		return value.map(v => unlockResult(v, depth + 1))
	}

	const entries = Object.entries(value)
	const touches = entries.some(
		([k, v]) =>
			(typeof v === 'boolean' && v && LOCK_KEY.test(k)) ||
			(v !== null && typeof v === 'object' && isPlainObject(v)),
	)
	if (!touches) return value

	const out = Object.assign(Object.create(Object.getPrototypeOf(value)), value)
	for (const [key, v] of entries) {
		if (typeof v === 'boolean' && LOCK_KEY.test(key)) out[key] = false
		else if (v !== null && typeof v === 'object')
			out[key] = unlockResult(v, depth + 1)
	}
	return out
}

/// DIAGNOSTIC SAMPLES

export interface RowSamples {
	/** A real emoji-only message, as Discord renders it big. */
	realJumbo?: string
	/** A Freemoji emoji message before and after the transform. */
	fakeEmoji?: string
	fakeEmojiId?: string
	fakeEmojiAfter?: string
	/** A real sticker message, to learn how Discord passes stickers. */
	realSticker?: string
	/** A Freemoji sticker message before and after the transform. */
	fakeSticker?: string
	fakeStickerId?: string
	fakeStickerAfter?: string
}

const cut = (v: unknown, max = 2500) => {
	const text = JSON.stringify(v)
	return text.length > max ? `${text.slice(0, max)}...` : text
}

/** The named fields of a message, plus any sticker fields. Skips the rest to keep samples short. */
const pick = (message: Node, keys: string[]) => {
	const out: Record<string, unknown> = {}
	for (const k of keys) if (k in message) out[k] = message[k]
	for (const k of Object.keys(message))
		if (/sticker/i.test(k)) out[k] = message[k]
	return out
}

const hasNode = (nodes: unknown, test: (n: Node) => boolean): boolean => {
	let hit = false
	walkNodes(nodes, n => {
		if (!hit && test(n)) hit = true
	})
	return hit
}

const hasStickerEmbed = (m: Node) =>
	Array.isArray(m.embeds) &&
	m.embeds.some(
		(e: Node) => typeof e?.url === 'string' && STICKER_URL.test(e.url),
	)

/** Records rows useful for fixing the renderer. Call before transforming. */
export function collectSamples(rows: Node[], into: RowSamples) {
	for (const row of rows) {
		const m = row?.message
		if (!m || typeof m !== 'object') continue

		if (
			!into.realJumbo &&
			hasNode(m.content, n => isCustomEmojiNode(n) && n.jumboable === true)
		)
			into.realJumbo = cut(pick(m, ['content']))

		if (
			!into.fakeEmoji &&
			hasNode(m.content, n => EMOJI_URL.test(linkTarget(n) ?? ''))
		) {
			into.fakeEmoji = cut(pick(m, ['id', 'content', 'embeds']))
			into.fakeEmojiId = m.id
		}

		if (!into.realSticker && Array.isArray(m.stickers) && m.stickers.length)
			into.realSticker = cut(pick(m, ['content']))

		if (!into.fakeSticker && hasStickerEmbed(m)) {
			into.fakeSticker = cut(pick(m, ['id', 'content', 'embeds']))
			into.fakeStickerId = m.id
		}
	}
}

/** Records the same Freemoji messages after the transform. */
export function collectAfter(rows: Node[], into: RowSamples) {
	for (const row of rows) {
		const m = row?.message
		if (!m) continue
		if (!into.fakeEmojiAfter && into.fakeEmojiId && m.id === into.fakeEmojiId)
			into.fakeEmojiAfter = cut(pick(m, ['id', 'content', 'embeds']))
		if (
			!into.fakeStickerAfter &&
			into.fakeStickerId &&
			m.id === into.fakeStickerId
		)
			into.fakeStickerAfter = cut(pick(m, ['id', 'content', 'embeds']))
	}
}

/// JUMBO COMPARISON

/** Fields that differ between any two messages, skipped when comparing. */
const PER_MESSAGE =
	/^(id|channelId|guildId|timestamp.*|username.*|avatar.*|authorId|reactions|tag.*|opTag.*|role.*|colorString|clan.*|displayNameStyles|accessibilityActions|swipeTo.*|isFirst|edited.*|mentioned|isCurrentUserMessageAuthor|embeds|codedLinks|attachments|stickers|content)$/

/** A message whose content is only custom emojis and whitespace. */
const isSingleEmojiMessage = (m: Node) =>
	Array.isArray(m?.content) &&
	m.content.some(isCustomEmojiNode) &&
	m.content.every((n: Node) => isCustomEmojiNode(n) || isWhitespaceText(n))

/** Lists differing fields between two rows, for rows and messages and the emoji node. */
export function diffRows(real: Node, fake: Node): string[] {
	const out: string[] = []
	const compare = (a: Node, b: Node, path: string, skip?: RegExp) => {
		const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])
		for (const k of keys) {
			if (skip?.test(k)) continue
			const va = JSON.stringify(a?.[k])
			const vb = JSON.stringify(b?.[k])
			if (va !== vb)
				out.push(
					`${path}${k}: real=${va?.slice(0, 200)} fake=${vb?.slice(0, 200)}`,
				)
		}
	}
	compare(real, fake, 'row.', /^(message|index|key|id)$/)
	compare(real?.message, fake?.message, 'message.', PER_MESSAGE)
	compare(
		real?.message?.content?.[0],
		fake?.message?.content?.[0],
		'emoji.',
		/^(id|alt|src|frozenSrc)$/,
	)
	return out
}

export interface JumboCompare {
	real?: Node
	fake?: Node
}

/** Keeps the latest real single-emoji row. Call before transforming. */
export function captureRealJumbo(rows: Node[], into: JumboCompare) {
	for (const row of rows)
		if (
			isSingleEmojiMessage(row?.message) &&
			row.message.content[0].jumboable === true
		)
			into.real = JSON.parse(JSON.stringify(row))
}

/** Keeps the latest single-emoji row Freemoji made. Call after transforming. */
export function captureFakeJumbo(
	rows: Node[],
	fakeIds: Set<string>,
	into: JumboCompare,
) {
	for (const row of rows)
		if (
			isSingleEmojiMessage(row?.message) &&
			fakeIds.has(String(row.message.id))
		)
			into.fake = JSON.parse(JSON.stringify(row))
}
