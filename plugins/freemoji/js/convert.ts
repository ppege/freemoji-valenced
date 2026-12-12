/**
 * Pure helpers that turn emoji tokens and stickers into image links.
 * Nothing here touches Discord modules, so it can be tested off-device.
 */

export type LinkStyle = 'masked' | 'plain'

export interface EmojiRef {
	id: string
	name: string
	animated: boolean
}

export interface StickerRef {
	id: string
	name: string
	/** 1 PNG, 2 APNG, 3 Lottie, 4 GIF */
	format_type: number
}

/** Matches `<:name:id>` and `<a:name:id>`. Capture groups: animated flag, name, id. */
export const EMOJI_TOKEN = /<(a?):(\w+):(\d+)>/g

export const StickerFormat = {
	PNG: 1,
	APNG: 2,
	LOTTIE: 3,
	GIF: 4,
} as const

export function emojiUrl(emoji: EmojiRef, size: number): string {
	const ext = emoji.animated ? 'gif' : 'webp'
	return `https://cdn.discordapp.com/emojis/${emoji.id}.${ext}?size=${size}&quality=lossless`
}

/** Largest size Discord stores stickers at. */
export const MAX_STICKER_SIZE = 320

/**
 * Returns `null` for Lottie stickers, which have no image form.
 * Asks for a lossless image, so the media proxy doesn't recompress it.
 */
export function stickerUrl(sticker: StickerRef, size: number): string | null {
	if (sticker.format_type === StickerFormat.LOTTIE) return null
	const ext = sticker.format_type === StickerFormat.GIF ? 'gif' : 'png'
	const px = Math.min(size, MAX_STICKER_SIZE)
	// The name lets the renderer label the sticker, since media-only messages lose their text
	const name = encodeURIComponent(sticker.name)
	return `https://media.discordapp.net/stickers/${sticker.id}.${ext}?size=${px}&quality=lossless&name=${name}`
}

/** Strips characters that would break masked link text. */
const safeLabel = (name: string) => name.replace(/[[\]()\\]/g, '') || 'image'

export function formatLink(
	url: string,
	name: string,
	style: LinkStyle,
): string {
	return style === 'masked' ? `[${safeLabel(name)}](${url})` : url
}

/**
 * Replaces emoji tokens that `resolve` returns a ref for.
 * Tokens that resolve to `null` stay as they are.
 *
 * Adds a space between a link and touching text, so Discord still parses the link.
 */
export function rewriteEmojis(
	content: string,
	resolve: (token: EmojiRef) => EmojiRef | null,
	size: number,
	style: LinkStyle,
): { content: string; replaced: number } {
	let replaced = 0

	const out = content.replace(
		EMOJI_TOKEN,
		(match, a: string, name: string, id: string, offset: number) => {
			const emoji = resolve({ id, name, animated: a === 'a' })
			if (!emoji) return match

			replaced++
			const link = formatLink(emojiUrl(emoji, size), emoji.name, style)
			const before = offset > 0 ? content[offset - 1]! : ' '
			const after = content[offset + match.length] ?? ' '
			return `${/\s/.test(before) ? '' : ' '}${link}${/\s/.test(after) ? '' : ' '}`
		},
	)

	return { content: out, replaced }
}

/** Appends links on the same line as the text, or on their own when there is no text. */
export function appendLinks(content: string, links: string[]): string {
	if (!links.length) return content
	const trimmed = content.trimEnd()
	return trimmed ? `${trimmed} ${links.join(' ')}` : links.join(' ')
}
