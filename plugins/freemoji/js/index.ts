import { applyModulePatches, patchChatRows } from './patches'
import Settings from './Settings'
import { migrate } from './storage'

export default plugin({
	// Patch modules as they load, before other modules copy their functions
	preInit({ cleanup }) {
		applyModulePatches(cleanup)
	},
	start({ cleanup }) {
		migrate().catch(e =>
			console.error('[Freemoji] settings migration failed', e),
		)
		patchChatRows(cleanup)
	},
	SettingsComponent: Settings,
})
