import type {
  DocumentData,
  Firestore,
  QueryDocumentSnapshot,
} from "firebase/firestore";
import { notifyFirestoreChatPush } from "@/lib/chat-push-notify";
import {
  containsDangerousPlainText,
  DANGEROUS_INPUT_MESSAGE,
} from "@/lib/sanitize-plain-text";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  startAfter,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import type { FirebaseStorage } from "firebase/storage";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { ensureFirebaseChatSession } from "@/lib/firebase-session";

/** Rules require Firebase Auth as the chat user; (re)establish it before any write. */
async function requireChatSession(): Promise<void> {
  const ok = await ensureFirebaseChatSession();
  if (!ok) throw new Error("Chat is not ready. Please sign in again.");
}

/** Same admin user id as Flutter `contact_admin.dart` / `posts.dart`. */
export const FIRESTORE_ADMIN_SUPPORT_USER_ID = "658c582ff1bc8978d2300823";

export function isAdminSupportChatPartner(partnerId: string): boolean {
  return partnerId === FIRESTORE_ADMIN_SUPPORT_USER_ID;
}

export function buildChatRoomId(userA: string, userB: string): string {
  const [a, b] = [userA, userB].sort();
  return `${a}_${b}`;
}

export function getPartnerIdFromRoom(users: string[], currentUserId: string): string {
  return users.find((u) => u !== currentUserId) ?? "";
}

export function unreadForCurrentUser(
  data: Record<string, unknown>,
  currentUserId: string
): number {
  const receiverId = String(data.receiverId ?? "");
  const unreadTo = Number(data.unreadCountTo ?? 0);
  const unreadFrom = Number(data.unreadCountFrom ?? 0);
  if (currentUserId === receiverId) return unreadTo;
  return unreadFrom;
}

export interface FirestoreChatRoomRow {
  chatRoomId: string;
  partnerId: string;
  lastMessage: string;
  timestampMs: number;
  isRequested: string;
  unreadCount: number;
  senderId: string;
  receiverId: string;
  isBlocked?: boolean;
}

/** Optional filter — admin support is shown in main inbox / overlay (same as Chats tab). */
export function filterInboxFirestoreRooms(rows: FirestoreChatRoomRow[]): FirestoreChatRoomRow[] {
  return rows.filter((r) => !isAdminSupportChatPartner(r.partnerId));
}

export function subscribeMyChats(
  db: Firestore,
  currentUserId: string,
  onUpdate: (rows: FirestoreChatRoomRow[]) => void,
  onError?: (e: Error) => void
): () => void {
  const q = query(collection(db, "chats"), where("users", "array-contains", currentUserId));
  return onSnapshot(
    q,
    (snap) => {
      const rows: FirestoreChatRoomRow[] = snap.docs.map((d) => {
        const x = d.data();
        const users = (x.users as string[]) ?? [];
        const ts = x.timestamp;
        const timestampMs =
          ts && typeof (ts as { toMillis?: () => number }).toMillis === "function"
            ? (ts as { toMillis: () => number }).toMillis()
            : 0;
        return {
          chatRoomId: d.id,
          partnerId: getPartnerIdFromRoom(users, currentUserId),
          lastMessage: String(x.lastMessage ?? ""),
          timestampMs,
          isRequested: String(x.isRequested ?? ""),
          unreadCount: unreadForCurrentUser(x as Record<string, unknown>, currentUserId),
          senderId: String(x.senderId ?? ""),
          receiverId: String(x.receiverId ?? ""),
          isBlocked: Boolean(x.isBlocked),
        };
      });
      rows.sort((a, b) => b.timestampMs - a.timestampMs);
      onUpdate(rows);
    },
    (err) => onError?.(err instanceof Error ? err : new Error(String(err)))
  );
}

export interface FirestoreMessageRow {
  id: string;
  text: string;
  sender: "me" | "them";
  timeLabel: string;
  timestampMs: number;
  messageType: string;
  imageUrl: string | null;
}

