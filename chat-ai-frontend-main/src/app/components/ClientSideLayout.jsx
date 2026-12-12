"use client";

import { useEffect, useState } from "react";
import { useSelector, useDispatch } from "react-redux";
import { usePathname, useRouter } from "next/navigation";
import {
  selectIsAuthenticated,
  selectCurrentUser,
  selectIsLoggingOut,
  resetLogoutState,
} from "@/redux/features/auth/authSlice";
import Header from "./Header";
import { Toaster } from "react-hot-toast";
import toast from "react-hot-toast";

export default function ClientSideLayout({ children }) {
  const isAuthenticated = useSelector(selectIsAuthenticated);
  const isLoggingOut = useSelector(selectIsLoggingOut);
  const user = useSelector(selectCurrentUser);
  const router = useRouter();
  const pathname = usePathname();
  const dispatch = useDispatch();
  const [isInitialized, setIsInitialized] = useState(false);

  // Routes that don't show the header
  const hideHeaderRoutes = ["/", "/forgot-password", "/signup", "/guest"];
  const shouldShowHeader = !hideHeaderRoutes.includes(pathname);

  // Routes that require login. Anything else is public; unknown URLs fall
  // through to app/not-found.js instead of bouncing to the login page.
  const protectedRoutes = [
    "/chat",
    "/subscriptions",
    "/referral-stats",
    "/profile",
    "/payment-success",
    "/payment-cancel",
  ];
  const isProtectedRoute = protectedRoutes.some(
    (route) => pathname === route || pathname.startsWith(route + "/")
  );

  // Add debug logging
  useEffect(() => {
    // Check localStorage directly
    const persistedRoot = localStorage.getItem("persist:root");

    if (persistedRoot) {
      try {
        // Parse the auth portion
        const parsedRoot = JSON.parse(persistedRoot);
        const authData = parsedRoot.auth ? JSON.parse(parsedRoot.auth) : null;
      } catch (e) {
        console.error("Error parsing persisted data:", e);
      }
    }

    setIsInitialized(true);
  }, [isAuthenticated, user, pathname, isProtectedRoute, isLoggingOut]);

  // Handle routing based on auth state (only after initialization)
  useEffect(() => {
    if (!isInitialized) return;

    if (isProtectedRoute && !isAuthenticated) {
      console.log("Redirecting to login: Protected route without auth");
      if (!isLoggingOut) {
        toast.error("Please login to access this page");
      }

      router.push("/");
      return;
    }

    if (
      isAuthenticated &&
      (pathname === "/" || pathname === "/signup" || pathname === "/guest")
    ) {
      console.log("Redirecting to chat: Already authenticated");
      router.push("/chat");
      return;
    }
  }, [
    isAuthenticated,
    pathname,
    router,
    isProtectedRoute,
    isInitialized,
    isLoggingOut,
  ]);
  useEffect(() => {
    if (pathname === "/" && isLoggingOut) {
      dispatch(resetLogoutState()); // Add this effect
    }
  }, [pathname, isLoggingOut, dispatch]);

  return (
    <>
      {shouldShowHeader && <Header />}
      <Toaster />
      {children}
    </>
  );
}
