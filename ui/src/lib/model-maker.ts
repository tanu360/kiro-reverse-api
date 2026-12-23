import type { ModelMaker } from "@/components/shared/model-logos";

type ModelOrigin = ModelMaker | "kiro";

// Order matters: in routed names the model maker must win over the router.
const PATTERNS: readonly (readonly [ModelOrigin, RegExp])[] = [
  ["claude", /claude|anthropic|(^|[^a-z])(sonnet|opus|haiku)([^a-z]|$)/],
  ["gemma", /gemma/],
  ["gemini", /gemini|(^|[^a-z])(palm|bard)([^a-z]|$)/],
  ["deepseek", /deepseek/],
  ["grok", /grok|(^|[^a-z])xai([^a-z]|$)/],
  ["meta", /llama|(^|[^a-z])meta([^a-z]|$)/],
  ["mistral", /mistral|mixtral|codestral|ministral|pixtral|magistral|devstral/],
  ["qwen", /qwen|qwq|tongyi/],
  ["kimi", /kimi|moonshot/],
  ["zhipu", /(^|[^a-z])(glm|chatglm)|zhipu/],
  ["cohere", /cohere|(^|[^a-z])command(-|$)/],
  ["perplexity", /perplexity|pplx|(^|[^a-z])sonar([^a-z]|$)/],
  ["minimax", /minimax|(^|[^a-z])abab/],
  ["microsoft", /microsoft|(^|[^a-z])phi-?\d/],
  ["nova", /(^|[^a-z])(nova|titan)([^a-z]|$)/],
  ["amazon", /amazon|(^|[^a-z])ergo([^a-z]|$)/],
  ["doubao", /doubao/],
  ["hunyuan", /hunyuan/],
  ["wenxin", /ernie|wenxin/],
  ["yi", /(^|[^a-z])yi-/],
  ["openai", /gpt|chatgpt|openai|davinci|codex|dall-e|whisper|(^|[^a-z0-9])o\d([^a-z0-9]|$)/],
  ["kiro", /kiro|^auto$/],
  ["openrouter", /openrouter/],
];

export function modelOrigin(model: string): ModelOrigin | null {
  const name = model.trim().toLowerCase();
  if (!name) return null;
  for (const [origin, pattern] of PATTERNS) {
    if (pattern.test(name)) return origin;
  }
  return null;
}
