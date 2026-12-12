import { Design } from '@valenced/discord/design'
import { Image, ScrollView, View } from 'react-native'
import { emojiUrl } from './convert'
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
} = Design

const emojiSizes = [32, 48, 64, 96, 128]
const stickerSizes = [160, 320]
const previewEmoji = {
	id: '926602689213767680',
	name: 'preview',
	animated: false,
}

const statusRows: [keyof typeof status, string][] = [
	['premiumChecks', 'Emoji picker unlock'],
	['stickerChecks', 'Sticker picker unlock'],
	['messages', 'Message sending'],
	['sendStickers', 'Sticker sending'],
	['uploads', 'Messages with attachments'],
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
					description="160px matches a real sticker's size but looks softer. 320px is sharp but shows twice as big."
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
					description="Parts that show Not found don't work on your Discord version. Reopen this page after opening the emoji picker once."
				>
					{statusRows.map(([key, label]) => (
						<TableRow
							key={key}
							label={label}
							trailing={
								<TableRow.TrailingText
									text={status[key] ? `Active (${status[key]})` : 'Not found'}
								/>
							}
						/>
					))}
				</TableRowGroup>
			</Stack>
		</ScrollView>
	)
}
