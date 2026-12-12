/**
 * Upload form load + action, shared by the map page (/) and /upload.
 * The form posts to whichever page it's rendered on.
 */
import { superValidate } from 'sveltekit-superforms';
import { formSchema } from '@/components/Form/schema';
import { fail, type Actions, type ServerLoad } from '@sveltejs/kit';
import { zod } from 'sveltekit-superforms/adapters/zod4';
import { getPresignedUrlsforDirectory, uploadGPXFile } from '@/API';
import { v4 as uuidv4 } from 'uuid';
import { checkUploadRateLimit, setupRateLimiter } from '@/rateLimiter';
import { prepareGpxForStorage } from '#lib/server/gpx.ts';
import { maxUploadSize } from '#lib/config/gpx.ts';
import type { s3Obj } from '@/types';
import { demoMode } from '#lib/server/demo.ts';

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
	return { form, instructionsImgObjs, demo: demoMode };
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

		// gpxFile is the only field; drop it so superforms doesn't try to
		// serialize a File back to the client
		formData.delete('gpxFile');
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
		if (demoMode || import.meta.env.DEV || import.meta.env.MODE === 'prev') {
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
