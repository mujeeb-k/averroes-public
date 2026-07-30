/**
 * Chat Panel — The main chat experience.
 *
 * Manages the full chat flow:
 * 1. Welcome screen / workshop placeholder / post-workshop handoff
 * 2. Message history with streaming bubbles
 * 3. Auto-scroll + file attachments
 * 4. Auto-triggers the commentator after each Averroes reply
 *
 * Theme-aware: Freestyle (light) / 0→1 (dark) until workshop handoff.
 */
"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { WelcomeScreen } from "./welcome-screen";
import { ChatInput, type ChatInputHandle } from "./chat-input";
import { MessageBubble } from "./message-bubble";
import {
  createConversation,
  streamChat,
  getMessages,
  getConversation,
  uploadFile,
  listFiles,
  deleteFile,
  type FileInfo,
} from "@/lib/api";
import { useTheme } from "@/lib/theme-context";
import { useCommentator } from "@/lib/commentator-context";

/** Local message type for UI state (before/during persistence) */
interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  isStreaming?: boolean;
}

interface ChatPanelProps {
  /** Conversation ID — null means new conversation (show welcome) */
  conversationId: string | null;
  /** Initial messages loaded from the API (for existing conversations) */
  initialMessages?: ChatMessage[];
}

export function ChatPanel({
  conversationId: initialConvoId,
  initialMessages = [],
}: ChatPanelProps) {
  const { mode, setMode, theme, setPanelOpen } = useTheme();
  const {
    setConversationId,
    signalPendingCommentary,
    runResponseAnalysis,
    refinedPrompt,
    clearRefinedPrompt,
    sendToWorkshop,
    activeMessages,
    workshopComplete,
    workshopPrompt,
    setWorkshopPrompt,
    completeWorkshopHandoff,
  } = useCommentator();
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [isLoading, setIsLoading] = useState(false);
  const [convoId, setConvoId] = useState<string | null>(initialConvoId);
  const [attachedFiles, setAttachedFiles] = useState<FileInfo[]>([]);
  const [handoffDraft, setHandoffDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<ChatInputHandle>(null);

  /** Load conversation mode + messages + files when navigating */
  useEffect(() => {
    if (!initialConvoId) {
      setMessages([]);
      setAttachedFiles([]);
      setConvoId(null);
      return;
    }

    setConvoId(initialConvoId);

    getConversation(initialConvoId)
      .then((convo) => {
        setMode(convo.mode === "zero_to_one" ? "zero_to_one" : "freestyle");
      })
      .catch(() => {
        /* ignore */
      });

    if (initialMessages.length === 0) {
      getMessages(initialConvoId)
        .then((msgs) => {
          setMessages(
            msgs
              .filter((m) => m.role !== "system")
              .map((m) => ({
                id: m.id,
                role: m.role as "user" | "assistant",
                content: m.content,
              })),
          );
        })
        .catch(() => {
          /* API might not be running */
        });
    }

    listFiles(initialConvoId)
      .then(setAttachedFiles)
      .catch(() => setAttachedFiles([]));
  }, [initialConvoId, initialMessages.length, setMode]);

  /** Keep handoff editor in sync with workshop prompt */
  useEffect(() => {
    if (workshopPrompt) {
      setHandoffDraft(workshopPrompt);
    }
  }, [workshopPrompt]);

  /** Auto-scroll to the bottom when messages change */
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, handoffDraft]);

  /** Sync conversation ID to commentator context */
  useEffect(() => {
    setConversationId(convoId);
  }, [convoId, setConversationId]);

  /** Inject refined prompt from panel "Use in chat".
   *  During post-workshop handoff the composer is hidden — update the center editor instead. */
  useEffect(() => {
    if (!refinedPrompt) return;
    if (workshopComplete && messages.length === 0) {
      setHandoffDraft(refinedPrompt);
      setWorkshopPrompt(refinedPrompt);
      clearRefinedPrompt();
      return;
    }
    if (chatInputRef.current) {
      chatInputRef.current.setInput(refinedPrompt);
      clearRefinedPrompt();
    }
  }, [refinedPrompt, clearRefinedPrompt, workshopComplete, messages.length, setWorkshopPrompt]);

  /** Core send path for Averroes (freestyle / post-workshop) */
  const sendToAverroes = useCallback(async (message: string, options?: { fromWorkshop?: boolean }) => {
    let activeConvoId = convoId;

    if (!activeConvoId) {
      try {
        const convo = await createConversation("regular");
        activeConvoId = convo.id;
        setConvoId(activeConvoId);
        window.history.replaceState(null, "", `/c/${activeConvoId}`);
      } catch {
        setMessages((prev) => [
          ...prev,
          { id: `err-${Date.now()}`, role: "assistant", content: "Failed to create conversation. Is the backend running?" },
        ]);
        return;
      }
    }

    if (options?.fromWorkshop) {
      await completeWorkshopHandoff(message);
      setMode("freestyle");
    }

    signalPendingCommentary();

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content: message,
    };
    setMessages((prev) => [...prev, userMsg]);

    const assistantId = `asst-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: assistantId, role: "assistant", content: "", isStreaming: true },
    ]);
    setIsLoading(true);

    let fullResponse = "";
    try {
      for await (const event of streamChat(activeConvoId, message)) {
        if (event.type === "chunk" && event.content) {
          fullResponse += event.content;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, content: m.content + event.content }
                : m
            )
          );
        } else if (event.type === "done") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, isStreaming: false, id: event.message_id || m.id }
                : m
            )
          );
          runResponseAnalysis(message, fullResponse);
        } else if (event.type === "title" && event.title) {
          window.dispatchEvent(new CustomEvent("conversation-updated"));
        } else if (event.type === "error") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, content: event.message || "Something went wrong.", isStreaming: false }
                : m
            )
          );
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Connection error. Check that the backend is running.";
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, content: msg, isStreaming: false }
            : m
        )
      );
    } finally {
      setIsLoading(false);
      window.dispatchEvent(new CustomEvent("conversation-updated"));
    }
  }, [
    convoId,
    completeWorkshopHandoff,
    setMode,
    signalPendingCommentary,
    runResponseAnalysis,
  ]);

  /** Handle sending a message — workshop vs Averroes */
  const handleSend = useCallback(async (message: string) => {
    if (mode === "zero_to_one" && !workshopComplete) {
      sendToWorkshop(message);
      return;
    }

    /* If we're still on the post-workshop handoff screen, treat send as handoff */
    if (workshopComplete && messages.length === 0) {
      await sendToAverroes(message, { fromWorkshop: true });
      return;
    }

    await sendToAverroes(message, {
      fromWorkshop: workshopComplete && mode === "zero_to_one",
    });
  }, [mode, workshopComplete, messages.length, sendToWorkshop, sendToAverroes]);

  /** Primary CTA on the center handoff card */
  const handleSendHandoff = useCallback(async () => {
    const prompt = handoffDraft.trim() || workshopPrompt?.trim();
    if (!prompt || isLoading) return;
    setWorkshopPrompt(prompt);
    await sendToAverroes(prompt, { fromWorkshop: true });
  }, [handoffDraft, workshopPrompt, isLoading, setWorkshopPrompt, sendToAverroes]);

  /** Handle file attachment */
  const handleFileAttach = useCallback(async (file: File) => {
    let activeConvoId = convoId;
    if (!activeConvoId) {
      try {
        const convo = await createConversation(mode === "zero_to_one" ? "zero_to_one" : "regular");
        activeConvoId = convo.id;
        setConvoId(activeConvoId);
        window.history.replaceState(null, "", `/c/${activeConvoId}`);
      } catch {
        return;
      }
    }
    try {
      const uploaded = await uploadFile(activeConvoId, file);
      setAttachedFiles((prev) => [...prev, uploaded]);

      if (mode === "zero_to_one" && !workshopComplete) {
        sendToWorkshop(`I've attached "${file.name}" — help me craft a prompt around it.`);
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Upload failed";
      alert(msg);
    }
  }, [convoId, mode, workshopComplete, sendToWorkshop]);

  /** Remove an attached file from UI and server */
  const handleFileRemove = useCallback(async (fileId: string) => {
    setAttachedFiles((prev) => prev.filter((f) => f.id !== fileId));
    try {
      await deleteFile(fileId);
    } catch {
      /* Local chip already removed */
    }
  }, []);

  const showHandoff =
    messages.length === 0 && workshopComplete && Boolean(workshopPrompt || handoffDraft);

  return (
    <div style={{
      flex: 1, display: "flex", flexDirection: "column", minHeight: 0,
      background: theme.bg,
      transition: "background 0.4s ease",
    }}>
      <div ref={scrollRef} style={{ flex: 1, overflowY: "auto" }}>
        {messages.length === 0 && mode === "zero_to_one" && activeMessages.length > 0 && !workshopComplete ? (
          <WorkshopPlaceholder theme={theme} />
        ) : showHandoff ? (
          <WorkshopHandoff
            theme={theme}
            value={handoffDraft}
            onChange={setHandoffDraft}
            onSend={handleSendHandoff}
            onKeepRefining={() => setPanelOpen(true)}
            isLoading={isLoading}
          />
        ) : messages.length === 0 ? (
          <WelcomeScreen onSelectPrompt={handleSend} />
        ) : (
          <div style={{
            maxWidth: 720, margin: "0 auto", width: "100%",
            padding: "28px 20px 32px",
            display: "flex", flexDirection: "column", gap: 28,
          }}>
            {messages.map((msg) => (
              <MessageBubble
                key={msg.id}
                role={msg.role}
                content={msg.content}
                isStreaming={msg.isStreaming}
              />
            ))}
          </div>
        )}
      </div>

      {/* Hide the bottom composer during center handoff — CTA lives on the card */}
      {!showHandoff && (
        <ChatInput
          ref={chatInputRef}
          onSubmit={handleSend}
          isLoading={isLoading}
          placeholder={
            mode === "zero_to_one" && !workshopComplete
              ? "Describe what you want to create..."
              : "Message Averroes..."
          }
          attachedFiles={attachedFiles}
          onFileAttach={handleFileAttach}
          onFileRemove={handleFileRemove}
        />
      )}
    </div>
  );
}

