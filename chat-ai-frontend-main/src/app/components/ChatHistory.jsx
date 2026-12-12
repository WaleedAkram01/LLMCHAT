"use client";
import { useEffect, useRef, useState } from "react";
import "../../style.css";
import {
  ArrowLeft,
  Merge,
  Edit,
  Check,
  X,
  Image,
  FileText,
  Copy,
  Share,
} from "lucide-react";
import Loader from "./Loader";
import { useSelector } from "react-redux";
import { selectCurrentUser } from "@/redux/features/auth/authSlice";
import { useChatCommon } from "../../helper/useChatCommon.js";
import { FaRegCommentAlt } from "react-icons/fa";
import ModelReasoning from "./ModelReasoning";

export default function ChatHistory({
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
  copyToClipBoard,
  // Add new props for editing functionality
  editMode,
  startEditMode,
  cancelEditMode,
  updateEditContent,
  submitEdit,
}) {
  const user = useSelector(selectCurrentUser);
  const { sanitizeHtml, getModelsFromConversation, getFullUrl, shareResponse } =
    useChatCommon();

  const chatContainerRef = useRef(null);
  const editTextareaRef = useRef(null);

  // State for reasoning modal
  const [showReasoning, setShowReasoning] = useState(false);
  const [selectedModelData, setSelectedModelData] = useState({
    name: "",
    reasoning: "",
  });

  const displayConversations = selectedConversationId
    ? conversations.filter((conv) => conv.id === selectedConversationId)
    : [];

  // Scroll only when an exchange is added or the conversation changes, not
  // on every re-render (that would pull the user back while they read)
  const chatCount = displayConversations
    .map((c) => `${c.id}:${c.chats?.length ?? 0}`)
    .join(",");

  useEffect(() => {
    if (
      chatContainerRef.current &&
      !isLoading &&
      displayConversations.length > 0
    ) {
      // The chat area around this list scrolls (one scrollbar): show the
      // start of the newest question and its answers
      const items = chatContainerRef.current.querySelectorAll("[data-chat-item]");
      const last = items[items.length - 1];
      (last || chatContainerRef.current).scrollIntoView({ block: last ? "start" : "end" });
    }
  }, [isLoading, chatCount]); // eslint-disable-line react-hooks/exhaustive-deps
  // Focus the textarea when edit mode is activated
  useEffect(() => {
    if (editMode.active && editTextareaRef.current) {
      editTextareaRef.current.focus();
    }
  }, [editMode.active]);

  // Function to handle showing model reasoning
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
          className="flex items-center  text-blue-600 cursor-pointer hover:text-blue-800 mb-4 transition-colors pointer-coarse:min-h-11"
        >
          <ArrowLeft size={16} className="mr-1" />
          Back to home
        </button>
      )}
      <div
        className="space-y-6 custom-scroll"
        ref={chatContainerRef}
      >
        {isMerging && <Loader />}

        {displayConversations.map((conversation, conversationIndex) => (
          <div
            key={`conversation-${conversation.id}-${conversationIndex}`}
            className=" rounded-lg shadow-md p-4"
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
              conversation.chats.map((chat, chatIndex) => {
                // Determine if this chat has multiple non-merged responses
                const chatResponses = chat.responses || [];
                const nonMergedResponses = chatResponses.filter(
                  (response) => response.name !== "Merged Response"
                );
                const hasMergedResponseInChat = chatResponses.some(
                  (response) => response.name === "Merged Response"
                );

                const showMergeButton =
                  nonMergedResponses.length > 1 &&
                  !hasMergedResponseInChat &&
                  !hasMergedResponse(conversation, chat.id);

                const userMessage =
                  chat.messages &&
                  chat.messages.find((msg) => msg.role === "user");
                const userMessageId = userMessage?.id;
                const isUserMessageEditing =
                  editMode.active && editMode.messageId === userMessageId;

                return (
                  <div
                    key={`chat-${conversation.id}-${chatIndex}`}
                    data-chat-item
                    className="mb-6"
                  >
                    {userMessage ? (
                      <div className="mb-4">
                        <div className="flex items-center gap-5">
                          <div className="flex  items-end ">
                            <div className="h-8 w-8 rounded-full bg-gray-200 flex items-center justify-center text-gray-600 font-bold text-sm">
                              U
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

                          {!editMode.active && (
                            <button
                              onClick={() =>
                                startEditMode(
                                  userMessageId,
                                  userMessage.content
                                )
                              }
                              className="text-gray-500 hover:text-blue-600 p-1 rounded cursor-pointer pointer-coarse:min-w-11 pointer-coarse:min-h-11"
                              title="Edit message"
                            >
                              <Edit size={16} />
                            </button>
                          )}
                        </div>

                        <div className="mt-2 pl-11 html-data">
                          {isUserMessageEditing ? (
                            <div className="edit-message-container">
                              <textarea
                                ref={editTextareaRef}
                                value={editMode.content}
                                onChange={(e) =>
                                  updateEditContent(e.target.value)
                                }
                                className="w-full border border-blue-300 rounded-md p-2 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                                rows={4}
                              />
                              <div className="flex space-x-2 mt-2">
                                <button
                                  onClick={() =>
                                    submitEdit(
                                      conversation.id,
                                      // Re-run the models that answered this prompt
                                      getModelsFromConversation({ chats: [chat] }).length
                                        ? getModelsFromConversation({ chats: [chat] })
                                        : getModelsFromConversation(conversation)
                                    )
                                  }
                                  disabled={isEditing}
                                  className="flex items-center px-3 py-1 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors disabled:bg-blue-300"
                                >
                                  {isEditing ? (
                                    <>
                                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                                      Processing...
                                    </>
                                  ) : (
                                    <>
                                      <Check size={16} className="mr-1" />
                                      Save
                                    </>
                                  )}
                                </button>
                                <button
                                  onClick={cancelEditMode}
                                  disabled={isEditing}
                                  className="flex items-center px-3 py-1 bg-gray-300 text-gray-700 rounded-md hover:bg-gray-400 transition-colors disabled:bg-gray-200"
                                >
                                  <X size={16} className="mr-1" />
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              {userMessage.attachments?.map(
                                (attachment, idx) => (
                                  <div
                                    key={idx}
                                    className="inline-flex items-center gap-3  p-0.5 "
                                  >
                                    {attachment.type === "image_url" &&
                                    attachment.mimetype?.startsWith(
                                      "image/"
                                    ) ? (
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
                                            {(attachment.size / 1024).toFixed(
                                              1
                                            )}{" "}
                                            KB
                                          </p>
                                        </div>
                                      </>
                                    ) : (
                                      <>
                                        <div
                                          onClick={() =>
                                            window.open(
                                              getFullUrl(attachment.url),
                                              "_blank"
                                            )
                                          }
                                          className="w-20 h-20 cursor-pointer bg-blue-100 rounded border flex items-center justify-center"
                                        >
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
                                            {(attachment.size / 1024).toFixed(
                                              1
                                            )}{" "}
                                            KB
                                          </p>
                                        </div>
                                      </>
                                    )}
                                  </div>
                                )
                              )}
                              <p className="text-gray-700">
                                {userMessage.content}
                                {userMessage.isEdited && (
                                  <span className="text-xs text-gray-500 ml-2 italic">
                                    (edited)
                                  </span>
                                )}
                              </p>
                              {userMessage.isStopped && (
                                <p className="text-xs text-gray-400 italic mt-1">Stopped</p>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    ) : null}

                    {/* Responses Section */}
                    {chat.responses && chat.responses.length > 0 ? (
                      <div>
                        <div className="flex -my-4  justify-end  ">
                          <button
                            onClick={() =>
                              handleShareCompleteChat(conversation, chat)
                            }
                            className="flex items-center px-3 py-1 text-gray-700 hover:text-blue-700 hover:bg-blue-50 bg-gray-200 cursor-pointer rounded transition-colors pointer-coarse:min-h-11"
                            title="Share complete chat"
                          >
                            <Share size={16} className="mr-1" />
                            Share Chat
                          </button>
                        </div>
                        {/* Non-Merged Responses */}
                        {chatResponses
                          .filter(
                            (response) => response.name !== "Merged Response"
                          )
                          .map((response, responseIdx) => (
                            <div
                              key={`model-${conversation.id}-${chatIndex}-${responseIdx}`}
                              className="mt-4"
                            >
                              <div className="flex items-center gap-2">
                                <div className="h-8 w-8 rounded-full bg-blue-600 flex items-center justify-center text-white font-bold text-sm">
                                  {response?.name?.charAt(0) || "A"}
                                </div>
                                <div className="ml-3">
                                  <h3 className="text-sm font-medium text-gray-900">
                                    {response?.name || "AI"}
                                  </h3>
                                </div>
                                {response?.thinkEnabled && (
                                  <button
                                    className="ml-2 px-3 py-1 cursor-pointer bg-gray-200 hover:bg-gray-300 text-gray-700 text-sm rounded-full transition-colors"
                                    onClick={() =>
                                      handleShowReasoning(
                                        response?.name,
                                        response?.thinkingResults?.[
                                          response?.thinkingModel
                                        ] || response?.reasoning
                                      )
                                    }
                                  >
                                    See reasoning
                                  </button>
                                )}
                                <button
                                  onClick={() =>
                                    copyToClipBoard(response?.response || "")
                                  }
                                  className="ml-2 p-1 cursor-pointer text-gray-500 hover:text-blue-600 rounded transition-colors pointer-coarse:min-w-11 pointer-coarse:min-h-11"
                                  title="Copy response"
                                >
                                  <Copy size={16} />
                                </button>
                                {/* <button
                                  onClick={() =>
                                    shareResponse(
                                      response,
                                      conversation.title,
                                      chat.id
                                    )
                                  }
                                  className="text-gray-500 hover:text-blue-600 p-1 rounded cursor-pointer pointer-coarse:min-w-11 pointer-coarse:min-h-11"
                                  title="Edit message"
                                >
                                  <Share size={14} />
                                </button> */}
                              </div>
                              <div className="mt-2 pl-11 html-data">
                                {response?.isError ? (
                                  <div
                                    role="alert"
                                    className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
                                  >
                                    {response.response}
                                  </div>
                                ) : (
                                  <div
                                    className="text-gray-700"
                                    dangerouslySetInnerHTML={{
                                      __html: sanitizeHtml(
                                        response?.response || ""
                                      ),
                                    }}
                                  />
                                )}
                              </div>
                            </div>
                          ))}

                        {/* Merged Responses */}
                        {chatResponses
                          .filter(
                            (response) => response.name === "Merged Response"
                          )
                          .map((mergedResponse, mergedIdx) => (
                            <div
                              key={`merged-${conversation.id}-${chatIndex}-${mergedIdx}`}
                              className="mt-8"
                            >
                              <div className="flex items-center gap-2">
                                <div className="h-8 w-8 rounded-full bg-purple-600 flex items-center justify-center text-white font-bold text-sm">
                                  M
                                </div>
                                <div className="ml-3">
                                  <h3 className="text-sm font-medium text-gray-900">
                                    Merged Response
                                  </h3>
                                  <p className="text-xs text-purple-500">
                                    Combined from multiple models
                                  </p>
                                </div>
                                <button
                                  onClick={() =>
                                    copyToClipBoard(
                                      mergedResponse?.response || ""
                                    )
                                  }
                                  className="ml-2 p-1 cursor-pointer text-gray-500 hover:text-blue-600 rounded transition-colors pointer-coarse:min-w-11 pointer-coarse:min-h-11"
                                  title="Copy response"
                                >
                                  <Copy size={16} />
                                </button>
                              </div>
                              <div className="mt-2 pl-11 html-data">
                                <div
                                  className="text-gray-700 border-l-4 border-purple-300 pl-4"
                                  dangerouslySetInnerHTML={{
                                    __html: sanitizeHtml(
                                      mergedResponse?.response || ""
                                    ),
                                  }}
                                />
                              </div>
                            </div>
                          ))}

                        {/* Merge Button */}
                        {showMergeButton && (
                          <div className="mt-4 pl-11">
                            <button
                              onClick={() =>
                                handleMergeResponses(conversation, chat.id)
                              }
                              disabled={
                                mergingChatId === chat.id || editMode.active
                              }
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
                    ) : (
                      <div className="text-gray-500 italic pl-11">
                        {isEditing && editMode.messageId === userMessageId ? (
                          <div className="flex items-center">
                            <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-500 mr-2"></div>
                            Processing edit...
                          </div>
                        ) : (
                          ""
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="text-gray-500 italic">
                No messages in this conversation
              </div>
            )}
          </div>
        ))}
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
