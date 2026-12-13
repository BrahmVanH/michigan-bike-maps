import { afterEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ DEMO_MODE: false }));
vi.mock('$app/env/private', () => env);
vi.mock('$app/env', () => ({ dev: false, browser: false, building: false, version: 'test' }));

async function load(demoEnv: boolean) {
	vi.resetModules();
	env.DEMO_MODE = demoEnv;
	return import('./demo');
}

const jar = (value?: string) => ({
	get: (name: string) => (name === 'mbm-dev-demo' ? value : undefined)
});

afterEach(() => {
	env.DEMO_MODE = false;
});

describe('isDemo', () => {
	it('follows DEMO_MODE when there is no override', async () => {
		expect((await load(true)).isDemo(jar(), true)).toBe(true);
		expect((await load(false)).isDemo(jar(), true)).toBe(false);
	});

	it('lets the cookie switch demo mode either way in dev', async () => {
		const on = await load(true);
		expect(on.isDemo(jar('0'), true)).toBe(false);
		const off = await load(false);
		expect(off.isDemo(jar('1'), true)).toBe(true);
	});

	it('ignores the cookie outside dev, so visitors cannot turn demo mode off', async () => {
		const { isDemo } = await load(true);
		expect(isDemo(jar('0'), false)).toBe(true);
		// Default comes from $app/env, mocked as a production build here
		expect(isDemo(jar('0'))).toBe(true);
	});

	it('ignores values other than 0 and 1', async () => {
		const { isDemo } = await load(true);
		expect(isDemo(jar('false'), true)).toBe(true);
		expect(isDemo(jar(''), true)).toBe(true);
	});

	it('uses the cookie name the dev toggle sets', async () => {
		const { DEMO_OVERRIDE_COOKIE } = await load(false);
		expect(DEMO_OVERRIDE_COOKIE).toBe('mbm-dev-demo');
	});
});
