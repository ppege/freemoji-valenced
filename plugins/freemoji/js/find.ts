import { getModules, lookupModules } from '@valenced/modules/finders'
import {
	createFilterGenerator,
	FilterScopes,
} from '@valenced/modules/finders/filters'

type AnyObject = Record<string, any>

export interface Container {
	obj: AnyObject
	/** Where the object sits in the module, such as `exports.default`. */
	path: string
}

const isObjectLike = (v: unknown): v is AnyObject =>
	v !== null && (typeof v === 'object' || typeof v === 'function')

/** Reads a data property only. Getters are skipped so no other module gets initialized. */
function dataValue(obj: AnyObject, key: string): unknown {
	try {
		const desc = Object.getOwnPropertyDescriptor(obj, key)
		return desc && 'value' in desc ? desc.value : undefined
	} catch {
		return undefined
	}
}

function isAccessor(obj: AnyObject, key: string): boolean {
	try {
		const desc = Object.getOwnPropertyDescriptor(obj, key)
		return Boolean(desc && 'get' in desc)
	} catch {
		return false
	}
}

const PROBE = '__freemoji_probe_9f3c2a__'

/**
 * Detects catch-all proxies, which claim to have any property.
 * Lazy module proxies do this, and they matched every search in 1.1.0.
 */
function isCatchAll(obj: AnyObject): boolean {
	try {
		return (
			Object.getOwnPropertyDescriptor(obj, PROBE) !== undefined || PROBE in obj
		)
	} catch {
		return true
	}
}

/** Lists the module, its `default`, and each named object export, one level deep. */
export function listObjects(exports: unknown): Container[] {
	if (!isObjectLike(exports) || isCatchAll(exports)) return []

	const out: Container[] = [{ obj: exports, path: 'exports' }]
	const seen = new Set<AnyObject>([exports])
	const add = (value: unknown, path: string) => {
		if (!isObjectLike(value) || seen.has(value) || isCatchAll(value)) return
		seen.add(value)
		out.push({ obj: value, path })
	}

	const def = dataValue(exports, 'default')
	add(def, 'exports.default')

	for (const [root, rootPath] of [
		[exports, 'exports'],
		[def, 'exports.default'],
	] as const) {
		if (!isObjectLike(root)) continue
		let keys: string[]
		try {
			keys = Object.keys(root)
		} catch {
			continue
		}
		for (const key of keys) {
			if (key !== 'default') add(dataValue(root, key), `${rootPath}.${key}`)
		}
	}

	return out
}

const hasAll = (obj: AnyObject, props: readonly string[]) =>
	props.every(p => typeof dataValue(obj, p) === 'function')

/** Returns every object holding all `props` as functions. */
export const findContainers = (exports: unknown, props: readonly string[]) =>
	listObjects(exports).filter(c => hasAll(c.obj, props))

const withNestedProps = createFilterGenerator<[props: readonly string[]]>(
	([props], _id, exports) => findContainers(exports, props).length > 0,
	([props]) => `freemoji.nested2(${props.join(',')})`,
	FilterScopes.Initialized,
)

/**
 * Calls `callback` once for every object holding all `props`, in current and future modules.
 * Returns an unsubscribe function.
 */
export function onContainers(
	props: readonly string[],
	callback: (container: any, where: string) => void,
) {
	const seen = new WeakSet<AnyObject>()

	return getModules(withNestedProps(props), (exports, id) => {
		for (const { obj, path } of findContainers(exports, props)) {
			if (seen.has(obj)) continue
			seen.add(obj)
			try {
				callback(obj, `#${id} ${path}`)
			} catch (e) {
				console.error(`[Freemoji] failed to patch ${props.join(',')}`, e)
			}
		}
	})
}

const anyModule = createFilterGenerator<[]>(
	() => true,
	() => 'freemoji.any',
	FilterScopes.Initialized,
)

/**
 * Lists functions in loaded modules whose names match `pattern`.
 * Used for the diagnostics report.
 */
export function scanFunctions(pattern: RegExp, limit = 300): string[] {
	const lines: string[] = []

	for (const [exports, id] of lookupModules(anyModule(), { cached: false })) {
		for (const { obj, path } of listObjects(exports)) {
			let keys: string[]
			try {
				keys = Object.keys(obj)
			} catch {
				continue
			}
			const hits: string[] = []
			for (const k of keys) {
				if (!pattern.test(k)) continue
				if (typeof dataValue(obj, k) === 'function') hits.push(k)
				else if (isAccessor(obj, k)) hits.push(`${k}(getter)`)
			}
			if (hits.length) lines.push(`#${id} ${path}: ${hits.join(', ')}`)
			if (lines.length >= limit) return lines
		}
	}

	return lines
}
