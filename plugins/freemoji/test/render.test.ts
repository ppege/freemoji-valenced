import { expect, test } from 'bun:test'
import {
	collectAfter,
	collectSamples,
	findEmojiTemplate,
	findStickerTemplate,
	learnEmojiSizes,
	mayNeedTransform,
	transformRows,
	unlockResult,
} from '../js/render'

// Shapes copied from real Discord 352.6 Android rows (diagnostics from a user)
const realJumbo = {
	id: '1519426407510577346',
	alt: 'fungal',
	src: 'https://cdn.discordapp.com/emojis/1519426407510577346.webp?size=160&animated=true',
	frozenSrc:
		'https://cdn.discordapp.com/emojis/1519426407510577346.webp?size=160',
	type: 'customEmoji',
	jumboable: true,
}
const realInline = {
	...realJumbo,
	id: '42',
	alt: 'smile',
	src: 'https://cdn.discordapp.com/emojis/42.webp?size=64',
	frozenSrc: 'https://cdn.discordapp.com/emojis/42.webp?size=64',
	jumboable: false,
}
const realSticker = {
	id: '1475830318387822592',
	name: 'Pet da Toot',
	format_type: 4,
	asset: '1475830318387822592',
	url: 'https://media.discordapp.net/stickers/1475830318387822592.gif?size=320',
	width: 160,
	height: 160,
	renderMode: 0,
	accessibilityLabel: 'Sticker, Pet da Toot',
	accessibilityHint: 'Double-tap for more details',
}

const emojiLink = (id: string, name: string, ext = 'gif') => ({
	content: [{ content: name, type: 'text' }],
	target: `https://cdn.discordapp.com/emojis/${id}.${ext}?size=32&quality=lossless`,
	title: '',
	type: 'link',
})
const imageEmbed = (url: string, size = 32) => ({
	id: 'embed_5',
	type: 'image',
	url,
	image: {
		url: `https://images-ext-1.discordapp.net/external/x/${encodeURIComponent(url)}`,
		width: size,
		height: size,
	},
})

const template = findEmojiTemplate([{ message: { content: [realJumbo] } }])
const stickerTemplate = findStickerTemplate([
	{ message: { content: [], stickers: [realSticker] } },
])
const sizes = { inline: 64, jumbo: 160 }
const opts = { emojis: true, stickers: true, template, stickerTemplate, sizes }

test('templates are deep copies of real nodes', () => {
	expect(template).toEqual(realJumbo)
	expect(template).not.toBe(realJumbo)
	expect(stickerTemplate).toEqual(realSticker)
})

test('emoji-only Freemoji message becomes jumbo emojis shaped like real ones', () => {
	const a = emojiLink('1519426407510577346', 'fungal')
	const b = emojiLink('803443472484532254', 'asoingbob')
	const rows = [
		{
			message: {
				content: [a, { content: ' ', type: 'text' }, b],
				embeds: [
					imageEmbed(a.target),
					imageEmbed(b.target),
					{ url: 'https://example.com' },
				],
				stickers: [],
			},
		},
	]
	expect(transformRows(rows, opts)).toBe(true)
	const [first, , second] = rows[0]!.message.content as any[]
	expect(first).toEqual(realJumbo)
	expect(second).toEqual({
		...realJumbo,
		id: '803443472484532254',
		alt: 'asoingbob',
		src: 'https://cdn.discordapp.com/emojis/803443472484532254.webp?size=160&animated=true',
		frozenSrc:
			'https://cdn.discordapp.com/emojis/803443472484532254.webp?size=160',
	})
	expect(rows[0]!.message.embeds).toEqual([{ url: 'https://example.com' }])
})

test('emojis inside text stay inline size, even with a jumbo template', () => {
	const rows = [
		{
			message: {
				content: [
					{ type: 'text', content: 'lol ' },
					emojiLink('7', 'cat', 'webp'),
				],
				embeds: [],
			},
		},
	]
	transformRows(rows, opts)
	const node = (rows[0]!.message.content as any[])[1]
	expect(node.jumboable).toBe(false)
	expect(node.src).toBe('https://cdn.discordapp.com/emojis/7.webp?size=64')
	expect(node.frozenSrc).toBe(
		'https://cdn.discordapp.com/emojis/7.webp?size=64',
	)
	expect(node.alt).toBe('cat')
})

test('real emojis next to Freemoji ones keep their own sources', () => {
	const real = { ...realInline }
	const rows = [
		{ message: { content: [real, emojiLink('8', 'x')], embeds: [] } },
	]
	transformRows(rows, opts)
	const [r, f] = rows[0]!.message.content as any[]
	expect(r.jumboable).toBe(true)
	expect(r.src).toBe(realInline.src)
	expect(f.src).toContain('/emojis/8.webp?size=160')
})

