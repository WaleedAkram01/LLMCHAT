
"use client";
import { useEffect, useState } from "react";
import { Copy, Share, AlertCircle, User, Bot } from "lucide-react";
import { useChatCommon } from "@/helper/useChatCommon";
import toast from "react-hot-toast";
import { useParams } from "next/navigation";

export default function SharedResponseViewer() {
  const [sharedData, setSharedData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const { sanitizeHtml } = useChatCommon();
  const params = useParams();

  const getModelColor = (modelName) => {
    const colors = {
      Groq: "bg-orange-700",
      Grok: "bg-orange-700",
      Mistral: "bg-purple-600",
      Gemini: "bg-blue-600",
      Claude: "bg-green-700",
      GPT: "bg-teal-700",
      "Chat-Gpt": "bg-teal-700",
      Deepseek: "bg-indigo-600",
      default: "bg-gray-600",
    };

    if (!modelName) return colors.default;

    for (const [model, color] of Object.entries(colors)) {
      if (modelName.toLowerCase().includes(model.toLowerCase())) {
        return color;
      }
    }
    return colors.default;
  };

  const getModelDisplayName = (message) => {
    if (message.metadata?.merged) {
      return `Merged (${message.metadata.models})`;
    }
    return message.metadata?.modelName || "AI Assistant";
  };

  const getModelInitial = (message) => {
    if (message.metadata?.merged) {
      return "M"; // For merged responses
    }
    const modelName = message.metadata?.modelName;
    return modelName ? modelName.charAt(0).toUpperCase() : "A";
  };

  useEffect(() => {
    const loadSharedData = async () => {
      try {
        // Get shareToken from URL params
        const shareToken = params?.shareToken;

        if (!shareToken) {
          throw new Error("No share token found in URL");
        }

        console.log("Loading shared data with token:", shareToken);

        // Updated API call to use new endpoint
        const response = await fetch(
          `${process.env.NEXT_PUBLIC_API_URL}chats/share/view/${shareToken}`
        );

        if (!response.ok) {
          if (response.status === 404) {
            throw new Error("Shared content not found or may have expired");
          }
          throw new Error(`HTTP error! status: ${response.status}`);
        }

        const result = await response.json();

        if (result.success && result.data) {
          setSharedData(result.data);
        } else {
          throw new Error("Invalid response format");
        }
      } catch (err) {
        // A missing or expired link is expected, not a bug: warn only
        console.warn("Could not load shared data:", err.message);
        setError(
          err.message ||
            "Failed to load shared content. The link may be invalid or expired."
        );
      } finally {
        setLoading(false);
      }
    };

    loadSharedData();
  }, [params]);

  const copyToClipboard = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Copied to clipboard!");
    } catch (err) {
      console.error("Failed to copy:", err);
      toast.error("Failed to copy to clipboard.");
    }
  };

  const copyFullConversation = () => {
    if (!sharedData || !sharedData.messages) return;

    let conversationText = `Conversation with ${
      sharedData.chat?.user?.name || "User"
    }\n`;
    conversationText += `Created: ${new Date(
      sharedData.chat?.createdAt
    ).toLocaleString()}\n\n`;

    sharedData.messages.forEach((message, index) => {
      if (message.role === "user") {
        conversationText += `👤 User: ${message.content}\n\n`;
      } else {
        const modelName = getModelDisplayName(message);
        conversationText += `🤖 ${modelName}: ${message.content}\n\n`;
      }
    });

    copyToClipboard(conversationText);
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-screen">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500 mx-auto mb-4"></div>
          <p className="text-gray-600">Loading shared content...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex justify-center items-center min-h-screen">
        <div className="text-center max-w-md mx-auto p-6">
          <AlertCircle className="h-16 w-16 text-red-500 mx-auto mb-4" />
          <h2 className="text-xl font-semibold text-gray-800 mb-2">
            Oops! Something went wrong
          </h2>
          <p className="text-red-600 mb-4">{error}</p>
          <button
            onClick={() => (window.location.href = "/")}
            className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors"
          >
            Go to Home
          </button>
        </div>
      </div>
    );
  }

  if (!sharedData) {
    return (
      <div className="flex justify-center items-center min-h-screen">
        <div className="text-center">
          <p className="text-gray-500">No shared content found.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8">
      <div className="max-w-4xl mx-auto px-4">
        <div className="bg-white rounded-lg shadow-lg p-6">
          {/* Header */}
          <div className="border-b border-gray-200 pb-6 mb-6">
            <h1 className="text-2xl font-bold text-gray-800 mb-2">
              AI Conversation
            </h1>
            <div className="flex items-center justify-between flex-wrap gap-4">
              <div className="text-sm text-gray-500">
                <p>
                  Shared by:{" "}
                  <span className="font-medium">
                    {sharedData.chat?.user?.name || "Anonymous"}
                  </span>
                </p>
                <p>
                  Created:{" "}
                  {new Date(sharedData.chat?.createdAt).toLocaleDateString(
                    "en-US",
                    {
                      year: "numeric",
                      month: "long",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    }
                  )}
                </p>
                <p>
                  Last updated:{" "}
                  {new Date(sharedData.chat?.updatedAt).toLocaleDateString(
                    "en-US",
                    {
                      year: "numeric",
                      month: "long",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    }
                  )}
                </p>
                {sharedData.messages && Array.isArray(sharedData.messages) && (
                  <p>
                    Title:{" "}
                    <span className="font-medium">
                      {
                        sharedData.messages.find((msg) => msg.role === "user")
                          ?.content
                      }
                    </span>
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Messages */}
          <div className="space-y-6 mb-6">
            {sharedData.messages
              ?.filter((message) => message.role === "assistant")
              .map((message, index) => (
                <div key={message.id} className="flex gap-4">
                  <div
                    className={`h-10 w-10 rounded-full ${getModelColor(
                      message.metadata?.modelName
                    )} flex items-center justify-center text-white font-bold text-lg flex-shrink-0`}
                  >
                    {getModelInitial(message)}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-2">
                      <h3 className="text-lg font-semibold text-gray-900">
                        {getModelDisplayName(message)}
                      </h3>
                      <span className="text-xs text-gray-500">
                        {new Date(message.createdAt).toLocaleTimeString()}
                      </span>
                    </div>

                    <div
                      className={`${
                        message.metadata?.merged
                          ? "bg-yellow-50 border-l-4 border-yellow-400"
                          : "bg-gray-50"
                      } rounded-lg p-4`}
                    >
                      <div
                        className="prose max-w-none text-gray-700 leading-relaxed"
                        dangerouslySetInnerHTML={{
                          __html: sanitizeHtml(message.content),
                        }}
                      />
                    </div>

                    <button
                      onClick={() => copyToClipboard(message.content)}
                      className="mt-2 text-sm text-gray-500 cursor-pointer hover:text-gray-700 flex items-center gap-1"
                    >
                      <Copy size={14} />
                      Copy this response
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </div>

        {/* Actions */}
        <div className="border-t border-gray-200 pt-6">
          <div className="flex flex-wrap gap-3">
            <button
              onClick={copyFullConversation}
              className="flex items-center cursor-pointer gap-2 px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors"
            >
              <Copy size={16} />
              Copy Full Conversation
            </button>

            <button
              onClick={() => copyToClipboard(window.location.href)}
              className="flex items-center cursor-pointer gap-2 px-4 py-2 bg-gray-500 text-white rounded-md hover:bg-gray-600 transition-colors"
            >
              <Share size={16} />
              Copy Share Link
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-8 pt-6 border-t border-gray-200">
          <p className="text-xs text-gray-500 text-center">
            This conversation was shared from an AI chat platform.
            <a href="/" className="text-blue-500 hover:underline ml-1">
              Start your own conversation
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}
