import { expect, mock, test } from 'bun:test'

let modules: unknown[] = []

mock.module('@valenced/modules/finders', () => ({
	getModules: () => () => {},
	*lookupModules() {
		for (const [id, exports] of modules.entries()) yield [exports, id]
	},
}))
mock.module('@valenced/modules/finders/filters', () => ({
	FilterScopes: { Initialized: 1 },
	createFilterGenerator: () => () => ({}),
}))

const { findContainers, listObjects, scanFunctions } = await import(
	'../js/find'
)

const catchAll = new Proxy(
	{},
	{
		get: () => () => true,
		has: () => true,
		getOwnPropertyDescriptor: () => ({
			value: () => true,
			configurable: true,
			enumerable: true,
		}),
	},
)

test('listObjects walks namespace, default and named object exports', () => {
	const inner = { a: () => 1 }
	const def = { nested: inner }
	const paths = listObjects({ default: def, named: inner, n: 1 }).map(
		c => c.path,
	)
	expect(paths).toEqual(['exports', 'exports.default', 'exports.named'])
})

test('catch-all proxies never match', () => {
	expect(listObjects(catchAll)).toEqual([])
	expect(
		findContainers({ default: catchAll, x: catchAll }, [
			'canUseEmojisEverywhere',
		]),
	).toHaveLength(0)
})

test('getters are not invoked', () => {
	let touched = false
	const exports = Object.defineProperty({}, 'lazy', {
		enumerable: true,
		get() {
			touched = true
			return { canUseEmojisEverywhere() {} }
		},
	})
	expect(findContainers(exports, ['canUseEmojisEverywhere'])).toHaveLength(0)
	expect(touched).toBe(false)
})

test('scanFunctions reports matching names, marks getters, skips proxies', () => {
	const getterNs = Object.defineProperty({}, 'isEmojiPremiumLocked', {
		enumerable: true,
		get: () => () => {},
	})
	modules = [
		{ default: { canUseEmojisEverywhere() {}, unrelated() {} } },
		catchAll,
		getterNs,
		{ StickerUtils: { getStickerSendability() {} } },
	]
	const lines = scanFunctions(/^canUse|sendab|premiumlocked/i)
	expect(lines).toEqual([
		'#0 exports.default: canUseEmojisEverywhere',
		'#2 exports: isEmojiPremiumLocked(getter)',
		'#3 exports.StickerUtils: getStickerSendability',
	])
})
