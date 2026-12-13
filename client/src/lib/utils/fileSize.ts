/**
 * File sizes for the upload form. Binary units (1 KB = 1024 bytes), the way
 * Windows and the form's own "max 10MB" limit (config/gpx.ts) count them.
 */

const UNITS = ['B', 'KB', 'MB', 'GB'] as const;

/** "812 B", "4.2 KB", "86 KB", "2.4 MB". One decimal under 10, whole numbers above. */
export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes < 0) return '';
	let value = bytes;
	let unit = 0;
	while (value >= 1024 && unit < UNITS.length - 1) {
		value /= 1024;
		unit++;
	}
	if (unit === 0) return `${Math.round(value)} B`;
	const rounded = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
	// 1023.6 KB rounds to 1024 KB; show it as the next unit instead
	if (rounded >= 1024 && unit < UNITS.length - 1) return `1 ${UNITS[unit + 1]}`;
	return `${rounded} ${UNITS[unit]}`;
}

/**
 * How much smaller `after` is than `before`, as a whole percent, or null when
 * it isn't smaller (a tiny file can grow slightly when gzipped). Never shows
 * 100%: something is always uploaded.
 */
export function percentSmaller(before: number, after: number): number | null {
	if (!(before > 0) || !(after >= 0) || after >= before) return null;
	return Math.min(99, Math.round((1 - after / before) * 100));
}
