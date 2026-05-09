/**
 * Content script entry: 接 background 的 EXECUTE_TOOL 消息,路由到对应工具。
 * 注意: MV3 content script 不支持 ES module,所有模块都通过 globalThis.__AI_ANWSER__ 挂载。
 */
(function initEntry(globalScope) {
  const NS = globalScope.__AI_ANWSER__;
  if (!NS) return;
  const { scanner, actions } = NS;

  if (globalScope.__AI_ANWSER_READY__) return;
  globalScope.__AI_ANWSER_READY__ = true;

  const TOOLS = {
    scan_page: (input) => scanner.scanPage(input || {}),
    click: (input) => actions.click(input || {}),
    type: (input) => actions.type(input || {}),
    wait_stable: (input) => actions.waitStable(input || {}),
    scroll_to_find: (input) => actions.scrollToFind(input || {})
  };

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.type !== 'EXECUTE_TOOL') return;
    const handler = TOOLS[msg.tool];
    if (!handler) {
      sendResponse({ ok: false, error: `unknown tool: ${msg.tool}` });
      return;
    }
    Promise.resolve()
      .then(() => handler(msg.input || {}))
      .then((result) => sendResponse(result))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  });

  // 暴露给 devtools 手动调试用
  globalScope.__AI_ANWSER_DEBUG__ = {
    scan: () => scanner.scanPage({}),
    click: (ai_id) => actions.click({ ai_id }),
    dialogs: () => NS.dialogDetector.scanDialogs()
  };
})(globalThis);
