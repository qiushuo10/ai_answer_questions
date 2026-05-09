import { MSG, STORAGE_KEYS, PROVIDERS } from '../shared/constants.js';

const els = {
  provider: document.getElementById('provider'),
  baseUrlRow: document.getElementById('baseUrlRow'),
  baseUrl: document.getElementById('baseUrl'),
  model: document.getElementById('model'),
  apiKey: document.getElementById('apiKey'),
  saveConfig: document.getElementById('saveConfig'),
  testConn: document.getElementById('testConn'),
  configStatus: document.getElementById('configStatus'),
  userGoal: document.getElementById('userGoal'),
  startAgent: document.getElementById('startAgent'),
  stopAgent: document.getElementById('stopAgent'),
  clearLogs: document.getElementById('clearLogs'),
  exportTranscript: document.getElementById('exportTranscript'),
  clearTranscript: document.getElementById('clearTranscript'),
  runStatus: document.getElementById('runStatus'),
  logs: document.getElementById('logs')
};

function setStatus(el, text, kind = '') {
  el.textContent = text || '';
  el.className = `status ${kind}`.trim();
}

function updateProviderRow() {
  const isCompat = els.provider.value === PROVIDERS.OPENAI_COMPAT;
  els.baseUrlRow.hidden = !isCompat;
  if (!els.model.value) {
    els.model.placeholder = isCompat ? 'gpt-4o-mini / 自定义模型名' : 'MiniMax-M2';
  }
}

els.provider.addEventListener('change', updateProviderRow);

els.saveConfig.addEventListener('click', async () => {
  const cfg = {
    provider: els.provider.value,
    baseUrl: els.baseUrl.value.trim(),
    model: els.model.value.trim() || (els.provider.value === PROVIDERS.MINIMAX ? 'MiniMax-M2' : ''),
    apiKey: els.apiKey.value.trim()
  };
  if (!cfg.apiKey) { setStatus(els.configStatus, '请填 API Key', 'err'); return; }
  if (cfg.provider === PROVIDERS.OPENAI_COMPAT && !cfg.baseUrl) {
    setStatus(els.configStatus, '请填 Base URL', 'err'); return;
  }
  await chrome.runtime.sendMessage({ type: 'SAVE_LLM_CONFIG', payload: cfg });
  setStatus(els.configStatus, '已保存', 'ok');
});

els.testConn.addEventListener('click', async () => {
  setStatus(els.configStatus, '测试中…');
  const r = await chrome.runtime.sendMessage({ type: MSG.TEST_LLM });
  if (r?.ok) setStatus(els.configStatus, `连接成功: ${r.preview || ''}`.trim(), 'ok');
  else setStatus(els.configStatus, `连接失败: ${r?.error || '未知错误'}`, 'err');
});

els.startAgent.addEventListener('click', async () => {
  setStatus(els.runStatus, '执行中…');
  clearLogUi();
  const r = await chrome.runtime.sendMessage({
    type: MSG.START_AGENT,
    payload: { userGoal: els.userGoal.value.trim() }
  });
  if (!r?.ok) setStatus(els.runStatus, `启动失败: ${r?.error || ''}`, 'err');
});

els.stopAgent.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: MSG.STOP_AGENT });
  setStatus(els.runStatus, '已请求停止');
});

els.clearLogs.addEventListener('click', async () => {
  await chrome.storage.local.set({ [STORAGE_KEYS.AGENT_LOGS]: [] });
  clearLogUi();
});

els.exportTranscript.addEventListener('click', async () => {
  const r = await chrome.runtime.sendMessage({ type: MSG.GET_LLM_TRANSCRIPT });
  const transcript = r?.transcript || [];
  if (!transcript.length) {
    setStatus(els.runStatus, '暂无 LLM 对话记录', 'err');
    return;
  }
  const payload = { exported_at: new Date().toISOString(), turns: transcript };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `llm-transcript-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus(els.runStatus, `已导出 ${transcript.length} 轮对话`, 'ok');
});

els.clearTranscript.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: MSG.CLEAR_LLM_TRANSCRIPT });
  setStatus(els.runStatus, '已清空 LLM 对话', 'ok');
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === MSG.AGENT_PROGRESS) {
    appendLogLine(msg.step);
  } else if (msg?.type === MSG.AGENT_DONE) {
    setStatus(els.runStatus, `结束: ${msg.result?.status || 'unknown'}`, msg.result?.status === 'completed' ? 'ok' : '');
  }
});

function clearLogUi() { els.logs.innerHTML = ''; }

function appendLogLine(step) {
  if (!step) return;
  const line = document.createElement('div');
  line.className = `log-line ${step.type || ''}`;
  let text = `[#${step.step ?? '-'}] ${step.type}`;
  if (step.data !== undefined) {
    try {
      text += ` ${typeof step.data === 'string' ? step.data : JSON.stringify(step.data)}`;
    } catch (_e) { text += ' [unserializable]'; }
  }
  line.textContent = text;
  els.logs.appendChild(line);
  els.logs.scrollTop = els.logs.scrollHeight;
}

async function restoreLogs() {
  const { [STORAGE_KEYS.AGENT_LOGS]: logs = [] } = await chrome.storage.local.get(STORAGE_KEYS.AGENT_LOGS);
  for (const entry of logs) appendLogLine(entry.step);
}

async function restoreConfig() {
  const r = await chrome.runtime.sendMessage({ type: 'GET_LLM_CONFIG' });
  const cfg = r?.config;
  if (cfg) {
    els.provider.value = cfg.provider || PROVIDERS.MINIMAX;
    els.baseUrl.value = cfg.baseUrl || '';
    els.model.value = cfg.model || '';
    els.apiKey.value = cfg.apiKey || '';
  }
  updateProviderRow();
}

restoreConfig();
restoreLogs();
