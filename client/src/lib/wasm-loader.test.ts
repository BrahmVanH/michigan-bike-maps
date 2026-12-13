import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
	init: vi.fn(async () => {}),
	importFails: null as Error | null,
	imports: 0
}));

vi.mock('$app/env', () => ({ browser: true, dev: false, building: false, version: 'test' }));
vi.mock('@wasm/gpx_file_processor_wasm.js', () => {
	state.imports++;
	if (state.importFails) throw state.importFails;
	return { default: state.init, route_preview: () => new Float64Array() };
});

async function freshLoader() {
	vi.resetModules();
	return import('./wasm-loader');
}

afterEach(() => {
	state.init.mockReset();
	state.init.mockImplementation(async () => {});
	state.importFails = null;
	state.imports = 0;
	vi.unstubAllGlobals();
});

describe('loadWasmModule', () => {
	it('imports and initialises the package once, sharing concurrent loads', async () => {
		const { loadWasmModule } = await freshLoader();
		const [a, b] = await Promise.all([loadWasmModule(), loadWasmModule()]);
		expect(a).toBe(b);
		expect(typeof a.route_preview).toBe('function');
		expect(state.init).toHaveBeenCalledTimes(1);
		await loadWasmModule();
		expect(state.init).toHaveBeenCalledTimes(1);
	});

	it('reports the real reason when initialisation fails', async () => {
		state.init.mockRejectedValue(new TypeError('Failed to fetch'));
		const { loadWasmModule } = await freshLoader();
		const err = await loadWasmModule().catch((e) => e);
		expect(err.message).toBe('Route processor failed to load: TypeError: Failed to fetch');
		expect(err.cause).toBeInstanceOf(TypeError);
		expect(err.message).not.toMatch(/global scope/);
	});

	it('can retry after a failed load', async () => {
		state.init.mockRejectedValueOnce(new Error('flaky network'));
		const { loadWasmModule } = await freshLoader();
		await expect(loadWasmModule()).rejects.toThrow(/flaky network/);
		await expect(loadWasmModule()).resolves.toBeTruthy();
	});

	it('says so when the browser has no WebAssembly', async () => {
		vi.stubGlobal('WebAssembly', undefined);
		const { loadWasmModule } = await freshLoader();
		await expect(loadWasmModule()).rejects.toThrow(/no WebAssembly support/);
		expect(state.init).not.toHaveBeenCalled();
	});
});
