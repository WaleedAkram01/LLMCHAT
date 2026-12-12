import { apiSlice } from "../apiSlice";

export const referralApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getUserReferralInfo: builder.query({
      query: (userId) => `referral/info/${userId}`,
      transformResponse: (response) => {
        if (response.status && response.data) {
          return response.data;
        }
        throw new Error(response.message || "Failed to fetch referral info");
      },
      providesTags: ["Referrals"],
    }),

    setupUserReferral: builder.mutation({
      query: (data) => ({
        url: "referral/setup",
        method: "POST",
        body: data,
      }),
      invalidatesTags: ["Referrals"],
    }),

    findUserByReferralCode: builder.query({
      query: (referralCode) => `referral/code/${referralCode}`,
      transformResponse: (response) => {
        if (response.status && response.data) {
          return response.data;
        }
        throw new Error(response.message || "Invalid referral code");
      },
    }),
  }),
});

export const {
  useGetUserReferralInfoQuery,
  useSetupUserReferralMutation,
  useFindUserByReferralCodeQuery,
} = referralApi;
