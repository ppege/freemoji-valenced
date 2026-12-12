import { describe, expect, test } from 'bun:test'
import { appendLinks, emojiUrl, rewriteEmojis, stickerUrl } from '../js/convert'

const all = (t: { id: string; name: string; animated: boolean }) => t
const none = () => null

describe('rewriteEmojis', () => {
	test('replaces a lone emoji with a masked link', () => {
		const r = rewriteEmojis('<:cat:123>', all, 48, 'masked')
		expect(r.content).toBe(
			'[cat](https://cdn.discordapp.com/emojis/123.webp?size=48&quality=lossless)',
		)
		expect(r.replaced).toBe(1)
	})

	test('uses gif for animated emojis and plain URLs', () => {
		const r = rewriteEmojis('hi <a:party:9>', all, 64, 'plain')
		expect(r.content).toBe(
			'hi https://cdn.discordapp.com/emojis/9.gif?size=64&quality=lossless',
		)
	})

	test('pads links that touch text', () => {
		const r = rewriteEmojis('a<:x:1>b', all, 48, 'plain')
		expect(r.content).toBe(
			'a https://cdn.discordapp.com/emojis/1.webp?size=48&quality=lossless b',
		)
	})

	test('leaves usable emojis and plain text alone', () => {
		const r = rewriteEmojis('hello <:ok:5> :smile:', none, 48, 'masked')
		expect(r).toEqual({ content: 'hello <:ok:5> :smile:', replaced: 0 })
	})

	test('handles several emojis, only some unusable', () => {
		const r = rewriteEmojis(
			'<:a:1> <:b:2>',
			t => (t.id === '2' ? t : null),
			48,
			'plain',
		)
		expect(r.content).toBe(
			'<:a:1> https://cdn.discordapp.com/emojis/2.webp?size=48&quality=lossless',
		)
		expect(r.replaced).toBe(1)
	})
})

describe('stickerUrl', () => {
	test('png, apng, gif and lottie', () => {
		expect(stickerUrl({ id: '1', name: 'a', format_type: 1 }, 320)).toBe(
			'https://media.discordapp.net/stickers/1.png?size=320&quality=lossless&name=a',
		)
		expect(stickerUrl({ id: '1', name: 'a', format_type: 1 }, 512)).toContain(
			'size=320&',
		)
		expect(stickerUrl({ id: '2', name: 'a', format_type: 2 }, 160)).toContain(
			'2.png',
		)
		expect(stickerUrl({ id: '3', name: 'a', format_type: 4 }, 160)).toContain(
			'3.gif',
		)
		expect(stickerUrl({ id: '4', name: 'a', format_type: 3 }, 160)).toBeNull()
	})
})

test('appendLinks', () => {
	expect(appendLinks('', ['x'])).toBe('x')
	expect(appendLinks('hi  ', ['x', 'y'])).toBe('hi x y')
	expect(appendLinks('hi', [])).toBe('hi')
})

test('masked label strips link-breaking characters', () => {
	const r = rewriteEmojis(
		'<:x:1>',
		() => ({ id: '1', name: 'a]b', animated: false }),
		48,
		'masked',
	)
	expect(r.content.startsWith('[ab](')).toBe(true)
	expect(emojiUrl({ id: '1', name: 'x', animated: false }, 32)).toContain(
		'size=32',
	)
})
