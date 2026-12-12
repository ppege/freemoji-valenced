import { scanFunctions } from './find'
import { status } from './patches'

/** Names that look like Nitro, emoji lock or sticker lock checks. */
const SUSPECTS =
	/(emoji|sticker).*(lock|unavailable|disabled|usable|sendab|premium|available|filter)|(lock|unavailable|disabled|usable|premium|sendab).*(emoji|sticker)|^canUse|^isPremium|premiumType|nitro/i

/** Builds a plain-text report of what got patched and which lock checks exist. */
export function buildReport(): string {
	const lines = ['Freemoji 1.2.0 diagnostics', '', '[patched]']

	for (const [key, where] of Object.entries(status))
		lines.push(`${key}: ${where.length ? where.join(' | ') : 'none'}`)

	lines.push('', '[functions with lock-like names]')
	try {
		const found = scanFunctions(SUSPECTS)
		lines.push(...(found.length ? found : ['none']))
	} catch (e) {
		lines.push(`scan failed: ${String(e)}`)
	}

	return lines.join('\n')
}
