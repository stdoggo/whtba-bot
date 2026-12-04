// The media-only rule (/embed moderation): in such a channel, a message without an
// attachment and without a link preview that counts as media is deleted.
export const breaksMediaOnlyRule = (rule: { textForbidden: boolean; hasAttachment: boolean; hasMediaPreview: boolean }): boolean =>
	rule.textForbidden && !rule.hasAttachment && !rule.hasMediaPreview;
