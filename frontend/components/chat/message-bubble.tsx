/**
 * Message Bubble — single chat message.
 *
 * User messages: compact pill on the right.
 * Assistant messages: open prose (no heavy card) so long drafts/plans read cleanly.
 *
 * Theme-aware: Freestyle (light) / 0→1 (dark).
 */
"use client";

import { useState, useEffect } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useTheme } from "@/lib/theme-context";

/** Pool of thinking-related words — rotates randomly while waiting for first token */
const THINKING_WORDS = [
  "Thinking",
  "Pondering",
  "Mulling",
  "Considering",
  "Reflecting",
  "Reasoning",
  "Analyzing",
  "Processing",
  "Deliberating",
  "Contemplating",
];

interface MessageBubbleProps {
  role: "user" | "assistant";
  content: string;
  isStreaming?: boolean;
}

export function MessageBubble({ role, content, isStreaming }: MessageBubbleProps) {
  const { theme, mode } = useTheme();
  const isUser = role === "user";
  const isDark = mode === "zero_to_one";

  return (
    <div
      className="animate-fade-in"
      style={{ display: "flex", gap: 12, justifyContent: isUser ? "flex-end" : "flex-start" }}
    >
      {!isUser && (
        <div style={{
          width: 28, height: 28, borderRadius: 14, flexShrink: 0,
          background: theme.accent,
          display: "flex", alignItems: "center", justifyContent: "center",
          color: "#fff", fontSize: 11, fontWeight: 600, marginTop: 3,
        }}>
          A
        </div>
      )}

      <div style={{
        /* Assistant gets full reading width; user stays a compact bubble */
        maxWidth: isUser ? "72%" : "100%",
        minWidth: 0,
        flex: isUser ? undefined : 1,
        padding: (!isUser && isStreaming && !content)
          ? "6px 0"
          : (isUser ? "10px 16px" : "2px 0 4px"),
        ...(isUser ? {
          background: isDark ? "rgba(255,255,255,0.08)" : "#f0f0f2",
          borderRadius: "18px 18px 4px 18px",
        } : {
          /* Open document — no card chrome so long plans/emails can breathe */
          background: "transparent",
          borderRadius: 0,
          border: "none",
          boxShadow: "none",
        }),
      }}>
        {isUser ? (
          <div style={{
            fontSize: 14, lineHeight: 1.55,
            color: theme.text,
            textWrap: "pretty",
          }}>
            {content || "..."}
          </div>
        ) : (
          <div
            className={`markdown-content ${isStreaming ? "streaming-cursor" : ""}`}
            style={{
              fontSize: 15, lineHeight: 1.7,
              color: theme.text,
              letterSpacing: "-0.011em",
            }}
          >
            {content ? (
              isStreaming ? (
                <span style={{ whiteSpace: "pre-wrap" }}>{content}</span>
              ) : (
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    p: ({ children }) => (
                      <p style={{
                        margin: "0 0 12px 0",
                        textWrap: "pretty",
                      }}>{children}</p>
                    ),
                    h1: ({ children }) => (
                      <h1 style={{
                        fontSize: 20, fontWeight: 650, margin: "22px 0 10px 0",
                        letterSpacing: "-0.03em", lineHeight: 1.25,
                        textWrap: "balance",
                      }}>{children}</h1>
                    ),
                    h2: ({ children }) => (
                      <h2 style={{
                        fontSize: 17, fontWeight: 650, margin: "20px 0 8px 0",
                        letterSpacing: "-0.02em", lineHeight: 1.3,
                        textWrap: "balance",
                      }}>{children}</h2>
                    ),
                    h3: ({ children }) => (
                      <h3 style={{
                        fontSize: 15, fontWeight: 600, margin: "16px 0 6px 0",
                        letterSpacing: "-0.015em", lineHeight: 1.35,
                        textWrap: "balance",
                      }}>{children}</h3>
                    ),
                    strong: ({ children }) => (
                      <strong style={{ fontWeight: 600 }}>{children}</strong>
                    ),
                    ul: ({ children }) => (
                      <ul style={{
                        margin: "4px 0 14px 0", paddingLeft: 20,
                        display: "flex", flexDirection: "column", gap: 4,
                      }}>{children}</ul>
                    ),
                    ol: ({ children }) => (
                      <ol style={{
                        margin: "4px 0 14px 0", paddingLeft: 20,
                        display: "flex", flexDirection: "column", gap: 4,
                      }}>{children}</ol>
                    ),
                    li: ({ children }) => (
                      <li style={{
                        marginBottom: 0,
                        paddingLeft: 2,
                        textWrap: "pretty",
                      }}>{children}</li>
                    ),
                    code: ({ children, className }) => {
                      const isBlock = className?.includes("language-");
                      if (isBlock) {
                        return (
                          <pre style={{
                            background: isDark ? "rgba(255,255,255,0.06)" : "#f4f4f6",
                            borderRadius: 12, padding: "12px 14px",
                            margin: "10px 0 14px", overflow: "auto",
                            fontSize: 13, lineHeight: 1.55,
                            border: `1px solid ${isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.06)"}`,
                          }}>
                            <code style={{ fontFamily: "var(--font-geist-mono), 'SF Mono', 'Fira Code', monospace" }}>{children}</code>
                          </pre>
                        );
                      }
                      return (
                        <code style={{
                          background: isDark ? "rgba(255,255,255,0.08)" : "#f0f0f2",
                          padding: "1px 5px", borderRadius: 5,
                          fontSize: 13, fontFamily: "var(--font-geist-mono), 'SF Mono', 'Fira Code', monospace",
                        }}>
                          {children}
                        </code>
                      );
                    },
                    table: ({ children }) => (
                      <div style={{ overflowX: "auto", margin: "10px 0 14px" }}>
                        <table style={{
                          borderCollapse: "collapse", width: "100%", fontSize: 13,
                          border: `1px solid ${isDark ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.08)"}`,
                          borderRadius: 10,
                        }}>{children}</table>
                      </div>
                    ),
                    th: ({ children }) => (
                      <th style={{
                        padding: "8px 12px", textAlign: "left", fontWeight: 600, fontSize: 12,
                        borderBottom: `1px solid ${isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.1)"}`,
                        background: isDark ? "rgba(255,255,255,0.04)" : "#f5f5f7",
                      }}>{children}</th>
                    ),
                    td: ({ children }) => (
                      <td style={{
                        padding: "8px 12px",
                        borderBottom: `1px solid ${isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.05)"}`,
                      }}>{children}</td>
                    ),
                    blockquote: ({ children }) => (
                      <blockquote style={{
                        borderLeft: `3px solid ${theme.accent}`,
                        margin: "10px 0 14px", padding: "2px 0 2px 14px",
                        color: theme.textSecondary,
                      }}>
                        {children}
                      </blockquote>
                    ),
                    hr: () => (
                      <hr style={{
                        border: "none",
                        borderTop: `1px solid ${isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)"}`,
                        margin: "18px 0",
                      }} />
                    ),
                  }}
                >
                  {content}
                </ReactMarkdown>
              )
            ) : (
              isStreaming ? <ThinkingIndicator theme={theme} /> : "..."
            )}
          </div>
        )}
      </div>

      {isUser && (
        <div style={{
          width: 28, height: 28, borderRadius: 14, flexShrink: 0,
          background: isDark ? "rgba(255,255,255,0.1)" : "#e5e5e7",
          display: "flex", alignItems: "center", justifyContent: "center",
          color: theme.textTertiary, fontSize: 11, fontWeight: 600, marginTop: 3,
        }}>
          U
        </div>
      )}
    </div>
  );
}

