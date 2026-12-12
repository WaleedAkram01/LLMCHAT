// import { apiSlice } from "../apiSlice";
// import { BASE_URL } from "../../../app/constant/constant";

// export const chatRelatedApi = apiSlice.injectEndpoints({
//   endpoints: (builder) => ({
//     // Get available tokens
//     getAvailableTokens: builder.query({
//       query: (userId) => `credits/${userId}/tokens`,
//       transformResponse: (response) => response.data,
//       providesTags: (result, error, userId) => [{ type: "Tokens", id: userId }],
//     }),

//     // Send chat message
//     sendChatMessage: builder.mutation({
//       query: (payload) => ({
//         url: "ai/chat",
//         method: "POST",
//         body: payload,
//       }),
//       transformResponse: (response) => response.data,
//       invalidatesTags: (result, error, { userId }) => [
//         { type: "Tokens", id: userId },
//       ],
//     }),

//     // Merge responses
//     mergeResponses: builder.mutation({
//       query: (payload) => ({
//         url: "ai/chat",
//         method: "POST",
//         body: payload,
//       }),
//       transformResponse: (response) => response,
//       invalidatesTags: (result, error, payload) => [
//         { type: "Tokens", id: payload.userId },
//         { type: "Chats", id: payload.userId },
//         ...(payload.chatId ? [{ type: "Chat", id: payload.chatId }] : []),
//       ],
//     }),
//     getUserConversations: builder.query({
//       query: (userId) => `conversation/user/${userId}`,
//       transformResponse: (response) => response.data,
//       providesTags: (result, error, userId) => [
//         { type: "Conversations", id: userId },
//       ],
//     }),

//     getConversationById: builder.query({
//       query: ({ conversationId, limit, offset, includeFull }) => {
//         const params = new URLSearchParams();
//         if (limit) params.append("limit", limit);
//         if (offset) params.append("offset", offset);
//         if (includeFull) params.append("includeFull", includeFull);

//         return `conversation/${conversationId}?${params.toString()}`;
//       },
//       transformResponse: (response) => response.data,
//       providesTags: (result, error, { conversationId }) => [
//         { type: "Conversation", id: conversationId },
//       ],
//     }),
//   }),
// });

// export const {
//   useGetAvailableTokensQuery,
//   useSendChatMessageMutation,
//   useMergeResponsesMutation,
//   useGetUserChatsQuery,
//   useGetChatByIdQuery,
// } = chatRelatedApi;

import { apiSlice } from "../apiSlice";
import { BASE_URL } from "../../../app/constant/constant";

export const chatRelatedApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getAvailableTokens: builder.query({
      query: (userId) => `credits/${userId}/tokens`,
      transformResponse: (response) => response.data,
      providesTags: (result, error, userId) => [{ type: "Tokens", id: userId }],
    }),

    sendChatMessage: builder.mutation({
      query: (payload) => ({
        url: "ai/chat",
        method: "POST",
        body: payload,
      }),
      transformResponse: (response) => response.data,
      invalidatesTags: (result, error, { userId, conversationId }) => [
        { type: "Tokens", id: userId },
        { type: "Conversations", id: userId },
        ...(conversationId
          ? [{ type: "Conversation", id: conversationId }]
          : []),
      ],
    }),

    // edit
    // Ends a message that is still being answered (see requestId in Input)
    stopChatMessage: builder.mutation({
      query: (requestId) => ({
        url: "ai/chat/stop",
        method: "POST",
        body: { requestId },
      }),
    }),

    editMessage: builder.mutation({
      query: (payload) => ({
        url: "ai/chat",
        method: "POST",
        body: payload,
      }),
      transformResponse: (response) => response.data,
      invalidatesTags: (result, error, { userId, conversationId }) => [
        { type: "Tokens", id: userId },
        { type: "Conversations", id: userId },
        ...(conversationId
          ? [{ type: "Conversation", id: conversationId }]
          : []),
      ],
    }),

    mergeResponses: builder.mutation({
      query: (payload) => ({
        url: "ai/chat",
        method: "POST",
        body: payload,
      }),
      transformResponse: (response) => response,
      invalidatesTags: (result, error, payload) => [
        { type: "Tokens", id: payload.userId },
        { type: "Conversations", id: payload.userId },
        ...(payload.conversationId
          ? [{ type: "Conversation", id: payload.conversationId }]
          : []),
      ],
    }),

    getUserConversations: builder.query({
      query: (userId) => `conversation/user/${userId}`,
      transformResponse: (response) => response.data,
      providesTags: (result, error, userId) => [
        { type: "Conversations", id: userId },
        ...(result?.map((conversation) => ({
          type: "Conversation",
          id: conversation.id,
        })) || []),
      ],
    }),
    getConversationById: builder.query({
      query: (conversationId) => `conversation/${conversationId}`,
      transformResponse: (response) => response.data,
      providesTags: (result, error, conversationId) => [
        { type: "Conversation", id: conversationId },
      ],
    }),

    createConversation: builder.mutation({
      query: (payload) => ({
        url: "conversation",
        method: "POST",
        body: payload,
      }),
      transformResponse: (response) => response.data,
      invalidatesTags: (result, error, payload) => [
        { type: "Conversations", id: payload.userId },
      ],
    }),

    renameConversation: builder.mutation({
      query: ({ conversationId, title }) => ({
        url: `conversation/${conversationId}`,
        method: "PUT",
        body: { title },
      }),
      invalidatesTags: (result, error, { userId, conversationId }) => [
        { type: "Conversations", id: userId },
        { type: "Conversation", id: conversationId },
      ],
    }),

    deleteConversation: builder.mutation({
      query: ({ conversationId }) => ({
        url: `conversation/${conversationId}`,
        method: "DELETE",
      }),
      invalidatesTags: (result, error, { userId }) => [
        { type: "Conversations", id: userId },
      ],
    }),
  }),
});

export const {
  useGetAvailableTokensQuery,
  useSendChatMessageMutation,
  useStopChatMessageMutation,
  useMergeResponsesMutation,
  useEditMessageMutation,
  useGetUserConversationsQuery,
  useGetConversationByIdQuery,
  useCreateConversationMutation,
  useRenameConversationMutation,
  useDeleteConversationMutation,
} = chatRelatedApi;
