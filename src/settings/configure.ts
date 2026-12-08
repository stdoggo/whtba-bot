export const defaultServerSettings : ServerSettings = {
	likeReaction: '👍',
	dislikeReaction: '👎',
	hallOfFameReaction: '🏆',
	allowEmbedReactions: 0,
	reactToBots: false,
};

export const defaultChannelSettings : ChannelSettings = {
	isTextForbidden: false,
	hallOfFameMinimumLikes: 0,
	dontSendToHallOfFame: false,
	allowEmbedReactions: 0,
};

export interface ServerSettings {
    mediaHelper?: import('../media/settings').MediaHelperSettings;
    likeReaction: string; // The reaction that will be used to like a message.
    dislikeReaction: string; // The reaction that will be used to dislike a message.
    hallOfFameReaction: string; // The reaction that will be used to send a message to the hall of fame channel.
    hallOfFameChannel?: string; // If true, will send any messages that get enough likes to the hall of fame channel.
    allowEmbedReactions?: number; // See the setupserver.ts
    reactionChannelIds?: string[]; // When saved, limit auto reactions to these channels.
    reactToBots?: boolean; // Whether other bots' media messages may receive like/dislike reactions.
    bannedReactions?: string[]; // Emojis removed whenever someone reacts with them (/ban-reaction).
}

export interface ChannelSettings {
    isTextForbidden: boolean; // If true, will delete any messages that don't contain an image/video/embed.
    dontSendToHallOfFame: boolean; // If true, will not send any messages to the hall of fame channel no matter what.
    hallOfFameMinimumLikes: number; // The minimum number of likes a message needs to automatically be sent to the hall of fame. Set to 0 to disable.
    allowEmbedReactions?: number; // See the setupchannel.ts
}
