/**
 * HTTP client for the FastAPI app.
 *
 * All `/api/...` requests use an absolute base URL (`NEXT_PUBLIC_API_URL`,
 * default `http://localhost:8000`). SSE streams hit that host directly so they
 * are not cut off by short Next/Vercel serverless limits. There are no API
 * rewrites in `next.config.js` for this setup.
 *
 * Every request includes X-Session-Id for anonymous per-browser isolation.
 */

import { sessionHeaders } from "@/lib/session";

const API_BASE = `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"}/api`;

/* ========================================
   Types (mirror backend Pydantic models)
   ======================================== */

/** Conversation object from the backend */
export interface Conversation {
  id: string;
  title: string;
  space_id: string | null;
  user_id: string;
  mode: "regular" | "zero_to_one";
  created_at: string;
  updated_at: string;
  message_count: number;
  last_message_preview: string | null;
}

/** A single chat message */
export interface Message {
  id: string;
  conversation_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  created_at: string;
}

/** A coaching message from The Commentator */
export interface CoachMessage {
  id: string;
  conversation_id: string;
  coach_type: "auto" | "manual" | "workshop";
  user_prompt: string | null;
  coach_response: string;
  created_at: string;
  refined_prompt: string | null;
  rating: number | null;
}

/** A space (folder/project for organizing conversations) */
export interface Space {
  id: string;
  name: string;
  user_id: string;
  auto_generated: boolean;
  created_at: string;
  conversation_count: number;
}

/** A parsed uploaded file */
export interface FileInfo {
  id: string;
  conversation_id: string;
  name: string;
  file_type: string;
  size_bytes: number;
  created_at: string;
}

export interface SearchResult {
  conversation_id: string;
  conversation_title: string;
  space_id: string | null;
  snippet: string;
  created_at: string;
}

/* ========================================
   Generic Fetch Wrapper
   ======================================== */

/**
 * Fetch wrapper with error handling.
 * Throws a descriptive error if the response is not OK.
 */
async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const headers = sessionHeaders({
    "Content-Type": "application/json",
    ...(options?.headers || {}),
  });

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({ detail: res.statusText }));
    const detail = body.detail;
    const message =
      typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.map((d: { msg?: string }) => d.msg).filter(Boolean).join(", ")
          : `API error: ${res.status}`;
    throw new Error(message || `API error: ${res.status}`);
  }

  return res.json();
}

/* ========================================
   Conversations API
   ======================================== */

/** Create a new conversation */
export async function createConversation(
  mode: "regular" | "zero_to_one" = "regular",
  spaceId?: string,
): Promise<Conversation> {
  return apiFetch("/conversations", {
    method: "POST",
    body: JSON.stringify({ mode, space_id: spaceId }),
  });
}

/** List all conversations, optionally filtered by space */
export async function listConversations(
  spaceId?: string,
): Promise<Conversation[]> {
  const params = spaceId ? `?space_id=${spaceId}` : "";
  return apiFetch(`/conversations${params}`);
}

/** Get a single conversation by ID */
export async function getConversation(id: string): Promise<Conversation> {
  return apiFetch(`/conversations/${id}`);
}

