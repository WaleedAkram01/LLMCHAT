"use client";

import { useEffect, useRef } from "react";

// Shown at the bottom of the chat between pressing Send and the answers
// arriving: the user's message and a "writing..." line per chosen model.
export default function PendingMessage({ pending }) {
  const ref = useRef(null);

  useEffect(() => {
    ref.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, []);

  return (
    <div ref={ref} className="rounded-lg p-4 mb-6" aria-live="polite">
      <div className="flex items-start gap-3 mb-4">
        <div className="w-8 h-8 rounded-full bg-gray-200 text-gray-600 text-sm font-semibold flex items-center justify-center shrink-0">
          U
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-gray-800">You</p>
          {pending.text && (
            <p className="text-gray-800 whitespace-pre-wrap break-words">{pending.text}</p>
          )}
          {pending.files?.length > 0 && (
            <p className="text-xs text-gray-500 mt-1">
              {pending.files.length} file{pending.files.length > 1 ? "s" : ""} attached
            </p>
          )}
        </div>
      </div>

      {pending.stopped ? (
        <p className="text-xs text-gray-400 italic ml-11">Stopped</p>
      ) : (
        <div className="space-y-3">
          {pending.models.map((model) => (
            <div key={model} className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-full bg-blue-600 text-white text-sm font-semibold flex items-center justify-center shrink-0">
                {model[0]?.toUpperCase()}
              </div>
              <span className="text-sm font-semibold text-gray-800">{model}</span>
              <span className="flex items-center gap-1 text-sm text-gray-500">
                is writing
                <span className="flex gap-0.5 ml-0.5" aria-hidden="true">
                  <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce [animation-delay:-0.3s]" />
                  <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce [animation-delay:-0.15s]" />
                  <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" />
                </span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