/** Animated thinking indicator — small sparkle + rotating words */
export function ThinkingIndicator({ theme, variant = "chat" }: {
  theme: ReturnType<typeof useTheme>["theme"];
  variant?: "chat" | "commentator";
}) {
  const [wordIndex, setWordIndex] = useState(() =>
    Math.floor(Math.random() * THINKING_WORDS.length)
  );

  useEffect(() => {
    const interval = setInterval(() => {
      setWordIndex((prev) => {
        let next: number;
        do { next = Math.floor(Math.random() * THINKING_WORDS.length); } while (next === prev);
        return next;
      });
    }, 3000);
    return () => clearInterval(interval);
  }, []);

  const isCommentator = variant === "commentator";
  const textColor = isCommentator ? "rgba(255, 255, 255, 0.6)" : theme.textTertiary;
  const sparkleColor = isCommentator ? "rgba(255, 255, 255, 0.5)" : theme.accent;

  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 7, padding: "2px 0",
    }}>
      <svg
        width="14" height="14" viewBox="0 0 24 24" fill="none"
        stroke={sparkleColor} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
        style={{ animation: "thinking-sparkle 2s ease-in-out infinite", flexShrink: 0 }}
      >
        <path d="M12 2L13.5 8.5L20 10L13.5 11.5L12 18L10.5 11.5L4 10L10.5 8.5L12 2Z" />
      </svg>
      <span
        key={wordIndex}
        style={{
          fontSize: 13, fontWeight: 500, color: textColor,
          letterSpacing: "-0.01em",
          animation: "thinking-fade 3s ease-in-out",
        }}
      >
        {THINKING_WORDS[wordIndex]}...
      </span>
    </div>
  );
}
