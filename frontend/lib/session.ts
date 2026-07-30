/**
 * Anonymous browser session — UUID stored in localStorage and sent as
 * X-Session-Id on every API call so each visitor has isolated data.
 */

const STORAGE_KEY = "averroes_session_id";

function createId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  /* Fallback for older environments */
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** Get or create the anonymous session id for this browser. */
export function getSessionId(): string {
  if (typeof window === "undefined") return "";
  try {
    let id = localStorage.getItem(STORAGE_KEY);
    if (!id) {
      id = createId();
      localStorage.setItem(STORAGE_KEY, id);
    }
    return id;
  } catch {
    /* Private mode / blocked storage — ephemeral id for this page load */
    return createId();
  }
}

/** Headers to attach on every API request. */
export function sessionHeaders(extra?: HeadersInit): HeadersInit {
  const id = getSessionId();
  return {
    ...(extra || {}),
    ...(id ? { "X-Session-Id": id } : {}),
  };
}
