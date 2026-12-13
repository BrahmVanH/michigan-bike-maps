/**
 * Upload form load + action, shared by the map page (/) and /upload.
 * The form posts to whichever page it's rendered on.
 */
import { superValidate } from 'sveltekit-superforms';
import { formSchema } from '@/components/Form/schema';
import { fail, type Actions, type ServerLoad } from '@sveltejs/kit';
import { zod } from 'sveltekit-superforms/adapters/zod4';
import { getPresignedUrlsforDirectory, routeMetaIsLocal, saveRouteMeta, uploadGPXFile } from '@/API';
import { v4 as uuidv4 } from 'uuid';
import { checkUploadRateLimit, setupRateLimiter } from '@/rateLimiter';
import { prepareGpxForStorage, type PreparedGpx } from '#lib/server/gpx.ts';
import { storageKeyFor } from '#lib/server/publicRoutes.ts';
import { maxUploadSize } from '#lib/config/gpx.ts';
import type { s3Obj } from '@/types';
import { isDemo } from '#lib/server/demo.ts';
import { checkRideStats } from '#lib/server/rideStats.ts';
import { reportError } from '#lib/report.ts';

/**
 * Writes the stats row for a stored file. Never throws: the file is already
 * in S3, so a failure here only means the route shows without stats until
 * the backfill script fills it in.
 */
async function recordRouteMeta(
	fileName: string,
	prepared: Extract<PreparedGpx, { ok: true }>,
	rideStatsField: unknown
): Promise<void> {
	if (!prepared.stats) return;
	const check = checkRideStats(rideStatsField, prepared.stats);
	// Not sending stats (no timestamps, the raw-file fallback) is normal; a
	// mismatch is worth knowing about
	if (!check.ok && !check.missing) {
		console.warn(`[upload] ignoring ride stats for ${fileName}: ${check.reason}`);
	}
	try {
		await saveRouteMeta({
			id: fileName.replace(/\.gpx\.gz$/, ''),
			s3Key: storageKeyFor(fileName, prepared.format),
			format: prepared.format,
			createdAt: new Date().toISOString(),
			...prepared.stats,
			...(check.ok ? check.duration : {})
		});
	} catch (err) {
		console.error(`[upload] saving route stats failed for ${fileName}`, err);
		reportError(err, 'upload.stats');
	}
}

export const uploadLoad = (async (event) => {
	// Sets the signed cookie the cookie rate limiter checks on submit
	await setupRateLimiter(event);

	const instructionsS3Dir = 'instructions';

	let instructionsImgObjs: s3Obj[] = [];
	try {
		instructionsImgObjs = await getPresignedUrlsforDirectory(instructionsS3Dir);
	} catch (err) {
		console.error('Error fetching instructions images from s3', err);
		instructionsImgObjs = [];
	}

	const form = await superValidate(zod(formSchema));
	return { form, instructionsImgObjs, demo: isDemo(event.cookies) };
}) satisfies ServerLoad;

export const uploadActions = {
	default: async (event) => {
		const limit = await checkUploadRateLimit(event);
		if (limit !== 'ok') {
			const form = await superValidate(zod(formSchema));
			return fail(limit === 'limited' ? 429 : 503, {
				form,
				uploadResult: {
					success: false,
					message:
						limit === 'limited'
							? 'Too many upload attempts. Please try again later.'
							: 'Uploads are temporarily unavailable. Please try again later.'
				}
			});
		}

		const formData = await event.request.formData();
		const gpxFile = formData.get('gpxFile');
		// Browser-computed duration etc. (wasm). Unverified; see server/rideStats.ts
		const rideStatsField = formData.get('rideStats');

		// Only gpxFile is in the schema; drop the extra fields so superforms
		// doesn't try to serialize a File back to the client
		formData.delete('gpxFile');
		formData.delete('rideStats');
		const form = await superValidate(formData, zod(formSchema));

		if (!(gpxFile instanceof File) || gpxFile.size === 0) {
			form.errors.gpxFile = ['Please upload a GPX file'];
			return fail(400, { form });
		}

		if (gpxFile.size > maxUploadSize) {
			form.errors.gpxFile = [`File exceeds maximum size of ${maxUploadSize / 1024 / 1024}MB`];
			return fail(400, { form });
		}

		const prepared = prepareGpxForStorage(Buffer.from(await gpxFile.arrayBuffer()));
		if (!prepared.ok) {
			const message =
				prepared.code === 'outside-michigan'
					? prepared.error
					: `Invalid GPX file: ${prepared.error}`;
			return fail(400, { form, uploadResult: { success: false, message } });
		}

		const fileName = uuidv4() + '.gpx.gz';

		// Dev, preview and demo mode stop here: same response, nothing stored
		const demoMode = isDemo(event.cookies);
		if (demoMode || import.meta.env.DEV || import.meta.env.MODE === 'prev') {
			// Against DynamoDB Local, still write the stats row so the write
			// path can be tested. Never in demo mode or against real AWS.
			if (!demoMode && routeMetaIsLocal) await recordRouteMeta(fileName, prepared, rideStatsField);
			return {
				form,
				uploadResult: {
					success: true,
					fileName,
					size: prepared.body.length,
					format: prepared.format,
					message: demoMode
						? 'Demo mode: file checked but not stored'
						: 'Mock file upload to S3 successfully executed',
					s3Status: 200
				}
			};
		}

		try {
			const uploadResult = await uploadGPXFile(fileName, prepared.body, prepared.format);
			await recordRouteMeta(fileName, prepared, rideStatsField);

			return {
				form,
				uploadResult: {
					success: true,
					fileName,
					size: prepared.body.length,
					format: prepared.format,
					message: 'File uploaded to S3 successfully',
					s3Status: uploadResult.$metadata.httpStatusCode
				}
			};
		} catch (error) {
			console.error('Error uploading GPX to S3:', error);
			reportError(error, 'upload.s3', { format: prepared.format, bytes: prepared.body.length });

			return fail(500, {
				form,
				uploadResult: {
					success: false,
					message: 'Failed to upload file. Please try again later.'
				}
			});
		}
	}
} satisfies Actions;