test('plain URL links get a generic name', () => {
	const target = 'https://cdn.discordapp.com/emojis/5.webp?size=48'
	const rows = [
		{
			message: {
				content: [
					{
						type: 'link',
						target,
						content: [{ type: 'text', content: target }],
					},
				],
			},
		},
	]
	transformRows(rows, opts)
	expect((rows[0]!.message.content as any[])[0].alt).toBe('emoji')
})

test('without a template, emoji links are left alone', () => {
	const rows = [{ message: { content: [emojiLink('9', 'x')] } }]
	expect(transformRows(rows, { emojis: true, stickers: true })).toBe(false)
	expect(rows[0]!.message.content[0]!.type).toBe('link')
})

test('learnEmojiSizes reads inline and jumbo sizes from real nodes', () => {
	const learned = { inline: 1, jumbo: 1 }
	expect(
		learnEmojiSizes(
			[
				{
					message: {
						content: [realJumbo, { type: 'paragraph', content: [realInline] }],
					},
				},
			],
			learned,
		),
	).toBe(true)
	expect(learned).toEqual({ inline: 64, jumbo: 160 })
	expect(
		learnEmojiSizes([{ message: { content: [realJumbo] } }], learned),
	).toBe(false)
})

test('sticker message with link text becomes a real sticker', () => {
	const url =
		'https://media.discordapp.net/stickers/99.png?size=160&quality=lossless'
	const rows = [
		{
			message: {
				content: [
					{
						type: 'link',
						target: url,
						title: '',
						content: [{ type: 'text', content: 'wave' }],
					},
				],
				embeds: [imageEmbed(url, 160)],
				stickers: [],
			},
		},
	]
	expect(transformRows(rows, opts)).toBe(true)
	const m = rows[0]!.message as any
	expect(m.content).toEqual([])
	expect(m.embeds).toEqual([])
	expect(m.stickers).toEqual([
		{
			...realSticker,
			id: '99',
			name: 'wave',
			format_type: 1,
			asset: '99',
			url: 'https://media.discordapp.net/stickers/99.png?size=320',
			accessibilityLabel: 'Sticker, wave',
		},
	])
})

test('media-only sticker message without link text still becomes a sticker', () => {
	const url =
		'https://media.discordapp.net/stickers/77.gif?size=160&quality=lossless'
	const rows = [
		{ message: { content: [], embeds: [imageEmbed(url, 160)], stickers: [] } },
	]
	const lookupSticker = (id: string) =>
		id === '77' ? { name: 'dance', format_type: 4 } : undefined
	expect(transformRows(rows, { ...opts, lookupSticker })).toBe(true)
	const s = (rows[0]!.message as any).stickers[0]
	expect(s).toMatchObject({
		id: '77',
		name: 'dance',
		format_type: 4,
		url: 'https://media.discordapp.net/stickers/77.gif?size=320',
		width: 160,
		height: 160,
	})
})

test('without a sticker template a default entry is used', () => {
	const url = 'https://media.discordapp.net/stickers/5.png?size=160'
	const rows = [{ message: { content: [], embeds: [imageEmbed(url)] } }]
	transformRows(rows, { emojis: false, stickers: true })
	expect((rows[0]!.message as any).stickers[0]).toMatchObject({
		id: '5',
		name: 'Sticker',
		renderMode: 0,
		width: 160,
	})
})

test('stickers inside a sentence stay as links', () => {
	const url = 'https://media.discordapp.net/stickers/1.png?size=160'
	const rows = [
		{
			message: {
				content: [
					{ type: 'text', content: 'look ' },
					{ type: 'link', target: url, content: [] },
				],
				embeds: [imageEmbed(url)],
			},
		},
	]
	expect(transformRows(rows, { emojis: false, stickers: true })).toBe(false)
	expect(rows[0]!.message.content).toHaveLength(2)
})

test('real stickers are kept when Freemoji stickers are added', () => {
	const url = 'https://media.discordapp.net/stickers/3.png?size=160'
	const rows = [
		{
			message: {
				content: [],
				embeds: [imageEmbed(url)],
				stickers: [realSticker],
			},
		},
	]
	transformRows(rows, opts)
	expect((rows[0]!.message as any).stickers.map((s: any) => s.id)).toEqual([
		realSticker.id,
		'3',
	])
})

test('rows without messages or content are skipped', () => {
	expect(transformRows([{ type: 2 }, { message: {} }, null], opts)).toBe(false)
	expect(mayNeedTransform('{"type":1}')).toBe(false)
	expect(mayNeedTransform('https://cdn.discordapp.com/emojis/1.webp')).toBe(
		true,
	)
})

