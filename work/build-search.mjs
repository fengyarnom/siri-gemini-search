import fs from "node:fs/promises";
import vm from "node:vm";
import crypto from "node:crypto";

const original = await fs.readFile(new URL("./SiriLLM.request.original.js", import.meta.url), "utf8");
const adapter = await fs.readFile(new URL("./gemini-search.mjs", import.meta.url), "utf8");
// Pin the exact upstream artifact. Do not apply symbol-based patches to newer bundles.
const expectedSHA = "06c59f4b84621067b23024a81a4a74660523df3711026cd2833b68275bff7795";
const actualSHA = crypto.createHash("sha256").update(original).digest("hex");
if (actualSHA !== expectedSHA) throw new Error("上游脚本版本已变化，拒绝套用旧补丁。");
const signature = "async function z(e,t,{maxTokens:o,timeout:n=e.timeout,tools:r,now:s=new Date,system:i=e.system}={})";
if (original.split(signature).length !== 2) throw new Error("找不到唯一的上游入口。");
const wrapper = `
${adapter.replace(/^export /gm, "")}
async function z(cfg, messages, options = {}) {
  // Only chat's default system path, with drawing disabled. Compose/vision
  // explicitly provide their own system prompt and keep the upstream behavior.
  if (cfg.provider !== "gemini" || options.system !== undefined || options.tools?.length) {
    return zLegacy(cfg, messages, options);
  }
  const now = options.now ?? new Date();
  const system = cfg.system + "\\n\\n" + lt(now) + "\\n涉及最新消息、天气、价格、赛事或其他有时效性的问题时，请使用 Google 搜索核实。未搜索时不要声称已经联网。";
  return callGeminiSearch(cfg, messages, { ...options, system }, oe);
}
`;
const patched = original.replace(signature, wrapper + signature.replace("function z(", "function zLegacy("));
new vm.Script(patched, { filename: "SiriLLM.request.search.js" });
await fs.writeFile(new URL("../SiriLLM.request.search.js", import.meta.url), "// Personal Gemini Search patch, based on siri-llm 1.6.2. See README.txt.\n" + patched);
