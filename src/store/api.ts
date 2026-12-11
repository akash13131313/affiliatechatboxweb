import { getApiBaseUrl } from '@/lib/api-base-url';
import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import type { BaseQueryFn, FetchArgs, FetchBaseQueryError } from '@reduxjs/toolkit/query';
import { logout } from '@/store/authSlice';
import { toast } from 'sonner';
import { validateFetchArgs } from '@/lib/sanitize-plain-text';

const rawBaseQuery = fetchBaseQuery({
  baseUrl: getApiBaseUrl(),
  prepareHeaders: (headers, { getState }) => {
    const token = (getState() as { auth: { token: string | null } }).auth.token;
    if (token) {
      headers.set('authorization', `Bearer ${token}`);
    }
    return headers;
  },
});

/**
 * Endpoints that check a credential supplied in the request itself (Google token,
 * OTP, ...). A 401 from these means "that credential was rejected", not "your
 * session expired", so it must not log the user out.
 */
const CREDENTIAL_CHECK_PATHS = [
  '/api/auth/google-signin',
  '/api/auth/linkedin-signin',
  '/api/auth/google-verify',
  '/api/auth/verify_User',
  '/api/auth/firebase-phone-verify',
  '/api/auth/contact',
  '/api/auth/confirm-delete-account',
];

function isCredentialCheckRequest(args: string | FetchArgs): boolean {
  const url = typeof args === 'string' ? args : args.url;
  return CREDENTIAL_CHECK_PATHS.some((p) => url.startsWith(p));
}

type AuthStateSlice = { auth: { token: string | null } };

const baseQueryWithAccountGuard: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extraOptions) => {
  const validation = validateFetchArgs(args);
  if (!validation.ok) {
    toast.error(validation.message);
    return {
      error: {
        status: 400,
        data: { message: validation.message, code: 'invalid_input' },
      },
    };
  }

  // Token this request is sent with (null for guests browsing public pages).
  const tokenAtRequest = (api.getState() as AuthStateSlice).auth.token;

  const result = await rawBaseQuery(validation.args, api, extraOptions);
  const code = (result.error?.data as { code?: string; message?: string } | undefined)?.code;

  if (result.error?.status === 400 && code === 'invalid_input') {
    const message =
      (result.error.data as { message?: string } | undefined)?.message ||
      'Input contains characters that are not allowed.';
    toast.error(message);
  }

  if (
    result.error?.status === 403 &&
    (code === 'account_suspended' || code === 'account_deleted')
  ) {
    api.dispatch(logout());
    if (code === 'account_suspended') {
      toast.error('Your account has been suspended. Contact support for assistance.');
    } else if (code === 'account_deleted') {
      toast.error('Your account has been deleted.');
    }
  }

  // Expired / invalid session: a call that carried our JWT came back 401.
  // - Guests (no token sent) are never affected, so public browsing keeps working.
  // - Only acts if that same token is still the current one, so a late reply from
  //   an old session cannot log out a fresh login, and parallel 401s log out once.
  if (
    result.error?.status === 401 &&
    tokenAtRequest &&
    (api.getState() as AuthStateSlice).auth.token === tokenAtRequest &&
    !isCredentialCheckRequest(args)
  ) {
    api.dispatch(logout());
    toast.error('Your session has expired. Please sign in again.');
  }

  return result;
};

export const api = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithAccountGuard,
  tagTypes: ['User', 'Post', 'Partner', 'Message', 'Notifications', 'NotificationList', 'NotificationUnread', 'ChatRequestNotifications', 'ChatHistory', 'Conversations'],
  endpoints: () => ({}),
});