/** Center-stage review after workshop completes */
function WorkshopHandoff({
  theme,
  value,
  onChange,
  onSend,
  onKeepRefining,
  isLoading,
}: {
  theme: ReturnType<typeof useTheme>["theme"];
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onKeepRefining: () => void;
  isLoading: boolean;
}) {
  return (
    <div style={{
      flex: 1, display: "flex", alignItems: "center", justifyContent: "center",
      padding: "32px 20px 48px",
      minHeight: "100%",
    }}>
      <div style={{
        width: "100%", maxWidth: 640,
        display: "flex", flexDirection: "column", gap: 16,
      }}>
        <div style={{ textAlign: "center", marginBottom: 4 }}>
          <p style={{
            fontSize: 11, fontWeight: 600, letterSpacing: "0.08em",
            textTransform: "uppercase", color: theme.accent, marginBottom: 8,
          }}>
            Refined prompt
          </p>
          <h2 style={{
            fontSize: 22, fontWeight: 600, color: theme.text,
            letterSpacing: "-0.03em", marginBottom: 8,
          }}>
            Ready for Averroes
          </h2>
          <p style={{
            fontSize: 14, color: theme.textSecondary, lineHeight: 1.55,
            maxWidth: 420, margin: "0 auto",
          }}>
            This is the prompt Averroes will run — not the finished draft. Edit anything, then send.
          </p>
        </div>

        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={10}
          style={{
            width: "100%",
            resize: "vertical",
            minHeight: 180,
            padding: "16px 18px",
            borderRadius: 16,
            border: `1px solid ${theme.border}`,
            background: theme.bgSecondary,
            color: theme.text,
            fontSize: 14,
            lineHeight: 1.55,
            fontFamily: "inherit",
            outline: "none",
            boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
          }}
        />

        <div style={{
          display: "flex", gap: 10, flexWrap: "wrap",
          justifyContent: "center", marginTop: 4,
        }}>
          <button
            type="button"
            onClick={onSend}
            disabled={!value.trim() || isLoading}
            style={{
              padding: "11px 22px",
              borderRadius: 12,
              border: "none",
              background: theme.buttonBg,
              color: theme.buttonText,
              fontSize: 14, fontWeight: 600,
              cursor: !value.trim() || isLoading ? "default" : "pointer",
              opacity: !value.trim() || isLoading ? 0.5 : 1,
              display: "inline-flex", alignItems: "center", gap: 8,
            }}
          >
            {isLoading ? "Sending…" : "Send to Averroes"}
            {!isLoading && (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12h14M12 5l7 7-7 7" />
              </svg>
            )}
          </button>
          <button
            type="button"
            onClick={onKeepRefining}
            disabled={isLoading}
            style={{
              padding: "11px 18px",
              borderRadius: 12,
              border: `1px solid ${theme.border}`,
              background: "transparent",
              color: theme.textSecondary,
              fontSize: 14, fontWeight: 500,
              cursor: "pointer",
            }}
          >
            Keep refining
          </button>
        </div>
      </div>
    </div>
  );
}

