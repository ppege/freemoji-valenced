import { applyPatches } from './patches'
import Settings from './Settings'
import { migrate } from './storage'

export default plugin({
	start({ cleanup }) {
		migrate().catch(e =>
			console.error('[Freemoji] settings migration failed', e),
		)
		applyPatches(cleanup)
	},
	SettingsComponent: Settings,
})
