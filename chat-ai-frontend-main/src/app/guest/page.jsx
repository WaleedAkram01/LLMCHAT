"use client";

// Guest mode: try a few free models without an account. The server limits
// guests to a few messages a day; the conversation lives only in this browser.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { Send, Trash2 } from "lucide-react";
import { useChatCommon } from "@/helper/useChatCommon";

const API = process.env.NEXT_PUBLIC_API_URL;
const TOKEN_KEY = "guestToken";
const HISTORY_KEY = "guestChat";
const HISTORY_FOR_MODELS = 10; // earlier exchanges sent back as context

const loadHistory = () => {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY)) || [];
  } catch {
    return [];
  }
};

export default function GuestChatPage() {
  const { sanitizeHtml } = useChatCommon();
  const [session, setSession] = useState(null); // { token, limit, remaining, maxModels, models }
  const [loadError, setLoadError] = useState("");
  const [selected, setSelected] = useState([]);
  const [exchanges, setExchanges] = useState([]); // [{ prompt, responses: [{name, response, error}] }]
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [showLimit, setShowLimit] = useState(false);
  const bottomRef = useRef(null);

  useEffect(() => {
    setExchanges(loadHistory());
    (async () => {
      try {
        const res = await fetch(`${API}guest/session`, {
          method: "POST",
          headers: { "X-Guest-Token": localStorage.getItem(TOKEN_KEY) || "" },
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.message || "Guest mode is unavailable");
        localStorage.setItem(TOKEN_KEY, body.data.token);
        setSession(body.data);
        setSelected(body.data.models.slice(0, 1).map((m) => m.name));
        if (body.data.remaining === 0) setShowLimit(true);
      } catch (err) {
        setLoadError(
          err instanceof TypeError ? "Can't reach the server. Please try again later." : err.message
        );
      }
    })();
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [exchanges, sending]);

  const saveExchanges = (next) => {
    setExchanges(next);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  };

  const toggleModel = (name) => {
    setSelected((prev) => {
      if (prev.includes(name)) return prev.filter((n) => n !== name);
      if (prev.length >= (session?.maxModels || 1)) {
        toast.error(`Guests can use up to ${session?.maxModels} models at once`);
        return prev;
      }
      return [...prev, name];
    });
  };

  // Earlier exchanges as model context: the prompt plus the first good answer
  const historyForModels = () =>
    exchanges.slice(-HISTORY_FOR_MODELS).flatMap((ex) => {
      const answer = ex.responses.find((r) => !r.error);
      return answer
        ? [
            { role: "user", content: ex.prompt.slice(0, 8000) },
            { role: "assistant", content: answer.response.slice(0, 8000) },
          ]
        : [];
    });

  const send = async (e) => {
    e.preventDefault();
    const content = input.trim();
    if (!content || sending) return;
    if (selected.length === 0) {
      toast.error("Pick at least one model");
      return;
    }
    if (session?.remaining === 0) {
      setShowLimit(true);
      return;
    }

    setSending(true);
    try {
      const res = await fetch(`${API}guest/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Guest-Token": localStorage.getItem(TOKEN_KEY) || "",
        },
        body: JSON.stringify({ content, models: selected, history: historyForModels() }),
      });
      const body = await res.json().catch(() => ({}));
      if (body.limitReached) {
        setSession((s) => ({ ...s, remaining: 0 }));
        setShowLimit(true);
        return;
      }
      if (!res.ok) {
        toast.error(body.message || "Something went wrong. Please try again.");
        return;
      }
      saveExchanges([...exchanges, { prompt: content, responses: body.data.responses }]);
      setSession((s) => ({ ...s, remaining: body.data.remaining }));
      setInput("");
      if (body.data.responses.every((r) => r.error)) {
        toast.error("None of the selected models could answer right now. Try another model.");
      }
    } catch {
      toast.error("Can't reach the server. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  };

  const clearChat = () => saveExchanges([]);

  return (
    <div className="flex min-h-dvh flex-col bg-gray-50">
      <header className="flex items-center justify-between gap-3 border-b border-gray-200 bg-white px-4 py-3">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Guest chat</h1>
          <p className="text-xs text-gray-500" aria-live="polite">
            {session
              ? `${session.remaining} of ${session.limit} free messages left today`
              : "Free models, no account needed"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/" className="rounded-md px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">
            Log in
          </Link>
          <Link
            href="/signup"
            className="rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            Sign up for more
          </Link>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-4">
        {loadError && (
          <div role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {loadError}
          </div>
        )}

        {session && (
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className="text-sm text-gray-600">Models:</span>
            {session.models.length === 0 && (
              <span className="text-sm text-gray-500">No free models are available right now.</span>
            )}
            {session.models.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => toggleModel(m.name)}
                aria-pressed={selected.includes(m.name)}
                className={`rounded-full border px-3 py-1 text-sm pointer-coarse:min-h-11 ${
                  selected.includes(m.name)
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-gray-300 bg-white text-gray-700 hover:border-blue-400"
                }`}
              >
                {m.name}
              </button>
            ))}
            {exchanges.length > 0 && (
              <button
                type="button"
                onClick={clearChat}
                className="ml-auto flex items-center gap-1 text-sm text-gray-500 hover:text-red-600"
                title="Clear this guest conversation"
              >
                <Trash2 size={14} /> Clear
              </button>
            )}
          </div>
        )}

        <div className="flex-1 space-y-6">
          {exchanges.length === 0 && !loadError && (
            <p className="mt-10 text-center text-gray-500">
              Ask anything. Your guest chat stays in this browser only.
            </p>
          )}
          {exchanges.map((ex, i) => (
            <div key={i}>
              <div className="mb-3 ml-auto max-w-[85%] rounded-lg bg-blue-600 px-3 py-2 text-white whitespace-pre-wrap">
                {ex.prompt}
              </div>
              <div className="space-y-3">
                {ex.responses.map((r) => (
                  <div key={r.name} className="rounded-lg border border-gray-200 bg-white p-3">
                    <p className="mb-1 text-xs font-semibold text-gray-500">{r.name}</p>
                    {r.error ? (
                      <p role="alert" className="text-sm text-red-700">{r.response}</p>
                    ) : (
                      <div
                        className="html-data text-gray-800"
                        dangerouslySetInnerHTML={{ __html: sanitizeHtml(r.response) }}
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
          {sending && <p className="text-sm text-gray-500">Thinking...</p>}
          <div ref={bottomRef} />
        </div>

        <form onSubmit={send} className="sticky bottom-0 mt-4 flex gap-2 bg-gray-50 py-2">
          <label htmlFor="guest-input" className="sr-only">
            Message
          </label>
          <textarea
            id="guest-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) send(e);
            }}
            rows={2}
            maxLength={4000}
            placeholder={session?.remaining === 0 ? "Daily guest limit reached" : "Type your message..."}
            disabled={!session || sending}
            className="flex-1 resize-none rounded-lg border border-gray-300 bg-white p-3 text-base focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-gray-100"
          />
          <button
            type="submit"
            disabled={!session || sending || !input.trim()}
            className="flex items-center justify-center rounded-lg bg-blue-600 px-4 text-white hover:bg-blue-700 disabled:opacity-50 pointer-coarse:min-w-11"
            aria-label="Send"
          >
            <Send size={18} />
          </button>
        </form>
      </main>

      {showLimit && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="guest-limit-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-sm rounded-lg bg-white p-6 text-center shadow-xl">
            <h2 id="guest-limit-title" className="text-lg font-semibold text-gray-900">
              You&apos;ve used today&apos;s free messages
            </h2>
            <p className="mt-2 text-sm text-gray-600">
              Sign up to keep chatting, compare more models and save your conversations.
            </p>
            <div className="mt-5 flex flex-col gap-2">
              <Link href="/signup" className="rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700">
                Sign up
              </Link>
              <Link href="/" className="rounded-md px-4 py-2 text-gray-700 hover:bg-gray-100">
                Log in
              </Link>
              <button
                type="button"
                onClick={() => setShowLimit(false)}
                className="text-sm text-gray-500 hover:underline"
              >
                Keep reading this chat
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
