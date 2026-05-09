/**
 * Agent Loop: 把清洗后的 HTML 直接喂给 LLM,让 LLM 用 scan_page/click/type/wait_stable 自己操作。
 *
 * 防空转/死循环的多层策略 (见 AGENT.THRESHOLDS):
 *  1. 连续失败: tool_result.ok=false 连续发生
 *  2. 重复调用: 同一 (tool, input) 连续被调
 *  3. 停滞: click/type 连续返回 dom_changed=false
 * 每条都有 nudge 阈值和 stop 阈值。先给 LLM 注入一条系统提醒让它自纠,仍不改善才 stop。
 */
import { callLLM, assistantMessageFromContent, toolResultMessage } from './llm_adapter.js';
import { AGENT_TOOLS } from './tool_definitions.js';
import { AGENT, MSG } from '../shared/constants.js';

const SYSTEM_PROMPT = `你是一个网页自动答题/表单操作助手,通过工具调用操作页面。

工具集:
  - scan_page: 返回当前页面清洗后的 HTML(去 script/style/隐藏节点),交互元素已有 data-ai-id。首步必须调用一次。
  - click: 点击 data-ai-id 对应的元素。返回里有 dom_changed / new_dialog / added_interactive / text_hint 等变化信号。
  - type: 在输入框填入文本。返回同样带变化信号。
  - wait_stable: 等页面 DOM idle,返回里也会带最新弹框。
  - finish: 完成任务时调用,summary 用一句话总结做了什么。

重要工作范式:
1. 第一步先 scan_page 一次,从 HTML 里读出题目/按钮的 data-ai-id。
2. 执行 click/type 后,读取返回的 dom_changed / new_dialog / significant_change:
   - 如果 significant_change=false (例如只是选中某个 radio),直接继续操作下一题,不需要再 scan_page。
   - 如果 new_dialog=true,先处理弹框:读 dialogs[*].buttons 里的 text,点合适的确认按钮。
   - 如果 url_changed=true 或 added_element_count 很大,再调用一次 scan_page 重新读取页面。
3. 同一道题答完后,继续下一题,直到所有题都答完;若存在"下一题/下一页"按钮,点它继续。
4. 遇到提交/确认弹框:如果用户意图是"完成答题",就点击"确定"类按钮;不确定时调用 finish 并在 summary 里说明。
5. 最多执行 ${AGENT.MAX_STEPS} 步,注意效率,不要无效 scan。

硬规则:
  - 只能用 scan_page 返回 HTML 里实际出现的 data-ai-id,不得凭空编造。
  - 选择题要点击"选项"的 ai_id(label/li/input 对应的那一个),不是题干的 ai_id。
  - 点击失败或元素找不到时,先 wait_stable 再重新 scan_page 确认页面当前结构。
  - 页面不是答题页或没有题目时,调用 finish 并说明,不要瞎点。
  - 如果你收到带"⚠️ 系统提示"的 user 消息,说明你正在空转或重复,必须改变策略(换个 ai_id、重新 scan、或调用 finish),不能继续原方式。`;

let running = false;
let abortRequested = false;

export function isRunning() { return running; }
export function requestAbort() { abortRequested = true; }

function createLimitGuard() {
  const T = AGENT.THRESHOLDS;
  let failStreak = 0;
  let sameCallStreak = 0;
  let stagnationStreak = 0;
  let lastKey = null;
  const nudged = new Set();

  function keyOf(name, input) {
    try { return `${name}:${JSON.stringify(input || {})}`; }
    catch { return `${name}:?`; }
  }

  function update(name, input, result) {
    // scan_page/finish/wait_stable 不计入失败和停滞,避免 scan 本身拖慢计数
    const isAction = name === 'click' || name === 'type';

    // 连续失败: 所有工具都计
    if (result?.ok === false) {
      failStreak += 1;
    } else {
      failStreak = 0;
      nudged.delete('fail');
    }

    // 重复调用: 任意工具都计,但完全相同的参数才算
    const key = keyOf(name, input);
    if (key === lastKey) sameCallStreak += 1;
    else { sameCallStreak = 1; lastKey = key; nudged.delete('repeat'); }

    // 停滞: 只看 click/type,看 DOM 是否动过
    if (isAction) {
      const moved = Boolean(result?.dom_changed || result?.significant_change || result?.new_dialog);
      if (moved) { stagnationStreak = 0; nudged.delete('stagnation'); }
      else { stagnationStreak += 1; }
    }
  }

  function checkStop() {
    if (failStreak >= T.consecutive_failure.stop) {
      return { reason: 'consecutive_failures', detail: `连续 ${failStreak} 次工具调用失败` };
    }
    if (sameCallStreak >= T.repeated_call.stop) {
      return { reason: 'repeated_call', detail: `连续 ${sameCallStreak} 次用相同参数调用同一工具` };
    }
    if (stagnationStreak >= T.stagnation.stop) {
      return { reason: 'stagnation', detail: `连续 ${stagnationStreak} 次 click/type 后 DOM 无变化` };
    }
    return null;
  }

  function collectNudges() {
    const out = [];
    if (failStreak >= T.consecutive_failure.nudge && !nudged.has('fail')) {
      nudged.add('fail');
      out.push(`你已经连续 ${failStreak} 次工具调用返回 ok:false。请**不要继续用同样的 ai_id 重试**,先调用一次 scan_page 确认页面当前的元素是否还存在,或者调用 finish 并说明原因。`);
    }
    if (sameCallStreak >= T.repeated_call.nudge && !nudged.has('repeat')) {
      nudged.add('repeat');
      out.push(`你最近连续 ${sameCallStreak} 次用完全相同的参数调用了同一个工具 (${lastKey})。这通常说明当前策略没有生效。请换一种做法:换一个 ai_id、先 wait_stable 再 scan_page、或改为 finish。`);
    }
    if (stagnationStreak >= T.stagnation.nudge && !nudged.has('stagnation')) {
      nudged.add('stagnation');
      out.push(`你已经连续 ${stagnationStreak} 次 click/type 但页面 DOM 完全没动。可能原因:点错了元素、按钮实际禁用、目标不在视口、或者你需要先处理弹框。请重新 scan_page 观察页面结构。`);
    }
    return out;
  }

  return { update, checkStop, collectNudges };
}

