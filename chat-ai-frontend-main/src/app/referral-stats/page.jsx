"use client";

import React from "react";
import { useSelector } from "react-redux";
import { selectCurrentUser } from "@/redux/features/auth/authSlice";
import ReferralDashboard from "../components/ReferralDashboard";
import { useGetUserReferralInfoQuery } from "@/redux/features/referral/referralApi";

export default function ReferralPage() {
  const user = useSelector(selectCurrentUser);
  // Same request as the dashboard below, so it is only sent once
  const { data: info } = useGetUserReferralInfoQuery(user?.id, { skip: !user?.id });
  const rewards = info?.rewards;

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center p-8">
          <h1 className="text-2xl font-bold mb-4">Login Required</h1>
          <p>Please login to access your referral dashboard.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-blue-50">
      <div className="container mx-auto py-8 px-4">
        <h1 className="text-3xl font-bold mb-8 text-center">
          Referral Program
        </h1>

        <div className="max-w-2xl mx-auto">
          <div className="bg-white rounded-xl shadow-lg p-6 mb-8">
            <h2 className="text-xl font-bold mb-4">How it Works</h2>
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="bg-blue-100 text-blue-600 rounded-full w-8 h-8 flex items-center justify-center font-bold flex-shrink-0">
                  1
                </div>
                <div>
                  <h3 className="font-medium">Share Your Referral Link</h3>
                  <p className="text-gray-600">
                    Copy your unique referral link and share it with friends who
                    might be interested in our AI platform.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="bg-blue-100 text-blue-600 rounded-full w-8 h-8 flex items-center justify-center font-bold flex-shrink-0">
                  2
                </div>
                <div>
                  <h3 className="font-medium">Friends Sign Up</h3>
                  <p className="text-gray-600">
                    When your friends click your link and create an account,
                    they'll automatically be connected to you as a referral.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="bg-blue-100 text-blue-600 rounded-full w-8 h-8 flex items-center justify-center font-bold flex-shrink-0">
                  3
                </div>
                <div>
                  <h3 className="font-medium">Both Get Rewards</h3>
                  <p className="text-gray-600">
                    {rewards
                      ? `You get ${rewards.referrer.toLocaleString()} credits for each friend who joins (up to ${rewards.maxRewarded} friends), and your friend gets ${rewards.newUser.toLocaleString()} credits to start with.`
                      : "You and your friend both get bonus credits."}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <ReferralDashboard />
        </div>
      </div>
    </div>
  );
}
