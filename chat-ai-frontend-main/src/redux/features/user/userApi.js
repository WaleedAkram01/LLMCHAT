import { apiSlice } from "../apiSlice";

// The signed-in user's own profile (backend: /api/v1/users)
export const userApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getProfile: builder.query({
      query: () => "users/profile",
      transformResponse: (response) => response.user,
      providesTags: ["Profile"],
    }),
    updateProfile: builder.mutation({
      query: ({ name }) => ({
        url: "users/profile",
        method: "PUT",
        body: { name },
      }),
      invalidatesTags: ["Profile"],
    }),
    changePassword: builder.mutation({
      query: ({ currentPassword, newPassword }) => ({
        url: "users/change-password",
        method: "PUT",
        body: { currentPassword, newPassword },
      }),
    }),
  }),
});

export const {
  useGetProfileQuery,
  useUpdateProfileMutation,
  useChangePasswordMutation,
} = userApi;
