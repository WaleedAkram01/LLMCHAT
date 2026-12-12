
"use client";
import { Coins } from "lucide-react";
import { useSelector, useDispatch } from "react-redux";
import { selectCurrentUser } from "@/redux/features/auth/authSlice";
import { useGetAvailableTokensQuery } from "@/redux/features/chatRelatedApi/chatRelatedApi";
import { setTokenData } from "@/redux/features/../tokenSlice";
import { useEffect } from "react";

export default function TokensDisplay({ onExpirationChange }) {
  const user = useSelector(selectCurrentUser);
  const dispatch = useDispatch();
  const {
    data: tokenData,
    isLoading,
    isError,
    error,
  } = useGetAvailableTokensQuery(user?.id, {
    skip: !user?.id,
    pollingInterval: 300000,
  });

  useEffect(() => {
    if (tokenData) {
      dispatch(setTokenData(tokenData));
    }
  }, [tokenData, dispatch]);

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

  const isExpired = () => {
    if (!tokenData) return false;
    const { hasActiveSubscription = false, expiresAt } = tokenData;
    const remainingDays = calculateRemainingDays(expiresAt);
    return !hasActiveSubscription || remainingDays <= 0;
  };

  useEffect(() => {
    if (tokenData && onExpirationChange) {
      onExpirationChange(isExpired());
    }
  }, [tokenData, onExpirationChange]);

  if (isLoading) {
    return (
      <div className="py-2 px-4 bg-gray-100 rounded-lg flex items-center">
        <Coins size={16} className="text-gray-400 mr-2" />
        <span className="text-sm text-gray-600">Loading tokens...</span>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="py-2 px-4 bg-red-50 rounded-lg flex items-center">
        <Coins size={16} className="text-red-400 mr-2" />
        <span className="text-sm text-red-500">
          Error:{" "}
          {error?.data?.message || error?.message || "Failed to load tokens"}
        </span>
      </div>
    );
  }

  if (!tokenData) {
    return (
      <div className="py-2 px-4 bg-yellow-50 rounded-lg flex items-center">
        <Coins size={16} className="text-yellow-400 mr-2" />
        <span className="text-sm text-yellow-700">No token data available</span>
      </div>
    );
  }

  const {
    totalTokens = 0,
    expiresAt,
    hasActiveSubscription = false,
  } = tokenData;
  const remainingDays = calculateRemainingDays(expiresAt);

  return (
    <div className="py-2 px-4 bg-indigo-50 rounded-lg flex items-center shadow-sm">
      <Coins size={16} className="text-indigo-500 mr-2" />
      <div className="flex flex-col">
        <span className="text-xs font-medium text-indigo-700">
          {Math.ceil(totalTokens)} credits
        </span>
        <span
          className={`text-xs ${
            hasActiveSubscription && remainingDays > 0
              ? "text-indigo-700"
              : "text-red-700"
          }`}
        >
          {hasActiveSubscription && remainingDays > 0
            ? `Expires in ${remainingDays} day${remainingDays !== 1 ? "s" : ""}`
            : "Expired/no active"}
        </span>
      </div>
    </div>
  );
}
