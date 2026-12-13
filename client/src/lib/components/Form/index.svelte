<script lang="ts">
	/**
	 * GPX File Upload Form Component
	 *
	 * This component provides a user interface for uploading GPX route files, with client-side
	 * processing using WebAssembly for compression before submission to the server.
	 *
	 * Features:
	 * - Drag and drop file upload interface
	 * - Client-side validation for file type (.gpx)
	 * - WebAssembly-based compression to reduce file size
	 * - Visual feedback during upload process
	 * - Success/error handling with appropriate user messaging
	 */

	// Import WebAssembly loader and compression function
	import { decompressGpx, reduceCompressGpxWithStats, routePreview } from '@/wasm-loader';
	import RoutePreview from '@/components/map/RoutePreview.svelte';
	import {
		formatDistance,
		keptRange,
		maxTrimFor,
		unpackPreview,
		type PreviewPoint
	} from '@/utils/trim';

	// Import UI components and form handling utilities
	import { FormField } from '@/components/ui/form/';
	import type { SuperValidated, Infer } from 'sveltekit-superforms';
	import { superForm } from 'sveltekit-superforms';
	import FormButton from '@/components/ui/form/form-button.svelte';
	import { zodClient } from 'sveltekit-superforms/adapters/zod4';
	import { formSchema, type FormSchema } from './schema';
	import WasmLoader from '../WasmLoader.svelte';
	import { reportError } from '#lib/report.ts';
	import { formatBytes, percentSmaller } from '#lib/utils/fileSize.ts';
	import DataPolicy from '../DataPolicy.svelte';
	import DownloadGpxInstructions from '../DownloadGpxInstructions.svelte';
	import type { s3Obj } from '@/types';
	import { validateUploadedGpxFile } from '@/utils/gpx';
	import { v4 as uuidv4 } from 'uuid';
	import { cn } from '@/utils';
	import { routeIsInMichigan } from '#lib/utils/michigan.ts';
	import { OUTSIDE_MICHIGAN_MESSAGE } from '#lib/config/michigan.ts';
	// Trimmed, timestamp-free copy of a Marquette ride, offered in demo mode
	import sampleRideUrl from '#lib/data/sample-ride.gpx?url';

	interface Props {
		data: SuperValidated<Infer<FormSchema>>;
		instructionsS3Objs: s3Obj[];
		title?: string;
		/** Extra classes for the card (e.g. a darker background over the map) */
		class?: string;
		/** Show "Loading your map..." after upload. Off when the form is already on the map. */
		mapLoadingMessage?: boolean;
		/** Called with true when the route preview appears and false when it goes away */
		onPreviewChange?: (showing: boolean) => void;
		/** Demo mode (DEMO_MODE=true): uploads aren't stored, and a sample ride is offered */
		demo?: boolean;
		setGpxString: (newGpxString: string) => void;
		delayedSetGpxString: (newGpxString: string) => void;
	}
	/**
	 * Form data passed from the server-side load function
	 * Contains form validation schema and initial values
	 */
	const {
		data,
		instructionsS3Objs,
		delayedSetGpxString,
		setGpxString,
		title = 'Upload GPX Route',
		class: className = '',
		mapLoadingMessage = true,
		onPreviewChange,
		demo = false
	}: Props = $props();

	// Component state variables using Svelte 5 reactivity
	let selectedFileName = $state(''); // Name of the selected file
	let processedFileName = $state(''); // Name of the selected file after processing
	let uploadedGpxString = $state(''); // User's uploaded gpx string
	let showFullProcessedName = $state(false); // Determines whether to show the full or partial name of of the processed full in the form
	let isSubmitting = $state(false); // Whether the form is currently submitting
	let isDragging = $state(false); // Whether a file is being dragged over the drop zone
	let isValid = $state(true); // Whether the selected file is a valid GPX file
	let fileInputRef = $state<HTMLInputElement | null>(null); // Reference to the hidden file input
	let helperInputRef = $state<HTMLInputElement | null>(null); // File picker input (never submitted)
	let uploadSuccess = $state(false); // Whether the upload was successful
	let uploadMessage = $state(''); // Message to display to the user
	let wasmLoaded = $state(false); // Whether the WebAssembly module has loaded
	let showDataDialog = $state(false);
	let showMapLoadingLoader = $state(false);
	let sampleLoading = $state(false);

	// Route preview + privacy trimming
	let originalGpxText = $state.raw(''); // validated GPX text, never uploaded as-is
	let previewPoints = $state.raw<PreviewPoint[]>([]);
	let trimStart = $state(0); // metres hidden from the start of the route
	let trimEnd = $state(0); // metres hidden from the end of the route
	let isProcessing = $state(false); // wasm is (re)building the upload file
	// JSON of the wasm ride stats (duration etc.) for the file in #gpxFile; '' if none
	let rideStats = $state('');
	// Bytes of the file the visitor picked, and of the reduced file in #gpxFile
	let originalSize = $state<number | null>(null);
	let processedSize = $state<number | null>(null);
	const sizeSaving = $derived(
		originalSize !== null && processedSize !== null
			? percentSmaller(originalSize, processedSize)
			: null
	);
	let processSeq = 0; // ignores results from superseded slider changes
	let wasmFailed = $state(false);

	$effect(() => {
		onPreviewChange?.(previewPoints.length > 0 && !uploadSuccess);
	});

	const maxTrim = $derived(maxTrimFor(previewPoints));
	const routeLength = $derived(previewPoints.at(-1)?.dist ?? 0);
	const trimLeavesRoute = $derived(
		previewPoints.length === 0 || keptRange(previewPoints, trimStart, trimEnd) !== null
	);

	async function decompressGzipData(file: File, originalFileName: string) {
		const ds = new DecompressionStream('gzip');
		const decompressedStream = file.stream().pipeThrough(ds);

		const decompressedBlob = await new Response(decompressedStream).blob();
		const decompressedFile = new File([decompressedBlob], originalFileName, {
			type: originalFileName
		});
	}

	function openDataDialog(): void {
		showDataDialog = true;
	}

	/**
	 * Initialize the form with validation and lifecycle hooks
	 * This sets up form submission handling, validation, and result processing
	 */
	const form = superForm(data, {
		validators: zodClient(formSchema),
		onSubmit: () => {
			isSubmitting = true;
		},
		onResult: ({ result }) => {
			isSubmitting = false;

			if (result.type === 'success') {
				// Set success state
				uploadSuccess = true;
				uploadMessage = demo
					? "This is a demo, so your route isn't saved. It'll be gone when you leave the page."
					: 'Thank you! Your GPX route was successfully uploaded.';

				// Clear file input
				selectedFileName = '';
				if (fileInputRef) {
					fileInputRef.value = '';
				}
			} else if (result.type === 'failure') {
				uploadSuccess = false;

				// Check for rate limiting errors (status code 429)
				if (result.status === 429) {
					uploadMessage = 'You have made too many upload attempts. Please try again later.';
				}
				// Check for custom error message from server
				else if (result.data?.uploadResult?.message) {
					uploadMessage = result.data.uploadResult.message;
				}
				// Default error message
				else {
					uploadMessage = 'There was an error uploading your file.';
				}
			} else {
				uploadSuccess = false;
				uploadMessage = 'There was an error uploading your file.';
			}
		},
		onError: (error) => {
			isSubmitting = false;
			uploadSuccess = false;
			uploadMessage = 'There was an error uploading your file.';
		}
	});

	// Extract form utilities from the superForm instance
	const { enhance, errors, message } = form;

	/**
	 * Handle file selection from the file input
	 * Triggered when a user selects a file through the browser dialog
	 *
	 * @param event - The file input change event
	 */
	function handleFileChange(event: Event) {
		const input = event.target as HTMLInputElement;
		processFiles(input.files);
	}

	/**
	 * Process the selected GPX files
	 * This function:
	 * 1. Validates that the file is a GPX file
	 * 2. Compresses the file using WebAssembly if available
	 * 3. Updates the hidden form input with the processed file
	 *
	 * @param files - The FileList from the file input or drop event
	 */
	async function processFiles(files: ArrayLike<File> | null) {
		if (!files || files.length === 0) {
			selectedFileName = '';
			isValid = false;
			return;
		}

		const file = files[0];
		// Clear the picker so choosing the same file again still fires `change`
		if (helperInputRef) helperInputRef.value = '';

		selectedFileName = file.name;
		originalSize = file.size;
		processedSize = null;
		previewPoints = [];
		originalGpxText = '';
		processedFileName = '';
		processSeq++;
		isProcessing = false;
		if (fileInputRef) fileInputRef.value = '';

		let fileContent: string;

		try {
			// Validate file extension is .gpx
			const gpxValidationResponse = await validateUploadedGpxFile(file);

			isValid = gpxValidationResponse.success;
			fileContent = gpxValidationResponse.content;

			if (!isValid) {
				uploadMessage = gpxValidationResponse.error || 'Invalid GPX file content';
				return;
			}
		} catch (error) {
			// console.error('Error checking file content:', error);
			isValid = false;
			uploadMessage = 'Unable to validate file content';
			return;
		}

		if (!isValid) return;

		// Show the preview, then build the (untrimmed) upload file. The raw file
		// is never uploaded: if the route processor can't run, upload is blocked.
		try {
			originalGpxText = fileContent;
			const points = unpackPreview(await routePreview(fileContent));
			// The server checks this too; checking here saves a wasted upload
			if (!routeIsInMichigan(points)) {
				originalGpxText = '';
				isValid = false;
				uploadMessage = OUTSIDE_MICHIGAN_MESSAGE;
				return;
			}
			previewPoints = points;
			trimStart = 0;
			trimEnd = 0;
			uploadMessage = '';
		} catch (error) {
			previewPoints = [];
			originalGpxText = '';
			isValid = false;
			uploadMessage =
				error instanceof Error ? error.message : 'Could not read the route in this GPX file';
			return;
		}

		await buildUploadFile();
	}

	/**
	 * Reduces + compresses the GPX with the current trim settings and puts the
	 * result in the hidden #gpxFile input. Runs on file select and whenever a
	 * slider is released.
	 */
	async function buildUploadFile() {
		if (!originalGpxText) return;
		const seq = ++processSeq;
		isProcessing = true;

		try {
			rideStats = '';
			const { data: bytes, stats } = await reduceCompressGpxWithStats(
				originalGpxText,
				trimStart,
				trimEnd
			);
			if (seq !== processSeq) return; // a newer slider value is being processed
			// Sent alongside the file; the server checks it against what it stores
			rideStats = stats ? JSON.stringify(stats) : '';

			const compressedFile = new File([bytes], uuidv4() + '.gpx.gz', { type: 'application/gzip' });
			const formInput = document.getElementById('gpxFile') as HTMLInputElement | null;
			if (!formInput || typeof DataTransfer === 'undefined') {
				throw new Error('Your browser does not support file uploads from this page');
			}
			const dataTransfer = new DataTransfer();
			dataTransfer.items.add(compressedFile);
			formInput.files = dataTransfer.files;
			processedFileName = compressedFile.name;
			processedSize = compressedFile.size;

			// Show the stored (trimmed, reduced) route on the map after upload
			uploadedGpxString = await decompressGpx(bytes);
			uploadMessage = '';
		} catch (error) {
			if (seq !== processSeq) return;
			if (fileInputRef) fileInputRef.value = '';
			processedFileName = '';
			processedSize = null;
			uploadMessage = error instanceof Error ? error.message : 'Error processing GPX file';
			uploadSuccess = false;
		} finally {
			if (seq === processSeq) isProcessing = false;
		}
	}

	async function readFirstBytes(file: File, bytesToRead: number): Promise<ArrayBuffer> {
		return new Promise((resolve, reject) => {
			const reader = new FileReader();
			const blob = file.slice(0, bytesToRead);

			reader.onload = () => resolve(reader.result as ArrayBuffer);
			reader.onerror = () => reject(reader.error);
			reader.readAsArrayBuffer(blob);
		});
	}

	/** Demo mode: run the bundled sample ride through the same steps as a chosen file. */
	async function loadSampleRide() {
		sampleLoading = true;
		try {
			const res = await fetch(sampleRideUrl);
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const file = new File([await res.blob()], 'sample-ride.gpx', {
				type: 'application/gpx+xml'
			});
			await processFiles([file]);
		} catch (error) {
			console.error('Could not load the sample ride', error);
			uploadMessage = "The sample ride couldn't be loaded. Please try again.";
		} finally {
			sampleLoading = false;
		}
	}

	/**
	 * Clicking the drop zone opens the file picker. Links and buttons inside it
	 * do their own thing (a label already opens the picker, so handling it
	 * here too would open it twice).
	 */
	function handleZoneClick(event: MouseEvent) {
		if ((event.target as HTMLElement).closest('label, button, input')) return;
		helperInputRef?.click();
	}

	function handleZoneKeydown(event: KeyboardEvent) {
		if (event.target !== event.currentTarget) return;
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			helperInputRef?.click();
		}
	}

	/**
	 * Drag and drop event handlers
	 * These functions manage the visual state of the drop zone and handle file drops
	 */
	function handleDragEnter(event: DragEvent) {
		event.preventDefault();
		event.stopPropagation();
		isDragging = true;
	}

	function handleDragOver(event: DragEvent) {
		event.preventDefault();
		event.stopPropagation();
		isDragging = true;
	}

	function handleDragLeave(event: DragEvent) {
		event.preventDefault();
		event.stopPropagation();
		isDragging = false;
	}

	function handleDrop(event: DragEvent) {
		event.preventDefault();
		event.stopPropagation();
		isDragging = false;

		if (event.dataTransfer) {
			processFiles(event.dataTransfer.files);
		}
	}

	/**
	 * Reset the form to its initial state
	 * Used after a successful upload, or to clear an invalid file
	 */
	function resetForm() {
		uploadSuccess = false;
		isValid = true;
		uploadMessage = wasmFailed ? uploadMessage : '';
		selectedFileName = '';
		processedFileName = '';
		originalSize = null;
		processedSize = null;
		showFullProcessedName = false;
		originalGpxText = '';
		uploadedGpxString = '';
		rideStats = '';
		previewPoints = [];
		trimStart = 0;
		trimEnd = 0;
		processSeq++;
		isProcessing = false;
		if (fileInputRef) {
			fileInputRef.value = '';
		}
		if (helperInputRef) helperInputRef.value = '';
	}

	$effect(() => {
		if (uploadSuccess && uploadedGpxString) {
			showMapLoadingLoader = mapLoadingMessage;
			delayedSetGpxString(uploadedGpxString);
		}
	});
