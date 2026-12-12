
"use client";

import React, { useState } from "react";
import { useSelector } from "react-redux";
import { selectCurrentUser } from "@/redux/features/auth/authSlice";
import { useGetUserReferralInfoQuery } from "@/redux/features/referral/referralApi";

const ReferralDashboard = () => {
  const user = useSelector(selectCurrentUser);
  const [copied, setCopied] = useState(false);

  const {
    data: referralInfo,
    isLoading,
    error,
  } = useGetUserReferralInfoQuery(user?.id, {
    skip: !user?.id,
  });

  const copyToClipboard = () => {
    if (referralInfo?.referralLink) {
      navigator.clipboard.writeText(referralInfo.referralLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  if (!user) return <div>Please login to view your referrals</div>;
  if (isLoading) return <div>Loading referral information...</div>;
  if (error)
    return <div>Error loading referral information: {error.message}</div>;

  const rewards = referralInfo.rewards;

  return (
    <div className="referral-dashboard p-4 bg-white rounded-lg shadow-lg">
      <h2 className="text-xl font-bold mb-4">Your Referral Dashboard</h2>

      <div className="stats flex flex-col gap-2 mb-4">
        <div className="stat-item">
          <span className="font-semibold">Friends who joined:</span>{" "}
          {referralInfo.referralCount}
        </div>
        <div className="stat-item">
          <span className="font-semibold">Credits earned from referrals:</span>{" "}
          {Math.ceil(referralInfo.tokensEarned || 0).toLocaleString()}
        </div>
        <div className="stat-item">
          <span className="font-semibold">Your credits now:</span>{" "}
          {Math.ceil(referralInfo.totalTokens || 0).toLocaleString()}
        </div>
      </div>

      <div className="referral-link-container mb-4">
        <p className="mb-2">Share your referral link with friends:</p>
        <div className="flex items-center gap-2">
          <input
            type="text"
            readOnly
            value={referralInfo.referralLink || ""}
            aria-label="Your referral link"
            className="flex-1 min-w-0 p-2 border border-gray-300 rounded"
          />
          <button
            onClick={copyToClipboard}
            className="shrink-0 bg-blue-600 cursor-pointer text-white px-4 py-2 rounded hover:bg-blue-700 pointer-coarse:min-h-11"
          >
            {copied ? "Copied!" : "Copy"}
          </button>
        </div>
      </div>

      {referralInfo.referrals && referralInfo.referrals.length > 0 && (
        <div className="referrals-list mb-4">
          <h3 className="font-semibold mb-2">Your Referrals:</h3>
          <ul className="space-y-2">
            {referralInfo.referrals.map((referral) => (
              <li key={referral.id} className="p-2 bg-gray-50 rounded">
                <div className="font-medium">{referral.name}</div>
                <div className="text-sm text-gray-500">
                  Joined: {new Date(referral.createdAt).toLocaleDateString()}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {rewards && (
        <div className="referral-info text-sm text-gray-600">
          <p>For each friend who signs up using your link:</p>
          <ul className="list-disc pl-5 mt-2">
            <li>You get {rewards.referrer.toLocaleString()} credits</li>
            <li>Your friend gets {rewards.newUser.toLocaleString()} credits</li>
            <li>
              You earn credits for your first {rewards.maxRewarded} friends
              {referralInfo.referralCount >= rewards.maxRewarded &&
                " (you have reached this limit)"}
            </li>
          </ul>
        </div>
      )}
    </div>
  );
};

export default ReferralDashboard;
