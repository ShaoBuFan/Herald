import type {
  IncomingMessage,
  ServerResponse,
} from "node:http";

import type { InspectorRecord, WireMessage } from "./fake-mattermost-shared.js";

export type { WireMessage };

export type { InspectorRecord };

export class InspectorHub {
  private readonly records: InspectorRecord[] = [];
  private readonly clients = new Set<ServerResponse>();
  private seq = 0;
  private readonly capacity: number;

  constructor(capacity = 200) {
    this.capacity = Math.max(1, capacity);
  }

  add(
    input: Omit<InspectorRecord, "id">,
  ): InspectorRecord {
    this.seq += 1;
    const record: InspectorRecord = { ...input, id: this.seq };
    this.records.push(record);
    if (this.records.length > this.capacity) {
      this.records.splice(0, this.records.length - this.capacity);
    }
    for (const client of [...this.clients]) {
      this.writeEvent(client, record);
    }
    return record;
  }

  list(): readonly InspectorRecord[] {
    return this.records;
  }

  /**
   * 接管监视器自己的 GET 路由（/、/inspector、/inspector/events、
   * /inspector/api/records）。返回 false 表示与本监视器无关，调用方继续处理。
   */
  handleRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ): boolean {
    if (request.method !== "GET") {
      return false;
    }
    const route = (request.url ?? "/").split("?")[0] ?? "/";

    if (route === "/" || route === "/inspector") {
      const body = inspectorHtml();
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": Buffer.byteLength(body),
      });
      response.end(body);
      return true;
    }

    if (route === "/inspector/events") {
      this.handleEvents(response);
      return true;
    }

    if (route === "/inspector/api/records") {
      const body = JSON.stringify(this.records);
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": Buffer.byteLength(body),
      });
      response.end(body);
      return true;
    }

    return false;
  }

  private handleEvents(response: ServerResponse): void {
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    response.write("retry: 3000\n\n");
    // 重放已有记录：页面刷新不丢历史。
    for (const record of this.records) {
      this.writeEvent(response, record);
    }
    this.clients.add(response);

    const heartbeat = setInterval(() => {
      try {
        response.write(": ping\n\n");
      } catch {
        // 连接已死：close 事件会清理。
      }
    }, 15000);
    response.on("close", () => {
      clearInterval(heartbeat);
      this.clients.delete(response);
    });
  }

  private writeEvent(
    response: ServerResponse,
    record: InspectorRecord,
  ): void {
    if (response.writableEnded) {
      return;
    }
    try {
      response.write(
        `event: record\ndata: ${JSON.stringify(record)}\n\n`,
      );
    } catch {
      this.clients.delete(response);
    }
  }
}

// ---------------------------------------------------------------------------
// 内置页面
// ---------------------------------------------------------------------------

/**
 * 监视器页面。刻意不用模板字符串以外的任何构建手段；页面 JS 里
 * 不用反引号与 ${}，避免与外层 TS 模板字面量互相干扰。
 */
