"use client";

import { useState, useCallback } from "react";
import { useTranslations } from "next-intl";
import { readCsrfTokenFromCookies } from "@/lib/api";
import { createChatStreamParser, type ChatStreamEvent } from "@/lib/chat-sse";
import type { ChatMessage } from "./page";

// ─── Helpers ────────────────────────────────────────────────────────────────

function uid(): string {
  return Math.random().toString(36).slice(2, 11);
}

// ─── Hook ───────────────────────────────────────────────────────────────────

export function useChatStream() {
  const t = useTranslations();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [activeManifests, setActiveManifests] = useState<string>();
  const [activeDiff, setActiveDiff] = useState<string>();
  const [activeIR, setActiveIR] = useState<string>();

  const sendMessage = useCallback(
    async (content: string) => {
      if (!content || streaming) return;

      const userMsg: ChatMessage = {
        id: uid(),
        role: "user",
        content,
      };
      const assistantMsg: ChatMessage = {
        id: uid(),
        role: "assistant",
        content: "",
        isStreaming: true,
      };

      setMessages((prev) => [...prev, userMsg, assistantMsg]);
      setStreaming(true);

      const patchAssistant = (patch: Partial<ChatMessage>) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantMsg.id ? { ...m, ...patch } : m))
        );
      };

      try {
        const csrfToken = readCsrfTokenFromCookies();
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (csrfToken) headers["x-csrf-token"] = csrfToken;

        const res = await fetch("/api/chatbot/chat", {
          method: "POST",
          headers,
          credentials: "include",
          body: JSON.stringify({ prompt: content }),
        });

        if (!res.ok || !res.body) {
          patchAssistant({
            content: t("chatbot.error.stream"),
            isStreaming: false,
          });
          setStreaming(false);
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const parser = createChatStreamParser();
        let accumulated = "";

        const applyEvents = (events: ChatStreamEvent[]) => {
          for (const event of events) {
            switch (event.type) {
              case "text":
                accumulated += event.content;
                patchAssistant({ content: accumulated });
                break;
              case "manifests":
                patchAssistant({ manifests: event.content });
                setActiveManifests(event.content);
                break;
              case "diff":
                patchAssistant({ diff: event.content });
                setActiveDiff(event.content);
                break;
              case "ir":
                patchAssistant({ ir: event.content });
                setActiveIR(event.content);
                break;
              case "status":
                patchAssistant({ status: event.status });
                break;
              case "dry_run_status":
                patchAssistant({
                  status: event.success
                    ? t(
                        event.corrected
                          ? "chatbot.status.validatedCorrected"
                          : "chatbot.status.validated"
                      )
                    : t("chatbot.status.validationFailed", {
                        error: event.error ?? "",
                      }),
                });
                break;
              case "correction_progress":
                patchAssistant({
                  status: t("chatbot.status.correcting", {
                    attempt: event.attempt,
                    maxRetries: event.maxRetries,
                  }),
                });
                break;
              case "error":
                patchAssistant({ error: event.message });
                break;
              case "done":
                break;
            }
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          applyEvents(parser.push(decoder.decode(value, { stream: true })));
        }
        applyEvents(parser.push(decoder.decode()));
        applyEvents(parser.flush());

        patchAssistant({ isStreaming: false });
      } catch {
        patchAssistant({
          content: t("chatbot.error.unavailable"),
          isStreaming: false,
        });
      } finally {
        setStreaming(false);
      }
    },
    [streaming, t]
  );

  const clearMessages = useCallback(() => {
    setMessages([]);
    setActiveManifests(undefined);
    setActiveDiff(undefined);
    setActiveIR(undefined);
  }, []);

  return {
    messages,
    streaming,
    activeManifests,
    activeDiff,
    activeIR,
    sendMessage,
    clearMessages,
  };
}
