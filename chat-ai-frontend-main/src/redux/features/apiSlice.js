import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import toast from "react-hot-toast";
import { logOut } from "./auth/authSlice";

const baseUrl = process.env.NEXT_PUBLIC_API_URL;

const rawBaseQuery = fetchBaseQuery({
  baseUrl,
  prepareHeaders: (headers, { getState }) => {
    // Get the token from state if it exists
    const token = getState().auth.token;
    if (token) {
      headers.set("authorization", `Bearer ${token}`);
    }
    return headers;
  },
});

// A 401 on a request that carried a token means the session is no longer
// valid (expired, or the account was removed). Log out instead of leaving
// the user on a page where every call fails.
const baseQueryWithLogout = async (args, api, extraOptions) => {
  const hadToken = !!api.getState().auth.token;
  const result = await rawBaseQuery(args, api, extraOptions);
  if (result.error?.status === 403 && result.error?.data?.banned && hadToken) {
    toast.error(result.error.data.message, { id: "account-banned" });
    api.dispatch(logOut());
    api.dispatch(apiSlice.util.resetApiState());
    return result;
  }
  if (result.error?.status === 401 && hadToken) {
    toast.error("Your session has expired. Please log in again.", { id: "session-expired" });
    api.dispatch(logOut());
    api.dispatch(apiSlice.util.resetApiState());
  }
  return result;
};

export const apiSlice = createApi({
  reducerPath: "api",
  baseQuery: baseQueryWithLogout,
  tagTypes: [
    "Users",
    "Subscriptions",
    "Referrals",
    "Tokens",
    "ActiveSubscription",
    "Conversation",
    "Conversations",
    "Chats",
    "Chat",
    "Profile",
  ],
  endpoints: () => ({}),
});
