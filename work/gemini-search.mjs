/** Native Gemini Google Search adapter for siri-llm 1.6.2.
 * Built-in Gemini chat supports Search and the declared drawing function together.
 * Credentials are read from the original cfg object; no key is embedded here.
 */
export function buildGeminiSearchRequest(cfg, messages, options = {}) {
  if (cfg.provider !== "gemini") throw new Error("联网补丁只适用于内置 Gemini 服务商。");
  if (!/^[A-Za-z0-9._-]+$/.test(cfg.model)) throw new Error("Gemini 模型名称无效。");
  const body = {
    systemInstruction: { parts: [{ text: options.system ?? cfg.system ?? "" }] },
    contents: messages.map(message => ({
      role: message.role === "assistant" ? "model" : "user",
      parts: message.parts.map(part => {
        if (part.type === "text") return { text: part.text };
        if (part.type === "image" && part.mime && part.data) return { inlineData: { mimeType: part.mime, data: part.data } };
        throw new Error("联网请求包含不支持的消息类型。");
      }),
    })),
    tools: [{ google_search: {} }],
  };
  if (options.tools?.length) {
    body.tools.push({ functionDeclarations: options.tools.map(tool => ({ name: tool.name, description: tool.description, parameters: tool.parameters })) });
    body.toolConfig = { includeServerSideToolInvocations: true };
  }
  const maxTokens = options.maxTokens ?? cfg.maxTokens;
  const generationConfig = {};
  if (maxTokens) generationConfig.maxOutputTokens = maxTokens;
  if (cfg.model === "gemini-4-hydrogen") generationConfig.thinkingConfig = { thinkingLevel: "LOW" };
  if (Object.keys(generationConfig).length) body.generationConfig = generationConfig;
  return {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${cfg.model}:generateContent`,
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": cfg.key },
    body: JSON.stringify(body),
    timeout: options.timeout ?? cfg.timeout,
    ...(cfg.policy && { policy: cfg.policy }),
  };
}

export function parseGeminiSearchResponse(response) {
  let json;
  try { json = JSON.parse(response.body); }
  catch { throw new Error(`Gemini 联网接口返回了非 JSON 数据（HTTP ${response.status}）。`); }
  // Avoid echoing an upstream error that might contain credentials/request data.
  if (response.status < 200 || response.status >= 300 || json.error) {
    const status = String(json.error?.status ?? "").replace(/[^A-Z_]/g, "");
    throw new Error(`Gemini 联网请求失败（HTTP ${response.status}${status ? `，${status}` : ""}）。请检查模型权限、额度和网络。`);
  }
  const candidate = json.candidates?.[0];
  if (candidate?.finishReason && candidate.finishReason !== "STOP") {
    throw new Error(`Gemini 未完整返回回答（${String(candidate.finishReason).replace(/[^A-Z_]/g, "")}）。请检查输出长度或内容限制。`);
  }
  const parts = (candidate?.content?.parts ?? []).filter(part => !part.thought);
  const text = parts.filter(part => typeof part.text === "string").map(part => part.text).join("").trim();
  const toolCalls = parts.filter(part => part.functionCall).map(part => {
    const call = part.functionCall;
    if (call.name !== "generate_image") throw new Error("Gemini 返回了不支持的工具调用。");
    const args = call.args ?? {};
    if (!args || typeof args !== "object" || Array.isArray(args) || ["prompt", "caption"].some(key => args[key] !== undefined && typeof args[key] !== "string")) {
      throw new Error("Gemini 返回的绘图参数格式无效。");
    }
    return { name: call.name, arguments: args };
  });
  if (toolCalls.length > 1) throw new Error("Gemini 一次请求了多次绘图，请一次只生成一张图片。");
  if (!text && !toolCalls.length) throw new Error("Gemini 没有返回可显示的文字或绘图调用，可能被内容限制拦截。");
  const grounding = candidate.groundingMetadata ?? {};
  const safeURL = value => typeof value === "string" && /^https?:\/\/[^\s<>]+$/i.test(value);
  const sources = (grounding.groundingChunks ?? []).map(chunk => chunk.web).filter(web => web && safeURL(web.uri));
  const queries = (grounding.webSearchQueries ?? []).filter(query => typeof query === "string" && query.trim());
  const searched = sources.length > 0 || queries.length > 0;
  const seen = new Set();
  const links = sources.filter(web => !seen.has(web.uri) && seen.add(web.uri)).map((web, i) => `${i + 1}. ${String(web.title || "来源").replace(/[\r\n]/g, " ")}\n${web.uri}`);
  const tail = searched
    ? `\n\n【已联网搜索】${links.length ? `\n${links.join("\n")}` : "（本次响应未附来源链接）"}`
    : "\n\n【本次未触发联网搜索】";
  return { text: toolCalls.length ? text : text + tail, toolCalls, searched, sources, queries, searchEntryPoint: grounding.searchEntryPoint ?? null };
}

export async function callGeminiSearch(cfg, messages, options, fetchRequest) {
  const request = buildGeminiSearchRequest(cfg, messages, options);
  let response;
  try { response = await fetchRequest(request); }
  catch { throw new Error("连不上 Gemini 联网接口，请检查代理策略和网络。"); }
  const result = parseGeminiSearchResponse(response);
  if (result.toolCalls.some(call => !options.tools?.some(tool => tool.name === call.name))) {
    throw new Error("Gemini 请求了未启用的绘图工具，请检查绘图配置。");
  }
  return result;
}