export function inspectorHtml(): string {
  return `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>伪 API 监视器</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 system-ui, "Segoe UI", sans-serif; background: #0f1115; color: #d7dae0; }
  header { position: sticky; top: 0; z-index: 2; display: flex; gap: 12px; align-items: center;
           padding: 10px 16px; background: #161a22; border-bottom: 1px solid #262b36; flex-wrap: wrap; }
  h1 { font-size: 15px; margin: 0; }
  .dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; background: #e5534b; }
  .dot.on { background: #3fb950; }
  #count { color: #8b949e; font-size: 12px; }
  main { padding: 12px 16px 80px; max-width: 1100px; }
  .card { border: 1px solid #262b36; border-radius: 8px; margin: 10px 0; background: #141821; }
  .head { display: flex; gap: 10px; align-items: center; padding: 8px 12px; cursor: pointer; flex-wrap: wrap; }
  .head b { color: #e6edf3; }
  .time, .dur { color: #8b949e; font-family: ui-monospace, Consolas, monospace; font-size: 12px; }
  .badge { border-radius: 10px; padding: 1px 9px; font-size: 12px; white-space: nowrap; }
  .badge.action { background: #1d3a1f; color: #7ee787; }
  .badge.final { background: #1f2d4a; color: #79c0ff; }
  .badge.err { background: #4a1f24; color: #ff7b72; }
  .badge.warn { background: #4a3b1f; color: #e3b341; }
  .meta { color: #8b949e; font-size: 12px; }
  .body { border-top: 1px solid #262b36; padding: 8px 12px 12px; display: none; }
  .card.open .body { display: block; }
  .kv { margin: 6px 0; }
  .kv .label { display: inline-block; border-radius: 4px; padding: 0 7px; font-size: 11px;
               background: #2d333b; color: #adbac7; margin-bottom: 3px; }
  .kv .label.role-system { background: #2d333b; color: #adbac7; }
  .kv .label.role-user { background: #1f2d4a; color: #79c0ff; }
  .kv .label.role-assistant { background: #1d3a1f; color: #7ee787; }
  pre { white-space: pre-wrap; word-break: break-word; margin: 2px 0 0;
        font: 12px/1.55 ui-monospace, Consolas, monospace; background: #0f1115;
        border: 1px solid #262b36; border-radius: 6px; padding: 8px; }
  pre.collapsed { max-height: 96px; overflow: hidden; cursor: pointer; position: relative; }
  pre.collapsed::after { content: "……（点击展开）"; position: absolute; right: 8px; bottom: 6px;
                         color: #8b949e; font: 11px system-ui; background: #0f1115; padding-left: 6px; }
  .error { border: 1px solid #e5534b; background: #2d1518; color: #ff7b72;
           border-radius: 6px; padding: 8px 10px; margin: 6px 0; font-size: 13px; }
  .note { color: #e3b341; font-size: 12px; margin: 6px 0; }
  input, button { background: #161a22; color: #d7dae0; border: 1px solid #262b36;
                  border-radius: 6px; padding: 4px 10px; font-size: 13px; }
  button { cursor: pointer; }
  button:hover, input:hover { border-color: #3d444d; }
  #filter { width: 220px; }
  label.plain { display: flex; gap: 5px; align-items: center; color: #8b949e; font-size: 13px; cursor: pointer; }
  .empty { color: #8b949e; padding: 30px 0; text-align: center; }
</style>
</head>
<body>
<header>
  <h1>CodeCLI 伪 API 监视器</h1>
  <span class="dot" id="conn"></span><span id="connText">连接中…</span>
  <span id="count">共 0 轮</span>
  <label class="plain"><input type="checkbox" id="auto" checked>自动滚动</label>
  <button id="clear">清空视图</button>
  <input id="filter" placeholder="过滤包含此文字的轮次…">
</header>
<main id="feed"><div class="empty">等待第一轮对话……（去 CLI 里发一句话）</div></main>
<script>
  var feed = document.getElementById('feed');
  var conn = document.getElementById('conn');
  var connText = document.getElementById('connText');
  var countEl = document.getElementById('count');
  var auto = document.getElementById('auto');
  var filter = document.getElementById('filter');
  var first = true;
  var total = 0;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined && text !== null) { n.textContent = String(text); }
    return n;
  }

  function pad(x) { return (x < 10 ? '0' : '') + x; }
  function fmtTime(ts) {
    var d = new Date(ts);
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  function preBlock(text, collapsed) {
    var pre = el('pre', collapsed ? 'collapsed' : '', text === '' ? '(空)' : text);
    if (collapsed) {
      pre.title = '点击展开/收起';
      pre.addEventListener('click', function () { pre.classList.toggle('collapsed'); });
    }
    return pre;
  }

  function kv(label, labelCls, text, collapsed) {
    var wrap = el('div', 'kv');
    wrap.appendChild(el('span', 'label ' + (labelCls || ''), label));
    wrap.appendChild(preBlock(text, collapsed));
    return wrap;
  }

  function addRecord(r) {
    if (first) { feed.innerHTML = ''; first = false; }
    total += 1;
    countEl.textContent = '共 ' + total + ' 轮';

    var p = r.parsed || { ok: false };
    var card = el('div', 'card');
    card.dataset.text = JSON.stringify(r).toLowerCase().slice(0, 4000);

    var head = el('div', 'head');
    head.appendChild(el('b', '', '#' + r.id));
    head.appendChild(el('span', 'time', fmtTime(r.timestamp)));
    head.appendChild(el('span', 'dur', (r.durationMs / 1000).toFixed(1) + 's'));
    if (r.error) {
      head.appendChild(el('span', 'badge err', '请求失败'));
    } else if (p.ok && p.kind === 'tool_calls') {
      head.appendChild(el('span', 'badge action', 'action ×' + (p.calls ? p.calls.length : 0)));
    } else if (p.ok && p.kind === 'final') {
      head.appendChild(el('span', 'badge final', 'final'));
    } else {
      head.appendChild(el('span', 'badge err', '协议违规 ' + (p.errorCode || '')));
    }
    if (p.recovered) {
      var badge = el('span', 'badge warn', '自愈');
      if (p.recoveredReasons && p.recoveredReasons.length) {
        badge.title = p.recoveredReasons.join('；');
      }
      head.appendChild(badge);
    }
    var meta = (r.messages ? r.messages.length : 0) + ' 条消息';
    if (r.usage && r.usage.total_tokens !== undefined) {
      meta += ' · ' + r.usage.total_tokens + ' tok';
    }
    head.appendChild(el('span', 'meta', meta));

    var body = el('div', 'body');
    if (r.error) {
      body.appendChild(el('div', 'error', '伪 API → DeepSeek 失败：' + r.error));
    }
    if (r.messages && r.messages.length) {
      body.appendChild(el('h4', '', '')).textContent = '请求消息（' + r.messages.length + '）';
      for (var i = 0; i < r.messages.length; i++) {
        var m = r.messages[i];
        var label = m.role + '（' + m.content.length + ' 字符）';
        body.appendChild(kv(label, 'role-' + m.role, m.content, m.role === 'system'));
      }
    }
    if (!r.error && r.respMessage !== null && r.respMessage !== undefined) {
      body.appendChild(el('h4', '', '')).textContent = '模型原始回复（respMessage）';
      body.appendChild(preBlock(r.respMessage, false));
    }
    if (!r.error) {
      body.appendChild(el('h4', '', '')).textContent = '协议解析';
      if (p.ok) {
        body.appendChild(kv('thought', '', p.thought || ''));
        if (p.kind === 'tool_calls') {
          body.appendChild(kv('calls（' + (p.calls ? p.calls.length : 0) + '）', '',
            JSON.stringify(p.calls, null, 2), false));
        }
        if (p.kind === 'final') {
          body.appendChild(kv('final', '', p.final || '', false));
        }
        if (p.recovered) {
          var reasons = (p.recoveredReasons && p.recoveredReasons.length)
            ? p.recoveredReasons.join('；')
            : '模型输出不完全合规范，解析器已自愈。';
          body.appendChild(el('div', 'note', '⚠ 自愈：' + reasons));
        }
      } else {
        body.appendChild(el('div', 'error',
          '协议解析失败：' + (p.errorCode || '?') + ' — ' + (p.errorMessage || '')));
      }
    }

    head.addEventListener('click', function () { card.classList.toggle('open'); });
    card.appendChild(head);
    card.appendChild(body);
    feed.appendChild(card);

    if (auto.checked) { window.scrollTo(0, document.body.scrollHeight); }
  }

  filter.addEventListener('input', function () {
    var q = filter.value.trim().toLowerCase();
    var cards = feed.querySelectorAll('.card');
    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
      card.style.display = (!q || (card.dataset.text || '').indexOf(q) !== -1) ? '' : 'none';
    }
  });

  document.getElementById('clear').addEventListener('click', function () {
    feed.innerHTML = '<div class="empty">视图已清空（服务端缓冲未动，刷新页面可找回）</div>';
    first = false;
  });

  function connect() {
    var es = new EventSource('/inspector/events');
    es.onopen = function () { conn.classList.add('on'); connText.textContent = '已连接'; };
    es.onerror = function () { conn.classList.remove('on'); connText.textContent = '重连中…'; };
    es.addEventListener('record', function (e) {
      try { addRecord(JSON.parse(e.data)); } catch (err) { /* 忽略坏帧 */ }
    });
  }
  connect();
</script>
</body>
</html>
`;
}
