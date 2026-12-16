import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";
import { buildGeminiSearchRequest, parseGeminiSearchResponse, callGeminiSearch } from "./gemini-search.mjs";

const checks = [];
const check = async (name, fn) => { await fn(); checks.push(name); };
const cfg = { provider: "gemini", model: "gemini-4-hydrogen", key: "TEST_KEY_ONLY", system: "简短回答", timeout: 60, policy: "Proxy", maxTokens: 2048 };
const messages = [{ role: "user", parts: [{ type: "text", text: "今天的新闻" }] }];
const fixture = { candidates: [{ finishReason: "STOP", content: { parts: [{ thought: true, text: "secret reasoning" }, { text: "测试回答" }] }, groundingMetadata: { webSearchQueries: ["今天新闻"], groundingChunks: [{ web: { title: "Example", uri: "https://example.com/news" } }], searchEntryPoint: { renderedContent: "<div>Google Search</div>" } } }] };
const response = body => ({ status: 200, body: JSON.stringify(body) });
await check("native endpoint, auth, search tool, timeout, policy and output budget", () => {
  const req = buildGeminiSearchRequest(cfg, messages);
  assert.equal(req.url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent");
  assert.equal(req.headers["x-goog-api-key"], cfg.key);
  assert.ok(!req.url.includes(cfg.key));
  assert.equal(req.timeout, 60); assert.equal(req.policy, "Proxy");
  const body = JSON.parse(req.body);
  assert.deepEqual(body.tools, [{ google_search: {} }]);
  assert.deepEqual(body.generationConfig, { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: "LOW" } });
});
await check("multi-turn roles and inline image conversion", () => {
  const req = buildGeminiSearchRequest(cfg, [...messages, { role: "assistant", parts: [{ type: "text", text: "前文" }] }, { role: "user", parts: [{ type: "image", mime: "image/jpeg", data: "QUJDRA==" }] }]);
  const body = JSON.parse(req.body);
  assert.equal(body.contents[1].role, "model");
  assert.deepEqual(body.contents[2].parts[0], { inlineData: { mimeType: "image/jpeg", data: "QUJDRA==" } });
});
await check("sources and actual search marker; thoughts are excluded", () => {
  const result = parseGeminiSearchResponse(response(fixture));
  assert.match(result.text, /已联网搜索/); assert.match(result.text, /https:\/\/example.com\/news/);
  assert.ok(!result.text.includes("secret reasoning")); assert.equal(result.searched, true);
});
await check("no search metadata never claims search", () => {
  const plain = { candidates: [{ content: { parts: [{ text: "你好" }] } }] };
  assert.match(parseGeminiSearchResponse(response(plain)).text, /本次未触发联网搜索/);
});
await check("source URLs filtered and deduplicated", () => {
  const f = structuredClone(fixture);
  f.candidates[0].groundingMetadata.groundingChunks.push({ web: { uri: "javascript:alert(1)" } }, f.candidates[0].groundingMetadata.groundingChunks[0]);
  const r = parseGeminiSearchResponse(response(f));
  assert.ok(!r.text.includes("javascript:")); assert.equal(r.text.split("https://example.com/news").length, 2);
});
await check("HTTP errors do not echo credentials", () => {
  assert.throws(() => parseGeminiSearchResponse({ status: 403, body: JSON.stringify({ error: { status: "PERMISSION_DENIED", message: cfg.key } }) }), error => /403/.test(error.message) && !error.message.includes(cfg.key));
});
await check("non-JSON, blocked and truncated replies fail visibly", () => {
  assert.throws(() => parseGeminiSearchResponse({ status: 502, body: "<html>bad gateway</html>" }), /非 JSON/);
  assert.throws(() => parseGeminiSearchResponse(response({ promptFeedback: { blockReason: "SAFETY" } })), /没有返回/);
  assert.throws(() => parseGeminiSearchResponse(response({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "partial" }] } }] })), /MAX_TOKENS/);
});
await check("network failure doesn't leak a key or silently fall back", async () => {
  await assert.rejects(callGeminiSearch(cfg, messages, {}, async () => { throw new Error(cfg.key); }), e => !e.message.includes(cfg.key) && /连不上/.test(e.message));
});

