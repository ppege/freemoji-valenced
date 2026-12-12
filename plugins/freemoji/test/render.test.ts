import { expect, test } from 'bun:test'
import {
	findEmojiTemplate,
	mayNeedTransform,
	transformRows,
} from '../js/render'

const realEmoji = {
	type: 'customEmoji',
	id: '111',
	alt: ':real:',
	src: 'https://cdn.discordapp.com/emojis/111.webp?size=44&quality=lossless',
	frozenSrc:
		'https://cdn.discordapp.com/emojis/111.webp?size=44&quality=lossless',
	jumboable: false,
	extraNativeField: 7,
}
const template = findEmojiTemplate([
	{
		type: 1,
		message: { content: [{ type: 'text', content: 'hi ' }, realEmoji] },
	},
])

const emojiLink = (id: string, ext = 'webp', name = 'cat') => ({
	type: 'link',
	target: `https://cdn.discordapp.com/emojis/${id}.${ext}?size=48&quality=lossless`,
	content: [{ type: 'text', content: name }],
})

test('template is a deep copy of a real node', () => {
	expect(template).toEqual(realEmoji)
	expect(template).not.toBe(realEmoji)
})

test('emoji links become emoji nodes cloned from the template, embeds removed', () => {
	const link = emojiLink('222', 'gif', 'party')
	const rows = [
		{
			type: 1,
			message: {
				content: [{ type: 'text', content: 'yo ' }, link],
				embeds: [{ url: link.target }, { url: 'https://example.com' }],
			},
		},
	]
	expect(transformRows(rows, { emojis: true, stickers: true, template })).toBe(
		true,
	)
	const node = rows[0]!.message.content[1] as any
	expect(node).toEqual({
		...realEmoji,
		id: '222',
		alt: ':party:',
		src: 'https://cdn.discordapp.com/emojis/222.gif?size=44&quality=lossless',
		frozenSrc:
			'https://cdn.discordapp.com/emojis/222.webp?size=44&quality=lossless',
		jumboable: false,
	})
	expect(rows[0]!.message.embeds).toEqual([{ url: 'https://example.com' }])
})

test('emoji-only messages become jumbo, plain URL links get a generic name', () => {
	const plain = {
		type: 'link',
		target: 'https://cdn.discordapp.com/emojis/5.webp?size=48',
		content: [
			{
				type: 'text',
				content: 'https://cdn.discordapp.com/emojis/5.webp?size=48',
			},
		],
	}
	const rows = [
		{
			type: 1,
			message: {
				content: [plain, { type: 'text', content: ' ' }, emojiLink('6')],
			},
		},
	]
	transformRows(rows, { emojis: true, stickers: true, template })
	const [a, , b] = rows[0]!.message.content as any[]
	expect(a.alt).toBe(':emoji:')
	expect(a.jumboable).toBe(true)
	expect(b.jumboable).toBe(true)
})

test('without a template, emoji links are left alone', () => {
	const rows = [{ type: 1, message: { content: [emojiLink('9')] } }]
	expect(transformRows(rows, { emojis: true, stickers: true })).toBe(false)
	expect(rows[0]!.message.content[0]!.type).toBe('link')
})

test('sticker-only messages hide link text and show a sharp 160 embed', () => {
	const url =
		'https://media.discordapp.net/stickers/42.png?size=160&quality=lossless'
	const rows = [
		{
			type: 1,
			message: {
				content: [
					{
						type: 'link',
						target: url,
						content: [{ type: 'text', content: 'wave' }],
					},
				],
				embeds: [
					{
						url,
						thumbnail: { url, proxyURL: url, width: 160, height: 160 },
					},
				],
			},
		},
	]
	expect(transformRows(rows, { emojis: true, stickers: true, template })).toBe(
		true,
	)
	const m = rows[0]!.message as any
	expect(m.content).toEqual([])
	expect(m.embeds[0].thumbnail.width).toBe(160)
	expect(m.embeds[0].thumbnail.url).toBe(
		'https://media.discordapp.net/stickers/42.png?size=320&quality=lossless',
	)
	expect(m.embeds[0].thumbnail.proxyURL).toContain('size=320')
})

test('old 320px stickers are shrunk to 160 on screen, signed proxy URLs untouched', () => {
	const url = 'https://media.discordapp.net/stickers/7.gif?size=320'
	const proxy =
		'https://images-ext-1.discordapp.net/external/abc/https/media.discordapp.net/stickers/7.gif%3Fsize%3D320'
	const rows = [
		{
			type: 1,
			message: {
				content: [
					{
						type: 'link',
						target: url,
						content: [{ type: 'text', content: url }],
					},
				],
				embeds: [
					{ url, image: { url, proxyURL: proxy, width: 320, height: 240 } },
				],
			},
		},
	]
	transformRows(rows, { emojis: true, stickers: true, template })
	const img = (rows[0]!.message as any).embeds[0].image
	expect([img.width, img.height]).toEqual([160, 120])
	expect(img.proxyURL).toBe(proxy)
})

