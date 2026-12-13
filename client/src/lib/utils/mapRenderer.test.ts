import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	chooseMapRenderer,
	detectMapRenderer,
	hasHardwareWebGL2,
	rememberMapLibreFailure
} from './mapRenderer';

// Tests run in the node environment, so document, canvas and storage are fakes.

function fakeCanvas(gl: unknown) {
	const getContext = vi.fn(() => gl);
	return { canvas: { getContext } as unknown as HTMLCanvasElement, getContext };
}

function fakeGl() {
	const loseContext = vi.fn();
	const gl = {
		getExtension: vi.fn((name: string) => (name === 'WEBGL_lose_context' ? { loseContext } : null))
	};
	return { gl, loseContext };
}

const emptyStorage = { getItem: () => null };

describe('detectMapRenderer', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('returns leaflet during SSR (no document)', () => {
		const { canvas, getContext } = fakeCanvas(fakeGl().gl);
		expect(
			detectMapRenderer({
				search: '?map=maplibre',
				createCanvas: () => canvas,
				storage: emptyStorage
			})
		).toBe('leaflet');
		expect(getContext).not.toHaveBeenCalled();
	});

	describe('in a browser', () => {
		afterEach(() => {
			vi.unstubAllGlobals();
		});

		function browser() {
			vi.stubGlobal('document', {});
		}

		it('honours ?map=leaflet even when WebGL2 works', () => {
			browser();
			const { canvas } = fakeCanvas(fakeGl().gl);
			expect(
				detectMapRenderer({
					search: '?map=leaflet',
					createCanvas: () => canvas,
					storage: emptyStorage
				})
			).toBe('leaflet');
		});

		it('honours ?map=maplibre even without WebGL2 or after a failure', () => {
			browser();
			const { canvas, getContext } = fakeCanvas(null);
			expect(
				detectMapRenderer({
					search: '?foo=1&map=maplibre',
					createCanvas: () => canvas,
					storage: { getItem: () => '1' }
				})
			).toBe('maplibre');
			expect(getContext).not.toHaveBeenCalled();
		});

		it('ignores unknown ?map values', () => {
			browser();
			const { canvas } = fakeCanvas(null);
			expect(
				detectMapRenderer({
					search: '?map=webgpu',
					createCanvas: () => canvas,
					storage: emptyStorage
				})
			).toBe('leaflet');
		});

		it('returns leaflet when MapLibre already failed this session', () => {
			browser();
			const { canvas, getContext } = fakeCanvas(fakeGl().gl);
			const getItem = vi.fn(() => '1');
			expect(
				detectMapRenderer({ search: '', createCanvas: () => canvas, storage: { getItem } })
			).toBe('leaflet');
			expect(getItem).toHaveBeenCalledWith('mbm:maplibre-failed');
			expect(getContext).not.toHaveBeenCalled();
		});

		it('treats storage that throws as no failure recorded', () => {
			browser();
			const { canvas } = fakeCanvas(fakeGl().gl);
			const storage = {
				getItem: () => {
					throw new Error('SecurityError');
				}
			};
			expect(detectMapRenderer({ search: '', createCanvas: () => canvas, storage })).toBe(
				'maplibre'
			);
		});

		it('returns maplibre with hardware WebGL2 and releases the probe context', () => {
			browser();
			const { gl, loseContext } = fakeGl();
			const { canvas, getContext } = fakeCanvas(gl);
			expect(
				detectMapRenderer({ search: '', createCanvas: () => canvas, storage: emptyStorage })
			).toBe('maplibre');
			expect(getContext).toHaveBeenCalledWith('webgl2', { failIfMajorPerformanceCaveat: true });
			expect(loseContext).toHaveBeenCalledOnce();
		});

		it('returns maplibre when WEBGL_lose_context is missing', () => {
			browser();
			const { canvas } = fakeCanvas({ getExtension: () => null });
			expect(
				detectMapRenderer({ search: '', createCanvas: () => canvas, storage: emptyStorage })
			).toBe('maplibre');
		});

		it('returns leaflet when WebGL2 is unavailable or software-only', () => {
			browser();
			const { canvas } = fakeCanvas(null);
			expect(
				detectMapRenderer({ search: '', createCanvas: () => canvas, storage: emptyStorage })
			).toBe('leaflet');
		});

		it('returns leaflet when creating the canvas or context throws', () => {
			browser();
			expect(
				detectMapRenderer({
					search: '',
					createCanvas: () => {
						throw new Error('no canvas');
					},
					storage: emptyStorage
				})
			).toBe('leaflet');
			const canvas = {
				getContext: () => {
					throw new Error('blocked');
				}
			} as unknown as HTMLCanvasElement;
			expect(
				detectMapRenderer({ search: '', createCanvas: () => canvas, storage: emptyStorage })
			).toBe('leaflet');
		});

		it('uses location.search, sessionStorage and document.createElement by default', () => {
			const { gl } = fakeGl();
			const { canvas } = fakeCanvas(gl);
			const createElement = vi.fn(() => canvas);
			vi.stubGlobal('document', { createElement });
			vi.stubGlobal('location', { search: '' });
			vi.stubGlobal('sessionStorage', emptyStorage);
			expect(detectMapRenderer()).toBe('maplibre');
			expect(createElement).toHaveBeenCalledWith('canvas');

			vi.stubGlobal('location', { search: '?map=leaflet' });
			expect(detectMapRenderer()).toBe('leaflet');
		});
	});
});

