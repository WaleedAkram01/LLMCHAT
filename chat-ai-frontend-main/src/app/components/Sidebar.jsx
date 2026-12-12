
"use client";
import { useState, useEffect } from "react";
import {
  Menu,
  X,
  ChevronRight,
  Sparkles,
  MessageSquare,
  Plus,
  Pencil,
  Trash2,
  Check,
} from "lucide-react";
import { useDispatch, useSelector } from "react-redux";
import { toast } from "react-hot-toast";
import {
  selectCurrentUser,
  setSelectedConversationId,
} from "@/redux/features/auth/authSlice";
import {
  useCreateConversationMutation,
  useRenameConversationMutation,
  useDeleteConversationMutation,
} from "@/redux/features/chatRelatedApi/chatRelatedApi";
import { apiErrorMessage } from "@/helper/apiError";
import "../../style.css";
export default function Sidebar({
  onConversationSelect,
  conversations,
  isLoading,
  formatDate,
  refreshTrigger,
  selectedConversationId,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [conversationList, setConversationList] = useState([]);
  const [isAddConversationModalOpen, setIsAddConversationModalOpen] =
    useState(false);
  const [newConversationTitle, setNewConversationTitle] = useState("");
  const user = useSelector(selectCurrentUser);
  const dispatch = useDispatch();
  // Rename happens in place: the row being renamed and the text typed so far
  const [renamingId, setRenamingId] = useState(null);
  const [renameText, setRenameText] = useState("");
  // The conversation waiting for delete confirmation
  const [pendingDelete, setPendingDelete] = useState(null);

  const [createConversation, { isLoading: isCreatingConversation }] =
    useCreateConversationMutation();
  const [renameConversation, { isLoading: isRenaming }] =
    useRenameConversationMutation();
  const [deleteConversation, { isLoading: isDeleting }] =
    useDeleteConversationMutation();

  const startRename = (conversation) => {
    setRenamingId(conversation.id);
    setRenameText(conversation.title);
  };

  const saveRename = async () => {
    const title = renameText.trim();
    const current = conversationList.find((c) => c.id === renamingId);
    if (!title || !current || title === current.title) {
      setRenamingId(null);
      return;
    }
    try {
      await renameConversation({
        conversationId: renamingId,
        title,
        userId: user?.id,
      }).unwrap();
      setRenamingId(null);
      toast.success("Conversation renamed");
    } catch (error) {
      toast.error(apiErrorMessage(error, "Could not rename the conversation"));
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await deleteConversation({
        conversationId: pendingDelete.id,
        userId: user?.id,
      }).unwrap();
      if (selectedConversationId === pendingDelete.id) {
        dispatch(setSelectedConversationId(null));
      }
      setPendingDelete(null);
      toast.success("Conversation deleted");
    } catch (error) {
      toast.error(apiErrorMessage(error, "Could not delete the conversation"));
    }
  };

  const toggleSidebar = () => setIsOpen(!isOpen);

  useEffect(() => {
    if (conversations && conversations.length > 0) {
      const formattedConversations = conversations.map(
        (conversation, index) => {
          const uniqueKey = `${conversation.id}-${index}`;
          const title =
            conversation.title ||
            (conversation.chats && conversation.chats.length > 0
              ? conversation.chats[0].content || "New Conversation"
              : "New Conversation");

          return {
            uniqueKey,
            id: conversation.id,
            title: title,
            timestamp: conversation.updatedAt,
          };
        }
      );

      const sortedConversations = formattedConversations.sort(
        (a, b) => new Date(b.timestamp) - new Date(a.timestamp)
      );

      setConversationList(sortedConversations);
    } else {
      setConversationList([]);
    }
  }, [conversations, refreshTrigger]);

  const handleCreateConversation = async () => {
    if (!newConversationTitle.trim()) {
      toast.error("Please enter a conversation title");
      return;
    }

    if (!user) {
      toast.error("User not found");
      return;
    }

    try {
      const payload = {
        userId: user.id,
        title: newConversationTitle.trim(),
      };

      const created = await createConversation(payload).unwrap();

      setNewConversationTitle("");
      setIsAddConversationModalOpen(false);
      setIsOpen(false);

      // Open the new conversation straight away
      if (created?.data?.id) onConversationSelect(created.data.id);

      toast.success("Conversation created");
    } catch (error) {
      toast.error(apiErrorMessage(error, "Failed to create conversation"));
    }
  };

  return (
    <>
      {/* Mobile open button: part of the row (not position: fixed), so it sits
          beside the model selector instead of on top of the header */}
      <button
        type="button"
        onClick={toggleSidebar}
        aria-label="Open conversations"
        aria-expanded={isOpen}
        className="lg:hidden shrink-0 self-start mt-3 ml-3 w-11 h-11 flex items-center justify-center bg-white rounded-full shadow-md text-blue-600 cursor-pointer hover:bg-blue-50 transition-colors"
      >
        <Menu size={20} />
      </button>

      <div
        className={`fixed custom-scroll left-0 top-0 z-20 bg-gradient-to-b from-blue-50 to-white shadow-xl pt-0 transition-all duration-300 ease-in-out ${
          isOpen ? "translate-x-0" : "-translate-x-full"
        } lg:translate-x-0 lg:static w-full lg:w-[20%] border-r border-blue-100 flex flex-col h-dvh lg:h-full`}
      >
        {/* Header - Fixed height */}
        <div
          className="shrink-0 p-4 border-b border-blue-100 flex items-center justify-between"
          style={{ height: "80px" }}
        >
          <h2 className="text-lg font-semibold text-gray-800 flex items-center gap-2">
            <MessageSquare size={18} className="text-blue-500" />
            Your Conversations
          </h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setIsAddConversationModalOpen(true)}
              aria-label="New conversation"
              className="w-11 h-11 lg:w-8 lg:h-8 flex items-center justify-center text-blue-600 cursor-pointer hover:bg-blue-100 rounded-full transition-colors"
            >
              <Plus size={18} />
            </button>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Close conversations"
              className="lg:hidden w-11 h-11 flex items-center justify-center text-gray-600 cursor-pointer hover:bg-blue-100 rounded-full transition-colors"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Scrollable list: takes whatever height is left between header and footer */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center h-64 gap-3 py-8">
              <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-blue-500"></div>
              <p className="text-gray-500 text-sm">Loading conversations...</p>
            </div>
          ) : conversationList.length === 0 ? (
            <div className="flex flex-col  items-center justify-center h-64 gap-3 text-center p-4">
              <MessageSquare size={40} className="text-gray-300" />
              <p className="text-gray-500">No conversations yet</p>
              <p className="text-gray-500 text-sm">
                Start a conversation to see your history here
              </p>
            </div>
          ) : (
            <div
              className="space-y-1 px-2 py-2"
              onClick={() => setIsOpen(false)}
            >
              {conversationList.map((conversation) =>
                renamingId === conversation.id ? (
                  <div
                    key={conversation.uniqueKey}
                    className="p-2 rounded-lg bg-blue-50 flex items-center gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      autoFocus
                      value={renameText}
                      maxLength={200}
                      onChange={(e) => setRenameText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") saveRename();
                        if (e.key === "Escape") setRenamingId(null);
                      }}
                      aria-label="Conversation title"
                      className="flex-1 min-w-0 px-2 py-1 text-sm border border-blue-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <button
                      type="button"
                      onClick={saveRename}
                      disabled={isRenaming}
                      aria-label="Save title"
                      className="w-9 h-9 lg:w-7 lg:h-7 flex items-center justify-center text-green-700 hover:bg-green-100 rounded-md cursor-pointer disabled:opacity-50"
                    >
                      <Check size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingId(null)}
                      aria-label="Cancel rename"
                      className="w-9 h-9 lg:w-7 lg:h-7 flex items-center justify-center text-gray-600 hover:bg-gray-100 rounded-md cursor-pointer"
                    >
                      <X size={16} />
                    </button>
                  </div>
                ) : (
                  <div
                    key={conversation.uniqueKey}
                    onClick={() => onConversationSelect(conversation.id)}
                    className={`group p-3 rounded-lg hover:bg-blue-50 cursor-pointer transition-all duration-200 mx-0 ${
                      selectedConversationId === conversation.id
                        ? "bg-blue-100 border-l-4 border-blue-200"
                        : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-gray-800 truncate group-hover:text-blue-600 transition-colors">
                          {conversation.title}
                        </p>
                        <p className="text-xs text-gray-600 mt-1 group-hover:text-blue-700 transition-colors">
                          {formatDate(conversation.timestamp)}
                        </p>
                      </div>
                      {/* Always visible on touch screens, on hover with a mouse */}
                      <div className="flex items-center shrink-0 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-within:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            startRename(conversation);
                          }}
                          aria-label={`Rename ${conversation.title}`}
                          title="Rename"
                          className="w-9 h-9 lg:w-7 lg:h-7 flex items-center justify-center text-gray-500 hover:text-blue-700 hover:bg-blue-100 rounded-md cursor-pointer"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingDelete(conversation);
                          }}
                          aria-label={`Delete ${conversation.title}`}
                          title="Delete"
                          className="w-9 h-9 lg:w-7 lg:h-7 flex items-center justify-center text-gray-500 hover:text-red-600 hover:bg-red-50 rounded-md cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                      <ChevronRight
                        size={16}
                        className="hidden lg:block text-gray-500 group-hover:text-blue-600 mt-1 transition-colors flex-shrink-0"
                      />
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </div>

        {/* Footer - Fixed height */}
        {user && (
          <div
            className="shrink-0 p-4 border-t border-blue-100 bg-white"
            // style={{ height: "80px" }}
          >
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-700 font-medium flex-shrink-0">
                {user.name?.charAt(0) || user.email?.charAt(0)}
              </div>
              <div className="truncate min-w-0">
                <p className="text-sm font-medium text-gray-800 truncate">
                  {user.name || user.email}
                </p>
                <p className="text-xs text-gray-500">Active now</p>
              </div>
            </div>
          </div>
        )}
      </div>

      {isAddConversationModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-blue-50/40 p-4">
          <div className="bg-blue-100/80 rounded-lg shadow-xl p-6 w-full max-w-sm">
            <h2 className="text-xl font-semibold mb-4 text-gray-800">
              Create New Conversation
            </h2>
            <input
              type="text"
              autoFocus
              maxLength={200}
              value={newConversationTitle}
              onChange={(e) => setNewConversationTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreateConversation();
                if (e.key === "Escape") setIsAddConversationModalOpen(false);
              }}
              placeholder="Enter conversation title"
              className="w-full px-3 py-2 border  border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 mb-4"
            />
            <div className="flex justify-end space-x-2">
              <button
                onClick={() => setIsAddConversationModalOpen(false)}
                className="px-4 py-2 cursor-pointer text-gray-600 hover:bg-gray-100 rounded-md"
              >
                Cancel
              </button>
              <button
                onClick={handleCreateConversation}
                disabled={isCreatingConversation}
                className="px-4 py-2 bg-blue-600 cursor-pointer text-white rounded-md hover:bg-blue-700 disabled:opacity-50"
              >
                {isCreatingConversation ? "Creating..." : "Create"}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-conversation-title"
        >
          <div className="bg-white rounded-lg shadow-xl p-6 w-full max-w-sm">
            <h2
              id="delete-conversation-title"
              className="text-lg font-semibold mb-2 text-gray-800"
            >
              Delete this conversation?
            </h2>
            <p className="text-sm text-gray-600 mb-5 break-words">
              &ldquo;{pendingDelete.title}&rdquo; and all its messages will be
              removed. This can&apos;t be undone.
            </p>
            <div className="flex justify-end space-x-2">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="px-4 py-2 cursor-pointer text-gray-600 hover:bg-gray-100 rounded-md"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDelete}
                disabled={isDeleting}
                className="px-4 py-2 bg-red-600 cursor-pointer text-white rounded-md hover:bg-red-700 disabled:opacity-50"
              >
                {isDeleting ? "Deleting..." : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {isOpen && (
        <div
          className="fixed inset-0 bg-black bg-opacity-30 z-10 lg:hidden backdrop-blur-sm"
          onClick={toggleSidebar}
        />
      )}
    </>
  );
}
