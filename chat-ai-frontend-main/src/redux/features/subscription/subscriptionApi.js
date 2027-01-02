import { apiSlice } from "../apiSlice";

// A new plan changes the balance, the model list and the profile too
const planChanged = (result, error, { userId }) => [
  "Subscriptions",
  "ActiveSubscription",
  "Profile",
  { type: "Tokens", id: userId },
];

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
      invalidatesTags: planChanged,
    }),

    // What a plan change costs, before the user agrees to it
    previewPlanChange: builder.mutation({
      query: (body) => ({ url: "purchase/change-plan/preview", method: "POST", body }),
      transformResponse: (response) => response.data,
    }),
    changePlan: builder.mutation({
      query: (body) => ({ url: "purchase/change-plan", method: "POST", body }),
      invalidatesTags: planChanged,
    }),
    cancelSubscription: builder.mutation({
      query: ({ userId }) => ({
        url: "purchase/cancel-subscription",
        method: "POST",
        body: { userId },
      }),
      invalidatesTags: planChanged,
    }),
    resumeSubscription: builder.mutation({
      query: ({ userId }) => ({
        url: "purchase/resume-subscription",
        method: "POST",
        body: { userId },
      }),
      invalidatesTags: planChanged,
    }),
    // Stripe's page for the card and invoices
    openBillingPortal: builder.mutation({
      query: ({ userId }) => ({
        url: "purchase/billing-portal",
        method: "POST",
        body: { userId },
      }),
      transformResponse: (response) => response.data,
    }),

    getPaymentHistory: builder.query({
      query: (userId) => `purchase/payment-history/${userId}`,
      transformResponse: (response) => {
        if (response.status) {
          return response.data;
        }
        throw new Error("Failed to fetch payment history");
      },
      providesTags: ["ActiveSubscription"],
    }),
  }),
});

export const {
  useGetSubscriptionsQuery,
  useGetActiveSubscriptionQuery,
  useCreateSubscriptionSessionMutation,
  useCompleteSubscriptionMutation,
  usePreviewPlanChangeMutation,
  useChangePlanMutation,
  useCancelSubscriptionMutation,
  useResumeSubscriptionMutation,
  useOpenBillingPortalMutation,
  useGetPaymentHistoryQuery,
} = subscriptionApi;
