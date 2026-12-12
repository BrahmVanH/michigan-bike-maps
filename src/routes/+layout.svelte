<script lang="ts">
	// SEO is switched off while the site is in R&D and shouldn't be indexed.
	// To turn it back on, restore these two lines and remove the noindex
	// <meta> in app.html, X-Robots-Tag in hooks.server.ts and netlify.toml,
	// and static/robots.txt.
	// import Seo from '#lib/components/Seo.svelte';
	import ConsentBanner from '@/components/ConsentBanner.svelte';
	import Gtag from '@/components/Gtag.svelte';

	import '../app.css';

	let { children } = $props();
</script>

<Gtag />

<!-- <Seo /> -->
{@render children()}
<ConsentBanner />
