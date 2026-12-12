"use client";

import Link from "next/link";
import { useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { FcGoogle } from "react-icons/fc";
import { AiOutlineLoading3Quarters } from "react-icons/ai";
import { Eye, EyeOff } from "lucide-react";
import OTPVerification from "./components/OTPVerification";
import {
  useLoginMutation,
  useGoogleLoginMutation,
} from "@/redux/features/auth/authApi";
import { useSelector, useDispatch } from "react-redux";
import { signInWithPopup, GoogleAuthProvider, getAuth } from "firebase/auth";
import { auth } from "../firebase";
import {
  setCredentials,
  selectIsAuthenticated,
} from "@/redux/features/auth/authSlice";

const Home = () => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [showVerification, setShowVerification] = useState(false);
  const [userId, setUserId] = useState(null);
  const router = useRouter();
  const dispatch = useDispatch();
  const isAuthenticated = useSelector(selectIsAuthenticated);
  // const searchParams = useSearchParams(); // Get query parameters
  // const referralCode = searchParams.get("ref");

  // RTK Query login mutation hook
  const [referralCode, setReferralCode] = useState(null);
  const [loginUser, { isLoading: isLoginLoading }] = useLoginMutation();
  const [googleLogin, { isLoading: isGoogleLoading }] =
    useGoogleLoginMutation();

  useEffect(() => {
    // Only run on client side
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const ref = params.get("ref");
      if (ref) {
        setReferralCode(ref);
      }
    }
  }, []);

  useEffect(() => {
    if (isAuthenticated) {
      router.push("/chat");
    }
  }, [isAuthenticated, router]);

  const handleGoogleLogin = async () => {
    setError("");
    const provider = new GoogleAuthProvider();
    try {
      const result = await signInWithPopup(auth, provider);
      const idToken = await result.user.getIdToken();
      const response = await googleLogin({
        idToken,
        referredByUserId: referralCode,
      }).unwrap();
      dispatch(
        setCredentials({
          user: response.user,
          token: response.token,
        })
      );
      router.push("/chat");
    } catch (error) {
      console.error("Google login error: ", error);
      setError(error.data?.message || "Google login failed");
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setError("");

    try {
      const result = await loginUser({ email, password }).unwrap();

      // Check if email is verified from API response
      if (!result.user.emailVerified) {
        setError(
          "Your email is not verified. Please verify your email to continue."
        );
        setUserId(result.user.id);
        setShowVerification(true);
        return;
      }

      dispatch(
        setCredentials({
          user: result.user,
          token: result.token,
        })
      );

      router.push("/chat");
    } catch (error) {
      console.error("Login error:", error);
      // Handle different error scenarios based on error response
      if (error.data?.requiresVerification) {
        // Account exists but the email isn't verified yet: show the code step
        setError(error.data.message);
        setUserId(error.data.userId);
        setShowVerification(true);
      } else if (error.status === 404) {
        setError("No user found with this email");
      } else if (error.status === 401) {
        setError(error.data?.message || "Incorrect password");
      } else if (error.data?.message) {
        setError(error.data.message);
      } else {
        setError("An error occurred during login");
      }
    }
  };

  const handleVerificationSuccess = async () => {
    try {
      // Attempt to login again after verification success
      const result = await loginUser({ email, password }).unwrap();

      dispatch(
        setCredentials({
          user: result.user,
          token: result.token,
        })
      );

      router.push("/chat");
    } catch (error) {
      console.error("Login error after verification:", error);
      setError("An error occurred during login");
    }
  };

  if (isLoginLoading || isGoogleLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500">
          {}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-100">
      <div className="w-full max-w-md mx-4 p-8 bg-white rounded-2xl shadow-xl">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-gray-800">Welcome Back</h1>
          <p className="text-gray-500 mt-2">Sign in to your account</p>
          {referralCode && (
            <div className="mt-2 text-sm text-blue-600 font-medium">
              You have been referred! Sign up to receive bonus tokens.
            </div>
          )}
        </div>

        {!showVerification && error && (
          <div className="mb-4 p-3 bg-red-100 text-red-700 rounded-lg text-sm">
            {error}
          </div>
        )}

        {showVerification ? (
          <OTPVerification
            email={email}
            userId={userId}
            onVerificationSuccess={handleVerificationSuccess}
            onBack={() => setShowVerification(false)}
            initialError="Your email is not verified. Please verify your email to continue."
          />
        ) : (
          <>
            <form onSubmit={handleLogin} className="space-y-6">
              <div>
                <label
                  htmlFor="email"
                  className="block text-sm font-medium text-gray-700 mb-1"
                >
                  Email Address
                </label>
                <input
                  type="email"
                  name="email"
                  id="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-4 py-3 rounded-lg border border-gray-300 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition"
                  placeholder="your@email.com"
                />
              </div>
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label
                    htmlFor="password"
                    className="block text-sm font-medium text-gray-700"
                  >
                    Password
                  </label>
                  <Link
                    href="/forgot-password"
                    className="text-sm text-blue-600 hover:underline"
                  >
                    Forgot password?
                  </Link>
                </div>

                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    name="password"
                    id="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-4 py-3 pr-12 rounded-lg border border-gray-300 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition"
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    className="absolute cursor-pointer right-1 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center rounded-lg text-gray-500 hover:text-gray-700"
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoginLoading}
                className={`w-full cursor-pointer bg-blue-600 text-white py-3 px-4 rounded-lg hover:bg-blue-700 transition duration-300 font-medium shadow-md ${
                  isLoginLoading ? "opacity-70 cursor-not-allowed" : ""
                }`}
              >
                {isLoginLoading ? (
                  <span className="flex items-center justify-center gap-2 ">
                    <AiOutlineLoading3Quarters className="animate-spin text-white w-5 h-5" />
                    Signing In...
                  </span>
                ) : (
                  "Sign In"
                )}
              </button>
            </form>

            <div className="flex items-center my-6">
              <div className="flex-1 border-t border-gray-300"></div>
              <span className="px-3 text-gray-500 text-sm">OR</span>
              <div className="flex-1 border-t border-gray-300"></div>
            </div>

            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={isGoogleLoading}
              className="w-full cursor-pointer flex items-center justify-center gap-2 bg-white text-gray-700 py-3 px-4 rounded-lg border border-gray-300 hover:bg-gray-50 transition duration-300 font-medium shadow-sm"
            >
              <FcGoogle />
              Continue with Google
            </button>

            <div className="mt-6 text-center text-sm">
              <p className="text-gray-600">
                Do not have an account?{" "}
                <Link
                  href={
                    referralCode ? `/signup?ref=${referralCode}` : "/signup"
                  }
                  className="text-blue-600 cursor-pointer hover:underline font-medium"
                >
                  Sign up
                </Link>
              </p>
              <p className="mt-3">
                <Link
                  href="/guest"
                  className="text-gray-600 hover:text-blue-600 hover:underline"
                >
                  Try it first without an account
                </Link>
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default Home;
