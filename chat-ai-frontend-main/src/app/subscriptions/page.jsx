
"use client";
import { apiErrorMessage } from "@/helper/apiError";
import { useState, useEffect, Suspense } from "react";
import { HiCheckCircle } from "react-icons/hi";
import { IoTimeOutline } from "react-icons/io5";
import { useSelector } from "react-redux";
import {
  selectCurrentUser,
  selectCurrentToken,
} from "@/redux/features/auth/authSlice";
import { useRouter, useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import {
  useGetSubscriptionsQuery,
  useGetActiveSubscriptionQuery,
  useCreateSubscriptionSessionMutation,
  useCompleteSubscriptionMutation,
} from "@/redux/features/subscription/subscriptionApi";

function SubscriptionsPageContent() {
  const [purchasingId, setPurchasingId] = useState(null);
  const [selectedRenewal, setSelectedRenewal] = useState("MONTHLY");
  const user = useSelector(selectCurrentUser);
  const token = useSelector(selectCurrentToken);
  const searchParams = useSearchParams();

  const order = ["basic", "premium"];
  const router = useRouter();

  const {
    data: subscriptions = [],
    isLoading: isLoadingSubscriptions,
    error: subscriptionsError,
  } = useGetSubscriptionsQuery();

  const {
    data: activeSubscriptionData,
    isLoading: isLoadingActive,
    error: activeSubscriptionError,
  } = useGetActiveSubscriptionQuery(user?.id, {
    skip: !user?.id,
  });

  const [createSubscriptionSession, { isLoading: isCreatingSession }] =
    useCreateSubscriptionSessionMutation();

  const [completeSubscription, { isLoading: isCompletingSubscription }] =
    useCompleteSubscriptionMutation();

  const purchasableSubscriptions = subscriptions.filter(
    (sub) => !sub.isTrialPlan && sub.isVisible
  );
  console.log("1  ", purchasableSubscriptions);

  const sortedSubscriptions = [...purchasableSubscriptions].sort((a, b) => {
    return (
      order.indexOf(a.name.toLowerCase()) - order.indexOf(b.name.toLowerCase())
    );
  });

  const hasActiveSubscription =
    activeSubscriptionData?.hasActiveSubscription || false;
  const activeSubscription = activeSubscriptionData?.subscription || null;
  const userTokens = activeSubscriptionData?.userTokens || 0;
  const isTrialActive = activeSubscription?.isTrialPlan || false;
  useEffect(() => {
    const sessionId = searchParams.get("session_id");
    const success = searchParams.get("success");

    if (sessionId && user?.id && success === "true") {
      const handleSessionCompletion = async () => {
        try {
          const result = await completeSubscription({
            userId: user.id,
            sessionId: sessionId,
          }).unwrap();

          toast.success(
            `Subscription successful! Added ${
              result.data?.tokensAdded || ""
            } tokens.`
          );

          // Clean up URL params
          const url = new URL(window.location.href);
          url.searchParams.delete("session_id");
          url.searchParams.delete("success");
          window.history.replaceState({}, "", url);

          // Redirect to chat after successful subscription
          setTimeout(() => {
            router.push("/chat");
          }, 1000);
        } catch (error) {
          console.error("Error completing subscription:", error);
          toast.error(
            apiErrorMessage(error, "Failed to complete subscription")
          );
        }
      };

      handleSessionCompletion();
    }
  }, [searchParams, user?.id, completeSubscription, router]);

  const formatDate = (dateString) => {
    if (!dateString) return "";
    const date = new Date(dateString);
    return date.toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  };

  const getRemainingDays = (dateString) => {
    if (!dateString) return 0;
    const expiryDate = new Date(dateString);
    const today = new Date();
    const diffTime = expiryDate - today;
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    return diffDays > 0 ? diffDays : 0;
  };

  const handleSubscribe = async (subscription) => {
    if (!user) {
      toast.error("Please log in to subscribe");
      return;
    }

    try {
      setPurchasingId(subscription.id);

      const result = await createSubscriptionSession({
        userId: user.id,
        subscriptionId: subscription.id,
        renewalType: selectedRenewal,
      }).unwrap();

      console.log("Full API response:", result); // Debug log

      // Check both possible response structures
      const sessionUrl = result?.sessionUrl || result?.data?.sessionUrl;

      if (!sessionUrl) {
        console.error("No session URL found in:", result);
        throw new Error("Checkout session could not be created");
      }

      // Redirect to Stripe Checkout
      window.location.href = sessionUrl;
    } catch (error) {
      console.error("Error creating subscription session:", error);
      toast.error(
        apiErrorMessage(error, "Failed to initialize subscription")
      );
      setPurchasingId(null);
    }
  };

  const isLoading =
    isLoadingSubscriptions || isLoadingActive || isCompletingSubscription;

  if (isLoading) {
    return (
      <div className="min-h-screen bg-blue-50 flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  if (subscriptionsError || activeSubscriptionError) {
    const error = subscriptionsError || activeSubscriptionError;
    return (
      <div className="min-h-screen bg-blue-50 flex items-center justify-center">
        <div className="bg-white p-6 rounded-lg shadow-md text-center">
          <h2 className="text-xl font-bold text-red-500 mb-2">Error</h2>
          <p className="text-gray-700">
            {error.message || "Failed to load subscription data"}
          </p>
          <button
            onClick={() => window.location.reload()}
            className="mt-4 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-blue-50 py-12 px-4">
      <div className="max-w-6xl mx-auto">
        {/* Current Subscription Status */}
        {hasActiveSubscription && (
          <div className="mb-12 bg-white rounded-xl shadow-lg p-6">
            <h2 className="text-2xl font-bold text-gray-800 mb-4">
              Current Subscription
            </h2>
            <div className="bg-blue-50 p-6 rounded-lg">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h3 className="text-xl font-bold text-blue-700">
                    {activeSubscription.name}
                    {isTrialActive && (
                      <span className="ml-2 text-sm bg-green-100 text-green-700 px-2 py-1 rounded">
                        Trial
                      </span>
                    )}
                  </h3>
                  <p className="text-gray-600 mt-1">
                    {activeSubscription.renewalType === "NONE"
                      ? "One-time"
                      : `${activeSubscription.renewalType.toLowerCase()} renewal`}
                  </p>
                </div>

                <div className="flex flex-col md:flex-row md:items-center gap-4">
                  <div className="bg-white p-4 rounded-lg shadow">
                    <div className="flex items-center text-blue-700">
                      <HiCheckCircle className="h-5 w-5 mr-2" />
                      <span className="font-semibold">
                        {Math.ceil(userTokens)} credits
                      </span>
                    </div>
                  </div>

                  {activeSubscription.expiresAt && (
                    <div className="bg-white p-4 rounded-lg shadow">
                      <div className="flex items-center text-amber-700">
                        <IoTimeOutline className="h-5 w-5 mr-2" />
                        <span className="font-semibold">
                          {getRemainingDays(activeSubscription.expiresAt)} days
                          remaining
                        </span>
                      </div>
                      <div className="text-xs text-gray-500 mt-1">
                        Expires: {formatDate(activeSubscription.expiresAt)}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        <h1 className="text-3xl font-bold text-center mb-8 text-gray-800">
          {hasActiveSubscription ? "Upgrade Your Plan" : "Choose Your Plan"}
        </h1>

        {purchasableSubscriptions.length === 0 ? (
          <div className="text-center py-12 bg-white rounded-lg shadow">
            <p className="text-gray-500">
              No subscription plans available at the moment.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {sortedSubscriptions.map((subscription) => {
              // Check if this specific subscription is being purchased
              const isProcessing = purchasingId === subscription.id;

              // Check if subscription pricing is available for selected renewal type
              const isPricingAvailable =
                (selectedRenewal === "MONTHLY" && subscription.priceMonthly) ||
                (selectedRenewal === "YEARLY" && subscription.priceYearly);

              return (
                <div
                  key={subscription.id}
                  className="bg-white rounded-xl shadow-lg overflow-hidden transition-transform hover:scale-105"
                >
                  <div className="p-6">
                    <h3 className="text-xl font-bold text-gray-800 mb-2">
                      {subscription.name}
                    </h3>
                    {subscription.description && (
                      <p className="text-gray-600 mb-4">
                        {subscription.description}
                      </p>
                    )}

                    {/* Pricing toggle */}
                    <div className="mb-4">
                      <div className="flex items-center justify-center bg-gray-100 rounded-lg p-1">
                        <button
                          className={`px-4 py-2 cursor-pointer text-sm rounded-md pointer-coarse:min-h-11 ${
                            selectedRenewal === "MONTHLY"
                              ? "bg-blue-600 text-white"
                              : "text-gray-700"
                          }`}
                          onClick={() => setSelectedRenewal("MONTHLY")}
                          disabled={!subscription.priceMonthly}
                        >
                          Monthly
                        </button>
                        <button
                          className={`px-4 py-2 cursor-pointer text-sm rounded-md pointer-coarse:min-h-11 ${
                            selectedRenewal === "YEARLY"
                              ? "bg-blue-600 text-white"
                              : "text-gray-700"
                          }`}
                          onClick={() => setSelectedRenewal("YEARLY")}
                          disabled={!subscription.priceYearly}
                        >
                          Yearly
                        </button>
                      </div>
                    </div>

                    <div className="flex items-baseline mb-4">
                      <span className="text-3xl font-bold text-blue-600">
                        $
                        {selectedRenewal === "MONTHLY"
                          ? subscription.priceMonthly
                          : subscription.priceYearly}
                      </span>
                      <span className="text-gray-500 ml-1">
                        {selectedRenewal === "MONTHLY" ? "/month" : "/year"}
                      </span>
                    </div>

                    <div className="mb-6 pb-6 border-b border-gray-200">
                      <div className="flex items-center mb-2">
                        <div className="flex-shrink-0 bg-blue-100 rounded-full p-1">
                          <HiCheckCircle className="h-5 w-5 text-blue-500" />
                        </div>
                        <span className="ml-2 text-gray-700">
                          <span className="font-bold">
                            {subscription.tokens.toLocaleString()}
                          </span>{" "}
                          credits
                        </span>
                      </div>

                      {/* Show AI models if available */}
                      {subscription.aiModels &&
                        subscription.aiModels.length > 0 && (
                          <div className="flex items-center">
                            <div className="flex-shrink-0 bg-blue-100 rounded-full p-1">
                              <HiCheckCircle className="h-5 w-5 text-blue-500" />
                            </div>
                            <span className="ml-2 text-gray-700">
                              {subscription.aiModels.length > 1
                                ? `${subscription.aiModels.length} AI models`
                                : subscription.aiModels[0].name}
                            </span>
                          </div>
                        )}

                      {/* Show renewal info */}
                      <div className="flex items-center mt-2">
                        <div className="flex-shrink-0 bg-blue-100 rounded-full p-1">
                          <HiCheckCircle className="h-5 w-5 text-blue-500" />
                        </div>
                        <span className="ml-2 text-gray-700">
                          {selectedRenewal === "MONTHLY"
                            ? "Monthly billing"
                            : "Annual billing"}
                        </span>
                      </div>
                    </div>

                    <button
                      onClick={() => handleSubscribe(subscription)}
                      disabled={isProcessing || !isPricingAvailable}
                      className={`w-full cursor-pointer ${
                        isProcessing
                          ? "bg-gray-400"
                          : !isPricingAvailable
                          ? "bg-gray-300 cursor-not-allowed"
                          : "bg-blue-600 hover:bg-blue-700"
                      } text-white py-3 px-4 rounded-lg font-semibold transition-colors`}
                    >
                      {isProcessing
                        ? "Processing..."
                        : hasActiveSubscription
                        ? "Upgrade"
                        : "Subscribe Now"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// useSearchParams needs a Suspense boundary, or `next build` fails
export default function SubscriptionsPage() {
  return (
    <Suspense fallback={null}>
      <SubscriptionsPageContent />
    </Suspense>
  );
}
