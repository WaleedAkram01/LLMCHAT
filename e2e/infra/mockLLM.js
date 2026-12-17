// A tiny OpenAI-compatible server so E2E tests never call real (paid) providers.
// Replies are deterministic: "[<model>] <echo of the prompt>", so tests can
// assert exactly what reached the model (e.g. uploaded file contents).
import http from "node:http";

const textOf = (content) => {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part.type === "text" ? part.text : `[${part.type}]`))
      .join(" ");
  }
  return "";
};

export function startMockLLM(port) {
  const requests = [];

  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", async () => {
      if (req.method === "POST" && req.url.endsWith("/chat/completions")) {
        const payload = JSON.parse(body || "{}");
        requests.push({ ...payload, authorization: req.headers.authorization });
        const lastUser = [...(payload.messages || [])]
          .reverse()
          .find((m) => m.role === "user");
        const prompt = textOf(lastUser?.content).replace(/\s+/g, " ").trim();

        // Test hook: a model that always fails (400 so the SDK doesn't retry)
        if (payload.model === "mock-broken") {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: "mock provider failure" } }));
          return;
        }

        // Test hook: answer slowly, so a test can stop waiting halfway
        if (prompt.includes("SLOWREPLY")) await new Promise((r) => setTimeout(r, 1500));

        const answer = `[${payload.model}] ${prompt.slice(0, 400)}`;
        // Test hook: report a huge usage to exercise balance limits
        const big = prompt.includes("BIGUSAGE");

        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: `mock-${requests.length}`,
            object: "chat.completion",
            created: Math.floor(Date.now() / 1000),
            model: payload.model,
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: answer },
                finish_reason: "stop",
              },
            ],
            usage: {
              prompt_tokens: big ? 1_000_000 : Math.ceil(prompt.length / 4),
              completion_tokens: Math.ceil(answer.length / 4),
              total_tokens:
                (big ? 1_000_000 : Math.ceil(prompt.length / 4)) +
                Math.ceil(answer.length / 4),
            },
          })
        );
        return;
      }
      // Test-only introspection: what did the backend send to the "provider"?
      if (req.method === "GET" && req.url === "/__requests") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(requests));
        return;
      }
      if (req.method === "DELETE" && req.url === "/__requests") {
        requests.length = 0;
        res.writeHead(204).end();
        return;
      }
      res.writeHead(404).end();
    });
  });

  return new Promise((resolve) =>
    server.listen(port, "127.0.0.1", () => resolve({ server, requests }))
  );
}
