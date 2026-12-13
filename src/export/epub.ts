import {
	downloadAndReplaceImages,
	type ImageProgress,
} from "./image-processor.ts";
import { renderThreadMarkdown } from "./markdown-document.ts";
import { isPandocAvailable } from "./pdf.ts";

export type EpubProgress = ImageProgress;

export class EpubMemoryError extends Error {}

export interface EpubVolume {
	data: Uint8Array;
	startSection: number;
	endSection: number;
}

export interface EpubVolumeResult {
	volumes: EpubVolume[];
	oversizedSectionIndexes: number[];
	memorySectionIndexes?: number[];
}

type EpubRenderer = (
	markdown: string,
	title: string,
) => Promise<Uint8Array | null>;

export async function generateEpubVolumes(
	preamble: string,
	sections: readonly string[],
	title: string,
	maxBytes: number,
	render: EpubRenderer = generateEpub,
	sectionOffset = 0,
): Promise<EpubVolumeResult> {
	const volumes: EpubVolume[] = [];
	const oversizedSectionIndexes: number[] = [];
	const memorySectionIndexes: number[] = [];
	let memoryFailure = false;

	async function renderCandidate(
		start: number,
		end: number,
	): Promise<Uint8Array | null> {
		let data: Uint8Array | null;
		try {
			data = await render(
				renderThreadMarkdown(preamble, sections.slice(start, end)),
				title,
			);
		} catch (error) {
			if (error instanceof EpubMemoryError) {
				memoryFailure = true;
				return null;
			}
			throw error;
		}
		if (!data) {
			throw new Error("EPUB volume conversion failed");
		}
		return data.length <= maxBytes ? data : null;
	}

	async function renderRange(start: number, end: number): Promise<void> {
		memoryFailure = false;
		const data = await renderCandidate(start, end);
		if (data) {
			volumes.push({
				data,
				startSection: sectionOffset + start,
				endSection: sectionOffset + end,
			});
			return;
		}
		if (end - start === 1) {
			(memoryFailure ? memorySectionIndexes : oversizedSectionIndexes).push(
				sectionOffset + start,
			);
			return;
		}

		const middle = start + Math.floor((end - start) / 2);
		await renderRange(start, middle);
		await renderRange(middle, end);
	}

	if (sections.length > 0) await renderRange(0, sections.length);
	return { volumes, oversizedSectionIndexes, memorySectionIndexes };
}

/**
 * Convert markdown to EPUB using pandoc.
 * Returns the EPUB as a Uint8Array, or null if conversion fails.
 */
export async function convertMarkdownToEpub(
	markdown: string,
	title?: string,
): Promise<Uint8Array | null> {
	try {
		const command = new Deno.Command("pandoc", {
			args: [
				"+RTS",
				"-M192m",
				"-RTS",
				"-f",
				"markdown",
				"-t",
				"epub3",
				"--metadata",
				`title=${title || "Thread Export"}`,
			],
			stdin: "piped",
			stdout: "piped",
			stderr: "piped",
		});

		console.log("Markdown is ready to be converted to EPUB");

		const process = command.spawn();

		// Write markdown to stdin with error handling
		const encoder = new TextEncoder();
		const output = process.output();
		let writeError: unknown;
		try {
			const writer = process.stdin.getWriter();
			await writer.write(encoder.encode(markdown));
			await writer.close();
		} catch (stdinError) {
			writeError = stdinError;
		}

		const { success, stdout, stderr, code, signal } = await output;

		if (!success) {
			const errorText = new TextDecoder().decode(stderr);
			console.error("Pandoc EPUB conversion failed:", {
				code,
				signal,
				stderr: errorText,
				writeError,
			});
			if (
				errorText.includes("Heap exhausted") ||
				code === 137 ||
				signal === "SIGKILL"
			) {
				throw new EpubMemoryError("Pandoc EPUB memory exhausted");
			}
			return null;
		}

		if (writeError) {
			console.error("Failed to write to pandoc stdin:", writeError);
			return null;
		}
		console.log("Pandoc EPUB conversion has been completed");
		return stdout;
	} catch (error) {
		if (error instanceof EpubMemoryError) throw error;
		console.error("Failed to run pandoc for EPUB:", error);
		return null;
	}
}

/**
 * Generate an EPUB from markdown content.
 * Downloads images to local cache and converts to EPUB using pandoc.
 * Returns null if pandoc is not available or conversion fails.
 */
export async function generateEpub(
	markdown: string,
	title: string,
	onProgress?: (progress: EpubProgress) => void,
): Promise<Uint8Array | null> {
	// Check if pandoc is available
	if (!(await isPandocAvailable())) {
		console.log("Pandoc not available, skipping EPUB generation");
		return null;
	}

	// Download images and replace URLs with local paths
	// Re-using the logic from pdf-generator as it does exactly what we need
	const markdownWithLocalImages = await downloadAndReplaceImages(
		markdown,
		onProgress,
		{
			// Fail fast for EPUB images - if we can't get them quickly,
			// we'll just fall back to the remote URL (which is what returning null does)
			retries: 1,
			timeoutMs: 5000,
			fallbackToLink: true,
		},
	);

	// Convert to EPUB
	onProgress?.({
		phase: "converting",
		current: 1,
		total: 1,
	});

	return await convertMarkdownToEpub(markdownWithLocalImages, title);
}
