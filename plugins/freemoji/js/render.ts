/**
 * Turns Freemoji links back into emojis and sticker-sized images when Discord renders chat rows.
 * Like FakeNitro, this only changes what plugin users see. Others still see links.
 *
 * Pure functions over the rows Discord sends to `NativeChatModule.updateRows`.
 * Field names vary between Discord versions, so matching goes by URLs and IDs.
 */

type Node = any

/** Matches Discord CDN emoji URLs. Groups: id, extension. */
const EMOJI_URL =
	/^https:\/\/(?:cdn|media)\.discordapp\.(?:com|net)\/emojis\/(\d+)\.(webp|png|gif|avif)/
/** Matches Discord sticker URLs. Group: id. */
const STICKER_URL =
	/^https:\/\/(?:cdn|media)\.discordapp\.(?:com|net)\/stickers\/(\d+)\.(?:png|gif|webp|avif)/

/** On-screen size of a real sticker, in dp. */
export const STICKER_DISPLAY = 160
/** Pixel size requested for sharp stickers on high-density screens. */
export const STICKER_SOURCE = 320

export interface RenderOptions {
	emojis: boolean
	stickers: boolean
	/** A real custom emoji node from Discord, cloned for fake emojis. */
	template?: Node
}

const emojiId = (url: unknown) =>
	typeof url === 'string' ? url.match(EMOJI_URL)?.[1] : undefined
const stickerId = (url: unknown) =>
	typeof url === 'string' ? url.match(STICKER_URL)?.[1] : undefined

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

/** Finds the first real custom emoji node in some rows, to use as a template. */
export function findEmojiTemplate(rows: Node[]): Node | undefined {
	let found: Node
	const walk = (nodes: unknown) => {
		if (!Array.isArray(nodes) || found) return
		for (const n of nodes) {
			if (found) return
			if (isCustomEmojiNode(n)) {
				found = n
				return
			}
			walk(n?.content)
			walk(n?.items)
		}
	}
	for (const row of rows) walk(row?.message?.content)
	return found ? JSON.parse(JSON.stringify(found)) : undefined
}

/** Swaps the emoji ID and extension in a template URL, keeping its query string. */
const swapEmojiUrl = (url: string, id: string, ext: string) =>
	url.replace(/\/emojis\/\d+\.\w+/, `/emojis/${id}.${ext}`)

function emojiNode(
	template: Node,
	id: string,
	animated: boolean,
	name: string,
): Node {
	const node = JSON.parse(JSON.stringify(template))
	if ('id' in node) node.id = id
	if ('emojiId' in node) node.emojiId = id
	if ('alt' in node) node.alt = `:${name}:`
	if ('name' in node) node.name = name
	if ('animated' in node) node.animated = animated
	for (const [key, value] of Object.entries(node)) {
		if (typeof value !== 'string' || !EMOJI_URL.test(value)) continue
		// Frozen sources are the still frame of animated emojis
		const ext = animated && !/frozen|static/i.test(key) ? 'gif' : 'webp'
		node[key] = swapEmojiUrl(value, id, ext)
	}
	return node
}

const linkText = (n: Node): string =>
	Array.isArray(n?.content)
		? n.content
				.map((c: Node) => (typeof c?.content === 'string' ? c.content : ''))
				.join('')
		: ''

/** Replaces emoji link nodes with emoji nodes. Records the replaced emoji IDs. */
function transformEmojiLinks(
	nodes: Node[],
	template: Node,
	replaced: Set<string>,
): Node[] {
	return nodes.map(n => {
		const target = linkTarget(n)
		const m = target?.match(EMOJI_URL)
		if (target && m) {
			replaced.add(m[1]!)
			const text = linkText(n)
			const name =
				new URLSearchParams(target.split('?')[1] ?? '').get('name') ??
				(text && !text.startsWith('http')
					? text.replace(/^:|:$/g, '')
					: 'emoji')
			return emojiNode(template, m[1]!, m[2] === 'gif', name)
		}
		if (Array.isArray(n?.content))
			n.content = transformEmojiLinks(n.content, template, replaced)
		return n
	})
}

const isEmojiLike = (n: Node) => n?.type === 'emoji' || isCustomEmojiNode(n)

/** Marks emojis jumbo when a message is only emojis, matching Discord's own rule. */
function applyJumbo(nodes: Node[]) {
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
	for (const e of emojis) e.jumboable = true
}

/** Collects sticker link URLs if the message is only sticker links. */
function stickerOnlyLinks(nodes: Node[]): string[] | null {
	const links: string[] = []
	const ok = (list: Node[]): boolean =>
		list.every(n => {
			if (isWhitespaceText(n)) return true
			const target = linkTarget(n)
			if (target && STICKER_URL.test(target)) {
				links.push(target)
				return true
			}
			if (n?.type === 'paragraph' && Array.isArray(n.content))
				return ok(n.content)
			return false
		})
	return ok(nodes) && links.length ? links : null
}

