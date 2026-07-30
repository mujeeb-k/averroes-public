/**
 * Commentator Context — Shared state between ChatPanel and CommentatorPanel.
 *
 * Bridges the gap between the chat (page-level) and commentator panel (layout-level)
 * by providing shared state and handlers for:
 * - Auto-triggered prompt suggestions after each chat exchange
 * - Active coaching conversation (messages + streaming)
 * - "Use refined prompt" flow (commentator → chat input)
 * - Conversation ID tracking (so commentator knows which convo to coach)
 * - Workshop mode (0→1) for guided prompt refinement
 */
"use client";

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from "react";
import {
  streamCoach,
  streamWorkshop,
  createConversation,
  rateCoaching,
  getCoachMessages,
  sendWorkshopPrompt,
} from "@/lib/api";
import { useTheme } from "@/lib/theme-context";

/* ========================================
   Types
   ======================================== */

/** A message in the commentator's active conversation */
export interface CommentatorMessage {
  id: string;
  type: "user" | "commentator" | "system";
  content: string;
  timestamp: Date;
  isStreaming?: boolean;
  /** Server-extracted refined prompt — set on done event, avoids client-side regex parsing */
  refinedPrompt?: string | null;
  /** DB ID of this coaching message — needed to submit ratings */
  coachMessageId?: string;
  /** User's rating for this message: +1 thumbs up, -1 thumbs down, undefined = unrated */
  rating?: 1 | -1;
}

interface CommentatorContextValue {

  /** Messages in active coaching conversation */
  activeMessages: CommentatorMessage[];

  /** Whether the commentator is streaming a response */
  isCommentatorStreaming: boolean;

  /** Current conversation ID (set by ChatPanel) */
  conversationId: string | null;

  /** Set the conversation ID (called by ChatPanel when convo is created) */
  setConversationId: (id: string | null) => void;

  /** Refined prompt from the commentator, ready to use in main chat */
  refinedPrompt: string | null;

  /** Clear the refined prompt after ChatPanel consumes it */
  clearRefinedPrompt: () => void;

  /** Set a refined prompt (from commentator → chat input) */
  setRefinedPrompt: (prompt: string) => void;

  /** Workshop-extracted prompt — shown in center handoff + panel card */
  workshopPrompt: string | null;

  /** Whether the workshop has completed (prompt card shown, waiting for user action) */
  workshopComplete: boolean;

  /** Update the workshop prompt text (center handoff edits) */
  setWorkshopPrompt: (prompt: string | null) => void;

  /** Flip DB mode to regular after the user sends the refined prompt to Averroes */
  completeWorkshopHandoff: (prompt: string) => Promise<void>;

  /** True from when user sends a message until the auto-commentator starts streaming.
   *  Used to show the "Pondering..." shimmer while the main chat is still responding. */
  isPendingCommentary: boolean;

  /** Signal that commentary is incoming — shows shimmer in the panel immediately. */
  signalPendingCommentary: () => void;

  /**
   * Run post-response analysis (after LLM responds).
   * Auto-triggers the commentator to generate a prompt suggestion.
   */
  runResponseAnalysis: (prompt: string, response: string) => void;

  /** Send a message to the commentator (Active coaching) */
  sendToCommentator: (message: string) => Promise<void>;

  /** Reset commentator state (e.g. when starting a new conversation) */
  clearNudges: () => void;

  /** Clear the active conversation */
  clearActiveConversation: () => void;

  /** Send a message to the 0→1 workshop (creates conversation if needed) */
  sendToWorkshop: (message: string) => Promise<void>;

  /** Rate a commentator observation (+1 thumbs up, -1 thumbs down).
   *  Updates local state immediately for instant UI feedback, then persists to backend. */
  rateMessage: (messageId: string, rating: 1 | -1) => Promise<void>;
}

/* ========================================
   Context
   ======================================== */

const CommentatorContext = createContext<CommentatorContextValue | null>(null);

/** Hook to access commentator state and actions */
export function useCommentator(): CommentatorContextValue {
  const ctx = useContext(CommentatorContext);
  if (!ctx) throw new Error("useCommentator must be used within CommentatorProvider");
  return ctx;
}

/* ========================================
   Provider
   ======================================== */

