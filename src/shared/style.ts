// Discord blurple, used for embeds and chart bars.
export const ACCENT_COLOR = 0x5865f2;
export const ACCENT_HEX = '#' + ACCENT_COLOR.toString(16).padStart(6, '0');
export const accentRgba = (alpha: number) =>
	'rgba(' + [ACCENT_COLOR >> 16, (ACCENT_COLOR >> 8) & 0xff, ACCENT_COLOR & 0xff].join(',') + ',' + alpha + ')';