/** Rewrites sticker image URLs to a sharp size. Other URLs, such as signed proxy URLs, stay. */
function sharpenStickerUrl(url: string): string {
	if (!STICKER_URL.test(url)) return url
	const [base, query = ''] = url.split('?')
	const params = new URLSearchParams(query)
	params.set('size', String(STICKER_SOURCE))
	params.set('quality', 'lossless')
	return `${base}?${params.toString()}`
}

/** Pins every width/height pair in a sticker embed to sticker display size, and sharpens its URLs. */
function fitStickerEmbed(obj: Node, depth = 0): void {
	if (!obj || typeof obj !== 'object' || depth > 4) return

	if (
		typeof obj.width === 'number' &&
		typeof obj.height === 'number' &&
		obj.width > 0 &&
		obj.height > 0
	) {
		const scale = STICKER_DISPLAY / Math.max(obj.width, obj.height)
		obj.width = Math.round(obj.width * scale)
		obj.height = Math.round(obj.height * scale)
	}

	for (const key of Object.keys(obj)) {
		const v = obj[key]
		if (typeof v === 'string') obj[key] = sharpenStickerUrl(v)
		else if (v && typeof v === 'object') fitStickerEmbed(v, depth + 1)
	}
}

/** Mutates chat rows in place. Returns true if anything changed. */
export function transformRows(rows: Node[], opts: RenderOptions): boolean {
	let changed = false

	for (const row of rows) {
		const message = row?.message
		if (!message || typeof message !== 'object') continue
		const content: Node[] | undefined = Array.isArray(message.content)
			? message.content
			: undefined
		const embeds: Node[] | undefined = Array.isArray(message.embeds)
			? message.embeds
			: undefined

		if (opts.stickers && content && embeds) {
			const links = stickerOnlyLinks(content)
			if (links) {
				// Match by sticker ID, since Discord may reorder or re-encode the query string
				const ids = new Set(links.map(stickerId))
				const stickerEmbeds = embeds.filter(e => ids.has(stickerId(e?.url)))
				// Only hide the link text when its image embed is there to show instead
				if (stickerEmbeds.length >= ids.size) {
					for (const e of stickerEmbeds) fitStickerEmbed(e)
					message.content = []
					changed = true
				}
			}
		}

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
				replaced,
			)
			if (replaced.size) {
				applyJumbo(message.content)
				if (embeds)
					message.embeds = embeds.filter(
						e => !replaced.has(emojiId(e?.url) ?? ''),
					)
				changed = true
			}
		}
	}

	return changed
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
	fakeEmojiAfter?: string
	/** A real sticker message, to learn how Discord passes stickers. */
	realSticker?: string
	/** A Freemoji sticker link message. */
	fakeSticker?: string
}

const cut = (v: unknown, max = 2500) => {
	const text = JSON.stringify(v)
	return text.length > max ? `${text.slice(0, max)}...` : text
}

/** Message keys, plus the named fields. Skips the rest to keep samples short. */
const pick = (message: Node, keys: string[]) => {
	const out: Record<string, unknown> = { keys: Object.keys(message) }
	for (const k of keys) if (k in message) out[k] = message[k]
	for (const k of Object.keys(message))
		if (/sticker/i.test(k)) out[k] = message[k]
	return out
}

const hasNode = (nodes: unknown, test: (n: Node) => boolean): boolean =>
	Array.isArray(nodes) &&
	nodes.some(
		n => test(n) || hasNode(n?.content, test) || hasNode(n?.items, test),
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
		)
			into.fakeEmoji = cut(pick(m, ['content', 'embeds']))

		const stickerKey = Object.keys(m).find(k => {
			if (!/sticker/i.test(k)) return false
			const v = m[k]
			return Array.isArray(v) ? v.length > 0 : Boolean(v)
		})
		if (!into.realSticker && stickerKey)
			into.realSticker = cut(pick(m, ['content']))

		if (
			!into.fakeSticker &&
			hasNode(m.content, n => STICKER_URL.test(linkTarget(n) ?? ''))
		)
			into.fakeSticker = cut(pick(m, ['content', 'embeds']))
	}
}

/** Records a transformed fake emoji message, to compare with the real jumbo one. */
export function collectAfter(rows: Node[], into: RowSamples) {
	if (into.fakeEmojiAfter || !into.fakeEmoji) return
	for (const row of rows) {
		const m = row?.message
		if (
			m &&
			hasNode(m.content, isCustomEmojiNode) &&
			cut(m.content).includes('/emojis/')
		)
			if (rows.length) {
				into.fakeEmojiAfter = cut(pick(m, ['content', 'embeds']))
				return
			}
	}
}
