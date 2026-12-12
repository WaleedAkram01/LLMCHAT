"use client";
import { useState, useEffect } from "react";
import { X } from "lucide-react";
import DOMPurify from "dompurify";
import showdown from "showdown";

export default function ModelReasoning({
  modelName,
  reasoningContent,
  onClose,
  copyToClipBoard,
}) {
  const [isVisible, setIsVisible] = useState(false);
  const [markdownConverter] = useState(
    new showdown.Converter({
      tables: true,
      simplifiedAutoLink: true,
      strikethrough: true,
      tasklists: true,
    })
  );

  useEffect(() => {
    // Add a slight delay for the animation to work
    setTimeout(() => {
      setIsVisible(true);
    }, 50);
  }, []);

  const handleClose = () => {
    setIsVisible(false);
    setTimeout(() => {
      onClose();
    }, 300); // Match transition duration
  };

  const sanitizeHtml = (content) => {
    // Don't try to convert empty content
    if (!content) return "";

    // If it looks like markdown, convert it to HTML
    let htmlContent = content;
    if (
      !content.includes("<") ||
      content.trim().startsWith("#") ||
      content.includes("```") ||
      content.includes("*") ||
      content.includes("- ") ||
      content.includes("1. ")
    ) {
      htmlContent = markdownConverter.makeHtml(content);
    }

    return DOMPurify.sanitize(htmlContent, {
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
        "img",
        "br",
        "hr",
      ],
      ALLOWED_ATTR: ["href", "target", "class", "id", "src", "alt", "style"],
    });
  };

  return (
    <div className="fixed inset-0 bg-blue-50/70 z-50 flex justify-center items-center">
      <div
        className={`bg-white rounded-lg shadow-xl w-11/12 max-w-4xl max-h-[90vh] transition-all duration-300 ${
          isVisible ? "opacity-100 scale-100" : "opacity-0 scale-95"
        }`}
      >
        <div className="border-b p-4 flex justify-between items-center">
          <h2 className="text-xl font-semibold text-gray-800">
            {modelName} Reasoning
          </h2>
          <button
            onClick={handleClose}
            className="text-gray-500 hover:text-gray-700 transition-colors"
          >
            <X size={24} />
          </button>
        </div>

        <div
          className="p-6 overflow-y-auto"
          style={{ maxHeight: "calc(90vh - 70px)" }}
        >
          {reasoningContent ? (
            <>
              <div
                className="prose max-w-none"
                dangerouslySetInnerHTML={{
                  __html: sanitizeHtml(reasoningContent),
                }}
              />
            </>
          ) : (
            <div className="text-gray-500 italic">
              No reasoning data available for this model response.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
