
import { useState } from "react";
import showdown from "showdown";
import DOMPurify from "dompurify";
import toast from "react-hot-toast";
import { useSelector } from "react-redux";
import { selectCurrentToken } from "@/redux/features/auth/authSlice";

export function useChatCommon() {
  const token = useSelector(selectCurrentToken);
  const [markdownConverter] = useState(
    new showdown.Converter({
      tables: true,
      simplifiedAutoLink: true,
      strikethrough: true,
      tasklists: true,
      headerLevelStart: 1,
      smoothLivePreview: true,
    })
  );

  const sanitizeHtml = (content) => {
    let htmlContent = content;
    if (!content) return "";

    if (
      !content.includes("<") ||
      content.trim().startsWith("#") ||
      content.includes("```") ||
      content.includes("*") ||
      content.includes("- ") ||
      content.includes("1. ") ||
      content.includes("|") ||
      /^\s*\|.*\|\s*$/m.test(content)
    ) {
      htmlContent = markdownConverter.makeHtml(content);
    }

    if (
      htmlContent &&
      htmlContent.startsWith("```html") &&
      htmlContent.endsWith("```")
    ) {
      htmlContent = htmlContent.slice(7, -3).trim();
    }

    const sanitizedContent = DOMPurify.sanitize(htmlContent, {
      USE_PROFILES: { html: true },
      ALLOWED_TAGS: [
        "p",
        "div",
        "span",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "ul",
        "ol",
        "li",
        "a",
        "strong",
        "em",
        "b",
        "i",
        "code",
        "pre",
        "blockquote",
        "table",
        "thead",
        "tbody",
        "tr",
        "th",
        "td",
        "tfoot",
        "img",
        "br",
        "hr",
      ],
      ALLOWED_ATTR: [
        "href",
        "target",
        "class",
        "id",
        "src",
        "alt",
        "style",
        "rel",
        "colspan",
        "rowspan",
      ],
    });

    const parser = new DOMParser();
    const doc = parser.parseFromString(sanitizedContent, "text/html");

    // Style links
    doc.querySelectorAll("a").forEach((a) => {
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
      a.style.color = "blue";
    });

    // Style tables
    doc.querySelectorAll("table").forEach((table) => {
      const wrapper = doc.createElement("div");
      wrapper.style.overflowX = "auto";
      wrapper.style.margin = "1rem 0";
      wrapper.style.borderRadius = "4px";
      wrapper.style.border = "1px solid #e1e5e9";

      table.style.borderCollapse = "collapse";
      table.style.width = "100%";
      table.style.minWidth = "300px";
      table.style.backgroundColor = "#fff";
      table.style.fontSize = "14px";

      table.parentNode.insertBefore(wrapper, table);
      wrapper.appendChild(table);
    });

    doc.querySelectorAll("th, td").forEach((cell) => {
      cell.style.border = "1px solid #e1e5e9";
      cell.style.padding = "12px 16px";
      cell.style.textAlign = "left";
      cell.style.verticalAlign = "top";
      cell.style.lineHeight = "1.5";
    });

    doc.querySelectorAll("th").forEach((th) => {
      th.style.backgroundColor = "#f8f9fa";
      th.style.fontWeight = "600";
      th.style.color = "#374151";
      th.style.borderBottom = "2px solid #e1e5e9";
    });

    doc.querySelectorAll("tbody tr").forEach((row, index) => {
      if (index % 2 === 0) {
        row.style.backgroundColor = "#f9fafb";
      }
    });

    return doc.documentElement.innerHTML;
  };

  const getModelsFromConversation = (conversation) => {
    if (!conversation || !conversation.chats) return [];

    const models = [];
    conversation.chats.forEach((chat) => {
      if (chat.responses) {
        chat.responses.forEach((response) => {
          if (
            response.name &&
            response.name !== "Merged Response" &&
            !models.includes(response.name)
          ) {
            models.push(response.name);
          }
        });
      }
    });

    return models;
  };

  const getFullUrl = (relativeUrl) => {
    const BASE_URL = process.env.NEXT_PUBLIC_API_URL;
    if (relativeUrl.startsWith("http")) {
      return relativeUrl;
    }
    if (relativeUrl.startsWith("/")) {
      return `${BASE_URL}${relativeUrl}`;
    }
    return `${BASE_URL}/${relativeUrl}`;
  };

  const generateShareableLink = async (response, conversationTitle, chatId) => {
    try {
      // First generate the share token from backend
      const tokenResponse = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}chats/share/generate/${chatId}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (!tokenResponse.ok) {
        throw new Error("Failed to generate share token");
      }

      const tokenResult = await tokenResponse.json();

      if (tokenResult.success && tokenResult.shareUrl) {
        return tokenResult.shareUrl;
      } else {
        throw new Error("Invalid token response");
      }
    } catch (error) {
      console.error("Error generating share link:", error);
      throw error;
    }
  };

  const shareResponse = async (response, conversationTitle, chatId) => {
    try {
      // Generate the secure share link
      const shareUrl = await generateShareableLink(
        response,
        conversationTitle,
        chatId
      );

      // Copy to clipboard
      await navigator.clipboard.writeText(shareUrl);

      // Show success message
      if (window.showToast) {
        window.showToast("Link copied to clipboard!", "success");
      } else {
        toast.success("Link copied to clipboard!");
      }

      return true;
    } catch (error) {
      console.error("Share failed:", error);

      // Fallback: copy response text instead of generating insecure link
      try {
        await navigator.clipboard.writeText(response?.response || "");

        if (window.showToast) {
          window.showToast("Response text copied to clipboard!", "info");
        } else {
          alert("Response text copied to clipboard!");
        }

        return true;
      } catch (clipboardError) {
        console.error("Clipboard access failed:", clipboardError);

        if (window.showToast) {
          window.showToast("Sharing failed. Please try again.", "error");
        } else {
          alert("Sharing failed. Please try again.");
        }

        return false;
      }
    }
  };
  return {
    sanitizeHtml,
    getModelsFromConversation,
    getFullUrl,
    generateShareableLink,
    shareResponse,
  };
}
