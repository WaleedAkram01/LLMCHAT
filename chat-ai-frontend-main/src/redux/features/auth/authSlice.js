import { createSlice } from "@reduxjs/toolkit";
import { PERSIST } from "redux-persist";

const initialState = {
  user: null,
  token: null,
  isAuthenticated: false,
  isLoggingOut: false,
  selectedConversationId: null,
};

const authSlice = createSlice({
  name: "auth",
  initialState,
  reducers: {
    setCredentials: (state, { payload }) => {
      state.user = payload.user;
      state.token = payload.token;
      state.isAuthenticated = true;
      state.isLoggingOut = false;
    },
    logOut: (state) => {
      state.user = null;
      state.token = null;
      state.isAuthenticated = false;
      state.isLoggingOut = true;
      // The next user must not inherit this user's open conversation
      state.selectedConversationId = null;
    },
    resetLogoutState: (state) => {
      state.isLoggingOut = false;
    },
    setSelectedConversationId: (state, action) => {
      state.selectedConversationId = action.payload;
    },
    clearSelectedConversationId: (state) => {
      state.selectedConversationId = null;
    },
  },
  // This is important: handle the rehydrate action
  extraReducers: (builder) => {
    builder.addCase(PERSIST, (state) => {
      // do nothing, but handling this action prevents issues
    });
  },
});

export const {
  setCredentials,
  logOut,
  resetLogoutState,
  setSelectedConversationId,
  clearSelectedConversationId,
} = authSlice.actions;

export default authSlice.reducer;

export const selectCurrentUser = (state) => state.auth.user;
export const selectIsAuthenticated = (state) => state.auth.isAuthenticated;
export const selectCurrentToken = (state) => state.auth.token;
export const selectIsLoggingOut = (state) => state.auth.isLoggingOut;
export const selectSelectedConversationId = (state) =>
  state.auth.selectedConversationId;
