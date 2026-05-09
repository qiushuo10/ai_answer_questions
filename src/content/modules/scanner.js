/**
 * Scanner: scan_page 入口。
 * 把当前 DOM 清洗成 HTML,附带弹框摘要和基本页面信息一并返回给 agent。
 */
(function initScanner(globalScope) {
  const NS = (globalScope.__AI_ANWSER__ = globalScope.__AI_ANWSER__ || {});
  const { cleanDocument } = NS.htmlCleaner;
  const { scanDialogs } = NS.dialogDetector;
  const registry = NS.registry;

  async function scanPage({ html_limit } = {}) {
    registry.reset();
    const limit = typeof html_limit === 'number' ? html_limit : 60 * 1024;
    const cleaned = cleanDocument(document.body || document.documentElement, limit);
    const dialogs = scanDialogs();

    return {
      ok: true,
      url: location.href,
      title: document.title,
      html: cleaned.html,
      html_truncated: cleaned.truncated,
      html_bytes: cleaned.html.length,
      registered_count: registry.size(),
      dialogs,
      has_dialog: dialogs.length > 0
    };
  }

  NS.scanner = { scanPage };
})(globalThis);
