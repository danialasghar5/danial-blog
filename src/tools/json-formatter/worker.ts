// Processes inputs over 1 MB off the main thread (TOOLS_ROADMAP.md §10.3). The widget runs
// the same processJson() inline for smaller inputs and when Workers are unavailable.
// processJson() enforces the 5 MB cap again here.
import { processJson, type JsonOptions } from './process.ts';

self.onmessage = (e: MessageEvent<{ id: number; payload: { text: string; options: JsonOptions } }>) => {
	const { id, payload } = e.data;
	try {
		self.postMessage({ id, result: processJson(payload.text, payload.options) });
	} catch (err) {
		self.postMessage({ id, error: String((err as Error).message) });
	}
};
