import { getApiBaseUrl } from "@/lib/api-base-url";

/** MongoDB ObjectId: exactly 24 hex characters. */
const POST_ID_RE = /^[a-f0-9]{24}$/i;

export function isValidPostId(id: unknown): id is string {
  return typeof id === "string" && POST_ID_RE.test(id);
}

export interface PublicPostMeta {
  postContent: string;
  userName: string;
}

/**
 * Server-side fetch of a post for link previews (page metadata and the OG image).
 *
 * Returns null unless the id is well-formed AND the post is publicly visible, using
 * the same rule as the post page itself (`components/pages/post-details.tsx`):
 * not under approval and `isApproved === true`. Text of pending or disapproved
 * posts must never reach a title, description or generated image.
 */
export async function fetchPublicPostMeta(postId: string): Promise<PublicPostMeta | null> {
  if (!isValidPostId(postId)) return null;
  try {
    const res = await fetch(
      `${getApiBaseUrl()}/api/posts/${encodeURIComponent(postId)}/get_post`,
      { next: { revalidate: 300 } }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      post?: Record<string, unknown>;
    } & Record<string, unknown>;
    const post = (data.post ?? data) as Record<string, unknown> | null;
    if (!post || typeof post !== "object") return null;
    if (post.underApproval === true || post.isApproved !== true) return null;
    return {
      postContent: typeof post.postContent === "string" ? post.postContent : "",
      userName: typeof post.userName === "string" ? post.userName : "",
    };
  } catch {
    return null;
  }
}