/** One shared formatter: constructing Intl.DateTimeFormat per message is slow. */
let timeFormatter: Intl.DateTimeFormat | null = null;

function formatTime(ms: number): string {
  try {
    timeFormatter ??= new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
    return timeFormatter.format(new Date(ms));
  } catch {
    return "";
  }
}

/** Messages loaded per page (newest page live, older pages on demand). */
export const CHAT_MESSAGES_PAGE_SIZE = 50;

/** Opaque cursor for "load older": the oldest document of the page it came from. */
export type ChatMessagesCursor = QueryDocumentSnapshot<DocumentData>;

export interface ChatMessagesPageInfo {
  /** Oldest document in this page (null when the page is empty). */
  oldestCursor: ChatMessagesCursor | null;
  /** True when the page came back full, so older messages may exist. */
  mayHaveOlder: boolean;
}

function toMessageRow(
  d: QueryDocumentSnapshot<DocumentData>,
  currentUserId: string
): FirestoreMessageRow {
  // "estimate" gives a just-sent message (server timestamp still pending) a local
  // time instead of null, so it sorts last and shows a sensible time label.
  const x = d.data({ serverTimestamps: "estimate" });
  const ts = x.timestamp;
  const timestampMs =
    ts && typeof (ts as { toMillis?: () => number }).toMillis === "function"
      ? (ts as { toMillis: () => number }).toMillis()
      : 0;
  const sid = String(x.senderId ?? "");
  return {
    id: d.id,
    text: String(x.message ?? ""),
    sender: sid === currentUserId ? "me" : "them",
    timeLabel: formatTime(timestampMs),
    timestampMs,
    messageType: String(x.type ?? "text"),
    imageUrl: x.imageUrl != null ? String(x.imageUrl) : null,
  };
}

/**
 * Live subscription to the NEWEST page of a room (oldest-first for display).
 *
 * This used to be `orderBy("timestamp", "asc"), limit(200)`, i.e. the OLDEST 200
 * messages, so once a conversation passed 200 messages new ones never appeared.
 * Older history is fetched on demand with `fetchOlderChatMessages`.
 */
export function subscribeChatMessages(
  db: Firestore,
  chatRoomId: string,
  currentUserId: string,
  onUpdate: (rows: FirestoreMessageRow[], info: ChatMessagesPageInfo) => void,
  onError?: (e: Error) => void,
  pageSize: number = CHAT_MESSAGES_PAGE_SIZE
): () => void {
  const q = query(
    collection(doc(db, "chats", chatRoomId), "messages"),
    orderBy("timestamp", "desc"),
    limit(pageSize)
  );
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => toMessageRow(d, currentUserId)).reverse();
      onUpdate(rows, {
        oldestCursor: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
        mayHaveOlder: snap.docs.length >= pageSize,
      });
    },
    (err) => onError?.(err instanceof Error ? err : new Error(String(err)))
  );
}

/** One-off fetch of the page of messages just older than `cursor` (oldest-first). */
export async function fetchOlderChatMessages(
  db: Firestore,
  chatRoomId: string,
  currentUserId: string,
  cursor: ChatMessagesCursor,
  pageSize: number = CHAT_MESSAGES_PAGE_SIZE
): Promise<{ rows: FirestoreMessageRow[] } & ChatMessagesPageInfo> {
  const q = query(
    collection(doc(db, "chats", chatRoomId), "messages"),
    orderBy("timestamp", "desc"),
    startAfter(cursor),
    limit(pageSize)
  );
  const snap = await getDocs(q);
  return {
    rows: snap.docs.map((d) => toMessageRow(d, currentUserId)).reverse(),
    oldestCursor: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
    mayHaveOlder: snap.docs.length >= pageSize,
  };
}

export function subscribeChatRoomDoc(
  db: Firestore,
  chatRoomId: string,
  onUpdate: (data: Record<string, unknown> | null) => void,
  onError?: (e: Error) => void
): () => void {
  const ref = doc(db, "chats", chatRoomId);
  return onSnapshot(
    ref,
    (snap) => {
      onUpdate(snap.exists() ? (snap.data() as Record<string, unknown>) : null);
    },
    (err) => onError?.(err instanceof Error ? err : new Error(String(err)))
  );
}

