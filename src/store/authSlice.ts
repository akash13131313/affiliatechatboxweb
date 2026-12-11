import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import Cookies from 'js-cookie';

/**
 * Lifetime of the `jwttoken` / `userId` session cookies, in days.
 * Unchanged from the previous hard-coded 30. Shorten it here once the backend
 * JWT lifetime is known (the cookie should not outlive the token).
 */
export const SESSION_COOKIE_DAYS = 30;

/**
 * Attributes for the session cookies.
 * - `secure`: only sent over HTTPS (left off on http://localhost so local dev works).
 * - `sameSite: 'lax'`: not sent on cross-site sub-requests / cross-site POSTs.
 * These cookies are written by JavaScript, so they cannot be HttpOnly; that needs
 * the backend to set the cookie itself (see notes/patches/README-frontend.md).
 */
function sessionCookieAttributes(): Cookies.CookieAttributes {
  const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
  return { path: '/', secure: isHttps, sameSite: 'lax' };
}

interface User {
  _id: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  mobileNumber?: string;
  profileImageUrl?: string;
  isverified: boolean;
  [key: string]: any;
}

interface AuthState {
  user: User | null;
  token: string | null;
  userId: string | null;
  isAuthenticated: boolean;
}

const initialState: AuthState = {
  user: null,
  token: Cookies.get('jwttoken') || null,
  userId: Cookies.get('userId') || null,
  isAuthenticated: !!Cookies.get('jwttoken'),
};

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setCredentials: (
      state,
      { payload: { user, token } }: PayloadAction<{ user: User; token: string }>
    ) => {
      state.user = user;
      state.token = token;
      state.userId = user._id;
      state.isAuthenticated = true;
      const attrs = { ...sessionCookieAttributes(), expires: SESSION_COOKIE_DAYS };
      Cookies.set('jwttoken', token, attrs);
      Cookies.set('userId', user._id, attrs);
    },
    logout: (state) => {
      state.user = null;
      state.token = null;
      state.userId = null;
      state.isAuthenticated = false;
      const attrs = sessionCookieAttributes();
      Cookies.remove('jwttoken', attrs);
      Cookies.remove('userId', attrs);
    },
    updateUser: (state, action: PayloadAction<User>) => {
      state.user = action.payload;
    },
  },
});

export const { setCredentials, logout, updateUser } = authSlice.actions;

export default authSlice.reducer;
