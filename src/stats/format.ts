// Turkish number formatting for statistics embeds and charts.

const numberFormat = new Intl.NumberFormat('tr-TR');
const percentFormat = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });

// 12345 → "12.345"
export const formatNumber = (value: number) => numberFormat.format(value);

// 1234, "mesaj" → "1.234 mesaj"
export const countWithUnit = (value: number, unit: string) => formatNumber(value) + ' ' + unit;

// 1, 8 → "%12,5"
export const percent = (part: number, total: number) =>
	total ? '%' + percentFormat.format(part / total * 100) : '%0';