function assertSafeChatMessage(message: string): string {
  if (containsDangerousPlainText(message)) {
    throw new Error(DANGEROUS_INPUT_MESSAGE);
  }
  return message;
}

export async function sendFirestoreChatMessage(
  db: Firestore,
  params: {
    currentUserId: string;
    receiverId: string;
    message: string;
    messageType: "text" | "image" | "audio";
    imageUrl?: string | null;
    audioUrl?: string | null;
    authToken?: string;
  }
): Promise<string> {
  const { currentUserId, receiverId, message, messageType, imageUrl, audioUrl, authToken } = params;
  const safeMessage = assertSafeChatMessage(message);
  await requireChatSession();
  const chatRoomId = buildChatRoomId(currentUserId, receiverId);
  const chatRef = doc(db, "chats", chatRoomId);
  let isChatRequest = false;

  await runTransaction(db, async (txn) => {
    const snap = await txn.get(chatRef);
    const newMsgRef = doc(collection(chatRef, "messages"));
    const msg: Record<string, unknown> = {
      senderId: currentUserId,
      receiverId,
      message: safeMessage,
      timestamp: serverTimestamp(),
      lastMessageStatus: "Delivered",
      type: messageType,
    };
    if (imageUrl) msg.imageUrl = imageUrl;
    if (audioUrl) msg.audioUrl = audioUrl;
    txn.set(newMsgRef, msg);

    if (!snap.exists()) {
      isChatRequest = true;
      txn.set(chatRef, {
        users: [currentUserId, receiverId].sort(),
        senderId: currentUserId,
        receiverId,
        chatRoomId,
        isRequested: "pending",
        unreadCountFrom: 0,
        unreadCountTo: 1,
        lastMessage: safeMessage,
        timestamp: serverTimestamp(),
      });
      return;
    }

    const d = snap.data() as Record<string, unknown>;
    const updates: Record<string, unknown> = {
      lastMessage: safeMessage,
      timestamp: serverTimestamp(),
    };
    if (currentUserId === String(d.senderId ?? "")) {
      updates.unreadCountTo = increment(1);
    } else {
      updates.unreadCountFrom = increment(1);
    }
    txn.update(chatRef, updates);
  });

  void notifyFirestoreChatPush({
    senderId: currentUserId,
    receiverId,
    message: safeMessage,
    messageType,
    jwt: authToken,
    isChatRequest,
  });

  return chatRoomId;
}

/** Matches Flutter `ChatService.sendAdminMessage` — new admin threads start as `accepted`, not `pending`. */
export async function sendFirestoreAdminMessage(
  db: Firestore,
  params: {
    currentUserId: string;
    adminReceiverId: string;
    message: string;
    messageType: "text" | "image";
    imageUrl?: string | null;
    authToken?: string;
  }
): Promise<string> {
  const { currentUserId, adminReceiverId, message, messageType, imageUrl, authToken } = params;
  const safeMessage = assertSafeChatMessage(message);
  await requireChatSession();
  const chatRoomId = buildChatRoomId(currentUserId, adminReceiverId);
  const chatRef = doc(db, "chats", chatRoomId);

  await runTransaction(db, async (txn) => {
    const snap = await txn.get(chatRef);
    const newMsgRef = doc(collection(chatRef, "messages"));
    const msg: Record<string, unknown> = {
      senderId: currentUserId,
      receiverId: adminReceiverId,
      message: safeMessage,
      timestamp: serverTimestamp(),
      lastMessageStatus: "Delivered",
      type: messageType,
    };
    if (imageUrl) msg.imageUrl = imageUrl;
    txn.set(newMsgRef, msg);

    if (!snap.exists()) {
      txn.set(chatRef, {
        users: [currentUserId, adminReceiverId].sort(),
        senderId: currentUserId,
        receiverId: adminReceiverId,
        chatRoomId,
        isRequested: "accepted",
        unreadCountFrom: 0,
        unreadCountTo: 1,
        lastMessage: safeMessage,
        timestamp: serverTimestamp(),
      });
      return;
    }

    const d = snap.data() as Record<string, unknown>;
    const updates: Record<string, unknown> = {
      lastMessage: safeMessage,
      timestamp: serverTimestamp(),
    };
    if (currentUserId === String(d.senderId ?? "")) {
      updates.unreadCountTo = increment(1);
    } else {
      updates.unreadCountFrom = increment(1);
    }
    txn.update(chatRef, updates);
  });

  void notifyFirestoreChatPush({
    senderId: currentUserId,
    receiverId: adminReceiverId,
    message: safeMessage,
    messageType,
    jwt: authToken,
  });

  return chatRoomId;
}