export function CommentatorProvider({ children }: { children: ReactNode }) {
  const { setCommentatorState } = useTheme();
  const [activeMessages, setActiveMessages] = useState<CommentatorMessage[]>([]);
  const [isCommentatorStreaming, setIsCommentatorStreaming] = useState(false);
  /* True from message send until auto-commentator starts — drives the panel shimmer */
  const [isPendingCommentary, setIsPendingCommentary] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [refinedPrompt, setRefinedPrompt] = useState<string | null>(null);
  /* Workshop-extracted prompt — shown as prompt card, user must click "Use in chat" to inject */
  const [workshopPrompt, setWorkshopPrompt] = useState<string | null>(null);
  /* Whether the workshop flow has completed (prompt delivered, ready for main chat) */
  const [workshopComplete, setWorkshopComplete] = useState(false);

  /* Ref to track the latest conversation ID in async callbacks */
  const convoIdRef = useRef<string | null>(null);
  convoIdRef.current = conversationId;

  /* Tracks which conversation we last loaded history for — prevents double-loads
     and lets clearActiveConversation signal that a reload is needed next time. */
  const historyLoadedForRef = useRef<string | null>(null);

  /* Load coach message history when navigating to an existing conversation.
     Runs whenever conversationId is set to a new non-null value.
     Skipped if streaming is active (active session takes precedence). */
  useEffect(() => {
    if (!conversationId) return;
    if (historyLoadedForRef.current === conversationId) return;
    historyLoadedForRef.current = conversationId;

    getCoachMessages(conversationId)
      .then((history) => {
        /* Stale check: if the user navigated away while fetching, discard results */
        if (convoIdRef.current !== conversationId) return;
        if (!history.length) return;

        const mapped: CommentatorMessage[] = [];
        for (const msg of history) {
          /* manual + workshop: the user typed something in the panel — show it as a bubble.
             auto: user_prompt is the main chat message that triggered the observation —
             it lives in the main chat already, so no duplicate bubble in the panel. */
          if (msg.coach_type !== "auto" && msg.user_prompt) {
            mapped.push({
              id: `history-user-${msg.id}`,
              type: "user",
              content: msg.user_prompt,
              timestamp: new Date(msg.created_at),
            });
          }
          mapped.push({
            id: msg.id,
            type: "commentator",
            content: msg.coach_response,
            timestamp: new Date(msg.created_at),
            isStreaming: false,
            refinedPrompt: msg.refined_prompt ?? null,
            coachMessageId: msg.id,
            rating: msg.rating != null ? (msg.rating as 1 | -1) : undefined,
          });
        }

        setActiveMessages(mapped);
        setCommentatorState("active");

        /* Restore workshop state only when a turn was marked READY */
        const lastWorkshop = [...history].reverse().find(
          (m) =>
            m.coach_type === "workshop" &&
            m.refined_prompt &&
            m.coach_response.includes("[WORKSHOP_READY]"),
        );
        if (lastWorkshop?.refined_prompt) {
          setWorkshopPrompt(lastWorkshop.refined_prompt);
          setWorkshopComplete(true);
        }
      })
      .catch(() => { /* fail silently — panel stays dormant */ });
  }, [conversationId, setCommentatorState]);

  /** Signal that commentary is incoming — shows the panel shimmer immediately.
   *  Called when the user sends a message, before the main chat even responds. */
  const signalPendingCommentary = useCallback(() => {
    setIsPendingCommentary(true);
    setCommentatorState("active");
  }, [setCommentatorState]);

  /**
   * Auto-trigger the commentator after each chat exchange.
   * Calls the backend /coach/respond endpoint which sends the full conversation
   * context to the LLM. The commentator generates a brief observation + a refined
   * prompt suggestion displayed as a prompt card in the panel.
   */
  const autoTriggerCommentator = useCallback(
    async (userPrompt: string) => {
      const cId = convoIdRef.current;
      if (!cId) return;

      /* Keep workshop + prior coach history — append the new observation */
      setIsPendingCommentary(false);

      const commentatorId = `auto-coach-${Date.now()}`;
      const commentatorMsg: CommentatorMessage = {
        id: commentatorId,
        type: "commentator",
        content: "",
        timestamp: new Date(),
        isStreaming: true,
      };

      setActiveMessages((prev) => [...prev, commentatorMsg]);
      setIsCommentatorStreaming(true);
      setCommentatorState("active");

      try {
        for await (const event of streamCoach(cId, userPrompt, "auto")) {
          if (event.type === "chunk" && event.content) {
            setActiveMessages((prev) =>
              prev.map((m) =>
                m.id === commentatorId
                  ? { ...m, content: m.content + event.content }
                  : m,
              ),
            );
          } else if (event.type === "done") {
            setActiveMessages((prev) =>
              prev.map((m) =>
                m.id === commentatorId
                  ? { ...m, isStreaming: false, refinedPrompt: event.refined_prompt, coachMessageId: event.coach_message_id }
                  : m,
              ),
            );
          } else if (event.type === "error") {
            setActiveMessages((prev) =>
              prev.map((m) => {
                if (m.id !== commentatorId) return m;
                /* Keep any tokens already streamed — don't wipe a half observation */
                const kept = m.content?.trim();
                return {
                  ...m,
                  content: kept || event.message || "Something went wrong.",
                  isStreaming: false,
                };
              }),
            );
          }
        }
      } catch {
        /* Keep partial content if the stream dropped mid-sentence */
        setActiveMessages((prev) =>
          prev.map((m) =>
            m.id === commentatorId
              ? {
                  ...m,
                  content: m.content?.trim()
                    ? m.content
                    : "Commentator interrupted — send another message to retry.",
                  isStreaming: false,
                }
              : m,
          ),
        );
      } finally {
        setIsCommentatorStreaming(false);
      }
    },
    [setCommentatorState],
  );

  /** Auto-trigger the commentator after each chat exchange (LLM call). */
  const runResponseAnalysis = useCallback(
    (prompt: string, _response: string) => {
      autoTriggerCommentator(prompt);
    },
    [autoTriggerCommentator],
  );

  /** Send a message to the commentator for active coaching (user-initiated) */
  const sendToCommentator = useCallback(
    async (message: string) => {
      const cId = convoIdRef.current;
      if (!cId) return;

      /* Add user message to feed */
      const userMsg: CommentatorMessage = {
        id: `coach-user-${Date.now()}`,
        type: "user",
        content: message,
        timestamp: new Date(),
      };

      /* Add empty commentator message for streaming */
      const commentatorId = `coach-resp-${Date.now()}`;
      const commentatorMsg: CommentatorMessage = {
        id: commentatorId,
        type: "commentator",
        content: "",
        timestamp: new Date(),
        isStreaming: true,
      };

      setActiveMessages((prev) => [...prev, userMsg, commentatorMsg]);
      setIsCommentatorStreaming(true);
      setCommentatorState("active");

      try {
        for await (const event of streamCoach(cId, message)) {
          if (event.type === "chunk" && event.content) {
            setActiveMessages((prev) =>
              prev.map((m) =>
                m.id === commentatorId
                  ? { ...m, content: m.content + event.content }
                  : m,
              ),
            );
          } else if (event.type === "done") {
            setActiveMessages((prev) =>
              prev.map((m) =>
                m.id === commentatorId
                  ? { ...m, isStreaming: false, refinedPrompt: event.refined_prompt, coachMessageId: event.coach_message_id }
                  : m,
              ),
            );
          } else if (event.type === "error") {
            setActiveMessages((prev) =>
              prev.map((m) => {
                if (m.id !== commentatorId) return m;
                const kept = m.content?.trim();
                return {
                  ...m,
                  content: kept || event.message || "Something went wrong.",
                  isStreaming: false,
                };
              }),
            );
          }
        }
      } catch {
        setActiveMessages((prev) =>
          prev.map((m) =>
            m.id === commentatorId
              ? {
                  ...m,
                  content: m.content?.trim()
                    ? m.content
                    : "Connection error. Is the backend running?",
                  isStreaming: false,
                }
              : m,
          ),
        );
      } finally {
        setIsCommentatorStreaming(false);
      }
    },
    [setCommentatorState],
  );

  /** Send a message to the 0→1 workshop for prompt refinement */
  const sendToWorkshop = useCallback(
    async (message: string) => {
      let cId = convoIdRef.current;

      /* Create a conversation if one doesn't exist yet */
      if (!cId) {
        try {
          const convo = await createConversation("zero_to_one");
          cId = convo.id;
          convoIdRef.current = cId;
          setConversationId(cId);
          /* Update URL without remounting */
          window.history.replaceState(null, "", `/c/${cId}`);
        } catch {
          return;
        }
      }

      /* Add user message to commentator feed */
      const userMsg: CommentatorMessage = {
        id: `workshop-user-${Date.now()}`,
        type: "user",
        content: message,
        timestamp: new Date(),
      };

      /* Add empty commentator message for streaming */
      const commentatorId = `workshop-resp-${Date.now()}`;
      const commentatorMsg: CommentatorMessage = {
        id: commentatorId,
        type: "commentator",
        content: "",
        timestamp: new Date(),
        isStreaming: true,
      };

      setActiveMessages((prev) => [...prev, userMsg, commentatorMsg]);
      setIsCommentatorStreaming(true);
      setCommentatorState("active");

      try {
        for await (const event of streamWorkshop(cId, message)) {
          if (event.type === "chunk" && event.content) {
            setActiveMessages((prev) =>
              prev.map((m) =>
                m.id === commentatorId
                  ? { ...m, content: m.content + event.content }
                  : m,
              ),
            );
          } else if (event.type === "done") {
            /* Only attach refinedPrompt when the server signals the workshop is ready.
               Intermediate exchanges don't get a card — the prompt isn't final yet.
               Always store coachMessageId so rating thumbs work on workshop messages too. */
            setActiveMessages((prev) =>
              prev.map((m) =>
                m.id === commentatorId
                  ? { ...m, isStreaming: false, refinedPrompt: event.workshop_ready ? event.refined_prompt : null, coachMessageId: event.coach_message_id }
                  : m,
              ),
            );

            /* Workshop ready — use server-extracted prompt directly */
            if (event.workshop_ready && event.refined_prompt) {
              setWorkshopPrompt(event.refined_prompt);
              setWorkshopComplete(true);
            }
          } else if (event.type === "title") {
            /* Title generated for workshop conversation — notify sidebar */
            window.dispatchEvent(new CustomEvent("conversation-updated"));
          } else if (event.type === "error") {
            setActiveMessages((prev) =>
              prev.map((m) => {
                if (m.id !== commentatorId) return m;
                const kept = m.content?.trim();
                return {
                  ...m,
                  content: kept || event.message || "Something went wrong.",
                  isStreaming: false,
                };
              }),
            );
          }
        }
      } catch {
        setActiveMessages((prev) =>
          prev.map((m) =>
            m.id === commentatorId
              ? {
                  ...m,
                  content: m.content?.trim()
                    ? m.content
                    : "Connection error. Is the backend running?",
                  isStreaming: false,
                }
              : m,
          ),
        );
      } finally {
        setIsCommentatorStreaming(false);
      }
    },
    [setCommentatorState, setConversationId],
  );

  const clearNudges = useCallback(() => {
    setCommentatorState("dormant");
  }, [setCommentatorState]);

  const clearActiveConversation = useCallback(() => {
    /* Reset the history-loaded ref so navigating back to the same convo reloads */
    historyLoadedForRef.current = null;
    setActiveMessages([]);
    setIsCommentatorStreaming(false);
    setIsPendingCommentary(false);
    setWorkshopPrompt(null);
    setWorkshopComplete(false);
    setCommentatorState("dormant");
  }, [setCommentatorState]);

  const clearRefinedPrompt = useCallback(() => {
    setRefinedPrompt(null);
  }, []);

  /** After the user sends the refined prompt to Averroes, flip DB mode to regular. */
  const completeWorkshopHandoff = useCallback(async (prompt: string) => {
    const cId = convoIdRef.current;
    if (!cId) return;
    try {
      await sendWorkshopPrompt(cId, prompt);
    } catch {
      /* Non-fatal — UI already switches to freestyle; DB mode may lag */
    }
  }, []);

  /** Rate a commentator observation. Updates local state immediately for instant
   *  UI feedback (no waiting for round-trip), then fires the API call in the background. */
  const rateMessage = useCallback(async (messageId: string, rating: 1 | -1) => {
    setActiveMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? { ...m, rating: m.rating === rating ? undefined : rating }
          : m,
      ),
    );

    const msg = activeMessages.find((m) => m.id === messageId);
    if (!msg?.coachMessageId) return;

    try {
      await rateCoaching(msg.coachMessageId, rating);
    } catch {
      /* Silently ignore — local UI state already updated */
    }
  }, [activeMessages]);

  return (
    <CommentatorContext.Provider
      value={{
        activeMessages,
        isCommentatorStreaming,
        conversationId,
        setConversationId,
        refinedPrompt,
        clearRefinedPrompt,
        setRefinedPrompt,
        workshopPrompt,
        workshopComplete,
        setWorkshopPrompt,
        completeWorkshopHandoff,
        isPendingCommentary,
        signalPendingCommentary,
        runResponseAnalysis,
        sendToCommentator,
        clearNudges,
        clearActiveConversation,
        sendToWorkshop,
        rateMessage,
      }}
    >
      {children}
    </CommentatorContext.Provider>
  );
}
