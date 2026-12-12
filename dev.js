// One command for local development: `npm run dev` from this folder.
// 1. regenerates the Prisma client so it always matches schema.prisma
// 2. starts the backend (port from chat-ai-backend/.env, usually 8000)
// 3. starts the frontend on http://localhost:3000
// 4. starts the admin panel on http://localhost:3001
// Ctrl+C stops all three.
const { spawn, spawnSync } = require("node:child_process");
const path = require("node:path");
const net = require("node:net");

const backendDir = path.join(__dirname, "chat-ai-backend");
const frontendDir = path.join(__dirname, "chat-ai-frontend-main");
const adminDir = path.join(__dirname, "llm_admin-huzaifa", "llm_admin-huzaifa");

const portInUse = (port) =>
  new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
  });

function run(label, color, cmd, cwd, extraEnv = {}) {
  const child = spawn(cmd, { cwd, shell: true, env: { ...process.env, FORCE_COLOR: "1", ...extraEnv } });
  const prefix = `\x1b[${color}m[${label}]\x1b[0m `;
  const pipe = (stream, out) => {
    let buffer = "";
    stream.on("data", (chunk) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      for (const line of lines) out.write(prefix + line + "\n");
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on("exit", (code) => console.log(`${prefix}stopped (exit code ${code})`));
  return child;
}

(async () => {
  const apps = [
    { port: 8000, name: "backend", label: "backend", color: "36", cmd: "node server.js", cwd: backendDir },
    { port: 3000, name: "frontend", label: "frontend", color: "35", cmd: "npx next dev -p 3000", cwd: frontendDir },
    {
      port: 3001, name: "admin panel", label: "admin", color: "33", cmd: "npx react-scripts start", cwd: adminDir,
      env: { PORT: "3001", BROWSER: "none", REACT_APP_API_URL: "http://localhost:8000/api/v1/" },
    },
  ];

  // Start only what is not running yet; anything already running is reused
  const toStart = [];
  for (const app of apps) {
    if (await portInUse(app.port)) console.log(`Already running, reusing it: ${app.name} (port ${app.port})`);
    else toStart.push(app);
  }
  if (toStart.length === 0) {
    console.log("\nEverything is already running.\nApp: http://localhost:3000   Admin: http://localhost:3001");
    process.exit(0);
  }

  // The Prisma client can only be regenerated when no backend holds it
  if (toStart.some((app) => app.name === "backend")) {
    console.log("Generating Prisma client...");
    const gen = spawnSync("npx prisma generate", { cwd: backendDir, shell: true, stdio: "inherit" });
    if (gen.status !== 0) {
      console.error("prisma generate failed (see above). Is another backend still running?");
      process.exit(1);
    }
  }

  const children = toStart.map((app) => run(app.label, app.color, app.cmd, app.cwd, app.env));
  console.log(`\nStarting: ${toStart.map((app) => app.name).join(", ")}`);
  console.log("App: http://localhost:3000   Admin: http://localhost:3001   API: http://localhost:8000/api/v1/\n");

  const stop = () => {
    for (const child of children) {
      if (child.exitCode !== null) continue;
      if (process.platform === "win32") spawnSync(`taskkill /pid ${child.pid} /T /F`, { shell: true, stdio: "ignore" });
      else child.kill("SIGTERM");
    }
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
})();
