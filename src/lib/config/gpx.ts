export const maxSize = 50 * 1024 * 1024; // 50MB decompressed

// Max size of the file actually POSTed to the server (compressed or raw)
export const maxUploadSize = 10 * 1024 * 1024; // 10MB

// Matches the point limit enforced by the wasm reducer
export const maxPoints = 100_000;

// Creator attribute written by the wasm reducer (see reduce.rs)
export const reducedCreator = 'michiganbikemaps.com';

// Content patterns rejected by both the browser and server checks
export const suspiciousPatterns = [
	/<script/i,
	/javascript:/i,
	/vbscript:/i,
	// Event handler attributes (onload= etc.) inside a tag. Needs the space or /
	// before "on" so words like standalone="no" in the XML declaration don't match.
	/<[^>]*[\s/]on\w+\s*=/i,
	/<iframe/i,
	/<object/i,
	/<embed/i
];
