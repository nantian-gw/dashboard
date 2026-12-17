import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const ts = require("typescript");

function loadChatSSE() {
  const source = readFileSync(resolve(root, "src/lib/chat-sse.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  });
  const cjsModule = { exports: {} };
  const run = new Function("exports", "module", "require", outputText);
  run(cjsModule.exports, cjsModule, require);
  return cjsModule.exports;
}

const yaml = [
  "apiVersion: gateway.networking.k8s.io/v1",
  "kind: Gateway",
  "metadata:",
  "  name: demo",
  "spec:",
  "  gatewayClassName: nantian-gw",
].join("\n");

test("named error event with JSON payload yields an error event", () => {
  const { parseChatStream } = loadChatSSE();

  const events = parseChatStream('event: error\ndata: {"error":"boom"}\n\n');

  assert.equal(events.length, 1);
  assert.deepEqual(events[0], {
    type: "error",
    message: "boom",
    source: "error",
  });
});

test("JSON error payloads without an event name are not dropped", () => {
  const { parseChatStream } = loadChatSSE();

  const events = parseChatStream('data: {"error":"boom"}\n\n');

  assert.equal(events.length, 1);
  assert.equal(events[0].type, "error");
  assert.equal(events[0].message, "boom");
});

test("correction_error and correction_failed surface as errors", () => {
  const { parseChatStream } = loadChatSSE();

  const events = parseChatStream(
    'event: correction_error\ndata: {"error":"stream broke"}\n\n' +
      'event: correction_failed\ndata: {"error":"validation failed after 2 retries"}\n\n'
  );

  assert.equal(events.length, 2);
  assert.deepEqual(events[0], {
    type: "error",
    message: "stream broke",
    source: "correction_error",
  });
  assert.deepEqual(events[1], {
    type: "error",
    message: "validation failed after 2 retries",
    source: "correction_failed",
  });
});

test("manifests event decodes JSON-wrapped YAML", () => {
  const { parseChatStream } = loadChatSSE();

  const events = parseChatStream(
    `event: manifests\ndata: ${JSON.stringify({ manifests: yaml })}\n\n`
  );

  assert.equal(events.length, 1);
  assert.deepEqual(events[0], { type: "manifests", content: yaml });
});

test("legacy manifests event decodes escaped YAML without literal \\n", () => {
  const { parseChatStream } = loadChatSSE();

  const escaped = yaml.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
  const events = parseChatStream(`event: manifests\ndata: ${escaped}\n\n`);

  assert.equal(events.length, 1);
  assert.equal(events[0].type, "manifests");
  assert.equal(events[0].content, yaml);
  assert.equal(events[0].content.includes("\\n"), false);
});

test("legacy multi-line YAML manifests event joins data lines", () => {
  const { parseChatStream } = loadChatSSE();

  const dataLines = yaml
    .split("\n")
    .map((line) => `data: ${line}`)
    .join("\n");
  const events = parseChatStream(`event: manifests\n${dataLines}\n\n`);

  assert.equal(events.length, 1);
  assert.deepEqual(events[0], { type: "manifests", content: yaml });
});

test("dry_run_status and correction_progress become status events", () => {
  const { parseChatStream } = loadChatSSE();

  const events = parseChatStream(
    'event: dry_run_status\ndata: {"success":false,"error":"bad yaml"}\n\n' +
      'event: correction_progress\ndata: {"attempt":1,"maxRetries":2}\n\n' +
      'event: dry_run_status\ndata: {"success":true,"corrected":true}\n\n'
  );

  assert.deepEqual(events, [
    {
      type: "dry_run_status",
      success: false,
      error: "bad yaml",
      corrected: false,
    },
    { type: "correction_progress", attempt: 1, maxRetries: 2 },
    {
      type: "dry_run_status",
      success: true,
      error: undefined,
      corrected: true,
    },
  ]);
});

test("CRLF line endings and chunk boundaries mid-event are handled", () => {
  const { createChatStreamParser } = loadChatSSE();
  const parser = createChatStreamParser();

  const stream = 'event: error\r\ndata: {"error":"boom"}\r\n\r\ndata: [DONE]\r\n\r\n';
  const events = [];
  for (const chunk of [stream.slice(0, 12), stream.slice(12, 37), stream.slice(37)]) {
    events.push(...parser.push(chunk));
  }
  events.push(...parser.flush());

  assert.deepEqual(events, [
    { type: "error", message: "boom", source: "error" },
    { type: "done" },
  ]);
});

test("final event without trailing newline is processed at flush", () => {
  const { createChatStreamParser } = loadChatSSE();
  const parser = createChatStreamParser();

  const events = parser.push('event: error\ndata: {"error":"last"}');
  assert.deepEqual(events, []);

  assert.deepEqual(parser.flush(), [
    { type: "error", message: "last", source: "error" },
  ]);
});

test("raw token chunks, JSON text payloads, and [DONE] are handled", () => {
  const { parseChatStream } = loadChatSSE();

  const events = parseChatStream(
    "data: hello\n\n" +
      'data: {"text":" world"}\n\n' +
      "event: token\ndata: {\"text\":\"!\"}\n\n" +
      "data: [DONE]\n\n"
  );

  assert.deepEqual(events, [
    { type: "text", content: "hello" },
    { type: "text", content: " world" },
    { type: "text", content: "!" },
    { type: "done" },
  ]);
});

test("SSE event names stay in sync with the gateway contract fixture", () => {
  const { GATEWAY_CHATBOT_SSE_EVENTS } = loadChatSSE();
  const fixture = JSON.parse(
    readFileSync(resolve(root, "test/fixtures/chatbot-sse-contract.json"), "utf8")
  );

  assert.deepEqual([...GATEWAY_CHATBOT_SSE_EVENTS].sort(), [...fixture.events].sort());
  assert.equal(fixture.terminal, "[DONE]");
});
