import { createSlice } from "@reduxjs/toolkit";
import { logOut } from "./features/auth/authSlice";
const initialState = {
  expiresAt: null,
  hasActiveSubscription: false,
  tokensEarned: 0,
  totalTokens: 0,
  lastUpdated: null,
};

const tokenSlice = createSlice({
  name: "tokens",
  initialState,
  reducers: {
    setTokenData: (state, action) => {
      const { expiresAt, hasActiveSubscription, tokensEarned, totalTokens } =
        action.payload;
      state.expiresAt = expiresAt;
      state.hasActiveSubscription = hasActiveSubscription;
      state.tokensEarned = tokensEarned;
      state.totalTokens = totalTokens;
      state.lastUpdated = new Date().toISOString();
    },
    clearTokenData: (state) => {
      return initialState;
    },
    updateTotalTokens: (state, action) => {
      state.totalTokens = action.payload;
      state.lastUpdated = new Date().toISOString();
    },
  },
  // Credit data belongs to the user who is logging out
  extraReducers: (builder) => {
    builder.addCase(logOut, () => initialState);
  },
});

export const { setTokenData, clearTokenData, updateTotalTokens } =
  tokenSlice.actions;
export default tokenSlice.reducer;
