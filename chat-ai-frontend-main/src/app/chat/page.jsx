"use client";
import { useState, useEffect } from "react";
import { apiSlice } from "@/redux/features/apiSlice";
import { Grid, Layout } from "lucide-react";
import { FiMenu } from "react-icons/fi";
import { toast } from "react-hot-toast";
import { useRouter } from "next/navigation";
import Input from "../components/Input";
import ModelSelector from "../components/ModelSelector";
import ProtectedRoute from "../components/ProtectedRoute";
import ChatHistory from "../components/ChatHistory";
import Sidebar from "../components/Sidebar";
import CardView from "../components/CardView";
import PendingMessage from "../components/PendingMessage";
import TokensDisplay from "../components/TokensDisplay";
import ExpirationModal from "../components/ExpirationModal";
import { useChatData } from "../hooks/useChatData";
import { useSelector, useDispatch } from "react-redux";
import {
  selectCurrentUser,
  setSelectedConversationId,
  selectSelectedConversationId,
} from "@/redux/features/auth/authSlice";

const Chat = () => {
  const [isLoading, setIsLoading] = useState(false);
  const [selectedModels, setSelectedModels] = useState([]);
  const [refreshHistory, setRefreshHistory] = useState(0);
  // const [selectedConversationId, setSelectedConversationId] = useState(null);
  const [viewMode, setViewMode] = useState("tile");
  const [modelError, setModelError] = useState("");
  const [isExpired, setIsExpired] = useState(false);
  // The message on its way: { text, models, files, answered }
  const [pending, setPending] = useState(null);

  const router = useRouter();
  const dispatch = useDispatch();
  const user = useSelector(selectCurrentUser);
  const selectedConversationId = useSelector(selectSelectedConversationId);
  const {
    conversations,
    isLoading: isConversationsLoading,
    isMerging,
    isEditing,
    mergingChatId,
    editMode,
    startEditMode,
    cancelEditMode,
    updateEditContent,
    submitEdit,
    handleMergeResponses,
    formatDate,
    hasMergedResponse,
    hasMultipleResponses,
    truncateText,
  } = useChatData(refreshHistory, selectedConversationId, user);

  useEffect(() => {
    if (selectedModels.length === 0) {
      console.log("Please select at least one model");
    } else {
      setModelError("");
    }
  }, [selectedModels]);

  const handleLoadingChange = (loading) => {
    setIsLoading(loading);
  };

  // Keep "writing..." until the reloaded conversation has the answer in it,
  // so the message never blinks out in between
  useEffect(() => {
    if (pending?.answered && !isConversationsLoading) setPending(null);
  }, [conversations, isConversationsLoading]); // eslint-disable-line react-hooks/exhaustive-deps

  // Stopped: the prompt stays on screen. Reload until the server has it
  // saved and marked stopped, and hide the saved copy until then.
  const isStoppedPrompt = (chat) => {
    const prompt = chat.messages?.find((m) => m.role === "user");
    return (
      prompt &&
      // by id, not time: the database clock can be off from the browser's
      prompt.content === pending?.text &&
      chat.id > (pending?.lastChatId ?? 0)
    );
  };
  const stoppedSaved =
    pending?.stopped &&
    conversations.some(
      (c) =>
        c.id === pending.conversationId &&
        c.chats?.some((chat) => isStoppedPrompt(chat) && chat.messages.some((m) => m.isStopped))
    );
  const shownConversations = pending?.stopped
    ? conversations.map((c) =>
        c.id === pending.conversationId
          ? { ...c, chats: (c.chats || []).filter((chat) => !isStoppedPrompt(chat)) }
          : c
      )
    : conversations;

  useEffect(() => {
    if (stoppedSaved) setPending(null);
  }, [stoppedSaved]);

  useEffect(() => {
    if (!pending?.stopped || !user?.id) return;
    const reload = () =>
      dispatch(
        apiSlice.util.invalidateTags([
          { type: "Conversations", id: user.id },
          { type: "Tokens", id: user.id },
          { type: "Conversation", id: pending.conversationId },
        ])
      );
    const first = setTimeout(reload, 1000);
    const poll = setInterval(reload, 6000);
    const giveUp = setTimeout(() => setPending(null), 120000);
    return () => {
      clearTimeout(first);
      clearInterval(poll);
      clearTimeout(giveUp);
      reload();
    };
  }, [pending?.stopped, pending?.sentAt, user?.id, dispatch]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fallback in case the reload never comes
  useEffect(() => {
    if (!pending?.answered) return;
    const timer = setTimeout(() => setPending(null), 8000);
    return () => clearTimeout(timer);
  }, [pending]);

  const handleModelsSelected = (models) => {
    setSelectedModels(models);

    if (models.length === 0) {
      console.log("Please select at least one model");
    } else {
      setModelError("");
    }

    console.log("Selected models:", models);
  };

  const handlePendingChange = (next) => {
    if (!next || typeof next === "function") return setPending(next);
    const lastChatId = Math.max(
      0,
      ...conversations.flatMap((c) => (c.chats || []).map((chat) => chat.id))
    );
    setPending({ ...next, lastChatId });
  };

  const handleNewMessage = (messageData) => {
    // Prevent new messages if expired
    if (isExpired) {
      toast.error("Please upgrade your subscription to continue chatting");
      return;
    }

    if (messageData.conversationId) {
      // setSelectedConversationId(messageData.conversationId);
      dispatch(setSelectedConversationId(messageData.conversationId));
    }
    setPending((p) => (p ? { ...p, answered: true } : p));
    setRefreshHistory((prev) => prev + 1);
  };

  const handleConversationSelect = (conversationId) => {
    console.log("Parent received conversation ID:", conversationId);
    // setSelectedConversationId(conversationId);
    dispatch(setSelectedConversationId(conversationId));
    setRefreshHistory((prev) => prev + 1);
  };

  const handleBackToAllConversations = () => {
    // setSelectedConversationId(null);
    dispatch(setSelectedConversationId(null));
    setRefreshHistory((prev) => prev + 1);
  };

  const handleExpirationChange = (expired) => {
    setIsExpired(expired);
  };

  const handleUpgradeClick = () => {
    router.push("/subscriptions");
  };

  const copyToClipBoard = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Response copied ");
    } catch (err) {
      console.error("Failed to copy response ", err);
    }
  };
  return (
    // <div className="min-h-screen flex flex-col bg-gradient-to-br from-blue-50 to-indigo-100">
    // The header above this page is 64px tall: the page fills exactly the rest
    // of the viewport (dvh follows the mobile browser's toolbars).
    <div className="h-[calc(100dvh-64px)] flex flex-col bg-gradient-to-br from-blue-50 to-indigo-100 overflow-hidden">

      <ExpirationModal isExpired={isExpired} onUpgrade={handleUpgradeClick} />

      <ProtectedRoute>
        <div className="flex-1 flex min-h-0">
          <Sidebar
            onConversationSelect={handleConversationSelect}
            conversations={conversations}
            refreshTrigger={refreshHistory}
            isLoading={isConversationsLoading}
            formatDate={formatDate}
            selectedConversationId={selectedConversationId}
          />

          <div className="flex-1 flex flex-col min-h-0 min-w-0 max-w-5xl w-full mx-auto p-3 pb-1">
            <ModelSelector onModelsSelected={handleModelsSelected} />

            <div className="flex gap-2 items-center justify-end pb-0">
              <TokensDisplay onExpirationChange={handleExpirationChange} />

              <div className="flex justify-end gap-2 mb-3">
                <button
                  className={`p-2 rounded-md flex items-center cursor-pointer pointer-coarse:min-w-11 pointer-coarse:min-h-11 ${
                    viewMode === "tile"
                      ? "bg-indigo-500 text-white"
                      : "bg-gray-200 text-gray-700"
                  }`}
                  onClick={() => setViewMode("tile")}
                  aria-label="Tile View"
                >
                  <FiMenu size={20} />
                </button>
                <button
                  className={`p-2 rounded-md flex items-center cursor-pointer pointer-coarse:min-w-11 pointer-coarse:min-h-11 ${
                    viewMode === "card"
                      ? "bg-indigo-500 text-white"
                      : "bg-gray-200 text-gray-700"
                  }`}
                  onClick={() => setViewMode("card")}
                  aria-label="Card View"
                >
                  <Grid size={20} />
                </button>
              </div>
            </div>


            <div className="flex-1 min-h-0 overflow-y-auto mb-2 rounded-lg relative">
              {viewMode === "tile" && (
                // <div className="max-h-[calc(100vh-50px)] overflow-y-auto">
                // <div className="max-h-[60vh] overflow-y-auto">
                <div className="">
                  <ChatHistory
                    selectedConversationId={selectedConversationId}
                    onBackToAllConversations={handleBackToAllConversations}
                    conversations={shownConversations}
                    isLoading={isConversationsLoading}
                    isMerging={isMerging}
                    mergingChatId={mergingChatId}
                    isEditing={isEditing}
                    handleMergeResponses={handleMergeResponses}
                    formatDate={formatDate}
                    hasMergedResponse={hasMergedResponse}
                    hasMultipleResponses={hasMultipleResponses}
                    copyToClipBoard={copyToClipBoard}
                    // Add edit related props
                    editMode={editMode}
                    startEditMode={startEditMode}
                    cancelEditMode={cancelEditMode}
                    updateEditContent={updateEditContent}
                    submitEdit={submitEdit}
                    hidePlaceholder={!!pending}
                    key={`${refreshHistory}-${selectedConversationId}`}
                  />
                </div>
              )}

              {viewMode === "card" && (
                <div className="">
                  <CardView
                    selectedConversationId={selectedConversationId}
                    onBackToAllConversations={handleBackToAllConversations}
                    conversations={shownConversations}
                    isLoading={isConversationsLoading}
                    isMerging={isMerging}
                    mergingChatId={mergingChatId}
                    handleMergeResponses={handleMergeResponses}
                    formatDate={formatDate}
                    hasMergedResponse={hasMergedResponse}
                    hasMultipleResponses={hasMultipleResponses}
                    copyToClipBoard={copyToClipBoard}
                    truncateText={truncateText}
                    editMode={editMode}
                    startEditMode={startEditMode}
                    cancelEditMode={cancelEditMode}
                    updateEditContent={updateEditContent}
                    submitEdit={submitEdit}
                    hidePlaceholder={!!pending}
                    key={`${refreshHistory}-${selectedConversationId}`}
                  />
                </div>
              )}

              {pending && <PendingMessage pending={pending} />}
            </div>

            <Input
              selectedModels={selectedModels}
              onNewMessage={handleNewMessage}
              onLoadingChange={handleLoadingChange}
              onPendingChange={handlePendingChange}
              isLoading={isLoading}
              selectedConversationId={selectedConversationId}
              disabled={isExpired}
            />

            {modelError && (
              <div className="mt-2 text-center">
                <p className="text-yellow-600 text-sm">{modelError}</p>
              </div>
            )}
          </div>
        </div>
      </ProtectedRoute>
    </div>
  );
};

export default Chat;
