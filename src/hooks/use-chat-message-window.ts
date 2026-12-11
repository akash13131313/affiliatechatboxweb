"use client";

import type { Firestore } from "firebase/firestore";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  fetchOlderChatMessages,
  subscribeChatMessages,
  type ChatMessagesCursor,
  type FirestoreMessageRow,
} from "@/lib/firebase-chat";

export interface ChatMessageWindow {
  /** Loaded messages, oldest first. Empty until the current room's first snapshot. */
  messages: FirestoreMessageRow[];
  /** True when older messages may exist beyond what is loaded. */
  hasOlder: boolean;
  loadingOlder: boolean;
  /** Fetch the next older page. Resolves false when the fetch failed. */
  loadOlder: () => Promise<boolean>;
  /** Live-subscription error for the current room, if any. */
  error: string | null;
}

interface WindowState {
  roomId: string | null;
  messages: FirestoreMessageRow[];
  hasOlder: boolean;
  error: string | null;
}

const EMPTY_MESSAGES: FirestoreMessageRow[] = [];

function sortedRows(byId: Map<string, FirestoreMessageRow>): FirestoreMessageRow[] {
  return [...byId.values()].sort((a, b) => a.timestampMs - b.timestampMs);
}

/**
 * Newest page of a chat room (live) plus older pages loaded on demand.
 *
 * Every message seen is kept in a per-room map, so a message that slides out of
 * the live window when new ones arrive stays on screen, and pages cannot leave a gap.
 */
export function useChatMessageWindow(
  db: Firestore | null,
  chatRoomId: string | null,
  currentUserId: string | undefined
): ChatMessageWindow {
  const [state, setState] = useState<WindowState>({
    roomId: null,
    messages: EMPTY_MESSAGES,
    hasOlder: false,
    error: null,
  });
  /** Room an older page is currently being fetched for (null when idle). */
  const [loadingRoomId, setLoadingRoomId] = useState<string | null>(null);

  const byIdRef = useRef(new Map<string, FirestoreMessageRow>());
  const cursorRef = useRef<ChatMessagesCursor | null>(null);
  const olderLoadedRef = useRef(false);
  const loadingRoomRef = useRef<string | null>(null);
  const roomRef = useRef<string | null>(null);

  useEffect(() => {
    byIdRef.current = new Map();
    cursorRef.current = null;
    olderLoadedRef.current = false;
    roomRef.current = chatRoomId;
    if (!db || !chatRoomId || !currentUserId) return;

    const unsub = subscribeChatMessages(
      db,
      chatRoomId,
      currentUserId,
      (rows, info) => {
        const byId = byIdRef.current;
        for (const r of rows) byId.set(r.id, r);
        // Until an older page has been fetched, the cursor follows the live window.
        if (!olderLoadedRef.current) cursorRef.current = info.oldestCursor;
        const followLive = !olderLoadedRef.current;
        setState((prev) => ({
          roomId: chatRoomId,
          messages: sortedRows(byId),
          hasOlder:
            followLive || prev.roomId !== chatRoomId ? info.mayHaveOlder : prev.hasOlder,
          error: null,
        }));
      },
      (e) => {
        setState((prev) => ({
          roomId: chatRoomId,
          messages: prev.roomId === chatRoomId ? prev.messages : EMPTY_MESSAGES,
          hasOlder: prev.roomId === chatRoomId ? prev.hasOlder : false,
          error: e.message,
        }));
      }
    );
    return () => unsub();
  }, [db, chatRoomId, currentUserId]);

  const loadOlder = useCallback(async (): Promise<boolean> => {
    const cursor = cursorRef.current;
    if (!db || !chatRoomId || !currentUserId || !cursor) return true;
    if (loadingRoomRef.current === chatRoomId) return true; // already loading this room
    loadingRoomRef.current = chatRoomId;
    setLoadingRoomId(chatRoomId);
    try {
      const page = await fetchOlderChatMessages(db, chatRoomId, currentUserId, cursor);
      if (roomRef.current !== chatRoomId) return true; // room changed while loading
      const byId = byIdRef.current;
      // Live rows win over the one-off copy of the same message.
      for (const r of page.rows) if (!byId.has(r.id)) byId.set(r.id, r);
      olderLoadedRef.current = true;
      if (page.oldestCursor) cursorRef.current = page.oldestCursor;
      setState((prev) =>
        prev.roomId === chatRoomId
          ? { ...prev, messages: sortedRows(byId), hasOlder: page.mayHaveOlder }
          : prev
      );
      return true;
    } catch (e) {
      console.error("Failed to load older messages:", e);
      return false;
    } finally {
      // Only clear the flag if it still belongs to this request's room.
      if (loadingRoomRef.current === chatRoomId) loadingRoomRef.current = null;
      setLoadingRoomId((prev) => (prev === chatRoomId ? null : prev));
    }
  }, [db, chatRoomId, currentUserId]);

  const current = Boolean(db && chatRoomId && currentUserId) && state.roomId === chatRoomId;
  return {
    messages: current ? state.messages : EMPTY_MESSAGES,
    hasOlder: current ? state.hasOlder : false,
    loadingOlder: current && loadingRoomId === chatRoomId,
    loadOlder,
    error: current ? state.error : null,
  };
}

/**
 * Scroll behaviour for a message list that can grow at both ends:
 * - a new newest message (or another chat) scrolls to the bottom, as before;
 * - prepending older messages keeps the reader where they were.
 * Call `beforeLoadOlder()` right before requesting the older page.
 */
export function useChatScrollAnchor(
  containerRef: React.RefObject<HTMLElement | null>,
  endRef: React.RefObject<HTMLElement | null>,
  firstMessageId: string | undefined,
  lastMessageId: string | undefined,
  resetKey: string | number | null | undefined,
  loadingOlder: boolean
): { beforeLoadOlder: () => void } {
  const pendingRef = useRef<{ height: number; top: number } | null>(null);

  const beforeLoadOlder = useCallback(() => {
    const el = containerRef.current;
    if (el) pendingRef.current = { height: el.scrollHeight, top: el.scrollTop };
  }, [containerRef]);

  useLayoutEffect(() => {
    // The older page and `loadingOlder: false` land in the same render.
    if (loadingOlder) return;
    const pending = pendingRef.current;
    const el = containerRef.current;
    if (!pending || !el) return;
    pendingRef.current = null;
    el.scrollTop = pending.top + (el.scrollHeight - pending.height);
  }, [firstMessageId, loadingOlder, containerRef]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [lastMessageId, resetKey, endRef]);

  return { beforeLoadOlder };
}
