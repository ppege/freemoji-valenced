import { scanFunctions } from './find'
import { rowSamples, status } from './patches'
import { settings } from './storage'

/** Names that look like Nitro, emoji lock or sticker lock checks. */
const SUSPECTS =
	/(emoji|sticker|premium|nitro).*(lock|unavailable|disabled|usable|sendab|premium|available|filter)|(lock|unavailable|disabled|usable|premium|sendab).*(emoji|sticker|nitro)|^canUse|^isPremium|premiumType|nitro/i

/** Builds a plain-text report of what got patched and which lock checks exist. */
export function buildReport(): string {
	const lines = ['Freemoji 1.5.0 diagnostics', '', '[patched]']

	for (const [key, where] of Object.entries(status))
		lines.push(`${key}: ${where.length ? where.join(' | ') : 'none'}`)

	lines.push(
		'',
		`emoji template: ${settings().emojiTemplate ? JSON.stringify(settings().emojiTemplate) : 'none yet'}`,
	)

	lines.push(
		'',
		'[chat rows]',
		`updateRows args: ${rowSamples.args ?? 'not called yet'}`,
	)
	for (const [key, label] of [
		['realJumbo', 'real emoji-only message'],
		['fakeEmoji', 'Freemoji emoji message, before'],
		['fakeEmojiAfter', 'Freemoji emoji message, after'],
		['realSticker', 'real sticker message'],
		['fakeSticker', 'Freemoji sticker message, before'],
		['fakeStickerAfter', 'Freemoji sticker message, after'],
	] as const)
		lines.push(`${label}: ${rowSamples[key] ?? 'none seen yet'}`)

	lines.push('', '[native modules]')
	try {
		const names = Object.keys(globalThis.nativeModuleProxy ?? {}).filter(n =>
			/emoji|sticker|chat|picker/i.test(n),
		)
		lines.push(names.join(', ') || 'none listed')
	} catch (e) {
		lines.push(`failed: ${String(e)}`)
	}

	lines.push('', '[functions with lock-like names]')
	try {
		const found = scanFunctions(SUSPECTS)
		lines.push(...(found.length ? found : ['none']))
	} catch (e) {
		lines.push(`scan failed: ${String(e)}`)
	}

	return lines.join('\n')
}
