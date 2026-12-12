/**
 * Turns Freemoji links back into emojis and sticker-sized images when Discord renders chat rows.
 * Like FakeNitro, this only changes what plugin users see. Others still see links.
 *
 * Pure functions over the row JSON that Discord sends to `NativeChatModule.updateRows`.
 */

type Node = any

/** Matches Discord CDN emoji URLs. Groups: id, extension. */
const EMOJI_URL =
	/^https:\/\/(?:cdn|media)\.discordapp\.(?:com|net)\/emojis\/(\d+)\.(webp|png|gif)/
/** Matches Discord sticker URLs. Group: id. */
const STICKER_URL =
	/^https:\/\/(?:cdn|media)\.discordapp\.(?:com|net)\/stickers\/(\d+)\.(?:png|gif|webp)/

/** On-screen size of a real sticker, in dp. */
export const STICKER_DISPLAY = 160
/** Pixel size requested for sharp stickers on high-density screens. */
export const STICKER_SOURCE = 320

export interface RenderOptions {
	emojis: boolean
	stickers: boolean
	/** A real `customEmoji` node from Discord, cloned for fake emojis. */
	template?: Node
}

const isWhitespaceText = (n: Node) =>
	n?.type === 'text' && typeof n.content === 'string' && !n.content.trim()

/** Finds the first real `customEmoji` node in some rows, to use as a template. */
export function findEmojiTemplate(rows: Node[]): Node | undefined {
	let found: Node
	const walk = (nodes: unknown) => {
		if (!Array.isArray(nodes) || found) return
		for (const n of nodes) {
			if (found) return
			if (
				n?.type === 'customEmoji' &&
				typeof n.src === 'string' &&
				EMOJI_URL.test(n.src)
			) {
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
	node.id = id
	node.alt = `:${name}:`
	if (typeof node.src === 'string')
		node.src = swapEmojiUrl(node.src, id, animated ? 'gif' : 'webp')
	if (typeof node.frozenSrc === 'string')
		node.frozenSrc = swapEmojiUrl(node.frozenSrc, id, 'webp')
	if ('animated' in node) node.animated = animated
	return node
}

const linkText = (n: Node): string =>
	Array.isArray(n?.content)
		? n.content
				.map((c: Node) => (typeof c?.content === 'string' ? c.content : ''))
				.join('')
		: ''

/** Replaces emoji link nodes with emoji nodes. Returns the URLs it replaced. */
function transformEmojiLinks(
	nodes: Node[],
	template: Node,
	replaced: Set<string>,
): Node[] {
	return nodes.map(n => {
		if (n?.type === 'link' && typeof n.target === 'string') {
			const m = n.target.match(EMOJI_URL)
			if (m) {
				replaced.add(n.target)
				const params = n.target.split('?')[1] ?? ''
				const text = linkText(n)
				const name =
					new URLSearchParams(params).get('name') ??
					(text && !text.startsWith('http')
						? text.replace(/^:|:$/g, '')
						: 'emoji')
				return emojiNode(template, m[1], m[2] === 'gif', name)
			}
		}
		if (Array.isArray(n?.content))
			n.content = transformEmojiLinks(n.content, template, replaced)
		return n
	})
}

/** Marks emojis jumbo when a message is only emojis, matching Discord's own rule. */
function applyJumbo(nodes: Node[]) {
	const flat =
		nodes.length === 1 &&
		Array.isArray(nodes[0]?.content) &&
		nodes[0].type === 'paragraph'
			? nodes[0].content
			: nodes
	const emojis = flat.filter(
		(n: Node) => n?.type === 'customEmoji' || n?.type === 'emoji',
	)
	const onlyEmojis = flat.every(
		(n: Node) =>
			n?.type === 'customEmoji' || n?.type === 'emoji' || isWhitespaceText(n),
	)
	if (!onlyEmojis || !emojis.length || emojis.length > 30) return
	for (const e of emojis)
		if ('jumboable' in e || e.type === 'customEmoji') e.jumboable = true
}

/** Collects sticker link URLs if the message is only sticker links. */
function stickerOnlyLinks(nodes: Node[]): string[] | null {
	const links: string[] = []
	const ok = (list: Node[]): boolean =>
		list.every(n => {
			if (isWhitespaceText(n)) return true
			if (
				n?.type === 'link' &&
				typeof n.target === 'string' &&
				STICKER_URL.test(n.target)
			) {
				links.push(n.target)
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

		if (opts.stickers && content) {
			const links = stickerOnlyLinks(content)
			if (links && embeds) {
				const stickerEmbeds = embeds.filter(
					e => typeof e?.url === 'string' && links.includes(e.url),
				)
				// Only hide the link text when its image embed is there to show instead
				if (stickerEmbeds.length === links.length) {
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
						e => !(typeof e?.url === 'string' && replaced.has(e.url)),
					)
				changed = true
			}
		}
	}

	return changed
}

/** Cheap check before parsing row JSON. */
export const mayNeedTransform = (json: string) =>
	json.includes('discordapp.com/emojis/') ||
	json.includes('discordapp.net/emojis/') ||
	json.includes('/stickers/') ||
	json.includes('"customEmoji"')
