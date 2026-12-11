import { getApiBaseUrl } from "@/lib/api-base-url";

/**
 * Share a post to the user's LinkedIn through the backend proxy.
 *
 * `authToken` is the app JWT (same value the RTK Query base query sends, i.e.
 * `state.auth.token`). The backend rejects this route with 401 without it.
 */
export const sharePostOnLinkedIn = async (
  postContent: string,
  accessToken: string,
  linkedinID: string,
  postId?: string,
  postDescription?: string,
  authToken?: string | null
) => {
  if (!linkedinID || !accessToken) {
    return {
      success: false,
      data: "LinkedIn credentials missing. Please sign in with LinkedIn again.",
    };
  }
  if (!authToken) {
    return {
      success: false,
      data: "You are signed out. Please sign in again to share on LinkedIn.",
    };
  }

  const url = `${getApiBaseUrl()}/api/posts/share-on-linkedin`;

  const body: Record<string, string> = {
    postContent,
    accessToken,
    linkedinID,
  };
  if (postId) {
    body.postId = postId;
  }
  if (postDescription?.trim()) {
    body.postDescription = postDescription.trim();
  }

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(body),
    });

    // Error replies are not guaranteed to be JSON (gateway / WAF pages).
    const result = (await response.json().catch(() => null)) as
      | { success?: boolean; message?: string }
      | null;

    if (response.ok && result?.success) {
      return {
        success: true,
        data: "Post shared successfully on LinkedIn!",
      };
    }
    if (response.status === 401) {
      return {
        success: false,
        data: "Your session has expired. Please sign in again to share on LinkedIn.",
      };
    }
    return {
      success: false,
      data: result?.message || `Failed to share post on LinkedIn (HTTP ${response.status}).`,
    };
  } catch (error: unknown) {
    console.error("Error while sharing post to LinkedIn proxy:", error);
    const message = error instanceof Error ? error.message : "Error while connecting to the server. Try again later.";
    return {
      success: false,
      data: message,
    };
  }
};
