#!/usr/bin/env node
/**
 * J6 외부 에이전트 연결(MCP). 이 프로그램 하나가 두 쪽을 잇는다.
 *  - 에이전트 쪽: MCP 서버(표준 입출력, 줄마다 JSON-RPC 2.0). Claude Desktop·Claude Code 등의 MCP 설정에 등록한다.
 *  - 편집기 쪽: 이 컴퓨터에서만 받는 WebSocket(127.0.0.1:3199/rea). 열린 편집기 탭이 붙어 도구 목록을 알리고 호출을 실행한다.
 * 도구는 편집기가 정한다(어시스턴트 도구 + 프로젝트 보기·되돌리기·화면 한 장 등). 모든 변경은 편집기 명령 버스를 지나므로 되돌릴 수 있다.
 * 의존 패키지 없음(Node 18 이상).
 *
 * 환경 변수: REA_MCP_PORT(기본 3199) · REA_MCP_ORIGINS(쉼표, 기본 http://localhost:3100,http://127.0.0.1:3100)
 */
import http from 'node:http';
import crypto from 'node:crypto';
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.REA_MCP_PORT || 3199);
const ORIGINS = new Set((process.env.REA_MCP_ORIGINS || 'http://localhost:3100,http://127.0.0.1:3100').split(',').map((s) => s.trim()).filter(Boolean));
const CALL_TIMEOUT_MS = Number(process.env.REA_MCP_TIMEOUT_MS || 180_000);
const PROTOCOL = '2025-06-18';
const MAX_IMPORT = 300 * 1024 * 1024;
const MIME = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.psd': 'image/vnd.adobe.photoshop',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.flac': 'audio/flac',
};
/** import_file: 에이전트가 준 경로의 파일을 다리가 읽어 편집기로 보낸다(편집기는 이 컴퓨터 경로를 못 읽는다) */
function readForImport(args) {
  const file = path.resolve(String(args.path ?? ''));
  const mime = MIME[path.extname(file).toLowerCase()];
  if (!mime) throw new Error(`미디어 파일이 아닙니다(확장자): ${file}`);
  const st = fs.statSync(file, { throwIfNoEntry: false });
  if (!st?.isFile()) throw new Error(`파일이 없습니다: ${file}`);
  if (st.size > MAX_IMPORT) throw new Error(`300 MB가 넘는 파일은 보내지 않습니다: ${file}`);
  return { ...args, path: undefined, name: args.name || path.basename(file), mime, data: fs.readFileSync(file).toString('base64') };
}
const log = (...a) => process.stderr.write(`[rea-mcp] ${a.join(' ')}\n`);

// ---------- 표준 입출력: MCP ----------
const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

const STATUS_TOOL = {
  name: 'rea_status',
  description: '편집기 연결 상태를 알려 준다. 편집기 탭이 붙어 있지 않으면 다른 도구는 보이지 않는다.',
  inputSchema: { type: 'object', properties: {} },
};

let app = null; // { socket, hello, tools }
let initialized = false;
const pending = new Map();
let seq = 0;

function toolsForMcp() {
  const list = app?.tools ?? [];
  return [STATUS_TOOL, ...list.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema ?? t.inputSchema ?? { type: 'object', properties: {} } }))];
}

function callApp(type, payload) {
  return new Promise((resolve, reject) => {
    if (!app) { reject(new Error('편집기가 연결되지 않았습니다. 편집기에서 AI > 외부 에이전트 연결(MCP)을 켜세요.')); return; }
    const id = ++seq;
    const t = setTimeout(() => { pending.delete(id); reject(new Error('편집기가 제때 답하지 않았습니다.')); }, CALL_TIMEOUT_MS);
    pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
    wsSend(app.socket, JSON.stringify({ id, type, ...payload }));
  });
}

