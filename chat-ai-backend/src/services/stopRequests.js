// Lets the Stop button end a chat request that is still running.
// The browser gives every message its own requestId and sends it again to
// POST /ai/chat/stop. Kept in memory: a request lives in one process only.
const entries = new Map(); // "userId:requestId" -> { stopped, promise, stop }
const FORGET_AFTER_MS = 10 * 60 * 1000;

const entryFor = (userId, requestId) => {
  const key = `${userId}:${requestId}`;
  let entry = entries.get(key);
  if (!entry) {
    entry = { stopped: false };
    entry.promise = new Promise((resolve) => {
      entry.stop = () => {
        entry.stopped = true;
        resolve();
      };
    });
    entries.set(key, entry);
    setTimeout(() => entries.delete(key), FORGET_AFTER_MS).unref();
  }
  return entry;
};

// For the running request. Stop may already have arrived before it.
export const watchForStop = (userId, requestId) =>
  requestId
    ? entryFor(userId, requestId)
    : { stopped: false, promise: new Promise(() => {}) };

export const stopRequest = (userId, requestId) => entryFor(userId, requestId).stop();
