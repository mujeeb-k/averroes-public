/**
 * Commentator Panel — Always-visible side panel for The Commentator.
 *
 * Solid colored background (blue in Freestyle, red in 0→1).
 * White text throughout. Matches the reference design closely.
 *
 * States:
 * - Dormant: "Observing Mode" badge, idle message
 * - Active: Full conversation with The Commentator (LLM calls)
 *
 * In 0→1 mode, the panel IS the primary interaction surface — feels like
 * a text conversation, not a chatbot. Input is always visible.
 */
"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { useTheme, type CommentatorState } from "@/lib/theme-context";
import { useCommentator } from "@/lib/commentator-context";
import type { CommentatorMessage } from "@/lib/commentator-context";

export function CommentatorPanel() {
  const { mode, commentatorState, setCommentatorState, isPanelOpen, setPanelOpen } = useTheme();
  const {
    activeMessages,
    isCommentatorStreaming,
    isPendingCommentary,
    sendToCommentator,
    sendToWorkshop,
    setRefinedPrompt,
    workshopComplete,
    workshopPrompt,
    rateMessage,
  } = useCommentator();
  const [inputValue, setInputValue] = useState("");
  /* Tracks whether user clicked "Talk to Commentator" — shows the input field */
  const [isEngaged, setIsEngaged] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const feed: CommentatorMessage[] = [...activeMessages];

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  /* Auto-open the panel when a 0→1 workshop is actively running */
  useEffect(() => {
    if (mode === "zero_to_one" && !workshopComplete && activeMessages.length > 0) {
      setPanelOpen(true);
    }
  }, [mode, workshopComplete, activeMessages.length, setPanelOpen]);

  /** Auto-scroll when new messages appear */
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [feed.length, activeMessages]);

  /** Reset engaged state when conversation clears (e.g. new conversation) */
  useEffect(() => {
    if (activeMessages.length === 0) {
      setIsEngaged(false);
    }
  }, [activeMessages.length]);

  /** Handle "Use this prompt" — sends text to main chat input */
  const handleUsePrompt = useCallback((text: string) => {
    setRefinedPrompt(text);
  }, [setRefinedPrompt]);

  /** Handle sending a message — routes to workshop in 0→1 mode (pre-complete), coaching otherwise */
  const handleSend = useCallback(() => {
    const trimmed = inputValue.trim();
    if (!trimmed || isCommentatorStreaming) return;
    /* In 0→1 mode before workshop completes, send to workshop endpoint.
       After workshop is done, panel input goes to regular coaching. */
    if (mode === "zero_to_one" && !workshopComplete) {
      sendToWorkshop(trimmed);
    } else {
      sendToCommentator(trimmed);
    }
    setInputValue("");
  }, [inputValue, isCommentatorStreaming, sendToCommentator, sendToWorkshop, mode, workshopComplete]);

  /** Handle Enter key in input */
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  if (!isPanelOpen) return null;

  /* In 0→1 mode, only expand/overlay DURING the workshop (not before, not after).
     Once workshop completes, panel shrinks back so main chat is fully visible. */
  const isWorkshopActive = mode === "zero_to_one" && commentatorState === "active" && !workshopComplete;
  const shouldOverlay = isWorkshopActive || isMobile;
  const panelWidth = isMobile ? "100%" : isWorkshopActive ? 380 : 320;
  /* Use liquid gradient class based on current mode */
  const liquidClass = mode === "freestyle" ? "liquid-blue" : "liquid-red";

  /* Determine if the input area should show:
     - 0→1 mode: ALWAYS show input (text conversation feel)
     - Freestyle: show when user has explicitly engaged (clicked button or sent a message) */
  const hasUserEngaged = activeMessages.some(m => m.type === "user");
  const showInput = mode === "zero_to_one" || hasUserEngaged || isEngaged;

  return (
    <div
      className={`flex ${liquidClass}`}
      style={{
        width: panelWidth,
        minWidth: isMobile ? "100%" : panelWidth,
        maxWidth: isMobile ? "100%" : undefined,
        flexShrink: 0,
        height: "100%",
        flexDirection: "column",
        borderLeft: "none",
        transition: "all 0.4s cubic-bezier(0.16, 1, 0.3, 1)",
        /* Desktop: overlay while workshop active. Mobile: fullscreen overlay. */
        ...(shouldOverlay ? {
          position: "absolute" as const,
          right: 0,
          top: 0,
          bottom: 0,
          left: isMobile ? 0 : undefined,
          zIndex: 30,
          boxShadow: "-8px 0 32px rgba(0,0,0,0.2)",
        } : {}),
      }}
    >
      {/* ===== PANEL HEADER ===== */}
      <div className="glass-overlay" style={{
        padding: "16px 16px 14px",
        background: "rgba(0, 0, 0, 0.15)",
        borderBottom: "1px solid rgba(255, 255, 255, 0.1)",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexShrink: 0,
      }}>
        {/* Left: Title + mode badge */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{
            fontSize: 14, fontWeight: 600, color: "#ffffff",
            letterSpacing: "-0.01em",
          }}>
            The Commentator
          </span>
          <ObservingBadge state={commentatorState} isWorkshop={isWorkshopActive} />
        </div>

        {/* Right: Close button */}
        <button
          onClick={() => setPanelOpen(false)}
          style={{
            width: 24, height: 24, borderRadius: 8,
            background: "rgba(255, 255, 255, 0.12)",
            border: "none", cursor: "pointer",
            display: "flex", alignItems: "center", justifyContent: "center",
            color: "rgba(255, 255, 255, 0.7)",
            transition: "all 0.15s",
          }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* ===== MESSAGE FEED ===== */}
      <div
        ref={scrollRef}
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "16px 14px",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        {/* Dormant state — idle message. Hidden while pending (shimmer covers it). */}
        {feed.length === 0 && commentatorState === "dormant" && !isPendingCommentary && (
          <DormantState isWorkshop={mode === "zero_to_one" && !workshopComplete} />
        )}

        {/* Thinking shimmer — shown from the moment the user sends a message until
            the commentator has produced its first token. Two cases:
            1. isPendingCommentary: main chat still streaming, commentator not started yet
            2. Streaming with empty content: commentator started but no tokens yet */}
        {(isPendingCommentary ||
          (isCommentatorStreaming &&
            activeMessages.length > 0 &&
            activeMessages[activeMessages.length - 1].type === "commentator" &&
            activeMessages[activeMessages.length - 1].content === "")) && (
          <PanelThinkingState />
        )}

        {/* Render each feed item (skip empty streaming commentator messages — shimmer handles those) */}
        {(() => {
          /* Find the index of the last commentator message so the workshopFallback
             only applies there — not to every prior message once workshopComplete fires. */
          const lastCommentatorIdx = feed.reduce<number>(
            (last, m, i) => (m.type === "commentator" ? i : last),
            -1,
          );
          return feed.map((msg, idx) => {
            if (msg.type === "commentator" && msg.isStreaming && msg.content === "") return null;
            /* Pass workshopPrompt as fallback only for the last commentator message —
               covers the edge case where refinedPrompt wasn't set (e.g. older messages
               reloaded from DB) without polluting every prior message with the card. */
            const workshopFallback =
              workshopComplete && workshopPrompt && msg.type === "commentator" && !msg.refinedPrompt && idx === lastCommentatorIdx
                ? workshopPrompt
                : undefined;
            return (
              <FeedItem
                key={msg.id}
                message={msg}
                onUsePrompt={handleUsePrompt}
                onRate={rateMessage}
                isStreaming={msg.isStreaming}
                workshopPromptOverride={workshopFallback}
              />
            );
          });
        })()}
      </div>

      {/* ===== INPUT AREA =====
          In 0→1 mode: ALWAYS visible — feels like a text conversation.
          In Freestyle: shown when user explicitly engages (clicks "Talk to The Commentator"). */}
      {showInput && (
        <div className="glass-overlay" style={{
          padding: "10px 14px 14px",
          background: "rgba(0, 0, 0, 0.15)",
          borderTop: "1px solid rgba(255, 255, 255, 0.1)",
          flexShrink: 0,
        }}>
          <div style={{
            display: "flex", alignItems: "center", gap: 8,
            padding: "4px 4px 4px 12px",
            background: "rgba(255, 255, 255, 0.1)",
            borderRadius: 14,
            border: "1px solid rgba(255, 255, 255, 0.12)",
          }}>
            <textarea
              ref={inputRef}
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                mode === "zero_to_one" && !workshopComplete
                  ? "What do you want to build?"
                  : mode === "zero_to_one"
                  ? "Ask The Commentator..."
                  : "Talk to The Commentator..."
              }
              rows={1}
              style={{
                flex: 1, resize: "none", border: "none", outline: "none",
                background: "transparent", fontSize: 13, lineHeight: "20px",
                padding: "7px 0",
                color: "#ffffff", fontFamily: "inherit",
              }}
            />
            <button
              onClick={handleSend}
              disabled={!inputValue.trim() || isCommentatorStreaming}
              style={{
                width: 28, height: 28, borderRadius: 8,
                border: "none",
                cursor: inputValue.trim() ? "pointer" : "default",
                display: "flex", alignItems: "center", justifyContent: "center",
                background: inputValue.trim()
                  ? "rgba(255, 255, 255, 0.25)"
                  : "rgba(255, 255, 255, 0.08)",
                color: inputValue.trim() ? "#fff" : "rgba(255, 255, 255, 0.4)",
                transition: "all 0.15s",
                flexShrink: 0,
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12h14M12 5l7 7-7 7" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* ===== ENGAGE BUTTON =====
          Shown in Freestyle when user hasn't engaged the panel yet.
          Even if auto-commentator has posted observations, user still needs
          a way to start a conversation. In 0→1, input is always visible. */}
      {!showInput && (
        <div className="glass-overlay" style={{
          padding: "10px 14px 14px",
          background: "rgba(0, 0, 0, 0.15)",
          borderTop: "1px solid rgba(255, 255, 255, 0.1)",
          flexShrink: 0,
        }}>
          <button
            onClick={() => {
              setCommentatorState("active");
              setIsEngaged(true);
              setTimeout(() => inputRef.current?.focus(), 100);
            }}
            style={{
              width: "100%", padding: "9px 14px",
              borderRadius: 12,
              border: "1px solid rgba(255, 255, 255, 0.2)",
              background: "rgba(255, 255, 255, 0.1)",
              color: "#ffffff",
              fontSize: 12, fontWeight: 500,
              cursor: "pointer", transition: "all 0.15s",
              display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
            Talk to The Commentator
          </button>
        </div>
      )}
    </div>
  );
}

/* ========================================
   Sub-Components
   ======================================== */

/** Status badge — shown in header, adapts to mode */
function ObservingBadge({ state, isWorkshop }: { state: CommentatorState; isWorkshop: boolean }) {
  const label = isWorkshop
    ? "Workshop Mode"
    : { dormant: "Observing Mode", active: "Active" }[state];

  return (
    <div style={{
      padding: "2px 8px",
      borderRadius: 10,
      background: isWorkshop ? "rgba(255, 255, 255, 0.25)" : "rgba(255, 255, 255, 0.15)",
      fontSize: 10, fontWeight: 500,
      color: "rgba(255, 255, 255, 0.8)",
      letterSpacing: "0.02em",
    }}>
      {label}
    </div>
  );
}

/** Dormant state — clean centered idle message, adapts to mode */
function DormantState({ isWorkshop }: { isWorkshop: boolean }) {
  return (
    <div style={{
      flex: 1, display: "flex", flexDirection: "column",
      alignItems: "center", justifyContent: "center",
      gap: 6, padding: "20px 0",
    }}>
      <span style={{
        fontSize: 14, fontWeight: 500,
        color: "rgba(255, 255, 255, 0.7)",
        textAlign: "center", lineHeight: 1.6, maxWidth: 220,
        letterSpacing: "-0.01em",
      }}>
        {isWorkshop
          ? "Tell me what you're thinking — we'll shape it into something sharp."
          : "I'll comment from the side. If your ask is too thin to land, I'll offer a sharper prompt."}
      </span>
    </div>
  );
}

/** Thinking shimmer — shown while waiting for the first commentator token.
 *  Rotating words with a shimmer gradient, similar to the workshop placeholder effect. */
function PanelThinkingState() {
  const words = ["Pondering...", "Reflecting...", "Thinking...", "Considering..."];
  const [wordIndex, setWordIndex] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setWordIndex((prev) => (prev + 1) % words.length);
    }, 2000);
    return () => clearInterval(interval);
  }, [words.length]);

  return (
    <div className="animate-fade-in" style={{
      display: "flex", alignItems: "center", gap: 8,
      padding: "12px 14px",
    }}>
      {/* Pulsing sparkle icon */}
      <span style={{
        fontSize: 16, opacity: 0.7,
        animation: "pulse 2s ease-in-out infinite",
      }}>
        ✦
      </span>
      {/* Rotating word with shimmer effect */}
      <span
        className="shimmer-text"
        style={{
          fontSize: 13, fontWeight: 500,
          color: "rgba(255, 255, 255, 0.6)",
          letterSpacing: "-0.01em",
          transition: "opacity 0.3s ease",
        }}
      >
        {words[wordIndex]}
      </span>
    </div>
  );
}

