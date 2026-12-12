import { ToastActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { Clipboard } from '@valenced/externals/react-native-clipboard'
import { Image, ScrollView, View } from 'react-native'
import { emojiUrl } from './convert'
import { buildReport } from './diagnostics'
import { status } from './patches'
import { defaults, getStorage } from './storage'
import type { LinkStyle } from './convert'
import type { Settings as SettingsShape } from './storage'

const {
	TableRowGroup,
	TableSwitchRow,
	TableRadioGroup,
	TableRadioRow,
	TableRow,
	Stack,
	Button,
} = Design

const emojiSizes = [32, 48, 64, 96, 128]
const stickerSizes = [160, 320]
const previewEmoji = {
	id: '926602689213767680',
	name: 'preview',
	animated: false,
}

const statusRows: [keyof typeof status, string][] = [
	['premiumChecks', 'Nitro checks'],
	['emojiLocks', 'Lock checks'],
	['stickerChecks', 'Sticker picker unlock'],
	['messages', 'Message sending'],
	['sendStickers', 'Sticker sending'],
	['uploads', 'Messages with attachments'],
	['rows', 'Chat rendering'],
	['errors', 'Errors'],
]

export default function Settings() {
	const storage = getStorage()
	const s: SettingsShape = { ...defaults, ...storage.use() }
	const set = (value: Partial<SettingsShape>) => storage.set(value)

	return (
		<ScrollView
			style={{ flex: 1 }}
			contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
		>
			<Stack spacing={24}>
				<TableRowGroup title="Replace">
					<TableSwitchRow
						label="Emojis"
						subLabel="Sends emojis you can't use as image links"
						value={s.emojis}
						onValueChange={emojis => set({ emojis })}
					/>
					<TableSwitchRow
						label="Stickers"
						subLabel="Sends stickers you can't use as image links"
						value={s.stickers}
						onValueChange={stickers => set({ stickers })}
					/>
					<TableSwitchRow
						label="Show as real emojis and stickers"
						subLabel="On this device, shows Freemoji links as emojis and sticker-sized images, like FakeNitro does. Others without the plugin see links."
						value={s.render}
						onValueChange={render => set({ render })}
					/>
				</TableRowGroup>

				<TableRadioGroup
					title="Link style"
					value={s.linkStyle}
					onChange={(linkStyle: LinkStyle) => set({ linkStyle })}
				>
					<TableRadioRow
						label="Masked"
						subLabel="[name](link), shorter text"
						value="masked"
					/>
					<TableRadioRow
						label="Plain URL"
						subLabel="Full link in the message"
						value="plain"
					/>
				</TableRadioGroup>

				<TableRadioGroup
					title="Emoji size"
					value={String(s.emojiSize)}
					onChange={(v: string) => set({ emojiSize: Number(v) })}
				>
					{emojiSizes.map(size => (
						<TableRadioRow
							key={size}
							label={`${size}px`}
							value={String(size)}
						/>
					))}
				</TableRadioGroup>

				<View style={{ alignItems: 'center' }}>
					<Image
						source={{ uri: emojiUrl(previewEmoji, s.emojiSize) }}
						style={{ width: s.emojiSize, height: s.emojiSize }}
					/>
				</View>

				<TableRadioGroup
					title="Sticker size"
					description="Size other people see. 160px matches a real sticker. With Show as real on, you see them sharp at 160 either way."
					value={String(s.stickerSize)}
					onChange={(v: string) => set({ stickerSize: Number(v) })}
				>
					{stickerSizes.map(size => (
						<TableRadioRow
							key={size}
							label={`${size}px`}
							value={String(size)}
						/>
					))}
				</TableRadioGroup>

				<TableRowGroup
					title="Status"
					description="Number of Discord objects each part attached to. Reopen this page after opening the emoji picker once."
				>
					{statusRows.map(([key, label]) => (
						<TableRow
							key={key}
							label={label}
							trailing={
								<TableRow.TrailingText
									text={
										key === 'errors'
											? String(status.errors.length || 'None')
											: status[key].length
												? `Active (${status[key].length})`
												: 'Not found'
									}
								/>
							}
						/>
					))}
				</TableRowGroup>

				<Button
					text="Copy diagnostics"
					variant="secondary"
					onPress={() => {
						Clipboard.setString(buildReport())
						ToastActionCreators.open('freemoji-diagnostics', {
							text: 'Diagnostics copied',
							variant: 'success',
						})
					}}
				/>
			</Stack>
		</ScrollView>
	)
}
