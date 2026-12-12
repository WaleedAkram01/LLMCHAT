"use client";
import { useState, useEffect, useRef } from "react";
import {
  Search,
  Coins,
  Brain,
  Globe,
  Paperclip,
  X,
  Image,
  FileText,
  Square,
} from "lucide-react";
import { useSelector, useDispatch } from "react-redux";
import {
  selectCurrentUser,
  selectCurrentToken,
  setSelectedConversationId,
} from "@/redux/features/auth/authSlice";
import {
  useGetAvailableTokensQuery,
  useSendChatMessageMutation,
  useStopChatMessageMutation,
  useCreateConversationMutation,
  useDeleteConversationMutation,
} from "@/redux/features/chatRelatedApi/chatRelatedApi";
import { apiErrorMessage } from "@/helper/apiError";
import toast from "react-hot-toast";
import axios from "axios";

export default function Input({
  selectedModels = [],
  onNewMessage,
  onLoadingChange,
  // Called with { text, models, files } when a message is sent, and with
  // null if sending fails (the page shows it as "writing..." meanwhile)
  onPendingChange,
  isLoading,
  disableSubmit = false,
  selectedConversationId = null,
  disabled = false,
}) {
  const [inputValue, setValue] = useState("");
  const [isFocused, setIsFocused] = useState(false);
  const [mergeResponse, setMergeResponse] = useState(false);
  const [thinkEnabled, setThinkEnabled] = useState(false);
  const [webSearchEnabled, setWebSearchEnabled] = useState(false);
  const [error, setError] = useState("");
  const [uploadedFiles, setUploadedFiles] = useState([]);
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef(null);
  const token = useSelector(selectCurrentToken);
  const user = useSelector(selectCurrentUser);

  const { data: tokenData } = useGetAvailableTokensQuery(user?.id, {
    skip: !user?.id,
  });

  const [sendChatMessage] = useSendChatMessageMutation();
  // Our own flag (not the request's): Stop must unlock the box at once
  const [isSending, setIsSending] = useState(false);

  const [createConversation] = useCreateConversationMutation();
  const dispatch = useDispatch();
  const [stopChatMessage] = useStopChatMessageMutation();
  // The message on its way: { requestId, stopped, conversation }
  const sendRef = useRef(null);

  // Stop: the prompt stays in the chat, where the pencil edits it, and the box
  // is free at once. The server saves the prompt without any answer.
  const stopSending = (e) => {
    // React may turn this same button into Submit before the click is over,
    // which would then submit the form
    e?.preventDefault();
    const send = sendRef.current;
    if (!send || send.stopped) return;
    send.stopped = true;
    stopChatMessage(send.requestId);
    onPendingChange?.((p) => (p?.requestId === send.requestId ? { ...p, stopped: true } : p));
    setIsSending(false);
  };
  const [deleteConversation] = useDeleteConversationMutation();

  useEffect(() => {
    if (onLoadingChange && isSending !== undefined) {
      onLoadingChange(isSending);
    }
  }, [isSending, onLoadingChange]);

  // The box is locked while sending; put the cursor back once the answer is in
  const wasSending = useRef(false);
  useEffect(() => {
    if (wasSending.current && !isSending) document.getElementById("userInput")?.focus();
    wasSending.current = isSending;
  }, [isSending]);
  useEffect(() => {
    // to return the input field to normal height after prompt completion
    if (document.getElementById("userInput")) {
      document.getElementById("userInput").style.height = "auto";
      document.getElementById("userInput").style.height = `${Math.min(
        document.getElementById("userInput").scrollHeight,
        8 * 24
      )}px`;
    }
  }, [inputValue]);

  // Handle file selection
  const handleFileSelect = async (e) => {
    const files = Array.from(e.target.files);
    if (files.length === 0) return;

    // Validate file types
    const allowedTypes = [
      "image/jpeg",
      "image/jpg",
      "image/png",
      "image/gif",
      "image/webp",
      "image/bmp",
      "application/pdf",
      "text/plain",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ];

    const invalidFiles = files.filter(
      (file) => !allowedTypes.includes(file.type)
    );
    if (invalidFiles.length > 0) {
      toast.error(
        `Invalid file type(s): ${invalidFiles.map((f) => f.name).join(", ")}`
      );
      return;
    }

    // Validate file sizes (10MB each)
    const oversizedFiles = files.filter((file) => file.size > 10 * 1024 * 1024);
    if (oversizedFiles.length > 0) {
      toast.error(
        `File(s) too large: ${oversizedFiles.map((f) => f.name).join(", ")}`
      );
      return;
    }

    setIsUploading(true);

    try {
      const formData = new FormData();
      files.forEach((file) => {
        formData.append("files", file);
      });

      const response = await axios.post(
        // "http://localhost:8000/api/v1/upload/upload",
        `${process.env.NEXT_PUBLIC_API_URL}upload/upload`,
        formData,
        {
          headers: {
            "Content-Type": "multipart/form-data",
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const result = response.data;

      if (result.success) {
        setUploadedFiles((prev) => [...prev, ...result.files]);
        toast.success(`${result.files.length} file(s) uploaded successfully`);
      } else {
        toast.error(result.message || "Failed to upload files");
      }
    } catch (error) {
      console.error("Upload error:", error);
      toast.error(error.response?.data?.message || "Failed to upload files");
    } finally {
      setIsUploading(false);
      // Clear file input
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  // Remove uploaded file
  const removeFile = (fileId) => {
    setUploadedFiles((prev) => prev.filter((file) => file.id !== fileId));
  };

  // Get file icon based on mime type
  const getFileIcon = (mimetype) => {
    if (mimetype.startsWith("image/")) {
      return <Image size={16} className="text-blue-500" />;
    }
    return <FileText size={16} className="text-green-500" />;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    // Enter pressed again while the answer is on its way
    if (sendRef.current && !sendRef.current.stopped) return;
    if (disabled) {
      toast.error("Please upgrade your subscription to continue chatting");
      return;
    }
    if (!inputValue.trim() && uploadedFiles.length === 0) {
      toast.error("Please enter a message or upload a file");
      return;
    }

    if (selectedModels.length === 0) {
      setError("Please select at least one AI model before submitting");
      toast.error("Please select at least one AI model before submitting", {
        duration: 3000,
        position: "top-center",
      });
      return;
    }

    setError("");
    console.log("Selected models are", selectedModels);

    const userMessage = inputValue;
    const sentFiles = uploadedFiles;
    // A first message stopped while its conversation was still being created:
    // this one belongs in that same conversation
    const earlier = sendRef.current;
    const send = {
      requestId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      stopped: false,
      conversation: null,
    };
    sendRef.current = send;
    // Updates the "writing..." block only while it still shows this message
    const updatePending = (change) =>
      onPendingChange?.((p) => (p?.requestId === send.requestId ? change(p) : p));
    // Set when this send creates the conversation, so a failed first send
    // doesn't leave an empty conversation behind in the sidebar.
    let createdConversationId = null;

    setIsSending(true);
    // Clear the box and show the message in the chat straight away
    setValue("");
    setUploadedFiles([]);
    onPendingChange?.({
      requestId: send.requestId,
      text: userMessage,
      models: selectedModels,
      files: sentFiles,
      conversationId: selectedConversationId,
    });

    try {
      let conversationId =
        selectedConversationId || (earlier?.stopped && (await earlier.conversation)) || null;
      if (!conversationId) {
        const title =
          userMessage || (sentFiles.length > 0 ? `File: ${sentFiles[0].originalName}` : "New Chat");
        const creating = createConversation({
          userId: user.id,
          title: title.length > 50 ? title.substring(0, 50) + "..." : title,
        }).unwrap();
        send.conversation = creating.then((c) => c.id).catch(() => null);
        conversationId = (await creating).id;
        createdConversationId = conversationId;
      }

      // Sent even if Stop was already pressed: the server then only saves the prompt
      const result = await sendChatMessage({
        requestId: send.requestId,
        content: userMessage,
        models: selectedModels,
        mergeResponse: mergeResponse,
        webSearchEnabled: webSearchEnabled,
        thinkEnabled: thinkEnabled,
        userId: user.id,
        conversationId: conversationId,
        files: sentFiles,
      }).unwrap();

      if (send.stopped) {
        // The prompt is saved now: show the saved one, with its pencil
        if (createdConversationId) dispatch(setSelectedConversationId(conversationId));
        updatePending((p) => ({ ...p, conversationId, answered: true }));
        return;
      }

      const aiResponses = result?.responses || [
        { name: "AI", response: result?.answer || "No answer received." },
      ];
      if (result?.responses) {
        const failed = aiResponses.filter((r) => r.error);
        if (failed.length && failed.length === aiResponses.length) {
          toast.error(
            "None of the selected models could answer right now. Try a different model."
          );
        } else if (failed.length) {
          toast(`${failed.map((r) => r.name).join(", ")} could not answer this time.`, {
            icon: "⚠️",
          });
        }
        if (result.mergeFailed) {
          toast.error("The answers could not be merged this time. Showing each model's answer.");
        } else if (result.mergeSkipped && failed.length < aiResponses.length) {
          toast("Merge needs at least two answers, so each answer is shown on its own.", {
            icon: "ℹ️",
          });
        }
      }

      if (user) {
        onNewMessage?.({
          userMessage,
          aiResponses,
          timestamp: new Date(),
          models: selectedModels,
          conversationId: conversationId,
          files: sentFiles,
        });
      }
    } catch (err) {
      console.error(err);
      toast.error(apiErrorMessage(err, "Failed to send message. Please try again."));
      updatePending(() => null);
      // Give the text back to send again, unless something new was typed
      // after Stop
      setValue((current) => current || userMessage);
      setUploadedFiles((current) => (current.length ? current : sentFiles));
      if (createdConversationId) {
        deleteConversation({ conversationId: createdConversationId, userId: user.id }).catch(
          () => {}
        );
      }
    } finally {
      // After Stop the box may already be busy with the next message
      if (sendRef.current === send && !send.stopped) {
        sendRef.current = null;
        setIsSending(false);
      }
    }
  };

  return (
    <>
      {/* In the page flow (not position: fixed) so it never covers the last
          message, and no scale() so it never grows wider than the screen. */}
      <div className="shrink-0 z-10 flex flex-col items-center">
        <form
          onSubmit={handleSubmit}
          className="relative flex flex-col items-center w-full"
        >
          <div
            className={`bg-sky-50 p-2 relative max-w-xl w-full rounded-lg shadow-xl border border-transparent hover:border-gray-300 overflow-hidden transition-colors duration-300 ${
              isFocused
                ? "shadow-xl bg-white ring-2 ring-blue-500"
                : "bg-gray-50"
            }`}
            style={{ minHeight: "56px" }}
          >
            {/* Uploaded files display */}
            {uploadedFiles.length > 0 && (
              <div className="px-3 py-2 border-b border-gray-200">
                <div className="flex flex-wrap gap-2">
                  {uploadedFiles.map((file) => (
                    <div
                      key={file.id}
                      className="flex items-center gap-2 bg-gray-100 rounded-md px-2 py-1 text-xs"
                    >
                      {getFileIcon(file.mimetype)}
                      <span className="truncate max-w-32">
                        {file.originalName}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeFile(file.id)}
                        className="text-red-500 hover:text-red-700 pointer-coarse:min-w-11 pointer-coarse:min-h-11"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-start pt-0.5">
              <textarea
                name="userInput"
                id="userInput"
                aria-label="Message"
                value={inputValue}
                onChange={(e) => {
                  setValue(e.target.value);
                  (e.target.style.height = "auto"),
                    (e.target.style.height = `${Math.min(
                      e.target.scrollHeight,
                      8 * 24
                    )}px`);
                }}
                onFocus={() => setIsFocused(true)}
                onBlur={() => setIsFocused(false)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleSubmit(e);
                  }
                }}
                placeholder={
                  isSending
                    ? "Waiting for the answer..."
                    : disabled
                    ? "Upgrade subscription to continue chatting..."
                    : selectedConversationId
                    ? "Continue this conversation..."
                    : "Type your message here..."
                }
                className="w-full px-3 resize-none bg-transparent border-none outline-none text-gray-800 placeholder-gray-500 leading-tight"
                style={{ minHeight: "40px", maxHeight: "192px" }}
                disabled={disabled || isSending}
              />

              {/* File upload button */}
              <div className="flex items-center gap-2 self-end mb-2">
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileSelect}
                  multiple
                  accept="image/*,.pdf,.txt,.doc,.docx"
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={disabled || isUploading}
                  className={`rounded-full p-2 cursor-pointer transition-all pointer-coarse:min-w-11 pointer-coarse:min-h-11 ${
                    disabled || isUploading
                      ? "bg-gray-200 text-gray-400 cursor-not-allowed"
                      : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                  }`}
                  title="Upload files"
                >
                  <Paperclip
                    size={18}
                    className={isUploading ? "animate-spin" : ""}
                  />
                </button>

                {isSending ? (
                  <button
                    key="stop"
                    type="button"
                    onClick={stopSending}
                    aria-label="Stop"
                    title="Stop"
                    className="w-9 h-9 rounded-full cursor-pointer flex items-center justify-center bg-gray-900 text-white hover:bg-black pointer-coarse:min-w-11 pointer-coarse:min-h-11"
                  >
                    <Square size={12} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    key="submit"
                    type="submit"
                    className={`rounded-full px-4 py-1 cursor-pointer text-sm font-medium transition-all pointer-coarse:min-h-11 ${
                      inputValue.trim() || uploadedFiles.length > 0
                        ? "bg-blue-600 text-white hover:bg-blue-700"
                        : "bg-gray-200 text-gray-400"
                    } ${disabled ? "cursor-not-allowed" : ""}`}
                    disabled={
                      (!inputValue.trim() && uploadedFiles.length === 0) ||
                      isSending ||
                      disabled ||
                      isUploading
                    }
                  >
                    Submit
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-2 sm:px-4 py-1 border-t border-gray-200 rounded-b-lg">
              {/* Left section */}
              <label className="flex items-center cursor-pointer group min-h-11">
                {/* The real checkbox is visually hidden; the track after it
                    (peer) shows a focus ring when it is reached with the keyboard */}
                <input
                  type="checkbox"
                  role="switch"
                  checked={mergeResponse}
                  onChange={(e) => setMergeResponse(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="relative w-10 h-5 bg-gray-200 rounded-full shadow-inner transition-colors group-hover:bg-gray-300 peer-focus-visible:ring-2 peer-focus-visible:ring-blue-600 peer-focus-visible:ring-offset-2">
                  <div
                    className={`absolute left-0.5 top-0.5 w-4 h-4 rounded-full transition-transform duration-200 transform ${
                      mergeResponse
                        ? "translate-x-5 bg-blue-500"
                        : "translate-x-0 bg-white"
                    } shadow`}
                  ></div>
                </div>
                <span className="ml-2 text-xs font-medium text-gray-700 group-hover:text-gray-900">
                  Merge Response
                </span>
              </label>

              {/* Center section - feature toggles */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setThinkEnabled(!thinkEnabled)}
                  aria-pressed={thinkEnabled}
                  className={`flex items-center gap-1.5 px-3 py-1.5 cursor-pointer rounded-md text-xs font-medium transition-all pointer-coarse:min-h-11 ${
                    thinkEnabled
                      ? "bg-blue-100 text-blue-700 border border-blue-300"
                      : "bg-white text-gray-600 border border-gray-200 hover:bg-gray-100"
                  }`}
                >
                  <Brain
                    size={14}
                    className={thinkEnabled ? "text-blue-600" : "text-gray-500"}
                  />
                  Think
                </button>
                <button
                  type="button"
                  onClick={() => setWebSearchEnabled(!webSearchEnabled)}
                  aria-pressed={webSearchEnabled}
                  className={`flex items-center gap-1.5 px-3 py-1.5 cursor-pointer rounded-md text-xs font-medium transition-all pointer-coarse:min-h-11 ${
                    webSearchEnabled
                      ? "bg-blue-100 text-blue-700 border border-blue-300"
                      : "bg-white text-gray-600 border border-gray-200 hover:bg-gray-100"
                  }`}
                >
                  <Globe
                    size={14}
                    className={
                      webSearchEnabled ? "text-blue-600" : "text-gray-500"
                    }
                  />
                  Web Search
                </button>
              </div>

              {/* Right section - tokens */}
              {tokenData?.totalTokens !== undefined && (
                <div className="flex items-center px-3 py-1.5 bg-white rounded-md border border-yellow-200 shadow-sm">
                  <Coins size={15} className="text-yellow-500 mr-1.5" />
                  <span className="text-xs font-medium text-gray-800">
                    {Math.ceil(tokenData.totalTokens)}{" "}
                    <span className="text-gray-500">credits</span>
                  </span>
                </div>
              )}
            </div>
          </div>
          {/* Fixed-height line, so showing the hint never moves the layout */}
          <p className="hidden sm:block h-4 mt-1 text-center text-xs text-gray-600">
            {isFocused ? "Press Enter to submit" : ""}
          </p>
        </form>
      </div>
    </>
  );
}
