import { applyPatches } from './patches'
import Settings from './Settings'
import { getStorage } from './storage'

export default plugin({
	start({ cleanup }) {
		getStorage()
		applyPatches(cleanup)
	},
	SettingsComponent: Settings,
})
