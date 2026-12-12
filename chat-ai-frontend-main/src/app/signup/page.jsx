"use client";

import Link from "next/link";
import { useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useRegisterMutation,
  useVerifyEmailMutation,
} from "@/redux/features/auth/authApi";
import { useDispatch } from "react-redux";
import { setCredentials } from "@/redux/features/auth/authSlice";
import OTPVerification from "../components/OTPVerification";

export default function SignupPage() {
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    password: "",
  });
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [showVerification, setShowVerification] = useState(false);
  const [userId, setUserId] = useState(null);
  const [referralCode, setReferralCode] = useState(null);
  const [referralApplied, setReferralApplied] = useState(false);
  const [referralBonus, setReferralBonus] = useState(0);
  const router = useRouter();
  // const searchParams = useSearchParams();
  const dispatch = useDispatch();

  const [register, { isLoading: isRegistering }] = useRegisterMutation();
  const [verifyEmail] = useVerifyEmailMutation();
  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const ref = params.get("ref");
      if (ref) {
        setReferralCode(ref);
        console.log("Referral detected from code:", ref);
      }
    }
  }, []);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    console.log("Form submission started");

    setError("");

    if (!formData.name || !formData.email || !formData.password) {
      setError("Please fill in all fields");
      return;
    }

    if (formData.password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }

    try {
      const registrationData = {
        name: formData.name,
        email: formData.email,
        password: formData.password,
      };

      // Only add referral code if one exists
      if (referralCode) {
        registrationData.referredByUserId = referralCode;
      }

      const response = await register(registrationData).unwrap();

      if (response.success && response.token) {
        // Email auto-verified — log in directly
        dispatch(setCredentials({ user: response.user, token: response.token }));
        router.push("/chat");
      } else if (response.success && response.userId) {
        setUserId(response.userId);
        setShowVerification(true);
        setSuccess(true);
        if (response.referralApplied) {
          setReferralApplied(true);
          setReferralBonus(response.referralBonus || 0);
        }
      } else {
        setError("Registration failed. Please try again.");
      }
    } catch (error) {
      console.error("Registration error:", error);
      setError(error.data?.message || "Failed to create account");
    }
  };

  const handleVerificationSuccess = async (response) => {
    try {
      dispatch(
        setCredentials({
          user: response.user,
          token: response.token,
        })
      );

      router.push("/chat");
    } catch (error) {
      console.error("Verification error:", error);
      setError("Failed to complete verification process");
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-100">
      <div className="w-full max-w-md mx-4 p-8 bg-white rounded-2xl shadow-xl">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-gray-800">Create Account</h1>
          <p className="text-gray-500 mt-2">
            Get started with your free account
          </p>
          {referralCode && (
            <div className="mt-2 text-sm text-blue-600 font-medium">
              You've been invited! You'll get bonus credits when you sign
              up.
            </div>
          )}
          {referralApplied && referralBonus > 0 && (
            <div className="mt-2 text-sm text-green-600 font-medium">
              Referral bonus applied! {referralBonus.toLocaleString()} credits
              have been added to your account.
            </div>
          )}
        </div>

        {!showVerification && error && (
          <div className="mb-4 p-3 bg-red-100 text-red-700 rounded-lg text-sm">
            {error}
          </div>
        )}

        {success && !showVerification && (
          <div className="mb-4 p-3 bg-green-100 text-green-700 rounded-lg text-sm">
            Account created successfully! You can now sign in.
          </div>
        )}

        {showVerification ? (
          <OTPVerification
            email={formData.email}
            userId={userId}
            onVerificationSuccess={handleVerificationSuccess}
            initialError={`We sent a 6-digit code to ${formData.email}. It works for 10 minutes.${
              referralApplied ? " Your referral bonus is added after you verify." : ""
            }`}
          />
        ) : (
          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <label
                htmlFor="name"
                className="block text-sm font-medium text-gray-700 mb-1"
              >
                Full Name
              </label>
              <input
                type="text"
                id="name"
                name="name"
                required
                value={formData.name}
                onChange={handleChange}
                className="w-full px-4 py-3 rounded-lg border border-gray-300 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition"
                placeholder="John Doe"
              />
            </div>

            <div>
              <label
                htmlFor="email"
                className="block text-sm font-medium text-gray-700 mb-1"
              >
                Email Address
              </label>
              <input
                type="email"
                id="email"
                name="email"
                required
                value={formData.email}
                onChange={handleChange}
                className="w-full px-4 py-3 rounded-lg border border-gray-300 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition"
                placeholder="your@email.com"
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="block text-sm font-medium text-gray-700 mb-1"
              >
                Password
              </label>
              <input
                type="password"
                id="password"
                name="password"
                required
                value={formData.password}
                onChange={handleChange}
                className="w-full px-4 py-3 rounded-lg border border-gray-300 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition"
                placeholder="••••••••"
              />
              <p className="mt-1 text-xs text-gray-500">
                Use 8 or more characters with a mix of letters, numbers &
                symbols
              </p>
            </div>

            <button
              type="submit"
              disabled={isRegistering}
              className={`w-full bg-blue-600 text-white py-3 px-4 rounded-lg hover:bg-blue-700 transition duration-300 font-medium shadow-md ${
                isRegistering ? "opacity-70 cursor-not-allowed" : ""
              }`}
            >
              {isRegistering ? (
                <span className="flex items-center justify-center">
                  <svg
                    className="animate-spin -ml-1 mr-3 h-5 w-5 text-white"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    ></circle>
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    ></path>
                  </svg>
                  Creating Account...
                </span>
              ) : (
                "Create Account"
              )}
            </button>
          </form>
        )}

        <div className="mt-6 text-center text-sm">
          <p className="text-gray-600">
            Already have an account?{" "}
            <Link
              href="/"
              className="text-blue-600 hover:underline font-medium"
            >
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
