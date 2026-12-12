/**
 * Privacy guard: the upload form must submit only the processed file.
 * Any other named file input would make the browser send the rider's raw,
 * untrimmed GPX as well (and large rides then hit Netlify's 6 MB limit).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve('src/lib/components/Form/index.svelte'), 'utf8');
const fileInputs = [...source.matchAll(/<input\b[^>]*type="file"[^>]*>/g)].map((m) => m[0]);

describe('upload form file inputs', () => {
	it('has exactly one named file input, and it is gpxFile', () => {
		expect(fileInputs.length).toBeGreaterThan(0);
		const named = fileInputs.filter((tag) => /\bname=/.test(tag));
		expect(named).toHaveLength(1);
		expect(named[0]).toMatch(/\bname="gpxFile"/);
	});
});