test('stickers inside a sentence, or without an embed yet, stay as links', () => {
	const url = 'https://media.discordapp.net/stickers/1.png?size=160'
	const sentence = [
		{
			type: 1,
			message: {
				content: [
					{ type: 'text', content: 'look ' },
					{ type: 'link', target: url, content: [] },
				],
				embeds: [{ url }],
			},
		},
	]
	const noEmbed = [
		{
			type: 1,
			message: {
				content: [{ type: 'link', target: url, content: [] }],
				embeds: [],
			},
		},
	]
	expect(transformRows(sentence, { emojis: false, stickers: true })).toBe(false)
	expect(transformRows(noEmbed, { emojis: false, stickers: true })).toBe(false)
	expect(noEmbed[0]!.message.content).toHaveLength(1)
})

test('rows without messages or content are skipped', () => {
	expect(
		transformRows([{ type: 2 }, { type: 1, message: {} }, null], {
			emojis: true,
			stickers: true,
			template,
		}),
	).toBe(false)
	expect(mayNeedTransform('{"type":1}')).toBe(false)
	expect(mayNeedTransform('https://cdn.discordapp.com/emojis/1.webp')).toBe(
		true,
	)
})

test('templates are found by URL even with other field names', () => {
	const node = {
		type: 'CustomEmojiNode',
		emojiId: '1',
		url: 'https://cdn.discordapp.com/emojis/1.webp?size=44',
		staticUrl: 'https://cdn.discordapp.com/emojis/1.webp?size=44',
	}
	const t = findEmojiTemplate([
		{ message: { content: [{ type: 'paragraph', content: [node] }] } },
	])
	expect(t).toEqual(node)
	const link = {
		type: 'link',
		url: 'https://cdn.discordapp.com/emojis/9.gif?size=48',
		content: [],
	}
	const rows = [{ message: { content: [link] } }]
	transformRows(rows, { emojis: true, stickers: false, template: t })
	expect(rows[0]!.message.content[0]).toMatchObject({
		emojiId: '9',
		url: 'https://cdn.discordapp.com/emojis/9.gif?size=44',
		staticUrl: 'https://cdn.discordapp.com/emojis/9.webp?size=44',
	})
})

test('sticker embeds match by ID even when the query string differs', () => {
	const rows = [
		{
			message: {
				content: [
					{
						type: 'link',
						target:
							'https://media.discordapp.net/stickers/5.png?size=160&quality=lossless',
						content: [],
					},
				],
				embeds: [
					{
						url: 'https://media.discordapp.net/stickers/5.png?quality=lossless&size=160',
						image: { width: 160, height: 160 },
					},
				],
			},
		},
	]
	expect(transformRows(rows, { emojis: false, stickers: true })).toBe(true)
	expect(rows[0]!.message.content).toEqual([])
})

test('unlockResult keeps result types so callers can still use them', () => {
	const { unlockResult } = require('../js/render')
	const reasons = new Set([2, 4])
	const unlocked = unlockResult(reasons) as Set<number>
	expect(unlocked).toBeInstanceOf(Set)
	expect(unlocked.has(2)).toBe(false)
	expect(unlockResult(new Map([[1, 2]]))).toBeInstanceOf(Map)

	class Category {
		isNitroLocked = true
		label = 'x'
		describe() {
			return this.label
		}
	}
	const cat = unlockResult(new Category()) as Category
	expect(cat.isNitroLocked).toBe(false)
	expect(cat.describe()).toBe('x')

	// Objects without lock flags come back as the same object
	const plain = Object.freeze({ id: 1, name: 'pack' })
	expect(unlockResult(plain)).toBe(plain)
	expect(unlockResult(3)).toBe(3)
	expect(unlockResult([1, 2])).toEqual([])
})

test('collectSamples keeps one of each useful row, trimmed to relevant fields', () => {
	const { collectSamples, collectAfter } = require('../js/render')
	const samples: Record<string, string> = {}
	const jumbo = {
		type: 'customEmoji',
		id: '1',
		src: 'https://cdn.discordapp.com/emojis/1.webp?size=96',
		jumboable: true,
	}
	const fake = {
		type: 'link',
		target: 'https://cdn.discordapp.com/emojis/2.webp?size=48',
		content: [],
	}
	const sticker = {
		type: 'link',
		target: 'https://media.discordapp.net/stickers/3.png?size=160',
		content: [],
	}
	const rows = [
		{
			message: { id: 'a', author: { big: 'x'.repeat(100) }, content: [jumbo] },
		},
		{ message: { id: 'b', content: [fake], embeds: [{ url: fake.target }] } },
		{
			message: { id: 'c', content: [], stickers: [{ id: '9', formatType: 1 }] },
		},
		{
			message: {
				id: 'd',
				content: [sticker],
				embeds: [{ url: sticker.target, image: { width: 160 } }],
			},
		},
	]
	collectSamples(rows, samples)
	expect(JSON.parse(samples.realJumbo!)).toEqual({
		keys: ['id', 'author', 'content'],
		content: [jumbo],
	})
	expect(samples.fakeEmoji).toContain('/emojis/2.webp')
	expect(JSON.parse(samples.realSticker!).stickers).toEqual([
		{ id: '9', formatType: 1 },
	])
	expect(samples.fakeSticker).toContain('"image":{"width":160}')

	rows[1]!.message.content = [
		{
			...jumbo,
			id: '2',
			src: 'https://cdn.discordapp.com/emojis/2.webp?size=44',
		},
	]
	collectAfter(rows.slice(1, 2), samples)
	expect(samples.fakeEmojiAfter).toContain('"id":"2"')
})