const WORKSHOP_PHRASES = [
  "Refining your prompt",
  "Sharpening the details",
  "Crafting something better",
  "Almost there",
];

function WorkshopPlaceholder({ theme }: { theme: ReturnType<typeof useTheme>["theme"] }) {
  const [phraseIndex, setPhraseIndex] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setPhraseIndex((prev) => (prev + 1) % WORKSHOP_PHRASES.length);
    }, 4000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div style={{
      flex: 1, display: "flex", flexDirection: "column",
      alignItems: "center", justifyContent: "center",
      position: "relative",
      minHeight: "100%",
    }}>
      <div style={{
        position: "absolute", inset: 0,
        background: "rgba(0, 0, 0, 0.4)",
        backdropFilter: "blur(2px)",
        WebkitBackdropFilter: "blur(2px)",
      }} />

      <div style={{
        position: "relative", zIndex: 1,
        display: "flex", flexDirection: "column",
        alignItems: "center", gap: 16,
      }}>
        <div style={{
          color: theme.accent, opacity: 0.6,
          animation: "thinking-sparkle 3s ease-in-out infinite",
        }}>
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 2L13.5 8.5L20 10L13.5 11.5L12 18L10.5 11.5L4 10L10.5 8.5L12 2Z" />
          </svg>
        </div>

        <div
          key={phraseIndex}
          style={{
            fontSize: 15, fontWeight: 500, letterSpacing: "-0.01em",
            textAlign: "center", lineHeight: 1.6,
            background: "linear-gradient(90deg, rgba(255,255,255,0.4) 0%, rgba(255,255,255,0.8) 50%, rgba(255,255,255,0.4) 100%)",
            backgroundSize: "200% 100%",
            WebkitBackgroundClip: "text",
            WebkitTextFillColor: "transparent",
            backgroundClip: "text",
            animation: "shimmer-text 2.5s ease-in-out infinite, thinking-fade 4s ease-in-out",
          }}
        >
          {WORKSHOP_PHRASES[phraseIndex]}
        </div>

        <p style={{
          fontSize: 12, color: "rgba(255,255,255,0.35)",
          textAlign: "center", maxWidth: 260, lineHeight: 1.5,
        }}>
          Answer The Commentator on the right — your prompt takes shape there.
        </p>
      </div>
    </div>
  );
}
