// Turn an RTK Query / fetch error into a message a user can act on.
export function apiErrorMessage(err, fallback = "Something went wrong. Please try again.") {
  const status = err?.status ?? err?.originalStatus;
  const serverMessage = err?.data?.message;

  if (status === "FETCH_ERROR" || status === "TIMEOUT_ERROR") {
    return "Can't reach the server. Check your connection and try again.";
  }
  if (status === 402) {
    return "You don't have enough credits for this message. Buy more credits or select fewer models.";
  }
  if (status === 429) {
    return "Too many requests. Please wait a moment and try again.";
  }
  if (status === 401) {
    return "Your session has expired. Please log in again.";
  }
  if (typeof serverMessage === "string" && serverMessage.trim()) {
    return serverMessage;
  }
  return fallback;
}
