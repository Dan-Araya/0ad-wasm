import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const requests = new Map();
const pendingStatuses = new Map();
let origin;

export async function setup(send, context) {
	origin = new URL(context.url).origin;
	await send("Network.setCacheDisabled", { cacheDisabled: false });
	const profile = {
		offline: false, latency: 20, downloadThroughput: 12_500_000,
		uploadThroughput: 2_500_000, connectionType: "ethernet",
	};
	await send("Network.emulateNetworkConditions", profile);
	await send("Emulation.setFocusEmulationEnabled", { enabled: true });
	fs.writeFileSync(path.join(context.output, "red-perfil.json"), JSON.stringify(profile, null, 2) + "\n");
}

export function onEvent(method, params, ms) {
	const id = params?.requestId;
	if (!id || !method.startsWith("Network.")) return;
	if (method === "Network.requestWillBeSent") {
		if (new URL(params.request.url).origin !== origin) return;
		const request = { url: params.request.url, type: params.type, start: ms, chromeStart: params.timestamp, headers: params.request.headers };
		requests.set(id, request);
		if (pendingStatuses.has(id)) request.http = pendingStatuses.get(id);
	} else if (method === "Network.responseReceivedExtraInfo") {
		const http = { status: params.statusCode, headers: params.headers };
		pendingStatuses.set(id, http);
		const request = requests.get(id);
		if (request) request.http = http;
	}
	const request = requests.get(id);
	if (!request) return;
	if (method === "Network.requestServedFromCache") request.cache = true;
	if (method === "Network.responseReceived") {
		const { status, mimeType, headers, protocol, fromDiskCache, fromServiceWorker, timing } = params.response;
		Object.assign(request, { headersAt: ms, chromeHeaders: params.timestamp, timing, status, mimeType, responseHeaders: headers, protocol, fromDiskCache, fromServiceWorker });
	}
	if (method === "Network.loadingFinished")
		Object.assign(request, { end: ms, chromeEnd: params.timestamp, transferred: params.encodedDataLength });
	if (method === "Network.loadingFailed") Object.assign(request, { end: ms, chromeEnd: params.timestamp, error: params.errorText });
}

export function save(output) {
	const rows = [...requests.values()].map(request => {
		if (new URL(request.url).pathname.startsWith("/assets/")) {
			delete request.headers;
			delete request.responseHeaders;
			if (request.http) request.http = { status: request.http.status };
		}
		return request;
	});
	fs.writeFileSync(path.join(output, "peticiones.jsonl.gz"),
		gzipSync(rows.map(row => JSON.stringify(row)).join("\n") + "\n"));
}