export async function uploadFirestoreChatImage(
  storage: FirebaseStorage,
  params: { userId: string; chatRoomId: string; data: Uint8Array; contentType: string }
): Promise<string> {
  await requireChatSession();
  const fileName = `${params.userId}-${Date.now()}.jpg`;
  const storageRef = ref(storage, `chat_images/${params.chatRoomId}/${fileName}`);
  await uploadBytes(storageRef, params.data, { contentType: params.contentType });
  return getDownloadURL(storageRef);
}

export async function acceptFirestoreChatRequest(db: Firestore, chatRoomId: string): Promise<void> {
  await requireChatSession();
  await updateDoc(doc(db, "chats", chatRoomId), { isRequested: "accepted" });
}

export async function resetUnreadCount(
  db: Firestore,
  chatRoomId: string,
  currentUserId: string
): Promise<void> {
  const chatRef = doc(db, "chats", chatRoomId);
  const snap = await getDoc(chatRef);
  if (!snap.exists()) return;
  const chatData = snap.data() as Record<string, unknown>;
  const users = (chatData.users as string[]) ?? [];
  if (!users.includes(currentUserId)) return;
  if (currentUserId === String(chatData.receiverId ?? "")) {
    await updateDoc(chatRef, { unreadCountTo: 0 });
  } else if (currentUserId === String(chatData.senderId ?? "")) {
    await updateDoc(chatRef, { unreadCountFrom: 0 });
  }
}

/** Firestore allows at most 500 writes per batch; stay well under it. */
const SEEN_BATCH_SIZE = 400;

/**
 * Flip messages addressed to me from "Delivered" to "Seen".
 *
 * Only the matching documents are read (two equality filters, served by the
 * automatic single-field indexes, so no composite index is required) and they are
 * written in batches, instead of reading the whole subcollection and issuing one
 * update per message on every chat open.
 */
export async function markDeliveredMessagesAsSeen(
  db: Firestore,
  chatRoomId: string,
  currentUserId: string
): Promise<void> {
  const chatRef = doc(db, "chats", chatRoomId);
  const snap = await getDocs(
    query(
      collection(chatRef, "messages"),
      where("receiverId", "==", currentUserId),
      where("lastMessageStatus", "==", "Delivered")
    )
  );
  for (let i = 0; i < snap.docs.length; i += SEEN_BATCH_SIZE) {
    const batch = writeBatch(db);
    for (const messageDoc of snap.docs.slice(i, i + SEEN_BATCH_SIZE)) {
      batch.update(messageDoc.ref, { lastMessageStatus: "Seen" });
    }
    await batch.commit();
  }
}

export async function onChatOpenSideEffects(
  db: Firestore,
  chatRoomId: string,
  currentUserId: string
): Promise<void> {
  if (!(await ensureFirebaseChatSession().catch(() => false))) return;
  // Independent steps: a failure marking messages must not keep the unread badge stuck.
  try {
    await markDeliveredMessagesAsSeen(db, chatRoomId, currentUserId);
  } catch (e) {
    console.error("Failed to mark messages as seen:", e);
  }
  try {
    await resetUnreadCount(db, chatRoomId, currentUserId);
  } catch (e) {
    console.error("Failed to reset unread count:", e);
  }
}
