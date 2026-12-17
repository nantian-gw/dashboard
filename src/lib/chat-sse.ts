// Pure SSE parser for the chatbot stream contract emitted by
// nantian-gw/gateway `internal/admin/server_chatbot.go`.

export const GATEWAY_CHATBOT_ERROR_EVENTS = [
  "error",
  "correction_error",
  "correction_failed",
] as const;

export const GATEWAY_CHATBOT_SSE_EVENTS = [
  ...GATEWAY_CHATBOT_ERROR_EVENTS,
  "dry_run_status",
  "manifests",
  "correction_progress",
] as const;

export type ChatbotErrorSource = (typeof GATEWAY_CHATBOT_ERROR_EVENTS)[number];

export type ChatStreamEvent =
  | { type: "text"; content: string }
  | { type: "manifests"; content: string }
  | { type: "diff"; content: string }
  | { type: "ir"; content: string }
  | { type: "status"; status: string }
  | { type: "error"; message: string; source: ChatbotErrorSource }
  | {
      type: "dry_run_status";
      success: boolean;
      error?: string;
      corrected?: boolean;
    }
  | { type: "correction_progress"; attempt: number; maxRetries: number }
  | { type: "done" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tryParseJSON(data: string): unknown {
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

// The current gateway `escapeSSEData` helper writes JSON-string fragments
// without surrounding quotes (literal \n, \", \\). Decode those so manifests
// still render as YAML until gateway#59 lands.
function unescapeLegacySSE(data: string): string {
  if (!/\\["\\nrt]/.test(data)) return data;
  return data.replace(/\\(["\\nrt])/g, (_match, ch: string) => {
    switch (ch) {
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case '"':
        return '"';
      default:
        return "\\";
    }
  });
}

function extractMessage(data: string, record: Record<string, unknown>): string {
  return (
    asString(record.error) ??
    asString(record.message) ??
    (record.error !== undefined ? JSON.stringify(record.error) : undefined) ??
    data
  );
}

function interpretData(
  data: string,
  eventName: string
): ChatStreamEvent | null {
  const trimmed = data.trim();
  if (!trimmed) return null;
  if (trimmed === "[DONE]") return { type: "done" };

  const isKnownError = (GATEWAY_CHATBOT_ERROR_EVENTS as readonly string[]).includes(
    eventName
  );

  if (isKnownError) {
    const parsed = tryParseJSON(data);
    const record = isRecord(parsed) ? parsed : {};
    return {
      type: "error",
      message: extractMessage(data, record),
      source: eventName as ChatbotErrorSource,
    };
  }

  if (eventName === "dry_run_status") {
    const parsed = tryParseJSON(data);
    const record = isRecord(parsed) ? parsed : {};
    return {
      type: "dry_run_status",
      success: record.success === true || record.success === "true",
      error: asString(record.error),
      corrected: record.corrected === true || record.corrected === "true",
    };
  }

  if (eventName === "correction_progress") {
    const parsed = tryParseJSON(data);
    const record = isRecord(parsed) ? parsed : {};
    const attempt = Number(record.attempt);
    const maxRetries = Number(record.maxRetries);
    return {
      type: "correction_progress",
      attempt: Number.isFinite(attempt) ? attempt : 0,
      maxRetries: Number.isFinite(maxRetries) ? maxRetries : 0,
    };
  }

  if (eventName === "manifests") {
    const parsed = tryParseJSON(data);
    if (isRecord(parsed) && typeof parsed.manifests === "string") {
      return { type: "manifests", content: parsed.manifests };
    }
    if (typeof parsed === "string") {
      return { type: "manifests", content: parsed };
    }
    return { type: "manifests", content: unescapeLegacySSE(data) };
  }

  if (eventName === "diff" || eventName === "ir") {
    const parsed = tryParseJSON(data);
    if (isRecord(parsed) && typeof parsed[eventName] === "string") {
      return { type: eventName, content: parsed[eventName] as string };
    }
    return { type: eventName, content: data };
  }

  if (eventName === "token") {
    const parsed = tryParseJSON(data);
    if (isRecord(parsed) && typeof parsed.text === "string") {
      return { type: "text", content: parsed.text };
    }
    return { type: "text", content: data };
  }

  if (eventName === "status") {
    const parsed = tryParseJSON(data);
    if (isRecord(parsed) && typeof parsed.status === "string") {
      return { type: "status", status: parsed.status };
    }
    return { type: "status", status: data };
  }

  if (eventName === "done") return { type: "done" };

  const parsed = tryParseJSON(data);
  if (typeof parsed === "string") {
    return { type: "text", content: parsed };
  }
  if (isRecord(parsed)) {
    if (typeof parsed.text === "string") {
      return { type: "text", content: parsed.text };
    }
    if (typeof parsed.manifests === "string") {
      return { type: "manifests", content: parsed.manifests };
    }
    if (typeof parsed.diff === "string") {
      return { type: "diff", content: parsed.diff };
    }
    if (typeof parsed.ir === "string") {
      return { type: "ir", content: parsed.ir };
    }
    if (typeof parsed.status === "string") {
      return { type: "status", status: parsed.status };
    }
    if (parsed.error !== undefined) {
      return {
        type: "error",
        message: extractMessage(data, parsed),
        source: "error",
      };
    }
    return null;
  }

  // Named events that we do not recognize should not leak raw payloads into
  // the chat transcript.
  if (eventName && eventName !== "message") return null;

  // Unnamed non-JSON data is a raw LLM token chunk from the gateway.
  return { type: "text", content: data };
}

export interface ChatStreamParser {
  push(chunk: string): ChatStreamEvent[];
  flush(): ChatStreamEvent[];
}

export function createChatStreamParser(): ChatStreamParser {
  let buffer = "";
  let skipLeadingLF = false;
  let eventName = "";
  let dataLines: string[] = [];

  function dispatch(out: ChatStreamEvent[]): void {
    if (dataLines.length > 0) {
      const event = interpretData(dataLines.join("\n"), eventName);
      if (event) out.push(event);
    }
    dataLines = [];
    eventName = "";
  }

  function processLine(line: string, out: ChatStreamEvent[]): void {
    if (line === "") {
      dispatch(out);
      return;
    }
    if (line.startsWith(":")) return;

    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "event") {
      eventName = value;
    } else if (field === "data") {
      dataLines.push(value);
    }
  }

  return {
    push(chunk: string): ChatStreamEvent[] {
      const out: ChatStreamEvent[] = [];
      let start = 0;
      if (skipLeadingLF && chunk.length > 0) {
        if (chunk.startsWith("\n")) start = 1;
        skipLeadingLF = false;
      }
      buffer += chunk.slice(start);

      for (let i = 0; i < buffer.length; i++) {
        const ch = buffer[i];
        if (ch !== "\n" && ch !== "\r") continue;

        processLine(buffer.slice(start, i), out);
        start = i + 1;
        if (ch === "\r") {
          if (i + 1 < buffer.length) {
            if (buffer[i + 1] === "\n") {
              i++;
              start = i + 1;
            }
          } else {
            // A trailing CR may be the first half of a CRLF split across chunks.
            skipLeadingLF = true;
          }
        }
      }

      buffer = buffer.slice(start);
      return out;
    },

    flush(): ChatStreamEvent[] {
      const out: ChatStreamEvent[] = [];
      if (buffer.length > 0) {
        processLine(buffer, out);
        buffer = "";
      }
      skipLeadingLF = false;
      dispatch(out);
      return out;
    },
  };
}

export function parseChatStream(text: string): ChatStreamEvent[] {
  const parser = createChatStreamParser();
  return [...parser.push(text), ...parser.flush()];
}
