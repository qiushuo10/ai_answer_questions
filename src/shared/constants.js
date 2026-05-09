export const MSG = {
  START_AGENT: 'START_AGENT',
  STOP_AGENT: 'STOP_AGENT',
  AGENT_PROGRESS: 'AGENT_PROGRESS',
  AGENT_DONE: 'AGENT_DONE',
  EXECUTE_TOOL: 'EXECUTE_TOOL',
  TEST_LLM: 'TEST_LLM',
  DEBUG_SCAN: 'DEBUG_SCAN',
  GET_LLM_TRANSCRIPT: 'GET_LLM_TRANSCRIPT',
  CLEAR_LLM_TRANSCRIPT: 'CLEAR_LLM_TRANSCRIPT'
};

export const STORAGE_KEYS = {
  LLM_CONFIG: 'llm_config',
  AGENT_LOGS: 'agent_logs',
  LLM_TRANSCRIPT: 'llm_transcript'
};

export const TRANSCRIPT = {
  MAX_TURNS: 200,
  MAX_BYTES: 8 * 1024 * 1024
};

export const AGENT = {
  MAX_STEPS: 150,
  WAIT_STABLE_DEFAULT_MS: 3000,
  WAIT_STABLE_IDLE_MS: 300,
  HTML_MAX_BYTES: 60 * 1024,
  // 软/硬阈值: 达到 nudge 时给 LLM 注入提醒,达到 stop 时强制停止
  THRESHOLDS: {
    consecutive_failure: { nudge: 3, stop: 5 },
    repeated_call:       { nudge: 3, stop: 5 },
    stagnation:          { nudge: 5, stop: 8 }
  }
};

export const PROVIDERS = {
  MINIMAX: 'minimax',
  OPENAI_COMPAT: 'openai_compat'
};
