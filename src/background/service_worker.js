/**
 * Service Worker 入口: 接 popup 消息,驱动 agent_loop,转发进度。
 */
import { MSG, STORAGE_KEYS, TRANSCRIPT } from '../shared/constants.js';
import { runAgent, requestAbort, isRunning } from './agent_loop.js';
import { testConnection, saveLLMConfig, getLLMConfig } from './llm_adapter.js';

const LOG_CAPACITY = 400;

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === MSG.START_AGENT) {
    handleStart(msg.payload || {}).then(sendResponse).catch((e) =>
      sendResponse({ ok: false, error: String(e?.message || e) })
    );
    return true;
  }

  if (msg.type === MSG.STOP_AGENT) {
    requestAbort();
    sendResponse({ ok: true, running: isRunning() });
    return true;
  }

  if (msg.type === MSG.TEST_LLM) {
    testConnection()
      .then((r) => sendResponse({ ok: true, ...r }))
      .catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  }

  if (msg.type === 'SAVE_LLM_CONFIG') {
    saveLLMConfig(msg.payload).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'GET_LLM_CONFIG') {
    getLLMConfig().then((cfg) => sendResponse({ ok: true, config: cfg }));
    return true;
  }

  if (msg.type === MSG.GET_LLM_TRANSCRIPT) {
    chrome.storage.local.get(STORAGE_KEYS.LLM_TRANSCRIPT).then((r) => {
      sendResponse({ ok: true, transcript: r[STORAGE_KEYS.LLM_TRANSCRIPT] || [] });
    });
    return true;
  }

  if (msg.type === MSG.CLEAR_LLM_TRANSCRIPT) {
    chrome.storage.local.set({ [STORAGE_KEYS.LLM_TRANSCRIPT]: [] }).then(() => sendResponse({ ok: true }));
    return true;
  }
});

async function handleStart({ userGoal }) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('没有活跃标签页');

  await clearLogs();
  await clearTranscript();

  const result = await runAgent({
    tabId: tab.id,
    userGoal,
    onProgress: (step) => {
      if (step?.type === 'llm_turn') {
        handleLlmTurn(step);
        // 短日志里只塞一条摘要,避免 popup UI 阻塞
        const d = step.data || {};
        const summary = {
          step: step.step,
          type: 'llm_turn',
          data: {
            latency_ms: d.latency_ms,
            status: d.status,
            stop_reason: d.stop_reason,
            messages_count: d.messages?.length,
            tool_calls: (d.response_content || []).filter((b) => b.type === 'tool_use').map((b) => ({ name: b.name, input: b.input })),
            text_preview: (d.response_content || []).filter((b) => b.type === 'text').map((b) => String(b.text || '').slice(0, 200)).join(' | '),
            error: d.error
          }
        };
        appendLog(summary);
        chrome.runtime.sendMessage({ type: MSG.AGENT_PROGRESS, step: summary }).catch(() => {});
      } else {
        appendLog(step);
        chrome.runtime.sendMessage({ type: MSG.AGENT_PROGRESS, step }).catch(() => {});
      }
    }
  });

  chrome.runtime.sendMessage({ type: MSG.AGENT_DONE, result }).catch(() => {});
  return { ok: true, status: result.status };
}

async function appendLog(step) {
  try {
    const { [STORAGE_KEYS.AGENT_LOGS]: logs = [] } = await chrome.storage.local.get(STORAGE_KEYS.AGENT_LOGS);
    logs.push({ ts: Date.now(), step });
    const trimmed = logs.length > LOG_CAPACITY ? logs.slice(-LOG_CAPACITY) : logs;
    await chrome.storage.local.set({ [STORAGE_KEYS.AGENT_LOGS]: trimmed });
  } catch (_e) { /* storage busy,忽略 */ }
}

async function clearLogs() {
  await chrome.storage.local.set({ [STORAGE_KEYS.AGENT_LOGS]: [] });
}

async function clearTranscript() {
  await chrome.storage.local.set({ [STORAGE_KEYS.LLM_TRANSCRIPT]: [] });
}

function handleLlmTurn(step) {
  const d = step.data || {};
  // 控制台实时观察:折叠打印,避免刷屏又能展开看完整内容
  try {
    console.groupCollapsed(
      `[ai-anwser][LLM turn #${step.step}] ${d.status ?? ''} ${d.stop_reason ?? (d.error ? 'ERROR' : '')} (${d.latency_ms ?? '?'}ms, ${d.messages?.length ?? 0} msgs)`
    );
    console.log('system:', d.system);
    console.log('messages:', d.messages);
    console.log('tools:', d.tools);
    console.log('response_content:', d.response_content);
    if (d.response_raw) console.log('response_raw:', d.response_raw);
    if (d.error) console.warn('error:', d.error);
    console.groupEnd();
  } catch (_e) {}

  // 落盘 full transcript(单独存储键,独立于短日志)
  appendTranscript({
    ts: d.ts || Date.now(),
    step: step.step,
    latency_ms: d.latency_ms,
    status: d.status,
    stop_reason: d.stop_reason,
    url: d.url,
    model: d.model,
    system: d.system,
    messages: d.messages,
    tools: d.tools,
    response_content: d.response_content,
    response_raw: d.response_raw,
    error: d.error
  });
}

async function appendTranscript(entry) {
  try {
    const { [STORAGE_KEYS.LLM_TRANSCRIPT]: list = [] } = await chrome.storage.local.get(STORAGE_KEYS.LLM_TRANSCRIPT);
    list.push(entry);
    // 按条数截断
    let trimmed = list.length > TRANSCRIPT.MAX_TURNS ? list.slice(-TRANSCRIPT.MAX_TURNS) : list;
    // 再按总字节截断(从头丢)
    let approx = approxBytes(trimmed);
    while (trimmed.length > 1 && approx > TRANSCRIPT.MAX_BYTES) {
      trimmed.shift();
      approx = approxBytes(trimmed);
    }
    await chrome.storage.local.set({ [STORAGE_KEYS.LLM_TRANSCRIPT]: trimmed });
  } catch (e) {
    console.warn('[ai-anwser] transcript append failed:', e);
  }
}

function approxBytes(arr) {
  try { return JSON.stringify(arr).length; } catch (_e) { return 0; }
}
