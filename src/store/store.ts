import { configureStore, type Middleware } from '@reduxjs/toolkit';
import { api } from './api';
import authReducer, { logout } from './authSlice';
import uiReducer from './uiSlice';
import chatReducer from './chatSlice';

/**
 * Every logout (header menu, expired session, suspension, account deletion, socket
 * `account_blocked`) also clears the RTK Query cache, so the previous user's
 * profile, notifications, "My Posts" and chat lists cannot be shown to whoever
 * uses the browser next. Mounted public queries (feed, partners) simply refetch.
 */
const resetApiCacheOnLogout: Middleware = (storeApi) => (next) => (action) => {
  const result = next(action);
  if (logout.match(action)) {
    storeApi.dispatch(api.util.resetApiState());
  }
  return result;
};

export const store = configureStore({
  reducer: {
    [api.reducerPath]: api.reducer,
    auth: authReducer,
    ui: uiReducer,
    chat: chatReducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware().concat(api.middleware, resetApiCacheOnLogout),
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
