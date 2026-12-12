"use client";

import { useState } from "react";
import { AiOutlineLoading3Quarters } from "react-icons/ai";
import {
  useVerifyEmailMutation,
  useResendVerificationMutation,
} from "@/redux/features/auth/authApi";

export default function OTPVerification({
  email,
  userId,
  onVerificationSuccess,
  onBack,
  initialError = "",
}) {
  const [verificationCode, setVerificationCode] = useState("");
  const [error, setError] = useState("");
  // Information, not a problem (shown in blue): "we sent a code"
  const [notice, setNotice] = useState(initialError);

  // RTK Query hooks
  const [verifyEmail, { isLoading: isVerifying }] = useVerifyEmailMutation();
  const [resendVerification, { isLoading: isResending }] =
    useResendVerificationMutation();

  // Combined loading state
  const loading = isVerifying || isResending;

  const handleVerifyEmail = async (e) => {
    e.preventDefault();
    setError("");
    setNotice("");

    try {
      const response = await verifyEmail({
        userId,
        code: verificationCode,
      }).unwrap();

      if (response.success) {
        // onVerificationSuccess(verificationCode);
        onVerificationSuccess(response);
      } else {
        setError(response.message || "Invalid verification code");
      }
    } catch (error) {
      console.error("Error verifying email:", error);
      setError(error.data?.message || "Failed to verify email");
    }
  };

  const handleResendVerification = async () => {
    try {
      setError("");
      setNotice("");
      setVerificationCode("");

      const response = await resendVerification(email).unwrap();

      if (response.success) {
        setNotice("We sent a new code. Please check your inbox (and spam).");
      } else {
        setError(response.message || "Failed to send verification email");
      }
    } catch (error) {
      console.error("Error resending verification:", error);
      setError(
        error.data?.message ||
          "Failed to send verification email. Please try again."
      );
    }
  };

  return (
    <div>
      <div className="mb-4 p-4 bg-blue-50 text-blue-700 rounded-lg">
        <p>Please verify your email address to continue.</p>
        <p className="text-sm mt-1">
          Enter the verification code sent to your email.
        </p>
      </div>

      {notice && !error && (
        <div className="mb-4 p-3 bg-green-50 text-green-700 rounded-lg text-sm">
          {notice}
        </div>
      )}

      {error && (
        <div className="mb-4 p-3 bg-red-100 text-red-700 rounded-lg text-sm">
          {error}
        </div>
      )}

      <form onSubmit={handleVerifyEmail} className="space-y-6">
        <div>
          <label
            htmlFor="verificationCode"
            className="block text-sm font-medium text-gray-700 mb-1"
          >
            Verification Code
          </label>
          <input
            type="text"
            id="verificationCode"
            name="verificationCode"
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            pattern="[0-9]{6}"
            value={verificationCode}
            onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, ""))}
            className="w-full px-4 py-3 rounded-lg border border-gray-300 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition"
            placeholder="Enter the 6-digit code"
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className={`w-full bg-blue-600 cursor-pointer text-white py-3 px-4 rounded-lg hover:bg-blue-700 transition duration-300 font-medium shadow-md ${
            loading ? "opacity-70 cursor-not-allowed" : ""
          }`}
        >
          {isVerifying ? (
            <span className="flex items-center justify-center gap-2">
              <AiOutlineLoading3Quarters className="animate-spin text-white w-5 h-5" />
              Verifying...
            </span>
          ) : (
            "Verify Email"
          )}
        </button>

        <div className="text-center mt-4">
          <p className="text-sm text-gray-600">
            Didn't receive the code?{" "}
            <button
              type="button"
              onClick={handleResendVerification}
              className="text-blue-600 cursor-pointer hover:underline font-medium"
              disabled={loading}
            >
              {isResending ? "Sending..." : "Resend"}
            </button>
          </p>
        </div>

        {onBack && (
          <div className="text-center mt-2">
            <button
              type="button"
              onClick={onBack}
              className="text-gray-600 cursor-pointer hover:underline text-sm"
            >
              Back to login
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
