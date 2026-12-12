<script lang="ts" >
	import { browser } from '$app/environment';
	import { onMount } from 'svelte';


	// Types for consent settings
	interface ConsentSettings {
		functionality_storage: 'granted' | 'denied';
		security_storage: 'granted' | 'denied';
		analytics_storage: 'granted' | 'denied';
		ad_storage: 'granted' | 'denied';
		ad_user_data: 'granted' | 'denied';
		ad_personalization: 'granted' | 'denied';
		personalization_storage: 'granted' | 'denied';
	}

	let isGtagReady = $state(false);
	let pendingConsentUpdate: ConsentSettings | null = null;

	// Wait for gtag to be ready
	function waitForGtag(): Promise<void> {
		return new Promise((resolve) => {
			const checkGtag = () => {
				if ((window as any).gtag && (window as any).dataLayer) {
					isGtagReady = true;
					resolve();
				} else {
					setTimeout(checkGtag, 100);
				}
			};
			checkGtag();
		});
	}

	// Update consent function with better error handling
	async function updateGoogleAnalyticsConsent(settings: ConsentSettings): Promise<void> {
		if (!browser) return;

		try {
			// If gtag isn't ready yet, store the settings to apply later
			if (!isGtagReady) {
				pendingConsentUpdate = settings;
				return;
			}

			// Apply the consent update
			if ((window as any).gtag) {
				(window as any).gtag('consent', 'update', settings);
			} else {
				console.warn('gtag function not available');
			}
		} catch (error) {
			console.error('Failed to update GA consent:', error);
		}
	}

	// Initialize and load stored consent
	onMount(async () => {
		if (!browser) return;

		try {
			// Make the consent updater globally available
			(window as any).updateGoogleAnalyticsConsent = updateGoogleAnalyticsConsent;

			// Wait for gtag to be ready before applying any stored consent
			await waitForGtag();

			// Apply any pending consent update
			if (pendingConsentUpdate) {
				await updateGoogleAnalyticsConsent(pendingConsentUpdate);
				pendingConsentUpdate = null;
			}

			// Load any stored consent from localStorage
			const stored = localStorage.getItem('userConsent');
			if (stored) {
				const settings = JSON.parse(stored);
				await updateGoogleAnalyticsConsent(settings);
			}
		} catch (error) {
			console.error('Failed to initialize Google Analytics:', error);
		}
	});
</script>
