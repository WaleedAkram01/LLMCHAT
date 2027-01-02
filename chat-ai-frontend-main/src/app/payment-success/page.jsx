"use client";
import { apiErrorMessage } from "@/helper/apiError";
import { useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSelector } from "react-redux";
import { selectCurrentUser } from "@/redux/features/auth/authSlice";
import { useCompleteSubscriptionMutation } from "@/redux/features/subscription/subscriptionApi";
import toast from "react-hot-toast";
import { HiCheckCircle } from "react-icons/hi";

function PaymentSuccessPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const user = useSelector(selectCurrentUser);
  const [completeSubscription, { isLoading }] =
    useCompleteSubscriptionMutation();

  useEffect(() => {
    const sessionId = searchParams.get("session_id");

    if (sessionId && user?.id) {
      const handleSessionCompletion = async () => {
        try {
          const result = await completeSubscription({
            userId: user.id,
            sessionId: sessionId,
          }).unwrap();

          toast.success(
            result.data?.tokensAdded
              ? `${result.data.subscriptionName} is active with ${result.data.tokensAdded.toLocaleString("en-US")} credits.`
              : "Your plan is active."
          );

          // Redirect to chat after successful subscription
          setTimeout(() => {
            router.push("/chat");
          }, 2000);
        } catch (error) {
          console.error("Error completing subscription:", error);
          toast.error(
            apiErrorMessage(error, "Failed to complete subscription")
          );
          // Still redirect to subscriptions page after error
          setTimeout(() => {
            router.push("/subscriptions");
          }, 3000);
        }
      };

      handleSessionCompletion();
    } else {
      // No session ID or user ID, redirect to subscriptions
      router.push("/subscriptions");
    }
  }, [searchParams, user?.id, completeSubscription, router]);

  return (
    <div className="min-h-screen bg-blue-50 flex items-center justify-center">
      <div className="bg-white p-8 rounded-xl shadow-lg text-center max-w-md w-full">
        <div className="text-green-500 mb-4">
          <HiCheckCircle className="h-16 w-16 mx-auto text-green-500" />
        </div>
        <h1 className="text-2xl font-bold text-gray-800 mb-4">
          Payment Successful!
        </h1>
        <p className="text-gray-600 mb-6">
          {isLoading
            ? "Processing your subscription..."
            : "Your subscription has been processed successfully. You will be redirected shortly."}
        </p>
        {isLoading && (
          <div className="flex justify-center">
            <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-blue-500"></div>
          </div>
        )}
      </div>
    </div>
  );
}

// useSearchParams needs a Suspense boundary, or `next build` fails
export default function PaymentSuccessPage() {
  return (
    <Suspense fallback={null}>
      <PaymentSuccessPageContent />
    </Suspense>
  );
}
