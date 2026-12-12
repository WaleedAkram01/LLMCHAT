import { useState, useEffect } from "react";
import toast from "react-hot-toast";
import { apiErrorMessage } from "@/helper/apiError";
import { useSelector } from "react-redux";
import { selectCurrentUser } from "@/redux/features/auth/authSlice";
import {
  useMergeResponsesMutation,
  useGetUserConversationsQuery,
  useGetConversationByIdQuery,
  useEditMessageMutation,
} from "@/redux/features/chatRelatedApi/chatRelatedApi";

export function useChatData(
  refreshTrigger,
  selectedConversationId,
  externalUser = null
) {
  const [conversations, setConversations] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedResponse, setSelectedResponse] = useState(null);
  const [editMode, setEditMode] = useState({
    active: false,
    messageId: null,
    content: "",
  });
  const [isEditing, setIsEditing] = useState(false);
  const [mergingChatId, setMergingChatId] = useState(null);
  const reduxUser = useSelector(selectCurrentUser);
  const user = externalUser || reduxUser;

  const userId = user?.id || user?.email;
  const skipQueries = !userId;
  // ------------------all conversation------------
  const {
    data: userConversations,
    isLoading: isLoadingUserConversations,
    refetch: refetchUserConversations,
  } = useGetUserConversationsQuery(userId, {
    // skip: skipQueries || !!selectedConversationId,
    skip: skipQueries,
    onSuccess: (data) => {
      console.log("User Conversations:", data);
    },
  });

  // -------------- get single conversation --------------------
  const {
    data: selectedConversation,
    isLoading: isLoadingSelectedConversation,
    refetch: refetchSelectedConversation,
  } = useGetConversationByIdQuery(selectedConversationId, {
    skip: skipQueries || !selectedConversationId,
    onSuccess: (data) => {
      console.log("Selected Conversation:", data);
    },
  });

  const [mergeResponses, { isLoading: isMerging }] =
    useMergeResponsesMutation();

  const [editMessage, { isLoading: isSendingEdit }] = useEditMessageMutation();

  useEffect(() => {
    setIsLoading(isLoadingUserConversations || isLoadingSelectedConversation);
  }, [isLoadingUserConversations, isLoadingSelectedConversation]);

  useEffect(() => {
    if (userConversations) {
      let updatedConversations = [...userConversations];
      if (selectedConversationId && selectedConversation) {
        const index = updatedConversations.findIndex(
          (conv) => conv.id === selectedConversationId
        );
        if (index !== -1) {
          updatedConversations[index] = selectedConversation;
        }
      }

      setConversations(updatedConversations);
    }
  }, [selectedConversationId, selectedConversation, userConversations]);
  useEffect(() => {
    setIsEditing(isSendingEdit);

    if (!isSendingEdit && isEditing) {
      setEditMode({
        active: false,
        messageId: null,
        content: "",
      });
    }
  }, [isSendingEdit, isEditing]);

  useEffect(() => {
    const fetchData = async () => {
      if (user) {
        await refetchUserConversations();
        if (selectedConversationId) {
          await refetchSelectedConversation();
        }
      }
    };
    fetchData();
  }, [
    user,
    refreshTrigger,
    selectedConversationId,
    refetchUserConversations,
    refetchSelectedConversation,
  ]);

  // Merge responses handler
  const handleMergeResponses = async (conversation, chatId) => {
    if (!conversation || !conversation.id) return;

    try {
      setMergingChatId(chatId);
      const chatToMerge = conversation.chats.find((chat) => chat.id === chatId);
      if (!chatToMerge) {
        console.error("No chat found with multiple responses");
        return;
      }

      const payload = {
        userId: userId,
        conversationId: conversation.id,
        chatId: chatToMerge.id,
        mergeExistingResponses: true,
      };

      console.log("Sending merge request with payload:", payload);

      const result = await mergeResponses(payload).unwrap();
      console.log("Merge response result:", result);

      if (result && result.status) {
        // Refetch to get the updated data with merged response
        if (selectedConversationId) {
          await refetchSelectedConversation();
        } else {
          await refetchUserConversations();
        }
      }
    } catch (err) {
      console.error("Error merging responses:", err);
      toast.error(apiErrorMessage(err, "Could not merge the answers. Please try again."));
    } finally {
      setMergingChatId(null);
    }
  };

  const startEditMode = (messageId, initialContent) => {
    setEditMode({
      active: true,
      messageId,
      content: initialContent,
    });
  };

  const cancelEditMode = () => {
    setEditMode({
      active: false,
      messageId: null,
      content: "",
    });
  };

  const updateEditContent = (newContent) => {
    setEditMode((prev) => ({
      ...prev,
      content: newContent,
    }));
  };

  const submitEdit = async (conversationId, models = []) => {
    if (!editMode.active || !editMode.messageId || !userId) {
      console.error("Cannot submit edit - missing required data");
      return;
    }

    try {
      const payload = {
        content: editMode.content,
        models: models,
        userId: userId,
        conversationId: conversationId,
        isEditMode: true,
        editMessageId: editMode.messageId,
      };

      console.log("Sending edit request with payload:", payload);

      const result = await editMessage(payload).unwrap();
      console.log("Edit message result:", result);

      if (result && result.status) {
        if (selectedConversationId) {
          await refetchSelectedConversation();
        } else {
          await refetchUserConversations();
        }
      }
    } catch (err) {
      console.error("Error editing message:", err);
      toast.error(apiErrorMessage(err, "Could not save your edit. Please try again."));
      // Reset edit mode even on error to prevent UI getting stuck
      cancelEditMode();
    }
  };

  const formatDate = (timestamp) => {
    if (!timestamp) return "";
    const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    return date.toLocaleString();
  };

  const hasMergedResponse = (conversation, chatId = null) => {
    if (!conversation || !conversation.chats) return false;

    if (chatId) {
      const specificChat = conversation.chats.find(
        (chat) => chat.id === chatId
      );
      return (
        specificChat?.responses?.some(
          (response) => response.name === "Merged Response"
        ) || false
      );
    } else {
      return conversation.chats.some(
        (chat) =>
          chat.responses &&
          chat.responses.some((response) => response.name === "Merged Response")
      );
    }
  };

  const hasMultipleResponses = (conversation) => {
    if (!conversation || !conversation.chats) return false;

    return conversation.chats.some((chat) => {
      if (
        chat.responses?.some((response) => response.name === "Merged Response")
      )
        return false;

      return (
        chat.responses &&
        chat.responses.filter((r) => r.name !== "Merged Response").length > 1
      );
    });
  };

  const truncateText = (text, maxLength = 120) => {
    if (text && text.length > maxLength) {
      return text.substring(0, maxLength) + "...";
    }
    return text;
  };

  const hasBeenEdited = (conversation) => {
    return conversation?.editStatus?.hasEdits || false;
  };

  return {
    conversations,
    isLoading,
    isMerging,
    mergingChatId,
    isEditing,
    selectedResponse,
    setSelectedResponse,
    editMode,
    startEditMode,
    cancelEditMode,
    updateEditContent,
    submitEdit,
    handleMergeResponses,
    formatDate,
    hasMergedResponse,
    hasMultipleResponses,
    hasBeenEdited,
    truncateText,
  };
}
