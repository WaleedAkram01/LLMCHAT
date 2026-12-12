"use client";

import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useSelector } from "react-redux";
import { FiMenu, FiClock } from "react-icons/fi";
import { selectIsAuthenticated } from "@/redux/features/auth/authSlice";

import LogoutButton from "./LogoutButton";

export default function Header() {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);

  // Get token data from Redux
  const tokenData = useSelector((state) => state.tokens);
  const isAuthenticated = useSelector(selectIsAuthenticated);

  const handleNavigate = (path) => {
    router.push(path);
    setIsOpen(false);
  };

  const toggleDropdown = () => {
    setIsOpen(!isOpen);
  };

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  // Calculate remaining days
  const calculateRemainingDays = (expiresAt) => {
    if (!expiresAt) return 0;
    try {
      const expirationDate = new Date(expiresAt);
      const currentDate = new Date();
      const timeDifference = expirationDate - currentDate;
      return Math.max(0, Math.ceil(timeDifference / (1000 * 60 * 60 * 24)));
    } catch (e) {
      console.error("Date calculation error:", e);
      return 0;
    }
  };

  // Get expiry info - only show if less than 10 days
  const getExpiryInfo = () => {
    if (!tokenData || !tokenData.expiresAt) return null;

    const { hasActiveSubscription = false, expiresAt } = tokenData;
    const remainingDays = calculateRemainingDays(expiresAt);

    // Only show if less than 10 days or expired
    if (!hasActiveSubscription || remainingDays <= 0) {
      return { text: "Expired", isExpired: true, showSubscribe: true };
    }

    // Only show if less than 10 days
    if (remainingDays < 10) {
      if (remainingDays <= 3) {
        return {
          text: `${remainingDays}d left`,
          isExpired: false,
          isUrgent: true,
          showSubscribe: true,
        };
      }

      return {
        text: `${remainingDays}d left`,
        isExpired: false,
        isUrgent: false,
        showSubscribe: true,
      };
    }

    return null; // Don't show if 10+ days remaining
  };

  const expiryInfo = getExpiryInfo();

  return (
    <header className="bg-white shadow-md px-6 h-16 shrink-0 flex justify-between items-center relative">
      <div className="flex items-center">
        <h1
          className="text-2xl font-bold text-blue-600 tracking-wide cursor-pointer"
          onClick={() => handleNavigate("/chat")}
        >
          LLM<span className="text-gray-500 font-light">chat</span>
        </h1>
      </div>

      <div className="flex items-center gap-4">
        {/* Token Expiry Display */}
        {expiryInfo && (
          <div className="flex items-center gap-2">
            <div
              className={`flex items-center gap-2 px-3 py-1 rounded-full text-sm font-medium ${
                expiryInfo.isExpired
                  ? "bg-red-100 text-red-700"
                  : expiryInfo.isUrgent
                  ? "bg-orange-100 text-orange-700"
                  : "bg-green-100 text-green-700"
              }`}
            >
              <FiClock size={14} />
              <span>{expiryInfo.text}</span>
            </div>

            {/* Subscribe Button */}
            {expiryInfo.showSubscribe && (
              <button
                onClick={() => handleNavigate("/subscriptions")}
                className="px-3 py-1 bg-blue-600 cursor-pointer text-white text-sm font-medium rounded-full hover:bg-blue-700 transition-colors"
              >
                Purchase now
              </button>
            )}
          </div>
        )}
        {isAuthenticated && (
          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={toggleDropdown}
              aria-label="Open menu"
              aria-haspopup="menu"
              aria-expanded={isOpen}
              className="w-11 h-11 flex items-center justify-center rounded-full cursor-pointer hover:bg-gray-100 text-gray-700"
            >
              <FiMenu size={24} />
            </button>

            {isOpen && (
              <div className="absolute right-0 mt-2 w-48 bg-white shadow-lg rounded-md py-2 z-50">
                <button
                  onClick={() => handleNavigate("/profile")}
                  className="w-full text-left px-4 py-2 cursor-pointer hover:bg-gray-100 text-sm text-gray-800"
                >
                  Profile &amp; password
                </button>
                <div className="border-t border-gray-200 my-1 mx-1" />
                <button
                  onClick={() => handleNavigate("/referral-stats")}
                  className="w-full text-left px-4 py-2 cursor-pointer hover:bg-gray-100 text-sm text-gray-800"
                >
                  Referral Dashboard
                </button>
                <div className="border-t border-gray-200 my-1 mx-1" />
                <button
                  onClick={() => handleNavigate("/chat")}
                  className="w-full text-left px-4 py-2 cursor-pointer hover:bg-gray-100 text-sm text-gray-800"
                >
                  Chat
                </button>
                <div className="border-t border-gray-200 my-1 mx-1" />
                <button
                  onClick={() => handleNavigate("/subscriptions")}
                  className="w-full text-left px-4 py-2 cursor-pointer hover:bg-gray-100 text-sm text-gray-800"
                >
                  Subscriptions
                </button>
                <div className="border-t border-gray-200 my-1 mx-1" />
                <div className="px-4 py-2 ">
                  <LogoutButton onLogout={() => setIsOpen(false)} />
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
