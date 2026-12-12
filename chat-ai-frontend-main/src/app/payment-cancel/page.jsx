"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { MdWarning } from "react-icons/md";

export default function PaymentCancelPage() {
  const router = useRouter();

  useEffect(() => {
    toast.error("Payment was cancelled or failed");

    // Redirect back to subscriptions page after a short delay
    const timer = setTimeout(() => {
      router.push("/subscriptions");
    }, 3000);

    return () => clearTimeout(timer);
  }, [router]);

  return (
    <div className="min-h-screen bg-blue-50 flex items-center justify-center">
      <div className="bg-white p-8 rounded-xl shadow-lg text-center max-w-md w-full">
        <div className="text-amber-500 mb-4">
          <MdWarning className="h-16 w-16 mx-auto" />
        </div>
        <h1 className="text-2xl font-bold text-gray-800 mb-4">
          Payment Cancelled
        </h1>
        <p className="text-gray-600 mb-6">
          Your payment was not completed. You will be redirected back to the
          subscription page shortly.
        </p>
      </div>
    </div>
  );
}
