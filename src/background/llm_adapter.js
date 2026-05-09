/**
 * LLM Adapter: 支持 MiniMax 和 OpenAI 兼容 (Chat Completions + tools)。
 * 对外暴露统一的 callLLM({ messages, tools, system }) -> { content, stop_reason, raw }。
 */
import { STORAGE_KEYS, PROVIDERS } from '../shared/constants.js';

const MINIMAX_URL = 'https://api.minimaxi.com/v1/text/chatcompletion_v2';
const DEFAULT_MINIMAX_MODEL = 'MiniMax-M2';

export async function getLLMConfig() {
  const { [STORAGE_KEYS.LLM_CONFIG]: cfg } = await chrome.storage.local.get(STORAGE_KEYS.LLM_CONFIG);
  return cfg || null;
}

export async function saveLLMConfig(cfg) {
  await chrome.storage.local.set({ [STORAGE_KEYS.LLM_CONFIG]: cfg });
}

export async function callLLM({ messages, tools, system, onTrace }) {
  const cfg = await getLLMConfig();
  if (!cfg) throw new Error('LLM 未配置,请先在 popup 里填 API Key');

  if (cfg.provider === PROVIDERS.MINIMAX) {
    return callOpenAIStyle({
      url: MINIMAX_URL,
      apiKey: cfg.apiKey,
      model: cfg.model || DEFAULT_MINIMAX_MODEL,
      messages, tools, system, onTrace
    });
  }
  if (cfg.provider === PROVIDERS.OPENAI_COMPAT) {
    if (!cfg.baseUrl) throw new Error('OpenAI 兼容源未配置 baseUrl');
    const url = cfg.baseUrl.replace(/\/$/, '') + '/chat/completions';
    return callOpenAIStyle({
      url,
      apiKey: cfg.apiKey,
      model: cfg.model,
      messages, tools, system, onTrace
    });
  }
  throw new Error(`unknown provider: ${cfg.provider}`);
}

async function callOpenAIStyle({ url, apiKey, model, messages, tools, system, onTrace }) {
  const fullMessages = system
    ? [{ role: 'system', content: system }, ...messages]
    : messages;

  const payloadTools = tools?.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters }
  }));

  const body = {
    model,
    messages: fullMessages,
    tools: payloadTools,
    tool_choice: 'auto'
  };

  const startedAt = Date.now();
  try { onTrace?.({ phase: 'request', ts: startedAt, url, model, system, messages, tools: payloadTools, body }); } catch (_e) {}

  let resp;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });
  } catch (e) {
    try { onTrace?.({ phase: 'error', ts: Date.now(), latency_ms: Date.now() - startedAt, error: String(e?.message || e) }); } catch (_e) {}
    throw e;
  }
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    try { onTrace?.({ phase: 'error', ts: Date.now(), latency_ms: Date.now() - startedAt, status: resp.status, error: text.slice(0, 2000) }); } catch (_e) {}
    throw new Error(`LLM ${resp.status}: ${text.slice(0, 500)}`);
  }
  const data = await resp.json();
  const msg = data.choices?.[0]?.message;
  if (!msg) {
    try { onTrace?.({ phase: 'response', ts: Date.now(), latency_ms: Date.now() - startedAt, status: resp.status, raw: data, error: 'missing choices' }); } catch (_e) {}
    throw new Error(`LLM response missing choices: ${JSON.stringify(data).slice(0, 500)}`);
  }

  const content = [];
  if (msg.content && typeof msg.content === 'string' && msg.content.trim()) {
    content.push({ type: 'text', text: msg.content });
  }
  if (Array.isArray(msg.tool_calls)) {
    for (const call of msg.tool_calls) {
      content.push({
        type: 'tool_use',
        id: call.id,
        name: call.function?.name,
        input: safeParseArgs(call.function?.arguments)
      });
    }
  }

  const finish = data.choices?.[0]?.finish_reason;
  const stop_reason = finish === 'tool_calls' || content.some((b) => b.type === 'tool_use')
    ? 'tool_use'
    : 'end_turn';

  try { onTrace?.({ phase: 'response', ts: Date.now(), latency_ms: Date.now() - startedAt, status: resp.status, stop_reason, content, raw: data }); } catch (_e) {}

  return { content, stop_reason, raw: data };
}

function safeParseArgs(argsStr) {
  if (!argsStr) return {};
  if (typeof argsStr === 'object') return argsStr;
  try { return JSON.parse(argsStr); } catch (_e) {
    const fixed = String(argsStr).replace(/,(\s*[}\]])/g, '$1').replace(/'/g, '"');
    try { return JSON.parse(fixed); } catch (_e2) {
      return { __raw: String(argsStr) };
    }
  }
}

export function toolResultMessage(toolUseId, resultObj) {
  return {
    role: 'tool',
    tool_call_id: toolUseId,
    content: typeof resultObj === 'string' ? resultObj : JSON.stringify(resultObj)
  };
}

export function assistantMessageFromContent(content) {
  const textBlocks = content.filter((b) => b.type === 'text');
  const toolBlocks = content.filter((b) => b.type === 'tool_use');
  const msg = { role: 'assistant', content: textBlocks.map((b) => b.text).join('\n') || null };
  if (toolBlocks.length) {
    msg.tool_calls = toolBlocks.map((b) => ({
      id: b.id,
      type: 'function',
      function: { name: b.name, arguments: JSON.stringify(b.input || {}) }
    }));
  }
  return msg;
}

export async function testConnection() {
  const result = await callLLM({
    messages: [{ role: 'user', content: '回复一个字 "ok"。' }],
    tools: [],
    system: '你是一个测试助手,用户会要求你回一个词。'
  });
  const text = result.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { ok: true, preview: text.slice(0, 120) };
}