/** Update a conversation (rename, move to space, mode) */
export async function updateConversation(
  id: string,
  updates: { title?: string; space_id?: string | null; mode?: "regular" | "zero_to_one" },
): Promise<Conversation> {
  return apiFetch(`/conversations/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

/** Delete a conversation and all its messages */
export async function deleteConversation(id: string): Promise<void> {
  await apiFetch(`/conversations/${id}`, { method: "DELETE" });
}

/** Search across all conversations */
export async function searchConversations(
  query: string,
  limit = 20,
): Promise<SearchResult[]> {
  return apiFetch("/conversations/search", {
    method: "POST",
    body: JSON.stringify({ query, limit }),
  });
}

/* ========================================
   Messages API
   ======================================== */

/** Get all messages for a conversation */
export async function getMessages(conversationId: string): Promise<Message[]> {
  return apiFetch(`/chat/${conversationId}/messages`);
}

/* ========================================
   Chat Streaming (SSE)
   ======================================== */

/**
 * Parsed SSE payload (`data: {...}\\n\\n` from FastAPI).
 *
 * Chat stream (`/api/chat/stream`): `chunk`, then `done` with `message_id`;
 * optional `title` after the first exchange.
 *
 * Coach (`/api/coach/respond`): `chunk`, then `done` with `coach_message_id`
 * and `refined_prompt` (nullable).
 *
 * Workshop (`/api/coach/workshop`): same chunks; `done` adds `workshop_ready`;
 * optional `title` on the first workshop turn.
 *
 * All three emit `error` with `message` on failure. See `docs/ARCHITECTURE.md`.
 */
export interface SSEEvent {
  type: "chunk" | "done" | "error" | "title";
  content?: string;
  message_id?: string;
  coach_message_id?: string;
  workshop_ready?: boolean;
  refined_prompt?: string | null;
  message?: string;
  title?: string;
  /** True when the server saved a truncated stream after a timeout/error */
  partial?: boolean;
}

async function startSSE(path: string, body: unknown): Promise<ReadableStream<Uint8Array>> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: sessionHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
  });

  if (!res.ok || !res.body) {
    const errBody = await res.json().catch(() => ({ detail: res.statusText }));
    const detail = typeof errBody.detail === "string" ? errBody.detail : `Failed to start stream (${res.status})`;
    throw new Error(detail);
  }

  return res.body;
}

/**
 * Stream a chat response via SSE (Server-Sent Events).
 */
export async function* streamChat(
  conversationId: string,
  message: string,
): AsyncGenerator<SSEEvent> {
  const body = await startSSE("/chat/stream", {
    conversation_id: conversationId,
    message,
  });
  yield* parseSSEStream(body);
}

/**
 * Stream a coaching response from The Commentator via SSE.
 */
export async function* streamCoach(
  conversationId: string,
  message: string,
  coachType: "auto" | "manual" = "manual",
): AsyncGenerator<SSEEvent> {
  const body = await startSSE("/coach/respond", {
    conversation_id: conversationId,
    message,
    coach_type: coachType,
  });
  yield* parseSSEStream(body);
}

/**
 * Stream a workshop (0-to-1) response from The Commentator via SSE.
 */
export async function* streamWorkshop(
  conversationId: string,
  message: string,
): AsyncGenerator<SSEEvent> {
  const body = await startSSE("/coach/workshop", {
    conversation_id: conversationId,
    message,
    coach_type: "workshop",
  });
  yield* parseSSEStream(body);
}

/** Mark workshop done and flip conversation mode to regular. */
export async function sendWorkshopPrompt(
  conversationId: string,
  refinedPrompt: string,
): Promise<{ status: string; refined_prompt: string }> {
  return apiFetch("/coach/workshop/send", {
    method: "POST",
    body: JSON.stringify({
      conversation_id: conversationId,
      refined_prompt: refinedPrompt,
    }),
  });
}

/* ========================================
   SSE Stream Parser
   ======================================== */

async function* parseSSEStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<SSEEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      const events = buffer.split("\n\n");
      buffer = events.pop() || "";

      for (const event of events) {
        const dataLine = event
          .split("\n")
          .find((line) => line.startsWith("data: "));

        if (dataLine) {
          const json = dataLine.slice(6);
          try {
            yield JSON.parse(json) as SSEEvent;
          } catch {
            /* Skip malformed events */
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/* ========================================
   Spaces API
   ======================================== */

export async function createSpace(name: string): Promise<Space> {
  return apiFetch("/spaces", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export async function listSpaces(): Promise<Space[]> {
  return apiFetch("/spaces");
}

export async function updateSpace(
  id: string,
  name: string,
): Promise<Space> {
  return apiFetch(`/spaces/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ name }),
  });
}

export async function deleteSpace(id: string): Promise<void> {
  await apiFetch(`/spaces/${id}`, { method: "DELETE" });
}

/* ========================================
   Coach Messages API
   ======================================== */

export async function getCoachMessages(
  conversationId: string,
): Promise<CoachMessage[]> {
  return apiFetch(`/coach/${conversationId}/messages`);
}

export async function rateCoaching(
  coachMessageId: string,
  rating: 1 | -1,
  feedback?: string,
): Promise<void> {
  await apiFetch("/coach/rate", {
    method: "POST",
    body: JSON.stringify({
      coach_message_id: coachMessageId,
      rating,
      feedback,
    }),
  });
}

/* ========================================
   Health Check
   ======================================== */

export async function healthCheck(): Promise<{ status: string }> {
  return apiFetch("/health");
}

/* ========================================
   Files API
   ======================================== */

export async function uploadFile(conversationId: string, file: File): Promise<FileInfo> {
  const formData = new FormData();
  formData.append("file", file);
  const res = await fetch(
    `${API_BASE}/files/upload?conversation_id=${conversationId}`,
    {
      method: "POST",
      headers: sessionHeaders(),
      body: formData,
    },
  );
  if (!res.ok) {
    const body = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(body.detail || `Upload error: ${res.status}`);
  }
  return res.json();
}

export async function listFiles(conversationId: string): Promise<FileInfo[]> {
  return apiFetch(`/files/${conversationId}`);
}

export async function deleteFile(fileId: string): Promise<void> {
  await apiFetch(`/files/${fileId}`, { method: "DELETE" });
}