async function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  try {
    if (method === 'initialize') {
      return reply(id, {
        protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : PROTOCOL,
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: 'rea-editor', version: '0.1.0' },
        instructions: '로컬 웹 영상 편집기(REA)를 다루는 도구다. get_project로 지금 상태를 먼저 보고, 바꾼 뒤에는 get_frame으로 화면을 확인한다. 모든 변경은 undo로 되돌릴 수 있다.',
      });
    }
    if (method === 'notifications/initialized') { initialized = true; return; }
    if (method === 'ping') return isRequest && reply(id, {});
    if (method === 'tools/list') return reply(id, { tools: toolsForMcp() });
    if (method === 'tools/call') {
      const name = params?.name;
      const input = params?.arguments ?? {};
      if (name === 'rea_status') {
        const text = app ? `편집기 연결됨: ${app.hello?.project ?? '(프로젝트 없음)'} · 도구 ${app.tools.length}개` : '편집기가 연결되지 않았습니다. 편집기를 열고 AI > 외부 에이전트 연결(MCP)에서 연결을 켜세요.';
        return reply(id, { content: [{ type: 'text', text }], isError: false });
      }
      try {
        const r = await callApp('call', { name, input: name === 'import_file' ? readForImport(input) : input });
        return reply(id, { content: r.content ?? [{ type: 'text', text: String(r.text ?? '') }], isError: !!r.isError });
      } catch (e) {
        return reply(id, { content: [{ type: 'text', text: e.message }], isError: true });
      }
    }
    if (isRequest) fail(id, -32601, `모르는 메서드: ${method}`);
  } catch (e) {
    if (isRequest) fail(id, -32603, e.message);
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return fail(null, -32700, 'JSON을 읽지 못했습니다.'); }
  for (const m of Array.isArray(msg) ? msg : [msg]) void handle(m);
});
rl.on('close', () => process.exit(0));

// ---------- WebSocket: 편집기 ----------
function wsSend(socket, text) {
  const data = Buffer.from(text, 'utf8');
  let head;
  if (data.length < 126) head = Buffer.from([0x81, data.length]);
  else if (data.length < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(data.length, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(data.length), 2); }
  socket.write(Buffer.concat([head, data]));
}

function onAppMessage(conn, text) {
  let m;
  try { m = JSON.parse(text); } catch { return; }
  if (m.type === 'hello') {
    if (app && app.socket !== conn) app.socket.destroy();
    app = { socket: conn, hello: m, tools: Array.isArray(m.tools) ? m.tools : [] };
    log(`편집기 연결: ${m.project ?? ''} (도구 ${app.tools.length}개)`);
    if (initialized) send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    return;
  }
  if (m.type === 'tools' && app?.socket === conn) {
    app.tools = Array.isArray(m.tools) ? m.tools : [];
    if (initialized) send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    return;
  }
  if (m.type === 'status' && app?.socket === conn) { app.hello = { ...app.hello, ...m }; return; }
  const p = pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  if (m.ok) p.resolve(m.result ?? {}); else p.reject(new Error(m.error || '편집기에서 실패했습니다.'));
}

function attach(conn) {
  let buf = Buffer.alloc(0);
  let parts = [];
  conn.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const fin = (buf[0] & 0x80) !== 0;
      const op = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (!masked) { conn.destroy(); return; } // 브라우저는 늘 가린다
      if (buf.length < off + 4 + len) return;
      const mask = buf.subarray(off, off + 4);
      const data = Buffer.from(buf.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(off + 4 + len);
      if (op === 0x8) { conn.end(Buffer.from([0x88, 0])); return; }
      if (op === 0x9) { conn.write(Buffer.concat([Buffer.from([0x8a, data.length]), data])); continue; }
      if (op === 0x1 || op === 0x0) {
        parts.push(data);
        if (fin) { const text = Buffer.concat(parts).toString('utf8'); parts = []; onAppMessage(conn, text); }
      }
    }
  });
  const gone = () => {
    if (app?.socket !== conn) return;
    app = null;
    for (const [id, p] of pending) { pending.delete(id); p.reject(new Error('편집기 연결이 끊겼습니다.')); }
    log('편집기 연결 끊김');
    if (initialized) send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
  };
  conn.on('close', gone);
  conn.on('error', gone);
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  res.end(`REA MCP 다리: 편집기 ${app ? '연결됨' : '없음'}\n`);
});
server.on('upgrade', (req, socket) => {
  const origin = req.headers.origin;
  if (req.url !== '/rea' || !origin || !ORIGINS.has(origin) || req.headers.upgrade?.toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    log(`거절: ${origin ?? '(출처 없음)'} ${req.url}`);
    return;
  }
  const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  attach(socket);
});
server.on('error', (e) => { log(`포트 ${PORT}를 열지 못했습니다: ${e.message}`); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => log(`편집기 연결을 기다립니다: ws://127.0.0.1:${PORT}/rea`));