describe('rememberMapLibreFailure', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('sets the failure key', () => {
		const setItem = vi.fn();
		rememberMapLibreFailure({ setItem });
		expect(setItem).toHaveBeenCalledWith('mbm:maplibre-failed', '1');
	});

	it('defaults to sessionStorage', () => {
		const setItem = vi.fn();
		vi.stubGlobal('sessionStorage', { setItem });
		rememberMapLibreFailure();
		expect(setItem).toHaveBeenCalledWith('mbm:maplibre-failed', '1');
	});

	it('swallows storage errors', () => {
		const storage = {
			setItem: () => {
				throw new Error('QuotaExceededError');
			}
		};
		expect(() => rememberMapLibreFailure(storage)).not.toThrow();
	});

	it('swallows a missing sessionStorage', () => {
		expect(() => rememberMapLibreFailure()).not.toThrow();
	});

	it('round-trips with detectMapRenderer', () => {
		vi.stubGlobal('document', {});
		const data = new Map<string, string>();
		const storage = {
			getItem: (k: string) => data.get(k) ?? null,
			setItem: (k: string, v: string) => void data.set(k, v)
		};
		const { canvas } = fakeCanvas(fakeGl().gl);
		expect(detectMapRenderer({ search: '', createCanvas: () => canvas, storage })).toBe('maplibre');
		rememberMapLibreFailure(storage);
		expect(detectMapRenderer({ search: '', createCanvas: () => canvas, storage })).toBe('leaflet');
	});
});

describe('chooseMapRenderer reasons', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	const workingCanvas = () => fakeCanvas(fakeGl().gl).canvas;
	const deadCanvas = () => fakeCanvas(null).canvas;

	it('reports ssr without a document', () => {
		expect(chooseMapRenderer({ createCanvas: workingCanvas, storage: emptyStorage })).toEqual({
			renderer: 'leaflet',
			reason: 'ssr'
		});
	});

	it('reports each browser-side reason', () => {
		vi.stubGlobal('document', {});
		const failed = { getItem: () => '1' };
		const threw = () => {
			throw new Error('no canvas');
		};

		expect(
			chooseMapRenderer({
				search: '?map=leaflet',
				createCanvas: workingCanvas,
				storage: emptyStorage
			})
		).toEqual({ renderer: 'leaflet', reason: 'forced' });
		expect(chooseMapRenderer({ search: '', createCanvas: workingCanvas, storage: failed })).toEqual(
			{
				renderer: 'leaflet',
				reason: 'previous-failure'
			}
		);
		expect(
			chooseMapRenderer({ search: '', createCanvas: workingCanvas, storage: emptyStorage })
		).toEqual({ renderer: 'maplibre', reason: 'hardware-webgl2' });
		expect(
			chooseMapRenderer({ search: '', createCanvas: deadCanvas, storage: emptyStorage })
		).toEqual({ renderer: 'leaflet', reason: 'no-hardware-webgl2' });
		expect(chooseMapRenderer({ search: '', createCanvas: threw, storage: emptyStorage })).toEqual({
			renderer: 'leaflet',
			reason: 'error'
		});
	});

	it('hasHardwareWebGL2 probes without throwing', () => {
		expect(hasHardwareWebGL2(workingCanvas)).toBe(false); // no document yet
		vi.stubGlobal('document', {});
		expect(hasHardwareWebGL2(workingCanvas)).toBe(true);
		expect(hasHardwareWebGL2(deadCanvas)).toBe(false);
		expect(
			hasHardwareWebGL2(() => {
				throw new Error('no canvas');
			})
		).toBe(false);
	});
});
