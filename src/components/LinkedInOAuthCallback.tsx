"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useAppDispatch } from "@/store/hooks";
import { setCredentials } from "@/store/authSlice";
import { openWalkthroughForNewUser } from "@/lib/walkthrough-preference";
import { getApiBaseUrl } from "@/lib/api-base-url";
import { hasAcceptedTerms } from "@/lib/terms-acceptance-preference";
import { toast } from "sonner";

/**
 * The only routes allowed to turn `?linkedin_success&token&userId` into a session.
 * The backend must redirect here after LinkedIn OAuth. If your backend returns to a
 * different path, add it to this list (and keep the list as short as possible).
 */
const LINKEDIN_CALLBACK_PATHS: readonly string[] = ["/auth/linkedin/callback"];

/** MongoDB ObjectId: exactly 24 hex characters. */
const MONGO_ID_RE = /^[a-f0-9]{24}$/i;

const LINKEDIN_PARAM_KEYS = ["linkedin_success", "linkedin_error", "token", "userId", "isNewUser"];

function isLinkedInCallbackPath(pathname: string): boolean {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return LINKEDIN_CALLBACK_PATHS.includes(normalized);
}

type LinkedInOAuthCallbackProps = {
  /** Where to send the user after credentials are stored (default: home). */
  redirectTo?: string;
};

/** Remove the OAuth parameters (token, user id) from the address bar, keep the rest. */
function stripLinkedInParams() {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  for (const key of LINKEDIN_PARAM_KEYS) url.searchParams.delete(key);
  const query = url.searchParams.toString();
  window.history.replaceState(null, "", `${url.pathname}${query ? `?${query}` : ""}${url.hash}`);
}

export function LinkedInOAuthCallback({
  redirectTo = "/",
}: LinkedInOAuthCallbackProps = {}) {
  const dispatch = useAppDispatch();
  const router = useRouter();
  const handled = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined" || handled.current) return;

    const params = new URLSearchParams(window.location.search);
    const linkedinError = params.get("linkedin_error");
    const linkedinSuccess = params.get("linkedin_success");
    const token = params.get("token");
    const userId = params.get("userId");
    const isNewUser = params.get("isNewUser") === "true";

    const hasCredentials = linkedinSuccess === "true" && Boolean(token) && Boolean(userId);
    if (!linkedinError && !hasCredentials) return;

    handled.current = true;

    // Remove token and PII from the address bar immediately (before any async work).
    const onCallbackRoute = isLinkedInCallbackPath(window.location.pathname);
    stripLinkedInParams();

    if (linkedinError) {
      toast.error("LinkedIn sign-in was not completed. Please try again.");
      if (onCallbackRoute) router.replace(redirectTo);
      return;
    }

    // Credentials are only accepted on the dedicated callback route, never on an
    // arbitrary page URL (this component is also mounted globally in Providers).
    if (!onCallbackRoute) {
      console.warn("Ignored LinkedIn sign-in parameters outside the callback route.");
      return;
    }

    if (!token || !userId || !MONGO_ID_RE.test(userId)) {
      toast.error("LinkedIn sign-in failed: invalid response. Please try again.");
      router.replace(redirectTo);
      return;
    }

    if (!hasAcceptedTerms()) {
      router.replace("/login");
      return;
    }

    const finish = async () => {
      try {
        const res = await fetch(`${getApiBaseUrl()}/api/users/${userId}/get_user`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error(`get_user failed with HTTP ${res.status}`);
        const data = await res.json();
        // Only trust the token for the account the backend says it belongs to.
        if (!data?.user || String(data.user._id) !== userId) {
          throw new Error("get_user returned no matching user");
        }
        dispatch(setCredentials({ user: data.user, token }));
        openWalkthroughForNewUser(dispatch, data.user._id, isNewUser);
      } catch (e) {
        console.error("LinkedIn OAuth callback sync failed:", e);
        toast.error("LinkedIn sign-in failed. Please try again.");
      } finally {
        router.replace(redirectTo);
      }
    };

    finish();
  }, [dispatch, router, redirectTo]);

  return null;
}
