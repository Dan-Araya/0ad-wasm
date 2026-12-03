import fs from "node:fs";
import path from "node:path";
import { setup as configure, onEvent as track, save as saveNetwork } from "../35-entrega-http/red.mjs";
const browserMarks = [];

export function save(output) {
	saveNetwork(output);
	fs.writeFileSync(path.join(output, "reloj-chrome.json"), JSON.stringify(browserMarks, null, 2) + "\n");
}

let connection;
let injected = false;

export async function setup(send, context) {
	await configure(send, context);
	if (process.env.WASM_FAST_DIAGNOSTIC) {
		const profile = { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };
		await send("Network.emulateNetworkConditions", profile);
		fs.writeFileSync(path.join(context.output, "red-perfil.json"), JSON.stringify(profile) + "\n");
	}
	if (!process.env.WASM_FAIL_ASSET) return;
	connection = send;
	await send("Network.setCacheDisabled", { cacheDisabled: true });
	await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
		const match = Cache.prototype.match;
		Cache.prototype.match = function(request, options) {
			const path = decodeURIComponent(new URL(request, location.href).pathname);
			if (path === ${JSON.stringify("/assets" + process.env.WASM_FAIL_ASSET)}) return Promise.resolve();
			return match.call(this, request, options);
		};
	})()` });
	const asset = process.env.WASM_FAIL_ASSET.split("/").map(encodeURIComponent).join("/");
	await send("Fetch.enable", { patterns: [{ urlPattern: context.url.split("/index.html")[0] + "/assets" + asset + "?*" }] });
}

export function onEvent(method, params, ms) {
	track(method, params, ms);
	if (method === "Runtime.consoleAPICalled") {
		const marker = params.args[0]?.value;
		if (typeof marker === "string" && /startup ready|late group mainland-match ready|Start Game liberado|first native CRenderer frame|live match started|session command accepted/.test(marker))
			browserMarks.push({ marker, chrome_ms: params.timestamp, cdp_ms: Math.round(ms) });
	}
	if (method !== "Fetch.requestPaused") return;
	const { requestId } = params;
	if (injected) {
		connection("Fetch.continueRequest", { requestId });
		return;
	}
	injected = true;
	connection("Fetch.fulfillRequest", { requestId, responseCode: 503,
		responseHeaders: [{ name: "Cache-Control", value: "no-store" }] });
}