const bundle = await fs.readFile(new URL("../SiriLLM.request.search.js", import.meta.url), "utf8");
const argString = values => Object.entries(values).map(([k, v]) => `${k}="${v}"`).join("&");
const input = text => ({ input: [{ type: "message", message: { role: "user", content: [{ type: "text", text }] } }] });
async function run({ values = {}, body = input("今天新闻"), headers = { "User-Agent": "Siri/1.0" }, reply = fixture, status = 200, store = new Map(), url = "https://prod-yabuli.qianwen.com/v1/sessions/responses", shadowrocket = false } = {}) {
  const calls = [], logs = [], done = [];
  let resolve;
  const finished = new Promise(r => resolve = r);
  const client = {};
  for (const verb of ["get", "post", "put", "delete", "head", "options", "patch"]) client[verb] = (req, callback) => {
    calls.push(req);
    const payload = typeof reply === "function" ? reply(req, calls.length) : reply;
    callback(null, { status, headers: { "Content-Type": "application/json" } }, JSON.stringify(payload));
  };
  const sandbox = {
    console: { log: (...args) => logs.push(args.join(" ")) }, setTimeout, clearTimeout,
    ...(shadowrocket ? { $rocket: true } : { $environment: { system: "iOS", "surge-version": "5.99" } }),
    $script: { name: "test", type: "http-request", startTime: Date.now() / 1000 },
    $persistentStore: { read: key => store.get(key) ?? null, write: (value, key) => { store.set(key, value); return true; } },
    $httpClient: client, $notification: { post() {} },
    $argument: argString({ Provider: "gemini", GeminiKey: cfg.key, GeminiModel: cfg.model, ImageProvider: "", ...values }),
    $request: { url, method: "POST", headers, body: JSON.stringify(body) },
    $done: payload => { done.push(payload); resolve(payload); },
  };
  vm.runInNewContext(bundle, sandbox, { timeout: 3000 });
  const out = await Promise.race([finished, new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error("bundle timed out")), 3000); timer.unref?.(); })]);
  assert.equal(done.length, 1);
  const frames = out.response?.body.split("\n\n").filter(Boolean).map(block => JSON.parse(block.split("\n").find(x => x.startsWith("data: ")).slice(6))) ?? [];
  const raw = frames.filter(x => x.type.endsWith("text.value.delta")).map(x => x[x.type].delta).join("");
  return { out, calls, logs, store, frames, answer: raw ? JSON.parse(raw) : null };
}
await check("complete Surge bundle returns grounded answer as Siri SSE", async () => {
  const result = await run();
  assert.match(result.answer.content, /已联网搜索/);
  assert.match(result.calls[0].url, /:generateContent$/);
  assert.equal(result.frames.at(-1).type, "session.response.done");
  assert.ok(!result.logs.join("").includes(cfg.key));
});
await check("Shadowrocket globals also use native search", async () => {
  const result = await run({ shadowrocket: true });
  assert.match(result.answer.content, /已联网搜索/);
  assert.match(result.calls[0].url, /:generateContent$/);
});
await check("follow-up retains conversation and native model roles", async () => {
  const first = await run();
  const session = first.frames.find(f => f.type === "session.created")["session.created"].id;
  const next = await run({ store: first.store, url: `https://prod-yabuli.qianwen.com/v1/sessions/${session}/responses`, body: input("再详细说说") });
  const content = JSON.parse(next.calls[0].body).contents;
  assert.deepEqual(content.map(x => x.role), ["user", "model", "user"]);
  assert.equal(content.at(-1).parts[0].text, "再详细说说");
});
await check("non-Gemini providers keep upstream route", async () => {
  const r = await run({ values: { Provider: "grok", GrokKey: "fake", GrokModel: "grok-test" }, reply: { choices: [{ message: { content: "original" } }] } });
  assert.equal(r.answer.content, "original"); assert.match(r.calls[0].url, /api.x.ai/);
});
await check("drawing enabled retains native Google Search and exposes drawing function", async () => {
  const r = await run({ values: { ImageProvider: "gemini" } });
  assert.match(r.calls[0].url, /models\/gemini-4-hydrogen:generateContent$/);
  const request = JSON.parse(r.calls[0].body);
  assert.equal(request.tools[1].functionDeclarations[0].name, "generate_image");
  assert.equal(request.toolConfig.includeServerSideToolInvocations, true);
  assert.deepEqual(request.tools[0], { google_search: {} });
  assert.match(r.answer.content, /已联网搜索/);
  assert.equal(r.calls.length, 1, "普通搜索不能触发绘图");
});
const drawingCall = { candidates: [{ finishReason: "STOP", content: { parts: [{ functionCall: { name: "generate_image", args: { prompt: "A cat", caption: "一只猫" } }, thoughtSignature: "fake-signature" }] } }] };
await check("tool-only responses work without assistant text or thought leakage", () => {
  const r = parseGeminiSearchResponse(response(drawingCall));
  assert.equal(r.text, "");
  assert.deepEqual(r.toolCalls, [{ name: "generate_image", arguments: { prompt: "A cat", caption: "一只猫" } }]);
});
await check("undeclared drawing and unknown/malformed function calls are rejected", async () => {
  await assert.rejects(callGeminiSearch(cfg, messages, {}, async () => response(drawingCall)), /未启用/);
  const bad = structuredClone(drawingCall);
  bad.candidates[0].content.parts[0].functionCall.name = "run_shell";
  assert.throws(() => parseGeminiSearchResponse(response(bad)), /不支持/);
  bad.candidates[0].content.parts[0].functionCall = { name: "generate_image", args: { prompt: {} } };
  assert.throws(() => parseGeminiSearchResponse(response(bad)), /格式无效/);
});
await check("full drawing flow sends image prompt, caches bytes and returns Siri image events", async () => {
  // A valid tiny PNG fixture, not an image-generation API call.
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jp1sAAAAASUVORK5CYII=";
  const r = await run({ shadowrocket: true, values: { ImageProvider: "gemini", ImageModel: "image-test" }, reply: (req, n) => n === 1 ? drawingCall : { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: png } }] } }] } });
  assert.equal(r.calls.length, 2);
  assert.match(r.calls[1].url, /models\/image-test:generateContent$/);
  assert.equal(JSON.parse(r.calls[1].body).contents[0].parts[0].text, "A cat");
  assert.ok(r.frames.some(f => f.type.endsWith("image_generator_call.images[].added")));
  assert.ok([...r.store.keys()].some(k => k.startsWith("SiriLLMImage_")));
});
await check("third-party drawing provider can coexist with Gemini search", async () => {
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jp1sAAAAASUVORK5CYII=";
  const r = await run({ values: { ImageProvider: "relay", RelayURL: "https://images.example.com/v1", RelayKey: "fake-image-key", ImageModel: "img" }, reply: (req, n) => n === 1 ? drawingCall : { data: [{ b64_json: png }] } });
  assert.equal(r.calls.length, 2);
  assert.equal(r.calls[1].url, "https://images.example.com/v1/images/generations");
  assert.ok(r.frames.some(f => f.type.endsWith("image_generator_call.images[].added")));
});
await check("visual intelligence keeps upstream route", async () => {
  const r = await run({ headers: { "User-Agent": "VisualIntelligence/1.0" }, reply: { choices: [{ message: { content: "vision" } }] } });
  assert.match(r.calls[0].url, /openai\/chat\/completions$/);
  assert.equal(r.answer.content, "vision");
});
await check("native API error appears in Siri, no silent offline answer", async () => {
  const r = await run({ status: 403, reply: { error: { status: "PERMISSION_DENIED", message: cfg.key } } });
  assert.match(r.answer.content, /403/); assert.equal(r.calls.length, 1);
  assert.ok(!r.answer.content.includes(cfg.key));
});
await check("unrecognized input passes through with no model call", async () => {
  const r = await run({ body: { unsupported: true } });
  assert.equal(r.calls.length, 0); assert.equal(JSON.stringify(r.out), "{}");
});
export const result = { passed: checks.length, checks, liveAPI: false, realDevice: false };
await fs.writeFile(new URL("../validation.json", import.meta.url), JSON.stringify(result, null, 2));
