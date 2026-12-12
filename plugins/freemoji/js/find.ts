import { getModules } from '@valenced/modules/finders'
import {
	createFilterGenerator,
	FilterScopes,
} from '@valenced/modules/finders/filters'

type AnyObject = Record<string, any>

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

const hasAll = (obj: AnyObject, props: readonly string[]) =>
	props.every(p => typeof dataValue(obj, p) === 'function')

/**
 * Returns every object holding all `props` as functions.
 * Checks the exports, `default`, and each named object export, one level deep.
 */
export function findContainers(
	exports: unknown,
	props: readonly string[],
): AnyObject[] {
	if (!isObjectLike(exports)) return []

	const candidates = new Set<AnyObject>([exports])
	const def = dataValue(exports, 'default')
	if (isObjectLike(def)) candidates.add(def)

	for (const root of [exports, def]) {
		if (!isObjectLike(root)) continue
		let keys: string[]
		try {
			keys = Object.keys(root)
		} catch {
			continue
		}
		for (const key of keys) {
			const value = dataValue(root, key)
			if (isObjectLike(value)) candidates.add(value)
		}
	}

	return [...candidates].filter(c => hasAll(c, props))
}

const withNestedProps = createFilterGenerator<[props: readonly string[]]>(
	([props], _id, exports) => findContainers(exports, props).length > 0,
	([props]) => `freemoji.nested(${props.join(',')})`,
	FilterScopes.Initialized,
)

/**
 * Calls `callback` once for every object holding all `props`, in current and future modules.
 * Returns an unsubscribe function.
 */
export function onContainers(
	props: readonly string[],
	callback: (container: any) => void,
) {
	const seen = new WeakSet<AnyObject>()

	return getModules(withNestedProps(props), exports => {
		for (const container of findContainers(exports, props)) {
			if (seen.has(container)) continue
			seen.add(container)
			try {
				callback(container)
			} catch (e) {
				console.error(`[Freemoji] failed to patch ${props.join(',')}`, e)
			}
		}
	})
}
