/**
 * Sidebar — Dark navigation with search, conversation list, collapse/expand.
 * Hidden on mobile (<768px), collapsible on desktop.
 */
"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter, usePathname } from "next/navigation";
import {
  listConversations,
  deleteConversation,
  searchConversations,
  getConversation,
  type Conversation,
  type SearchResult,
} from "@/lib/api";
import { useCommentator } from "@/lib/commentator-context";
import { useTheme } from "@/lib/theme-context";

/** Format relative timestamp — "2m ago", "3h ago", "Yesterday", etc. */
function relativeTime(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function previewText(text: string | null): string {
  if (!text) return "No messages yet";
  const cleaned = text.replace(/\s+/g, " ").trim();
  return cleaned.length > 48 ? `${cleaned.slice(0, 48)}…` : cleaned;
}

export function Sidebar() {
  const [collapsed, setCollapsed] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const pathname = usePathname();
  const { clearNudges, clearActiveConversation, setConversationId } = useCommentator();
  const { setMode } = useTheme();

  const activeConvoId = pathname.startsWith("/c/") ? pathname.slice(3) : null;

  const fetchConversations = useCallback(async () => {
    try {
      const convos = await listConversations();
      setConversations(convos);
    } catch {
      /* API might not be running — fail silently */
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchConversations();
  }, [fetchConversations]);

  useEffect(() => {
    fetchConversations();
  }, [pathname, fetchConversations]);

  useEffect(() => {
    const handler = () => fetchConversations();
    window.addEventListener("conversation-updated", handler);
    return () => window.removeEventListener("conversation-updated", handler);
  }, [fetchConversations]);

  /* ⌘K / Ctrl+K opens search */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCollapsed(false);
        setSearchOpen(true);
        setTimeout(() => searchInputRef.current?.focus(), 0);
      }
      if (e.key === "Escape") {
        setSearchOpen(false);
        setSearchQuery("");
        setSearchResults([]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!searchOpen) return;
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const t = setTimeout(() => {
      searchConversations(q)
        .then(setSearchResults)
        .catch(() => setSearchResults([]))
        .finally(() => setSearching(false));
    }, 220);
    return () => clearTimeout(t);
  }, [searchQuery, searchOpen]);

  const handleNewConversation = () => {
    clearNudges();
    clearActiveConversation();
    setConversationId(null);
    setMode("freestyle");
    setSearchOpen(false);
    window.location.href = "/";
  };

  const handleSelectConversation = async (id: string) => {
    clearNudges();
    clearActiveConversation();
    setSearchOpen(false);
    setSearchQuery("");
    try {
      const convo = await getConversation(id);
      setMode(convo.mode === "zero_to_one" ? "zero_to_one" : "freestyle");
    } catch {
      setMode("freestyle");
    }
    router.push(`/c/${id}`);
  };

  const handleDeleteConversation = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    try {
      await deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (id === activeConvoId) {
        clearNudges();
        clearActiveConversation();
        setConversationId(null);
        setMode("freestyle");
        window.location.href = "/";
      }
    } catch {
      /* Fail silently */
    }
  };

  if (collapsed) {
    return (
      <div
        className="hidden md:flex"
        style={{
          width: 48, background: "#0a0a0a", flexDirection: "column",
          alignItems: "center", paddingTop: 14, gap: 10, flexShrink: 0,
        }}
      >
        <button
          onClick={handleNewConversation}
          title="New conversation"
          style={{
            width: 30, height: 30, borderRadius: 8,
            background: "#6366f1", border: "none", cursor: "pointer",
            color: "#fff", fontSize: 12, fontWeight: 700,
            display: "flex", alignItems: "center", justifyContent: "center",
          }}
        >
          A
        </button>
        <button
          onClick={() => setCollapsed(false)}
          title="Expand sidebar"
          style={{
            width: 30, height: 30, borderRadius: 8,
            background: "transparent", border: "1px solid #222",
            cursor: "pointer", color: "#888",
            display: "flex", alignItems: "center", justifyContent: "center",
          }}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
            <path d="M6 4L10 8L6 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
    );
  }

  return (
    <aside
      className="hidden md:flex"
      style={{
        width: 260, minWidth: 260, flexShrink: 0,
        background: "#0a0a0a", color: "#fff",
        flexDirection: "column", height: "100%",
        position: "relative",
      }}
    >
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        padding: "0 16px", height: 52, borderBottom: "1px solid #1a1a1a",
        flexShrink: 0,
      }}>
        <button
          onClick={handleNewConversation}
          title="New conversation"
          style={{
            display: "flex", alignItems: "center", gap: 10,
            background: "none", border: "none", cursor: "pointer", padding: 0,
            color: "#fff",
          }}
        >
          <div style={{
            width: 28, height: 28, borderRadius: 8,
            background: "#6366f1", display: "flex",
            alignItems: "center", justifyContent: "center",
            fontSize: 12, fontWeight: 700,
          }}>A</div>
          <span style={{ fontSize: 14, fontWeight: 600, letterSpacing: "-0.01em" }}>Averroes</span>
        </button>
        <button
          onClick={() => setCollapsed(true)}
          title="Collapse sidebar"
          style={{
            background: "none", border: "none", color: "#555",
            cursor: "pointer", padding: 4, borderRadius: 4,
          }}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path d="M10 12L6 8L10 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>

      <div style={{ padding: "10px 12px 4px", flexShrink: 0 }}>
        <button
          onClick={() => {
            setSearchOpen(true);
            setTimeout(() => searchInputRef.current?.focus(), 0);
          }}
          style={{
            width: "100%", display: "flex", alignItems: "center", gap: 8,
            padding: "8px 12px", borderRadius: 10, background: "#141414",
            border: "1px solid #1f1f1f", color: "#666", fontSize: 12,
            cursor: "pointer",
          }}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" />
          </svg>
          Search...
          <span style={{ marginLeft: "auto", fontSize: 10, color: "#444" }}>⌘K</span>
        </button>

        <button
          onClick={handleNewConversation}
          style={{
            width: "100%", display: "flex", alignItems: "center", gap: 8,
            padding: "8px 12px", marginTop: 4, borderRadius: 10,
            background: "transparent", border: "none", color: "#888",
            fontSize: 12, cursor: "pointer",
          }}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 5v14M5 12h14" />
          </svg>
          New conversation
        </button>
      </div>

      <nav style={{ flex: 1, overflowY: "auto", padding: "8px 8px" }}>
        <div style={{ padding: "4px 8px", fontSize: 10, fontWeight: 600, color: "#555", textTransform: "uppercase", letterSpacing: "0.05em" }}>
          Recent
        </div>

        {isLoading && (
          <p style={{ padding: "8px 10px", fontSize: 12, color: "#444" }}>Loading...</p>
        )}

        {!isLoading && conversations.length === 0 && (
          <p style={{ padding: "8px 10px", fontSize: 12, color: "#444" }}>No conversations yet</p>
        )}

        {conversations.map((convo) => {
          const isActive = convo.id === activeConvoId;
          return (
            <div
              key={convo.id}
              style={{
                position: "relative",
                display: "flex", alignItems: "center",
                borderRadius: 8,
                transition: "all 0.1s",
              }}
              onMouseEnter={(e) => {
                const btn = e.currentTarget.querySelector("button.convo-btn") as HTMLElement;
                const del = e.currentTarget.querySelector("button.delete-btn") as HTMLElement;
                if (!isActive && btn) { btn.style.background = "#141414"; btn.style.color = "#ddd"; }
                if (del) del.style.opacity = "1";
              }}
              onMouseLeave={(e) => {
                const btn = e.currentTarget.querySelector("button.convo-btn") as HTMLElement;
                const del = e.currentTarget.querySelector("button.delete-btn") as HTMLElement;
                if (!isActive && btn) { btn.style.background = "transparent"; btn.style.color = "#999"; }
                if (del) del.style.opacity = "0";
              }}
            >
              <button
                className="convo-btn"
                onClick={() => handleSelectConversation(convo.id)}
                style={{
                  width: "100%", display: "flex", alignItems: "center", gap: 10,
                  padding: "8px 10px", borderRadius: 8,
                  background: isActive ? "#1a1a1a" : "transparent",
                  border: "none",
                  color: isActive ? "#fff" : "#999",
                  fontSize: 13, cursor: "pointer",
                  textAlign: "left", transition: "all 0.1s",
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ opacity: isActive ? 0.7 : 0.4, flexShrink: 0 }}>
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {convo.title || "New conversation"}
                  </div>
                  <div style={{
                    display: "flex", justifyContent: "space-between", gap: 4,
                    fontSize: 10, color: "#555", marginTop: 1,
                  }}>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                      {previewText(convo.last_message_preview)}
                    </span>
                    <span style={{ flexShrink: 0 }}>{relativeTime(convo.updated_at)}</span>
                  </div>
                </div>
              </button>
              <button
                className="delete-btn"
                onClick={(e) => handleDeleteConversation(e, convo.id)}
                style={{
                  position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)",
                  width: 24, height: 24, borderRadius: 6,
                  background: "rgba(255, 255, 255, 0.08)",
                  border: "none", cursor: "pointer",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  color: "#666", opacity: 0,
                  transition: "all 0.15s",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "rgba(220, 74, 74, 0.2)";
                  e.currentTarget.style.color = "#dc4a4a";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "rgba(255, 255, 255, 0.08)";
                  e.currentTarget.style.color = "#666";
                }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
                  stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                </svg>
              </button>
            </div>
          );
        })}
      </nav>

      <div style={{
        borderTop: "1px solid #1a1a1a", padding: "12px 16px",
        display: "flex", alignItems: "center", gap: 10, flexShrink: 0,
      }}>
        <div style={{
          width: 24, height: 24, borderRadius: 12, background: "#1f1f1f",
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 10, color: "#888", fontWeight: 500,
        }}>Y</div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 12, color: "#888" }}>Your session</div>
          <div style={{ fontSize: 10, color: "#555" }}>Private to this browser</div>
        </div>
      </div>

      {/* Search overlay */}
      {searchOpen && (
        <div style={{
          position: "absolute", inset: 0, zIndex: 30,
          background: "rgba(10,10,10,0.96)",
          display: "flex", flexDirection: "column",
        }}>
          <div style={{ padding: 12, borderBottom: "1px solid #1a1a1a" }}>
            <div style={{
              display: "flex", alignItems: "center", gap: 8,
              padding: "8px 12px", borderRadius: 10,
              background: "#141414", border: "1px solid #2a2a2a",
            }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#666" strokeWidth="2">
                <circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" />
              </svg>
              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search conversations..."
                style={{
                  flex: 1, background: "transparent", border: "none",
                  outline: "none", color: "#fff", fontSize: 13,
                }}
              />
              <button
                onClick={() => {
                  setSearchOpen(false);
                  setSearchQuery("");
                  setSearchResults([]);
                }}
                style={{
                  background: "none", border: "none", color: "#666",
                  cursor: "pointer", fontSize: 11,
                }}
              >
                Esc
              </button>
            </div>
          </div>
          <div style={{ flex: 1, overflowY: "auto", padding: 8 }}>
            {searching && (
              <p style={{ padding: 12, fontSize: 12, color: "#555" }}>Searching…</p>
            )}
            {!searching && searchQuery.trim().length >= 2 && searchResults.length === 0 && (
              <p style={{ padding: 12, fontSize: 12, color: "#555" }}>No matches</p>
            )}
            {searchResults.map((r, i) => (
              <button
                key={`${r.conversation_id}-${i}`}
                onClick={() => handleSelectConversation(r.conversation_id)}
                style={{
                  width: "100%", textAlign: "left",
                  padding: "10px 12px", borderRadius: 8,
                  background: "transparent", border: "none",
                  color: "#ddd", cursor: "pointer", marginBottom: 4,
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = "#141414"; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
              >
                <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 4 }}>
                  {r.conversation_title}
                </div>
                <div style={{
                  fontSize: 11, color: "#666",
                  overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                }}>
                  {previewText(r.snippet)}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
