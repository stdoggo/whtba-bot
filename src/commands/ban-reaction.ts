import { ApplicationCommandOptionType, ChatInputCommandInteraction, Client } from 'discord.js';
import { Command } from '../constants';
import { prismaClient } from '../entry';
import { checkAndSetupWorldAndServer } from '../utils';
import { getServerSettings } from '../queries/get-server-settings';
import { registerServerSettings } from '../queries/register-settings';
import { defaultServerSettings, ServerSettings } from '../settings/configure';
import { MAX_BANNED_REACTIONS, addBanned, emojiKey, parseEmojiList, removeBanned } from '../settings/banned-reactions';

const emojiOption = (description: string) => ({
	type: ApplicationCommandOptionType.String as const, name: 'emojis', description, required: true,
});

const listText = (list: string[]) => list.length
	? '**Yasaklı tepkiler (' + list.length + '/' + MAX_BANNED_REACTIONS + ')**\n' + list.join(' ')
	: 'Yasaklı tepki yok.';

export const banReaction: Command = {
	name: 'ban-reaction',
	description: 'Sunucuda tepki olarak kullanılamayacak emojileri yönet; bu tepkiler otomatik silinir.',
	options: [
		{
			type: ApplicationCommandOptionType.Subcommand, name: 'add',
			description: 'Emojileri yasakla. Birden fazla emoji yazabilirsin, örneğin 🤡 🤮.',
			options: [emojiOption('Yasaklanacak emojiler.')],
		},
		{
			type: ApplicationCommandOptionType.Subcommand, name: 'remove',
			description: 'Emojilerin yasağını kaldır.',
			options: [emojiOption('Yasağı kaldırılacak emojiler.')],
		},
		{ type: ApplicationCommandOptionType.Subcommand, name: 'list', description: 'Yasaklı tepkileri göster.' },
		{ type: ApplicationCommandOptionType.Subcommand, name: 'clear', description: 'Bütün tepki yasaklarını kaldır.' },
	],
	run: async (_client: Client, interaction) => {
		const command = interaction as ChatInputCommandInteraction;
		if (!command.guildId) {
			await command.editReply('Bu komut yalnızca sunucuda kullanılabilir.');
			return;
		}
		await checkAndSetupWorldAndServer(command.guildId);
		const record = await getServerSettings(command.guildId, prismaClient);
		const settings: ServerSettings = { ...defaultServerSettings, ...(record?.settings as ServerSettings | undefined || {}) };
		const current = settings.bannedReactions ?? [];
		const operation = command.options.getSubcommand();
		const lines: string[] = [];
		let next = current;
		if (operation === 'add' || operation === 'remove') {
			const { emojis, invalid } = parseEmojiList(command.options.getString('emojis', true));
			if (invalid.length) lines.push('Emoji olarak tanınmadı: ' + invalid.map(text => '`' + text.replace(/`/g, '') + '`').join(', '));
			if (operation === 'add') {
				const result = addBanned(current, emojis);
				next = result.list;
				if (result.added.length) lines.push('Yasaklandı: ' + result.added.join(' '));
				if (result.skipped.length) lines.push('En fazla ' + MAX_BANNED_REACTIONS + ' emoji yasaklanabilir; eklenmedi: ' + result.skipped.join(' '));
				const voting = [settings.likeReaction, settings.dislikeReaction].filter(emoji => emoji && next.some(entry => emojiKey(entry) === emojiKey(emoji)));
				if (voting.length) lines.push('⚠️ ' + voting.join(' ') + ' beğeni emojisi; üyelerin bu tepkileri silinecek.');
			}
			else {
				const result = removeBanned(current, emojis);
				next = result.list;
				if (result.removed.length) lines.push('Yasak kaldırıldı: ' + result.removed.join(' '));
			}
			if (!lines.length) lines.push('Değişiklik yok.');
		}
		else if (operation === 'clear') {
			next = [];
			lines.push(current.length ? 'Bütün tepki yasakları kaldırıldı.' : 'Zaten yasaklı tepki yok.');
		}
		if (next !== current) {
			await registerServerSettings({ ...settings, bannedReactions: next }, {
				serverId: command.guildId,
				lastKnownName: command.guild?.name ?? record?.lastKnownName ?? '?',
			}, prismaClient);
		}
		lines.push(listText(next));
		if (next.length) lines.push('Bu emojilerle eklenen yeni tepkiler bot tarafından hemen silinir (botun Mesajları Yönet yetkisi gerekir).');
		await command.editReply({ content: lines.join('\n\n'), allowedMentions: { parse: [] } });
	},
};