test('unlockResult keeps result types so callers can still use them', () => {
	const unlocked = unlockResult(new Set([2, 4])) as Set<number>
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

	const plain = Object.freeze({ id: 1, name: 'pack' })
	expect(unlockResult(plain)).toBe(plain)
	expect(unlockResult(3)).toBe(3)
	expect(unlockResult([1, 2])).toEqual([])
})

test('samples capture each kind of message and the same message after the change', () => {
	const samples: Record<string, string> = {}
	const link = emojiLink('2', 'x')
	const stickerUrl = 'https://media.discordapp.net/stickers/3.png?size=160'
	const rows: any[] = [
		{
			message: {
				id: 'a',
				author: { big: 'x'.repeat(100) },
				content: [realJumbo],
			},
		},
		{
			message: { id: 'b', content: [link], embeds: [imageEmbed(link.target)] },
		},
		{ message: { id: 'c', content: [], stickers: [realSticker] } },
		{ message: { id: 'd', content: [], embeds: [imageEmbed(stickerUrl)] } },
	]
	collectSamples(rows, samples)
	expect(JSON.parse(samples.realJumbo!)).toEqual({ content: [realJumbo] })
	expect(samples.fakeEmoji).toContain('/emojis/2.gif')
	expect(JSON.parse(samples.realSticker!).stickers).toEqual([realSticker])
	expect(samples.fakeSticker).toContain('/stickers/3.png')

	transformRows(rows, opts)
	collectAfter(rows, samples)
	expect(samples.fakeEmojiAfter).toContain('"id":"2"')
	expect(samples.fakeStickerAfter).toContain('"asset":"3"')
})

test('diffRows reports row, message and emoji differences, skipping per-message fields', () => {
	const {
		diffRows,
		captureRealJumbo,
		captureFakeJumbo,
	} = require('../js/render')
	const real = {
		type: 1,
		height: 120,
		message: {
			id: '1',
			username: 'a',
			content: [realJumbo],
			renderContentOnly: false,
		},
	}
	const fake = {
		type: 1,
		height: 40,
		message: {
			id: '2',
			username: 'b',
			content: [{ ...realJumbo, id: '9', jumboable: false }],
			renderContentOnly: false,
		},
	}
	expect(diffRows(real, fake)).toEqual([
		'row.height: real=120 fake=40',
		'emoji.jumboable: real=true fake=false',
	])

	const into: any = {}
	captureRealJumbo([real, fake], into)
	captureFakeJumbo([real, fake], new Set(['2']), into)
	expect(into.real.message.id).toBe('1')
	expect(into.fake.message.id).toBe('2')
})

test('sticker names come from the URL when the message has no text', () => {
	const url =
		'https://media.discordapp.net/stickers/12.png?size=160&quality=lossless&name=Pet%20da%20Toot'
	const rows = [{ message: { content: [], embeds: [imageEmbed(url, 160)] } }]
	transformRows(rows, { emojis: false, stickers: true })
	expect((rows[0]!.message as any).stickers[0]).toMatchObject({
		name: 'Pet da Toot',
		accessibilityLabel: 'Sticker, Pet da Toot',
	})
})

test('jumbo comparison captures multi-emoji messages too', () => {
	const { captureFakeJumbo } = require('../js/render')
	const into: any = {}
	const row = {
		message: {
			id: 'm',
			content: [realJumbo, { type: 'text', content: ' ' }, realJumbo],
		},
	}
	captureFakeJumbo([row], new Set(['m']), into)
	expect(into.fake.message.id).toBe('m')
})

test('grid layout turns off once Freemoji removed the last embed', () => {
	const link = emojiLink('1', 'x')
	const only = [
		{
			message: {
				content: [link],
				embeds: [imageEmbed(link.target)],
				attachments: [],
				useAttachmentGridLayout: true,
			},
		},
	]
	transformRows(only, opts)
	expect(only[0]!.message.useAttachmentGridLayout).toBe(false)

	// Other media keeps the grid
	const withPhoto = [
		{
			message: {
				content: [emojiLink('2', 'y')],
				embeds: [],
				attachments: [{ id: 'photo' }],
				useAttachmentGridLayout: true,
			},
		},
	]
	transformRows(withPhoto, opts)
	expect(withPhoto[0]!.message.useAttachmentGridLayout).toBe(true)

	// Untouched messages are left alone
	const plain = [
		{
			message: {
				content: [{ type: 'text', content: 'hi' }],
				embeds: [],
				useAttachmentGridLayout: true,
			},
		},
	]
	transformRows(plain, opts)
	expect(plain[0]!.message.useAttachmentGridLayout).toBe(true)
})
