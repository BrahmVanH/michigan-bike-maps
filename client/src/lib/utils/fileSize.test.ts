import { describe, expect, it } from 'vitest';
import { formatBytes, percentSmaller } from './fileSize';

describe('formatBytes', () => {
	it('uses bytes, then binary KB/MB with one decimal under 10', () => {
		expect(formatBytes(0)).toBe('0 B');
		expect(formatBytes(812)).toBe('812 B');
		expect(formatBytes(1024)).toBe('1 KB');
		expect(formatBytes(4300)).toBe('4.2 KB');
		expect(formatBytes(88_000)).toBe('86 KB');
		expect(formatBytes(2.4 * 1024 * 1024)).toBe('2.4 MB');
		expect(formatBytes(10 * 1024 * 1024)).toBe('10 MB');
	});

	it('rolls over instead of showing 1024 KB', () => {
		expect(formatBytes(1024 * 1024 - 100)).toBe('1 MB');
	});

	it('returns nothing for nonsense', () => {
		expect(formatBytes(-1)).toBe('');
		expect(formatBytes(NaN)).toBe('');
	});
});

describe('percentSmaller', () => {
	it('rounds to a whole percent', () => {
		expect(percentSmaller(1000, 40)).toBe(96);
		expect(percentSmaller(1000, 500)).toBe(50);
	});

	it('is null when the result is not smaller', () => {
		expect(percentSmaller(100, 120)).toBeNull();
		expect(percentSmaller(100, 100)).toBeNull();
		expect(percentSmaller(0, 0)).toBeNull();
	});

	it('never claims 100%', () => {
		expect(percentSmaller(10_000_000, 10)).toBe(99);
	});
});
