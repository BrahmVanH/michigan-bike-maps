import { RouteThemeOptions, colorStopVariants } from '@/config/map';

// Pure colour helpers, kept free of Leaflet/MapLibre imports so either map
// renderer can use them without pulling the other into its bundle.

const routeColorStops = {
	[RouteThemeOptions.ember]: colorStopVariants.default,
	[RouteThemeOptions.flame]: colorStopVariants.deep,
	[RouteThemeOptions.aquarelle]: colorStopVariants.aquarelleDark,
	[RouteThemeOptions.nebula]: colorStopVariants.iridescent,
	[RouteThemeOptions.frost]: colorStopVariants.winterDark,
	[RouteThemeOptions.midnight]: colorStopVariants.streetsNight
};

const getColorStopVariant = (routeTheme: RouteThemeOptions) => routeColorStops[routeTheme];

export const getColorFromElevation = (x: number, routeTheme: RouteThemeOptions) => {
	try {
		const colorStops = getColorStopVariant(routeTheme);

		x = Math.max(0, Math.min(1, x));

		let lowIndex = 0;
		for (let i = 1; i < colorStops.length; i++) {
			if (x <= colorStops[i].elevation) {
				lowIndex = i - 1;
				break;
			}
		}

		const lowStop = colorStops[lowIndex];
		const highStop = colorStops[lowIndex + 1];

		const rangeFactor = (x - lowStop.elevation) / (highStop.elevation - lowStop.elevation);

		const lowRGB = lowStop.color.match(/\d+/g)!.map(Number);
		const highRGB = highStop.color.match(/\d+/g)!.map(Number);

		const adjustedFactor = Math.pow(rangeFactor, 0.7);
		// console.log('Adjusted factor:', adjustedFactor); // Debugging statement

		const r = Math.round(lowRGB[0] + (highRGB[0] - lowRGB[0]) * adjustedFactor);
		const g = Math.round(lowRGB[1] + (highRGB[1] - lowRGB[1]) * adjustedFactor);
		const b = Math.round(lowRGB[2] + (highRGB[2] - lowRGB[2]) * adjustedFactor);

		const saturationBoost = 0.8; // Adjust this value to increase/decrease vibrancy
		const maxChannel = Math.max(r, g, b);
		const minChannel = Math.min(r, g, b);
		const delta = maxChannel - minChannel;

		if (delta !== 0) {
			const saturationAdjusted = [r, g, b].map((channel) => {
				const distanceFromMax = maxChannel - channel;
				return Math.round(
					Math.max(0, Math.min(255, channel + distanceFromMax * (saturationBoost - 1)))
				);
			});
			// console.log('Saturation adjusted color:', saturationAdjusted); // Debugging statement
			return `rgb(${saturationAdjusted[0]}, ${saturationAdjusted[1]}, ${saturationAdjusted[2]})`;
		}
		// console.log('Color:', `rgb(${r}, ${g}, ${b})`); // Debugging statement
		return `rgb(${r}, ${g}, ${b})`;
	} catch (error) {
		// console.error('Error in getColorFromElevation:', error); // Error handling
		return 'rgb(0, 0, 0)'; // Return a default color in case of error
	}
};
