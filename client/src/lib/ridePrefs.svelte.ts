/**
 * The visitor's speed on flat ground, used by the route popover to estimate
 * how long each route would take them. Hills are worked in from that
 * (utils/rideTime.ts). Saved in localStorage like the theme choices.
 *
 * Kept in mph because the popover leads with miles; the speed control shows
 * km/h alongside.
 */
import { browser } from '$app/env';

export const RIDE_PREFS_KEY = 'mbm:ride';

export const MIN_SPEED_MPH = 5;
export const MAX_SPEED_MPH = 25;
export const SPEED_STEP_MPH = 0.5;
/** A relaxed recreational pace on mixed terrain. */
export const DEFAULT_SPEED_MPH = 12;

/** Clamped to the slider's range and snapped to its step; default for junk. */
export function normalizeSpeed(value: unknown): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SPEED_MPH;
	const clamped = Math.min(MAX_SPEED_MPH, Math.max(MIN_SPEED_MPH, value));
	return Math.round(clamped / SPEED_STEP_MPH) * SPEED_STEP_MPH;
}

export function readSpeed(storage?: Pick<Storage, 'getItem'>): number {
	try {
		const raw = (storage ?? localStorage).getItem(RIDE_PREFS_KEY);
		if (!raw) return DEFAULT_SPEED_MPH;
		return normalizeSpeed((JSON.parse(raw) as { speedMph?: unknown })?.speedMph);
	} catch {
		// Blocked storage or a corrupt value
		return DEFAULT_SPEED_MPH;
	}
}

export function writeSpeed(speedMph: number, storage?: Pick<Storage, 'setItem'>): void {
	try {
		(storage ?? localStorage).setItem(RIDE_PREFS_KEY, JSON.stringify({ speedMph }));
	} catch {
		// Storage can be blocked or full. The choice still applies for this visit.
	}
}

class RidePrefs {
	speedMph = $state(DEFAULT_SPEED_MPH);

	constructor() {
		if (browser) this.speedMph = readSpeed();
	}

	setSpeed(value: number) {
		this.speedMph = normalizeSpeed(value);
		if (browser) writeSpeed(this.speedMph);
	}
}

export const ridePrefs = new RidePrefs();
