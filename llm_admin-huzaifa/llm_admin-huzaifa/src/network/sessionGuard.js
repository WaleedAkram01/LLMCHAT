// When the backend says the admin's session is no longer valid (expired or
// revoked token), clear it and go back to the login page instead of showing
// empty tables. Covers both fetch() and axios calls to our API.
import axios from "axios";
import { BASE_URL } from "./routes";

const endSession = () => {
  if (!localStorage.getItem("authToken")) return;
  localStorage.removeItem("authToken");
  window.location.assign("/login");
};

const isOurApi = (url) => typeof url === "string" && url.startsWith(BASE_URL);
const isLogin = (url) => typeof url === "string" && url.includes("admin/login");

export function installSessionGuard() {
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const response = await originalFetch(input, init);
    const url = typeof input === "string" ? input : input?.url;
    if (response.status === 401 && isOurApi(url) && !isLogin(url)) endSession();
    return response;
  };

  axios.interceptors.response.use(
    (response) => response,
    (error) => {
      const url = error.config?.url;
      if (error.response?.status === 401 && isOurApi(url) && !isLogin(url)) endSession();
      return Promise.reject(error);
    }
  );
}
