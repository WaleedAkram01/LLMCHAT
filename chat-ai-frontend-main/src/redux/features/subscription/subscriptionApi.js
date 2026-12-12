import { apiSlice } from "../apiSlice";

export const subscriptionApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getSubscriptions: builder.query({
      query: () => "subscriptions",
      transformResponse: (response) => {
        if (response.success && Array.isArray(response.data)) {
          return response.data;
        }
        throw new Error("Invalid data format");
      },
      providesTags: ["Subscriptions"],
    }),
    getActiveSubscription: builder.query({
      query: (userId) => `purchase/check-subscription/${userId}`,
      transformResponse: (response) => {
        if (response.status) {
          return response.data;
        }
        throw new Error("Failed to fetch active subscription");
      },
      providesTags: ["ActiveSubscription"],
    }),

    // New endpoints for subscription-based system
    createSubscriptionSession: builder.mutation({
      query: ({ userId, subscriptionId, renewalType }) => ({
        url: "purchase/create-subscription-session",
        method: "POST",
        body: { userId, subscriptionId, renewalType },
      }),
      transformResponse: (response) => {
        if (response.status) {
          return response.data;
        }
        throw new Error(
          response.message || "Failed to create subscription session"
        );
      },
    }),

    completeSubscription: builder.mutation({
      query: ({ userId, sessionId }) => ({
        url: "purchase/complete-subscription",
        method: "POST",
        body: { userId, sessionId },
      }),
      invalidatesTags: (result, error, { userId }) => [
        "Subscriptions",
        "ActiveSubscription",
        { type: "Tokens", id: userId },
      ],
    }),

    cancelSubscription: builder.mutation({
      query: ({ userId, subscriptionId }) => ({
        url: "purchase/cancel-subscription",
        method: "POST",
        body: { userId, subscriptionId },
      }),
      invalidatesTags: ["Subscriptions", "ActiveSubscription"],
    }),

    getPaymentHistory: builder.query({
      query: (userId) => `purchase/payment-history/${userId}`,
      transformResponse: (response) => {
        if (response.status) {
          return response.data;
        }
        throw new Error("Failed to fetch payment history");
      },
    }),

  }),
});

export const {
  useGetSubscriptionsQuery,
  useGetActiveSubscriptionQuery,
  useCreateSubscriptionSessionMutation,
  useCompleteSubscriptionMutation,
  useCancelSubscriptionMutation,
  useGetPaymentHistoryQuery,
} = subscriptionApi;