</script>

<!-- 
Main form container with backdrop blur effect
Uses a semi-transparent background to maintain contrast against map backgrounds
-->
<WasmLoader
	bind:loaded={wasmLoaded}
	autoLoad={true}
	onload={({ success, error }) => {
		if (!success || error) {
			reportError(error ?? new Error('Route processor (wasm) failed to load'), 'wasm');
			wasmFailed = true;
			uploadMessage =
				"Your browser couldn't load our route processor, so uploads are turned off. Please try a current version of Chrome, Firefox, Safari, or Edge.";
		}
	}}
/>

<DataPolicy bind:open={showDataDialog} />

<div
	class={cn(
		'my-auto h-min w-full max-w-md rounded-lg border border-orange-700/30 bg-black/30 p-6 shadow-xl backdrop-blur-sm',
		className
	)}
>
	<div class="mb-4 flex items-center justify-between">
		<h2 class="text-2xl font-light text-orange-400">{title}</h2>
		<div class="flex items-center gap-2">
			<DownloadGpxInstructions className={''} s3Imgs={instructionsS3Objs} />
		</div>
	</div>

	{#if demo}
		<p
			class="mb-4 rounded-md border border-orange-700/30 bg-orange-950/30 px-3 py-2 text-xs text-gray-300"
		>
			Demo: your route is shown on the map but not saved.
		</p>
	{/if}

	<!-- Success state displayed after successful upload -->
	{#if uploadSuccess}
		<div class="space-y-6">
			<div class="flex flex-col items-center justify-center py-8 text-center">
				<!-- Success icon -->
				<div class="mb-4 rounded-full bg-green-900/30 p-3">
					<svg
						class="h-12 w-12 text-green-400"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						aria-hidden="true"
					>
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M5 13l4 4L19 7"
						/>
					</svg>
				</div>
				<!-- Success message -->
				<h3 class="mb-2 text-xl font-medium text-green-400">
					{demo ? 'Your route is on the map' : 'Upload Successful!'}
				</h3>
				<p class="text-gray-300">{uploadMessage}</p>
				{#if !demo}
					<p class="mt-3 text-sm text-gray-400">Thank you for contributing to our project!</p>
				{/if}
			</div>

			<!-- Button to reset form and upload another file -->
			<button
				type="button"
				class="w-full rounded-md border border-orange-800 bg-orange-800/60 px-4 py-2 text-sm font-medium text-white
							shadow-md transition-all duration-200 ease-in-out hover:bg-orange-700/80 focus:ring-2
							focus:ring-orange-500/50 focus:ring-offset-1 focus:outline-none"
				onclick={resetForm}
			>
				{demo ? 'Try Another Route' : 'Upload Another Route'}
			</button>
		</div>
		<!-- Map loading message with purposeful delay -->
		{#if showMapLoadingLoader}
			<div
				class="mt-6 flex flex-col items-center justify-center rounded-lg border border-orange-700/30 bg-black/40 p-4 shadow-md backdrop-blur-sm"
			>
				<div class="mb-2 flex items-center justify-center">
					<span class="loader mr-3"></span>
					<span class="text-lg font-medium text-orange-400">Loading your map...</span>
				</div>
				<span class="text-sm text-gray-400"
					>Please wait while your route is processed and displayed.</span
				>
			</div>
		{/if}
		<!-- Form state for file selection and upload -->
	{:else}
		<form method="POST" use:enhance enctype="multipart/form-data" class="space-y-4">
			<FormField {form} name="gpxFile">
				<div>
					<!-- 
										Drag and drop file upload area
										Changes appearance based on drag state and file validity
									-->
					<div
						role="button"
						tabindex="0"
						aria-label={selectedFileName ? 'Choose a different GPX file' : 'Choose a GPX file'}
						class="mt-1 flex cursor-pointer flex-col items-center justify-center rounded-md border border-orange-700/40 p-6 transition-colors
											{isDragging ? 'border-orange-500 bg-orange-900/20' : 'hover:border-orange-500/60'} 
											{!isValid && selectedFileName ? 'border-red-500 bg-red-900/20' : ''}"
						ondragenter={handleDragEnter}
						ondragover={handleDragOver}
						ondragleave={handleDragLeave}
						ondrop={handleDrop}
						onclick={handleZoneClick}
						onkeydown={handleZoneKeydown}
					>
						<div class="flex flex-col items-center justify-center text-center">
							<!-- File upload icon that changes color based on drag/validity state -->
							<svg
								class="mx-auto h-12 w-12 {isDragging
									? 'text-orange-500'
									: 'text-orange-400/70'} {!isValid && selectedFileName ? 'text-red-500' : ''}"
								stroke="currentColor"
								fill="none"
								viewBox="0 0 48 48"
								aria-hidden="true"
							>
								<path
									d="M28 8H12a4 4 0 00-4 4v20m32-12v8m0 0v8a4 4 0 01-4 4H12a4 4 0 01-4-4v-4m32-4l-3.172-3.172a4 4 0 00-5.656 0L28 28M8 32l9.172-9.172a4 4 0 015.656 0L28 28m0 0l4 4m4-24h8m-4-4v8m-12 4h.02"
									stroke-width="2"
									stroke-linecap="round"
									stroke-linejoin="round"
								/>
							</svg>

							<!-- Dynamic text based on file selection state -->
							<div class="mt-2 flex flex-col text-sm text-gray-200 [&>p]:font-medium">
								{#if isDragging}
									<p>Drop your GPX file here</p>
								{:else if selectedFileName && !isValid}
									<p>We couldn't use that file.</p>
									<span class="mt-1">
										<label
											for="gpxFileHelper"
											class="cursor-pointer text-orange-400 hover:text-orange-300"
											>Choose another file</label
										>
										or
										<button
											type="button"
											class="text-orange-400 underline hover:text-orange-300"
											onclick={resetForm}>start over</button
										>
									</span>
								{:else if selectedFileName}
									<p class="mx-1 break-all">
										Your file: {selectedFileName}
									</p>
									<span class="mt-1">
										<label
											for="gpxFileHelper"
											class="cursor-pointer text-orange-400 hover:text-orange-300"
											>Choose a different file</label
										>
										or
										<button
											type="button"
											class="text-orange-400 underline hover:text-orange-300"
											onclick={resetForm}>remove it</button
										>
									</span>
								{:else}
									<span
										>Drop your GPX file here, or <label
											for="gpxFileHelper"
											class="cursor-pointer text-orange-400 hover:text-orange-300">browse</label
										></span
									>
								{/if}
								{#if processedFileName && !showFullProcessedName}
									<div class="mt-1 flex space-x-1">
										<p>Post-process:</p>
										<div class="flex">
											<p>{processedFileName.split('').slice(0, 13).join('')}</p>
											<button
												type="button"
												class="content"
												onclick={() => {
													showFullProcessedName = true;
												}}
											>
												<span class="subscript-btn-text">[...]</span>
											</button>
											<p>.gpx.gz</p>
										</div>
									</div>
								{/if}
								{#if processedFileName && showFullProcessedName}
									<p>
										Post-process:
										<span>{processedFileName}</span>
									</p>
								{/if}
								{#if originalSize !== null && processedSize !== null}
									<!-- Before/after size of what's actually uploaded; updates with the trim sliders -->
									<p class="file-sizes" class:updating={isProcessing}>
										<span class="sr-only">File size:</span>
										<span>{formatBytes(originalSize)}</span>
										<span aria-hidden="true">→</span>
										<span class="sr-only">after processing,</span>
										<span class="after">{formatBytes(processedSize)}</span>
										{#if sizeSaving !== null}
											<span class="saving">{sizeSaving}% smaller</span>
										{/if}
									</p>
								{/if}
								{#if !selectedFileName}
									<p class="mt-1 text-xs text-gray-400">GPX files only (max 10MB)</p>
									{#if demo}
										<button
											type="button"
											class="mt-3 text-orange-400 underline hover:text-orange-300 disabled:opacity-60"
											onclick={loadSampleRide}
											disabled={sampleLoading || wasmFailed}
										>
											{sampleLoading
												? 'Loading the sample ride...'
												: 'No GPX file? Try a sample ride'}
										</button>
									{/if}
								{/if}
							</div>
						</div>

						<!--
							Hidden file inputs:
							- gpxFile: the processed (trimmed, reduced) file that gets submitted
							- gpxFileHelper: opens the browser's file picker. It must NOT have a
							  `name`, or the browser submits the raw, untrimmed file too.
						-->
						<input
							type="file"
							id="gpxFile"
							name="gpxFile"
							accept=".gpx"
							class="hidden"
							bind:this={fileInputRef}
						/>
						<!-- Duration etc. measured from the original file before the reducer drops
						     its timestamps. The server only keeps it if it matches the stored file. -->
						<input type="hidden" name="rideStats" value={rideStats} />

						<input
							type="file"
							id="gpxFileHelper"
							accept=".gpx"
							class="hidden"
							bind:this={helperInputRef}
							onchange={handleFileChange}
						/>
					</div>
				</div>
			</FormField>

			<!-- Route preview with privacy trimming -->
			{#if previewPoints.length > 0}
				<div class="space-y-3">
					<RoutePreview points={previewPoints} {trimStart} {trimEnd} />
					<p class="text-xs text-gray-400">
						Hide the start and end of your ride so it doesn't show where you live or work. Grey
						dashed sections won't be uploaded. The orange part will be shown on our public map.
						Route length: {formatDistance(routeLength)}.
					</p>

					<div>
						<label for="trim-start" class="flex justify-between text-sm text-gray-200">
							<span>Hide start of route</span>
							<span class="text-orange-300">{formatDistance(trimStart)}</span>
						</label>
						<input
							id="trim-start"
							type="range"
							min="0"
							max={maxTrim}
							step="50"
							bind:value={trimStart}
							onchange={buildUploadFile}
							disabled={maxTrim === 0}
							class="w-full accent-orange-600"
						/>
					</div>

					<div>
						<label for="trim-end" class="flex justify-between text-sm text-gray-200">
							<span>Hide end of route</span>
							<span class="text-orange-300">{formatDistance(trimEnd)}</span>
						</label>
						<input
							id="trim-end"
							type="range"
							min="0"
							max={maxTrim}
							step="50"
							bind:value={trimEnd}
							onchange={buildUploadFile}
							disabled={maxTrim === 0}
							class="w-full accent-orange-600"
						/>
					</div>

					{#if !trimLeavesRoute}
						<p class="text-sm text-red-400">
							That hides the whole route. Move one of the sliders back a little.
						</p>
					{/if}
				</div>
			{/if}

			<!-- Validation error messages -->
			{#if $errors.gpxFile}
				<div class="text-sm text-red-400">{$errors.gpxFile}</div>
			{/if}

			{#if $message}
				<div class="text-sm text-red-400">{$message}</div>
			{/if}

			<!-- Custom error message from file processing -->
			{#if uploadMessage && !uploadSuccess}
				<div class="rounded-md border border-red-800/30 bg-red-900/20 p-3 text-sm text-red-400">
					{uploadMessage}
				</div>
			{/if}

			<!-- Submit button with loading state -->
			<div class="mt-6 flex flex-col items-center justify-end space-y-2">
				<FormButton
					class="w-full rounded-md border border-orange-800 bg-orange-800/60 px-4 py-2 text-sm font-medium text-white 
									shadow-md transition-all duration-200 ease-in-out hover:bg-orange-700/80 focus:ring-2
									focus:ring-orange-500/50 focus:ring-offset-1 focus:outline-none"
					disabled={!!(
						isSubmitting ||
						isProcessing ||
						wasmFailed ||
						!processedFileName ||
						!trimLeavesRoute ||
						(selectedFileName && !isValid)
					)}
				>
					{#if isSubmitting}
						<div
							class="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-solid border-current border-r-transparent align-[-0.125em]"
							aria-hidden="true"
						></div>
						Processing...
					{:else}
						Submit
					{/if}
				</FormButton>
				<div class="flex items-center gap-2 text-sm">
					<span class="text-gray-400"> By uploading, you agree to our </span>
					<button
						type="button"
						class="text-orange-400 underline hover:text-orange-300 focus:ring-2 focus:ring-orange-500/50 focus:outline-none"
						onclick={openDataDialog}
					>
						data usage policy
					</button>
				</div>
			</div>
		</form>
	{/if}
</div>

<style>
	.loader {
		width: 1.5rem;
		height: 1.5rem;
		border: 3px solid var(--color-border, #f59e42);
		border-top: 3px solid var(--color-primary, #ea580c);
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
		display: inline-block;
	}
	@keyframes spin {
		0% {
			transform: rotate(0deg);
		}
		100% {
			transform: rotate(360deg);
		}
	}

	.file-sizes {
		margin-top: 0.25rem;
		display: inline-flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: center;
		gap: 0.375rem;
		font-size: 0.75rem;
		color: #9ca3af;
		font-variant-numeric: tabular-nums;
		transition: opacity 150ms ease;
	}
	.file-sizes .after {
		color: #e5e7eb;
		font-weight: 600;
	}
	.file-sizes .saving {
		color: rgb(253 186 116);
	}
	/* Dimmed while a slider change rebuilds the file, so a stale number doesn't read as final */
	.file-sizes.updating {
		opacity: 0.5;
	}
</style>
