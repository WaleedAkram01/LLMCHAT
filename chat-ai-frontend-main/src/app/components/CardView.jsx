"use client";
import "../../style.css";
import { useState, useEffect, useRef } from "react";
import {
  ArrowLeft,
  Merge,
  X,
  Edit,
  Save,
  Check,
  Image,
  FileText,
  Copy,
  Share,
} from "lucide-react";
import Loader from "./Loader";
import { FaRegCommentAlt } from "react-icons/fa";
import ModelReasoning from "./ModelReasoning";
import { useChatCommon } from "@/helper/useChatCommon";
export default function CardView({
  selectedConversationId,
  hidePlaceholder = false,
  onBackToAllConversations,
  conversations,
  isLoading,
  isMerging,
  mergingChatId,
  isEditing,
  handleMergeResponses,
  formatDate,
  hasMergedResponse,
  hasMultipleResponses,
  truncateText,
  copyToClipBoard,
  // Add edit related props
  editMode,
  startEditMode,
  cancelEditMode,
  updateEditContent,
  submitEdit,
}) {
  const { sanitizeHtml, getModelsFromConversation, getFullUrl, shareResponse } =
    useChatCommon();
  const [selectedResponse, setSelectedResponse] = useState(null);
  const [showReasoning, setShowReasoning] = useState(false);
  const [selectedModelData, setSelectedModelData] = useState({
    name: "",
    reasoning: "",
  });
  const cardContainerRef = useRef(null);
  const textareaRef = useRef(null);

  const handleShowReasoning = (modelName, reasoningContent) => {
    setSelectedModelData({
      name: modelName || "AI",
      reasoning:
        reasoningContent || "No reasoning data available for this response.",
    });
    setShowReasoning(true);
  };

  // Function to close the reasoning modal
  const handleCloseReasoning = () => {
    setShowReasoning(false);
  };

  const displayConversations = selectedConversationId
    ? conversations.filter((conv) => conv.id === selectedConversationId)
    : conversations;

  // Auto-scroll to the bottom when conversation loads or changes
  // Scroll only when an exchange is added or the conversation changes, not
  // on every re-render (that would pull the user back while they read)
  const chatCount = displayConversations
    .map((c) => `${c.id}:${c.chats?.length ?? 0}`)
    .join(",");

  useEffect(() => {
    if (
      cardContainerRef.current &&
      !isLoading &&
      displayConversations.length > 0
    ) {
      // The chat area around this list scrolls (one scrollbar): show the
      // start of the newest question and its answers
      const items = cardContainerRef.current.querySelectorAll("[data-chat-item]");
      const last = items[items.length - 1];
      (last || cardContainerRef.current).scrollIntoView({ block: last ? "start" : "end" });
    }
  }, [isLoading, chatCount]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-focus and adjust height of textarea when entering edit mode
  useEffect(() => {
    if (editMode.active && textareaRef.current) {
      textareaRef.current.focus();
      adjustTextareaHeight();
    }
  }, [editMode.active]);

  const adjustTextareaHeight = () => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height =
        textareaRef.current.scrollHeight + "px";
    }
  };

  const openResponseModal = (response) => {
    setSelectedResponse(response);
  };
  const closeResponseModal = () => {
    setSelectedResponse(null);
  };

  const handleEditTextChange = (e) => {
    updateEditContent(e.target.value);
    adjustTextareaHeight();
  };

  const handleSubmitEdit = (conversationId, models) => {
    submitEdit(conversationId, models);
    closeResponseModal();
  };

  // Check if the chat should show the merge button
  const shouldShowMergeButton = (chat) => {
    // Only show merge button if:
    // 1. The chat has multiple responses
    // 2. None of the responses are a "Merged Response"
    const chatResponses = chat.responses || [];
    const nonMergedResponses = chatResponses.filter(
      (response) => response.name !== "Merged Response"
    );
    return (
      nonMergedResponses.length > 1 &&
      !chatResponses.some((response) => response.name === "Merged Response")
    );
  };

  if (isLoading) {
    return (
      <div className="flex justify-center items-center py-8">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  if (!selectedConversationId) {
    // A first message is on its way: the page shows it instead
    if (hidePlaceholder) return null;
    return (
      <div className="flex flex-col items-center justify-center h-full min-h-[300px]">
        <div className="text-center p-6 max-w-md mx-auto">
          <div className="mx-auto flex items-center justify-center h-20 w-20 rounded-full bg-blue-50 mb-4">
            <FaRegCommentAlt className="h-8 w-8 text-blue-500 animate-pulse" />
          </div>
          <h3 className="text-lg font-medium text-gray-800 mb-2">
            Start a new conversation
          </h3>
          <p className="text-gray-500 mb-6">
            Type your message below to begin chatting with the AI
          </p>
        </div>
      </div>
    );
  }
  if (!displayConversations || displayConversations.length === 0) {
    return (
      <div className="py-8 text-center text-gray-500">
        No chat history yet. Start a new conversation!
      </div>
    );
  }
  const handleShareCompleteChat = (conversation, chat) => {
    const userMessage = chat.messages?.find((msg) => msg.role === "user");
    const chatData = {
      userMessage: userMessage?.content || "",
      responses: chat.responses || [],
      chatId: chat.id,
      conversationTitle: conversation.title,
    };

    shareResponse(chatData, conversation.title, chat.id);
  };

  return (
    <div>
      {selectedConversationId && (
        <button
          onClick={onBackToAllConversations}
          className="flex items-center cursor-pointer text-blue-600 hover:text-blue-800 mb-4 transition-colors pointer-coarse:min-h-11"
        >
          <ArrowLeft size={16} className="mr-1" />
          Back to home
        </button>
      )}
      <div
        className="space-y-6 custom-scroll"
        ref={cardContainerRef}
      >
        {(isMerging || isEditing) && <Loader />}

        {displayConversations.map((conversation, conversationIndex) => (
          <div
            key={`conversation-${conversation.id}-${conversationIndex}`}
            // className="space-y-6 bg-white rounded-lg shadow-md p-4"
            className="space-y-6  rounded-lg shadow-md p-4"
          >
            <div className="mb-4 border-b pb-2">
              <h2 className="text-xl font-semibold text-gray-800">
                {conversation.title || "Untitled Conversation"}
              </h2>
              <p className="text-xs text-gray-500">
                {formatDate(conversation.createdAt)}
              </p>
            </div>

            {conversation.chats && conversation.chats.length > 0 ? (
              conversation.chats.map((chat, chatIndex) => (
                <div
                  key={`chat-${conversation.id}-${chatIndex}`}
                  data-chat-item
                  className="space-y-4"
                >
                  {chat.messages &&
                  chat.messages.length > 0 &&
                  chat.messages.find((msg) => msg.role === "user") ? (
                    <div className=" rounded-lg">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center">
                          <div className="h-10 w-10 rounded-full bg-gray-200 flex items-center justify-center">
                            <div className="text-gray-600 font-bold text-sm">
                              U
                            </div>
                          </div>
                          <div className="ml-3">
                            <h3 className="text-sm font-medium text-gray-900">
                              You
                            </h3>
                            <p className="text-xs text-gray-500">
                              {formatDate(chat.createdAt)}
                            </p>
                          </div>
                        </div>

                        {/* Edit button for user message */}
                        {!editMode.active && (
                          <button
                            onClick={() => {
                              const userMessage = chat.messages.find(
                                (msg) => msg.role === "user"
                              );
                              if (userMessage) {
                                startEditMode(
                                  userMessage.id,
                                  userMessage.content
                                );
                              }
                            }}
                            title="Edit message"
                            className="text-gray-500 hover:text-blue-600 transition-colors p-1 rounded cursor-pointer pointer-coarse:min-w-11 pointer-coarse:min-h-11"
                          >
                            <Edit size={16} />
                          </button>
                        )}
                      </div>
                      <div className="mt-3 text-gray-700 pl-12">
                        {editMode.active &&
                        editMode.messageId ===
                          chat.messages.find((msg) => msg.role === "user")
                            ?.id ? (
                          <div className="relative">
                            <textarea
                              ref={textareaRef}
                              value={editMode.content}
                              onChange={handleEditTextChange}
                              className="w-full p-3 border border-blue-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                              style={{ minHeight: "120px" }}
                            />
                            <div className="flex justify-end mt-2 space-x-2">
                              <button
                                onClick={cancelEditMode}
                                className="px-3 py-1 text-sm bg-gray-200 text-gray-700 rounded-md hover:bg-gray-300 transition-colors"
                              >
                                Cancel
                              </button>
                              <button
                                onClick={() =>
                                  handleSubmitEdit(
                                    conversation.id,
                                    // Re-run the models that answered this prompt
                                    getModelsFromConversation({ chats: [chat] }).length
                                      ? getModelsFromConversation({ chats: [chat] })
                                      : getModelsFromConversation(conversation)
                                  )
                                }
                                className="px-3 py-1 text-sm bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors flex items-center"
                              >
                                <Check size={16} className="mr-1" />
                                Save
                              </button>
                            </div>
                          </div>
                        ) : (
                          // chat.messages.find((msg) => msg.role === "user")
                          //   ?.content

                          <>
                            {/* Attachments Display */}
                            {chat.messages
                              .find((msg) => msg.role === "user")
                              ?.attachments?.map((attachment, idx) => (
                                <div
                                  key={idx}
                                  className="inline-flex items-center gap-3 p-0.5  "
                                >
                                  {attachment.type === "image_url" &&
                                  attachment.mimetype?.startsWith("image/") ? (
                                    <>
                                      <div className="relative">
                                        <img
                                          src={getFullUrl(attachment.url)}
                                          alt={
                                            attachment.originalName ||
                                            attachment.filename
                                          }
                                          className="w-14 h-14 object-cover rounded border cursor-pointer hover:opacity-80"
                                          onClick={() =>
                                            window.open(
                                              getFullUrl(attachment.url),
                                              "_blank"
                                            )
                                          }
                                          onError={(e) => {
                                            console.error(
                                              "Failed to load image:",
                                              attachment.url
                                            );
                                            e.target.style.display = "none";
                                          }}
                                        />
                                        <Image
                                          size={16}
                                          className="absolute top-1 left-1 text-white bg-black bg-opacity-50 rounded p-0.5"
                                        />
                                      </div>
                                      <div className="flex-1">
                                        <p className="text-sm font-medium text-gray-700">
                                          {attachment.originalName ||
                                            attachment.filename}
                                        </p>
                                        <p className="text-xs text-gray-500">
                                          Image •{" "}
                                          {(attachment.size / 1024).toFixed(1)}{" "}
                                          KB
                                        </p>
                                      </div>
                                    </>
                                  ) : (
                                    <>
                                      <div className="w-20 h-20 bg-blue-100 rounded border flex items-center justify-center">
                                        <FileText
                                          size={24}
                                          className="text-blue-600"
                                        />
                                      </div>
                                      <div className="flex-1">
                                        <p className="text-sm font-medium text-gray-700">
                                          {attachment.originalName ||
                                            attachment.filename}
                                        </p>
                                        <p className="text-xs text-gray-500">
                                          File •{" "}
                                          {(attachment.size / 1024).toFixed(1)}{" "}
                                          KB
                                        </p>
                                      </div>
                                    </>
                                  )}
                                </div>
                              ))}
                            <div className="mb-3">
                              {
                                chat.messages.find((msg) => msg.role === "user")
                                  ?.content
                              }
                              {chat.messages.find((msg) => msg.role === "user")
                                ?.isEdited && (
                                <span className="text-xs text-gray-500 ml-2 italic">
                                  (edited)
                                </span>
                              )}
                              {chat.messages.find((msg) => msg.role === "user")
                                ?.isStopped && (
                                <p className="text-xs text-gray-400 italic mt-1">Stopped</p>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  ) : null}

                  {chat.responses && chat.responses.length > 0 && (
                    <div className="pl-12">
                      <div className="flex gap-5 items-center py-2">
                        <h3 className="text-sm font-medium text-gray-700 ">
                          Responses:
                        </h3>
                        <button
                          onClick={() =>
                            handleShareCompleteChat(conversation, chat)
                          }
                          className="flex items-center px-3 py-1 text-gray-500 hover:text-blue-600 hover:bg-blue-50 bg-gray-200 cursor-pointer rounded transition-colors pointer-coarse:min-h-11"
                          title="Share complete chat"
                        >
                          <Share size={16} className="mr-1" />
                          Share Chat
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                        {chat.responses
                          .filter(
                            (response) => response.name !== "Merged Response"
                          )
                          .map((response, idx) => {
                            const plainTextPreview = truncateText(
                              response?.response?.replace(/<[^>]*>/g, "") || ""
                            );

                            return (
                              <div
                                key={idx}
                                className={`bg-white rounded-lg shadow-md overflow-hidden border hover:shadow-lg transition-shadow cursor-pointer ${
                                  response?.isError ? "border-red-200" : "border-gray-100"
                                }`}
                                onClick={() => openResponseModal(response)}
                              >
                                <div
                                  className={`p-3 flex justify-between border-b border-gray-200 ${
                                    response?.isError ? "bg-red-50" : "bg-blue-50"
                                  }`}
                                >
                                  <div className="flex items-center">
                                    <div className="h-8 w-8 rounded-full bg-blue-500 flex items-center justify-center">
                                      <div className="text-white font-bold text-sm">
                                        {response?.name?.charAt(0) || "A"}
                                      </div>
                                    </div>
                                    <h3 className="text-sm font-medium text-blue-700 ml-3">
                                      {response?.name || "AI"}
                                    </h3>
                                  </div>
                                  {response?.thinkEnabled && (
                                    <button
                                      className="ml-2 px-3 py-1 cursor-pointer bg-gray-200 hover:bg-gray-300 text-gray-700 text-sm rounded-full transition-colors"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleShowReasoning(
                                          response?.name,
                                          response?.thinkingResults?.[
                                            response?.thinkingModel
                                          ] || response?.reasoning
                                        );
                                      }}
                                    >
                                      See reasoning
                                    </button>
                                  )}
                                  <div className="flex ">
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        copyToClipBoard(
                                          response?.response || ""
                                        );
                                      }}
                                      className="ml-2 p-1 cursor-pointer text-gray-500 hover:text-blue-600 rounded transition-colors pointer-coarse:min-w-11 pointer-coarse:min-h-11"
                                      title="Copy response"
                                    >
                                      <Copy size={16} />
                                    </button>
                                    {/* <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        shareResponse(
                                          response,
                                          conversation.title,
                                          chat.id
                                        );
                                      }}
                                      className="text-gray-500 hover:text-blue-600 p-1 rounded cursor-pointer pointer-coarse:min-w-11 pointer-coarse:min-h-11"
                                      title="Edit message"
                                    >
                                      <Share size={16} />
                                    </button> */}
                                  </div>
                                </div>
                                <div className="p-4">
                                  <p
                                    className={`text-sm ${
                                      response?.isError ? "text-red-700" : "text-gray-700"
                                    }`}
                                  >
                                    {plainTextPreview}
                                  </p>
                                </div>
                                <div className="bg-gray-50 py-2 px-4 text-xs text-center text-gray-500 border-t border-gray-100">
                                  {response?.isError ? "This model failed" : "Click to view full response"}
                                </div>
                              </div>
                            );
                          })}
                        {chat.responses
                          .filter(
                            (response) => response.name === "Merged Response"
                          )
                          .map((mergedResponse, idx) => {
                            const plainTextPreview = truncateText(
                              mergedResponse?.response?.replace(
                                /<[^>]*>/g,
                                ""
                              ) || ""
                            );

                            return (
                              <div
                                key={`merged-${idx}`}
                                className="bg-white rounded-lg shadow-md overflow-hidden border border-purple-200 hover:shadow-lg transition-shadow cursor-pointer"
                                onClick={() =>
                                  openResponseModal(mergedResponse)
                                }
                              >
                                <div className="bg-purple-50 p-3 flex justify-between border-b border-purple-200">
                                  <div className="flex items-center">
                                    <div className="h-8 w-8 rounded-full bg-purple-600 flex items-center justify-center">
                                      <div className="text-white font-bold text-sm">
                                        M
                                      </div>
                                    </div>
                                    <div className="ml-3">
                                      <h3 className="text-sm font-medium text-purple-700">
                                        Merged Response
                                      </h3>
                                      <p className="text-xs text-purple-500">
                                        Combined from multiple models
                                      </p>
                                    </div>
                                  </div>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      copyToClipBoard(
                                        mergedResponse?.response || ""
                                      );
                                    }}
                                    className="ml-2 p-1 cursor-pointer text-gray-500 hover:text-blue-600 rounded transition-colors pointer-coarse:min-w-11 pointer-coarse:min-h-11"
                                    title="Copy response"
                                  >
                                    <Copy size={16} />
                                  </button>
                                </div>
                                <div className="p-4">
                                  <p className="text-gray-700 text-sm border-l-4 border-purple-300 pl-2">
                                    {plainTextPreview}
                                  </p>
                                </div>
                                <div className="bg-purple-50 py-2 px-4 text-xs text-center text-purple-500 border-t border-purple-100">
                                  Click to view full merged response
                                </div>
                              </div>
                            );
                          })}
                      </div>
                    </div>
                  )}

                  {/* Only show merge button if this specific chat has multiple responses and no merged response */}
                  {shouldShowMergeButton(chat) && (
                    <div className="pl-12 mt-4">
                      <button
                        onClick={() =>
                          handleMergeResponses(conversation, chat.id)
                        }
                        disabled={mergingChatId === chat.id}
                        className="flex cursor-pointer items-center px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors disabled:bg-blue-300 pointer-coarse:min-h-11"
                      >
                        {mergingChatId === chat.id ? (
                          <>
                            <div className="animate-spin rounded-full h-4 w-4 border-b-4 border-white mr-2"></div>
                            Merging...
                          </>
                        ) : (
                          <>
                            <Merge size={16} className="mr-2" />
                            Merge Responses
                          </>
                        )}
                      </button>
                    </div>
                  )}
                  <div className="pt-2 border-b border-black/50"></div>
                </div>
              ))
            ) : (
              <div className="text-gray-500 italic">
                No messages in this conversation
              </div>
            )}
          </div>
        ))}

        {selectedResponse && (
          <div className="fixed inset-0 bg-blue-50/65 flex items-center justify-center z-50 p-4">
            {/* <div className="bg-white rounded-lg shadow-xl max-w-2xl w-full max-h-screen overflow-y-auto"> */}
            <div className="bg-white rounded-lg shadow-xl max-w-2xl w-full max-h-screen flex flex-col">
              <div
                className={`flex justify-between items-center p-4 border-b border-gray-200 ${
                  selectedResponse.name === "Merged Response"
                    ? "bg-purple-50"
                    : "bg-blue-50"
                }`}
              >
                <div className="flex items-center">
                  <div
                    className={`h-8 w-8 rounded-full flex items-center justify-center text-white ${
                      selectedResponse.name === "Merged Response"
                        ? "bg-purple-600"
                        : "bg-blue-600"
                    }`}
                  >
                    <div className="font-bold text-sm">
                      {selectedResponse.name === "Merged Response"
                        ? "M"
                        : selectedResponse.name?.charAt(0) || "A"}
                    </div>
                  </div>
                  <div className="ml-3">
                    <h3
                      className={`text-lg font-medium ${
                        selectedResponse.name === "Merged Response"
                          ? "text-purple-700"
                          : "text-blue-700"
                      }`}
                    >
                      {selectedResponse?.name || "AI Response"}
                    </h3>
                    {selectedResponse.name === "Merged Response" && (
                      <p className="text-xs text-purple-500">
                        Combined from multiple models
                      </p>
                    )}
                  </div>
                </div>
                <button
                  onClick={closeResponseModal}
                  className="text-gray-500 hover:text-gray-700 cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>
              <div className="p-6 overflow-y-auto flex-1">
                <div
                  className={`text-gray-700 html-data ${
                    selectedResponse.name === "Merged Response"
                      ? "border-l-4 border-purple-300 pl-4"
                      : ""
                  }`}
                  dangerouslySetInnerHTML={{
                    __html: sanitizeHtml(selectedResponse?.response),
                  }}
                />
              </div>
            </div>
          </div>
        )}
      </div>
      {/* Reasoning Modal */}
      {showReasoning && (
        <ModelReasoning
          modelName={selectedModelData.name}
          reasoningContent={selectedModelData.reasoning}
          onClose={handleCloseReasoning}
        />
      )}
    </div>
  );
}