export async function runAgent({ tabId, userGoal, onProgress }) {
  if (running) throw new Error('agent 已在运行');
  running = true;
  abortRequested = false;

  const steps = [];
  const pushStep = (step) => {
    steps.push(step);
    try { onProgress?.(step); } catch (_e) {}
  };

  const messages = [
    { role: 'user', content: userGoal || '请扫描当前页面并完成所有可识别的题目。' }
  ];

  const guard = createLimitGuard();

  try {
    for (let step = 0; step < AGENT.MAX_STEPS; step += 1) {
      if (abortRequested) {
        pushStep({ step, type: 'aborted' });
        return { status: 'aborted', steps };
      }

      pushStep({ step, type: 'llm_request', data: { messages_count: messages.length } });

      let traceRequest = null;
      const onTrace = (evt) => {
        if (evt.phase === 'request') {
          traceRequest = evt;
        } else if (evt.phase === 'response') {
          pushStep({
            step,
            type: 'llm_turn',
            data: {
              ts: traceRequest?.ts,
              latency_ms: evt.latency_ms,
              status: evt.status,
              stop_reason: evt.stop_reason,
              url: traceRequest?.url,
              model: traceRequest?.model,
              system: traceRequest?.system,
              messages: traceRequest?.messages,
              tools: traceRequest?.tools,
              response_content: evt.content,
              response_raw: evt.raw
            }
          });
        } else if (evt.phase === 'error') {
          pushStep({
            step,
            type: 'llm_turn',
            data: {
              ts: traceRequest?.ts,
              latency_ms: evt.latency_ms,
              status: evt.status,
              url: traceRequest?.url,
              model: traceRequest?.model,
              system: traceRequest?.system,
              messages: traceRequest?.messages,
              tools: traceRequest?.tools,
              error: evt.error
            }
          });
        }
      };

      const response = await callLLM({ messages, tools: AGENT_TOOLS, system: SYSTEM_PROMPT, onTrace });

      messages.push(assistantMessageFromContent(response.content));

      const texts = response.content.filter((b) => b.type === 'text');
      if (texts.length) {
        pushStep({ step, type: 'thinking', data: texts.map((b) => b.text).join('\n') });
      }

      const toolCalls = response.content.filter((b) => b.type === 'tool_use');

      if (!toolCalls.length) {
        pushStep({ step, type: 'end_turn' });
        return { status: 'completed', steps };
      }

      for (const call of toolCalls) {
        pushStep({ step, type: 'tool_call', data: { name: call.name, input: call.input } });

        if (call.name === 'finish') {
          pushStep({ step, type: 'finish', data: call.input });
          messages.push(toolResultMessage(call.id, { ok: true }));
          return { status: 'completed', summary: call.input?.summary, steps };
        }

        let result;
        try {
          result = await chrome.tabs.sendMessage(tabId, {
            type: MSG.EXECUTE_TOOL,
            tool: call.name,
            input: call.input || {}
          });
          if (!result) result = { ok: false, error: 'no response from content script' };
        } catch (e) {
          result = { ok: false, error: String(e?.message || e) };
        }

        pushStep({ step, type: 'tool_result', data: { name: call.name, result: summarizeResult(result) } });
        messages.push(toolResultMessage(call.id, result));

        guard.update(call.name, call.input || {}, result);
      }

      // 硬阈值: 直接停
      const stop = guard.checkStop();
      if (stop) {
        pushStep({ step, type: 'forced_stop', data: stop });
        return { status: 'forced_stop', reason: stop.reason, detail: stop.detail, steps };
      }

      // 软阈值: 给 LLM 注入提醒,不停,让它自己改策略
      const nudges = guard.collectNudges();
      if (nudges.length) {
        const content = `⚠️ 系统提示(来自执行环境,非用户):\n${nudges.map((n) => '- ' + n).join('\n')}`;
        messages.push({ role: 'user', content });
        pushStep({ step, type: 'nudge', data: nudges });
      }
    }

    pushStep({ type: 'max_steps_reached' });
    return { status: 'max_steps_reached', steps };
  } finally {
    running = false;
    abortRequested = false;
  }
}

function summarizeResult(result) {
  if (!result) return result;
  if (typeof result.html === 'string' && result.html.length > 500) {
    return { ...result, html: `[${result.html.length} bytes omitted]` };
  }
  return result;
}