/** Individual feed item — renders user messages, commentator responses, system messages */
function FeedItem({
  message,
  onUsePrompt,
  onRate,
  isStreaming,
  workshopPromptOverride,
}: {
  message: CommentatorMessage;
  onUsePrompt: (text: string) => void;
  onRate: (messageId: string, rating: 1 | -1) => void;
  isStreaming?: boolean;
  workshopPromptOverride?: string | null;
}) {
  /* User message in commentator chat — right-aligned like a text conversation */
  if (message.type === "user") {
    return (
      <div className="animate-fade-in" style={{
        alignSelf: "flex-end", maxWidth: "85%",
        padding: "8px 12px", borderRadius: "14px 14px 4px 14px",
        background: "rgba(255, 255, 255, 0.2)",
        color: "#ffffff",
        fontSize: 13, lineHeight: 1.5,
      }}>
        {message.content}
      </div>
    );
  }

  /* Commentator response — left-aligned like a text conversation */
  if (message.type === "commentator") {
    /* Strip delimiter markers and [WORKSHOP_READY] from visible commentary text.
       Uses case-insensitive, space-tolerant patterns to handle model variations.
       The refined prompt is rendered as a separate artifact card below. */
    const cleanContent = message.content
      .replace(/\[WORKSHOP_READY\]/g, "")
      .replace(/\[OFFER_REFINED_PROMPT\]/g, "")
      /* Complete block: ---PROMPT--- ... ---END--- (case-insensitive, spaces allowed) */
      .replace(/---\s*PROMPT\s*---[\s\S]*?---\s*END\s*---/gi, "")
      /* Partial block mid-stream: from ---PROMPT--- to end of string */
      .replace(/---\s*PROMPT\s*---[\s\S]*/gi, "")
      /* Orphan closing delimiter (model outputs ---END--- without the opening) */
      .replace(/---\s*END\s*---/gi, "")
      /* Section labels the model is instructed to emit */
      .replace(/^\s*\*{0,2}OBSERVATION\*{0,2}\s*:?\s*/i, "")
      .replace(/\*{0,2}REFINED PROMPT\*{0,2}[:\s][\s\S]*/i, "")
      .trim();

    /* Freestyle: trust server gate ([OFFER_REFINED_PROMPT]). Workshop: allow override.
       Do not client-extract freestyle prompts — that resurfaced invented cards. */
    const refinedPrompt = message.refinedPrompt || workshopPromptOverride || null;
    const showPromptCard = isStreaming
      ? /\[OFFER_REFINED_PROMPT\]/i.test(message.content)
      : Boolean(refinedPrompt);

    return (
      <div className="animate-fade-in" style={{
        maxWidth: "90%",
        display: "flex", flexDirection: "column", gap: 10,
      }}>
        {/* Observation bubble */}
        {cleanContent && (
          <div
            className={isStreaming ? "streaming-cursor" : ""}
            style={{
              padding: "10px 12px", borderRadius: "14px 14px 14px 4px",
              background: "rgba(0, 0, 0, 0.15)",
              border: "1px solid rgba(255, 255, 255, 0.08)",
              fontSize: 13, lineHeight: 1.55, color: "#ffffff",
              whiteSpace: "pre-wrap",
              textWrap: "pretty",
            }}
          >
            {cleanContent
              .replace(/\*\*(.+?)\*\*/g, "$1")
              .replace(/\*(.+?)\*/g, "$1")
              .replace(/^#{1,6}\s+/gm, "")
              .replace(/^>\s+/gm, "")
              .replace(/`(.+?)`/g, "$1")
              .trim()}
          </div>
        )}

        {/* ── Rating thumbs — only shown after streaming completes and a DB ID exists ── */}
        {!isStreaming && message.coachMessageId && (
          <div style={{ display: "flex", gap: 4, paddingLeft: 2 }}>
            {([1, -1] as const).map((value) => {
              const isActive = message.rating === value;
              const isThumbUp = value === 1;
              return (
                <button
                  key={value}
                  onClick={() => onRate(message.id, value)}
                  title={isThumbUp ? "Helpful" : "Not helpful"}
                  style={{
                    display: "flex", alignItems: "center", justifyContent: "center",
                    width: 24, height: 24, borderRadius: 6,
                    border: "1px solid rgba(255, 255, 255, 0.15)",
                    background: isActive ? "rgba(255, 255, 255, 0.2)" : "transparent",
                    color: isActive ? "#ffffff" : "rgba(255, 255, 255, 0.35)",
                    cursor: "pointer",
                    transition: "all 0.15s",
                    flexShrink: 0,
                  }}
                >
                  {isThumbUp ? (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill={isActive ? "currentColor" : "none"}
                      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14z" />
                      <path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3" />
                    </svg>
                  ) : (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill={isActive ? "currentColor" : "none"}
                      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3H10z" />
                      <path d="M17 2h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17" />
                    </svg>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* ── Refined Prompt Artifact ──────────────────────────────────────
            Card shell appears mid-stream the moment ---PROMPT--- is detected,
            showing shimmer skeleton lines. When streaming ends and the server
            sends the extracted prompt, content fades in — no pop. */}
        {showPromptCard && (
          <div className="animate-fade-in" style={{
            borderRadius: 14,
            background: "rgba(255, 255, 255, 0.97)",
            border: "1px solid rgba(255, 255, 255, 0.55)",
            boxShadow: "0 8px 28px rgba(0, 0, 0, 0.18), 0 1px 3px rgba(0,0,0,0.08)",
            overflow: "hidden",
          }}>
            <div style={{
              padding: "8px 12px",
              background: "rgba(0, 0, 0, 0.04)",
              borderBottom: "1px solid rgba(0, 0, 0, 0.06)",
              display: "flex", alignItems: "center", gap: 6,
            }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
                stroke="rgba(0,0,0,0.4)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2L13.5 8.5L20 10L13.5 11.5L12 18L10.5 11.5L4 10L10.5 8.5L12 2Z" />
              </svg>
              <span style={{
                fontSize: 10, fontWeight: 700, letterSpacing: "0.06em",
                color: "rgba(0, 0, 0, 0.4)",
                textTransform: "uppercase",
              }}>
                Try this instead
              </span>
            </div>

            <div style={{ padding: "12px 14px" }}>
              {isStreaming || !refinedPrompt ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                  <div className="shimmer-block" style={{ height: 11, width: "95%", borderRadius: 4, background: "linear-gradient(90deg, rgba(0,0,0,0.06) 25%, rgba(0,0,0,0.12) 50%, rgba(0,0,0,0.06) 75%)", backgroundSize: "200% 100%", animation: "shimmer-sweep 1.5s ease-in-out infinite" }} />
                  <div className="shimmer-block" style={{ height: 11, width: "80%", borderRadius: 4, background: "linear-gradient(90deg, rgba(0,0,0,0.06) 25%, rgba(0,0,0,0.12) 50%, rgba(0,0,0,0.06) 75%)", backgroundSize: "200% 100%", animation: "shimmer-sweep 1.5s ease-in-out infinite" }} />
                  <div className="shimmer-block" style={{ height: 11, width: "65%", borderRadius: 4, background: "linear-gradient(90deg, rgba(0,0,0,0.06) 25%, rgba(0,0,0,0.12) 50%, rgba(0,0,0,0.06) 75%)", backgroundSize: "200% 100%", animation: "shimmer-sweep 1.5s ease-in-out infinite" }} />
                </div>
              ) : (
                <div className="animate-fade-in" style={{
                  fontSize: 13, lineHeight: 1.6,
                  color: "#111827", whiteSpace: "pre-wrap",
                  textWrap: "pretty",
                }}>
                  {refinedPrompt
                    .replace(/\*\*(.+?)\*\*/g, "$1")
                    .replace(/\*(.+?)\*/g, "$1")
                    .replace(/^#{1,6}\s+/gm, "")
                    .replace(/^>\s+/gm, "")
                    .replace(/`(.+?)`/g, "$1")
                    .trim()}
                </div>
              )}
            </div>

            {!isStreaming && refinedPrompt && (
            <div style={{
              padding: "8px 10px 10px",
              borderTop: "1px solid rgba(0, 0, 0, 0.06)",
            }}>
              <button
                onClick={() => onUsePrompt(refinedPrompt)}
                style={{
                  width: "100%", padding: "9px 0",
                  borderRadius: 10,
                  border: "1px solid rgba(0, 0, 0, 0.1)",
                  background: "rgba(0, 0, 0, 0.05)",
                  color: "#111827",
                  fontSize: 12, fontWeight: 600,
                  cursor: "pointer",
                  display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
                  transition: "background 0.15s, transform 0.12s",
                  minHeight: 40,
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "rgba(0, 0, 0, 0.09)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "rgba(0, 0, 0, 0.05)";
                  e.currentTarget.style.transform = "scale(1)";
                }}
                onMouseDown={(e) => {
                  e.currentTarget.style.transform = "scale(0.96)";
                }}
                onMouseUp={(e) => {
                  e.currentTarget.style.transform = "scale(1)";
                }}
              >
                Use in chat
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none"
                  stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12h14M12 5l7 7-7 7" />
                </svg>
              </button>
            </div>
            )}
          </div>
        )}
      </div>
    );
  }

  /* System messages */
  return (
    <div style={{
      textAlign: "center", fontSize: 11,
      color: "rgba(255, 255, 255, 0.5)",
      padding: "4px 0",
    }}>
      {message.content}
    </div>
  );
}
