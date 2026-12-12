import bcrypt from "bcryptjs";
import { REFERRAL_REWARDS, rewardReferrer } from "../services/referralRewards.js";
import jwt from "jsonwebtoken";
// Shared client: retries when a sleeping Neon database wakes up
import prisma from "../config/prisma.js";
import {
  sendVerificationEmail,
  sendPasswordResetEmail,
} from "../services/emailService.js";
import crypto from "crypto";
import { generateReferralCode } from "../utils/referralUtils.js";
import { db } from "../config/firebase.js";
import admin from "firebase-admin";
import fs from "fs";
import logger from "../utils/logger.js";

// Google sign-in needs the Firebase Admin key file. Without it the rest of
// the app still works; only Google sign-in is turned off.
// Railway: the whole file is pasted into FIREBASE_SERVICE_ACCOUNT. Render puts
// secret files in /etc/secrets. Locally the file is in chat-ai-backend/.
const serviceAccountPath = [
  new URL("../../serviceAccountKey.json", import.meta.url),
  "/etc/secrets/serviceAccountKey.json",
].find((file) => fs.existsSync(file));
let googleSignInReady = admin.apps.length > 0;
if (!googleSignInReady) {
  try {
    const serviceAccount =
      process.env.FIREBASE_SERVICE_ACCOUNT ||
      (serviceAccountPath && fs.readFileSync(serviceAccountPath, "utf8"));
    if (serviceAccount) {
      admin.initializeApp({
        credential: admin.credential.cert(JSON.parse(serviceAccount)),
      });
      googleSignInReady = true;
    } else {
      logger.warn(
        "No FIREBASE_SERVICE_ACCOUNT and no serviceAccountKey.json: Google sign-in is turned off"
      );
    }
  } catch {
    // The error text can contain parts of the key, so it is not logged
    logger.error("The Firebase service account is not valid JSON or is incomplete: Google sign-in is turned off");
  }
}
// Generate JWT token
const generateToken = (userId) => {
  return jwt.sign({ userId }, process.env.JWT_SECRET, {
    expiresIn: "30d",
  });
};
const assignTrialSubscription = async (userId) => {
  const trialSubscription = await prisma.subscription.findFirst({
    where: { isTrialPlan: true },
  });

  if (!trialSubscription) return null;

  // Check if user already has this subscription
  const existingUserSubscription = await prisma.userSubscription.findUnique({
    where: {
      userId_subscriptionId: {
        userId: userId,
        subscriptionId: trialSubscription.id,
      },
    },
  });

  if (existingUserSubscription) return existingUserSubscription;

  // Calculate expiration date
  const expiresAt = new Date();
  expiresAt.setDate(
    expiresAt.getDate() + (trialSubscription.durationDays || 7),
  );

  // Create user subscription
  const newSubscription = await prisma.userSubscription.create({
    data: {
      userId: userId,
      subscriptionId: trialSubscription.id,
      active: true,
      renewalType: "NONE",
      expiresAt,
    },
    include: {
      subscription: true,
    },
  });

  // Update user's total tokens
  await prisma.user.update({
    where: { id: userId },
    data: {
      totalTokens: { increment: trialSubscription.tokens },
    },
  });

  return newSubscription;
};

// Email verification. Off until EMAIL_USER / EMAIL_PASSWORD can really send
// mail: with it on and broken email, nobody could sign up.
const verificationRequired = () => process.env.REQUIRE_EMAIL_VERIFICATION === "true";
const CODE_LIFETIME_MS = 10 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;
const freshVerificationCode = () => ({
  verificationCode: crypto.randomInt(100000, 1000000),
  verificationExpiresAt: new Date(Date.now() + CODE_LIFETIME_MS),
  verificationAttempts: 0,
});

// Gives the referral credits once, when the account becomes real (right away
// without verification, otherwise when the email code is entered).
// Returns the new user's bonus.
const applyReferralRewards = async (user) => {
  if (!user.referredByUserId || user.referralRewardsApplied) return 0;
  await rewardReferrer(prisma, user.referredByUserId);
  await prisma.user.update({
    where: { id: user.id },
    data: {
      referralRewardsApplied: true,
      tokensEarned: { increment: REFERRAL_REWARDS.newUser },
      totalTokens: { increment: REFERRAL_REWARDS.newUser },
    },
  });
  return REFERRAL_REWARDS.newUser;
};

export const googleLogin = async (req, res) => {
  try {
    const { idToken, referredByUserId } = req.body;

    if (!idToken) {
      return res.status(400).json({
        success: false,
        message: "Firebase ID token is required",
      });
    }

    if (!googleSignInReady) {
      return res.status(503).json({
        success: false,
        message: "Google sign-in is not set up on this server. Please use email and password.",
      });
    }

    // Verify the Firebase ID token
    let decodedToken;

    try {
      decodedToken = await admin.auth().verifyIdToken(idToken);
    } catch (error) {
      logger.error("Token verification error:", error);
      return res.status(401).json({
        success: false,
        message: "Invalid Firebase token",
      });
    }

    const { uid, email, name, email_verified, picture } = decodedToken;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: "Email not provided by Google",
      });
    }

    // Check if user already exists
    let user = await prisma.user.findUnique({
      where: { email },
    });

    let isNewUser = false;
    let referralApplied = false;

    if (!user) {
      // Create new user
      isNewUser = true;
      const tempId = Date.now().toString();
      const referralCode = generateReferralCode(tempId);

      const userData = {
        name: name || email.split("@")[0],
        email,
        // No password: the account signs in with Google only. (It used to be
        // a hash of the Firebase UID, which is not a secret.)
        password: "",
        emailVerified: email_verified || true, // Google emails are typically verified
        googleId: uid,
        profilePicture: picture || null,
        referralCode,
        tokensEarned: 0,
        totalTokens: 0,
        referralCount: 0,
      };

      // Handle referral if provided
      if (referredByUserId) {
        const referrer = await prisma.user.findUnique({
          where: { referralCode: referredByUserId },
        });

        if (referrer) {
          userData.referredByUserId = referrer.id;
          referralApplied = true;

          await rewardReferrer(prisma, referrer.id);
          userData.tokensEarned = REFERRAL_REWARDS.newUser;
          userData.totalTokens = REFERRAL_REWARDS.newUser;
          userData.referralRewardsApplied = true;
        }
      }

      user = await prisma.user.create({
        data: userData,
      });

      // Assign trial subscription for new users
      await assignTrialSubscription(user.id);
    } else {
      // Update existing user's Google ID if not set
      if (!user.googleId) {
        user = await prisma.user.update({
          where: { id: user.id },
          data: {
            googleId: uid,
            profilePicture: picture || user.profilePicture,
            emailVerified: true, // Ensure email is verified for Google users
          },
        });
      }
    }

    if (user.isBanned || user.softDeleted) {
      return res.status(403).json({
        success: false,
        banned: true,
        message: "This account is not available. Please contact support.",
      });
    }

    // Generate JWT token
    const token = generateToken(user.id);

    // Get active subscription with details
    const activeSubscription = await prisma.userSubscription.findFirst({
      where: {
        userId: user.id,
        active: true,
        OR: [{ expiresAt: { gt: new Date() } }, { expiresAt: null }],
      },
      include: {
        subscription: true,
      },
      orderBy: {
        expiresAt: "asc",
      },
    });

    let subscriptionData = null;
    let isTrialActive = false;

    if (activeSubscription) {
      subscriptionData = {
        id: activeSubscription.id,
        name: activeSubscription.subscription.name,
        isTrial: activeSubscription.subscription.isTrialPlan,
        tokens: activeSubscription.subscription.tokens,
        expiresAt: activeSubscription.expiresAt,
        renewalType: activeSubscription.renewalType,
        active: activeSubscription.active,
        planType: activeSubscription.subscription.planType,
      };
      isTrialActive = activeSubscription.subscription.isTrialPlan;
    }

    // Calculate days remaining
    let daysRemaining = null;
    if (subscriptionData?.expiresAt) {
      const now = new Date();
      const expiryDate = new Date(subscriptionData.expiresAt);
      daysRemaining = Math.ceil((expiryDate - now) / (1000 * 60 * 60 * 24));
    }

    // Refresh user data to get updated tokens
    const updatedUser = await prisma.user.findUnique({
      where: { id: user.id },
    });

    res.status(200).json({
      success: true,
      message: isNewUser
        ? "Account created successfully with Google!"
        : "Login successful!",
      token,
      isNewUser,
      referralApplied,
      referralBonus: referralApplied ? REFERRAL_REWARDS.newUser : 0,
      user: {
        id: updatedUser.id,
        name: updatedUser.name,
        email: updatedUser.email,
        emailVerified: updatedUser.emailVerified,
        totalTokens: updatedUser.totalTokens,
        tokensEarned: updatedUser.tokensEarned,
        profilePicture: updatedUser.profilePicture,
      },
      subscription: subscriptionData,
      subscriptionStatus: {
        hasActiveSubscription: !!subscriptionData,
        isTrialActive,
        daysRemaining,
        isValid: subscriptionData
          ? subscriptionData.expiresAt
            ? new Date(subscriptionData.expiresAt) > new Date()
            : true
          : false,
      },
    });
  } catch (error) {
    logger.error("Google login error:", error);
    res.status(500).json({
      success: false,
      message: "An error occurred during Google login",
      error: error.message,
    });
  }
};

export const register = async (req, res) => {
  try {
    const { name, email, password, referredByUserId } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: "Please provide all required fields",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters",
      });
    }

    const existingUser = await prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      // Signed up before but never entered the code: send a new one
      if (verificationRequired() && !existingUser.emailVerified && existingUser.password) {
        const code = freshVerificationCode();
        await prisma.user.update({ where: { id: existingUser.id }, data: code });
        try {
          await sendVerificationEmail(email, code.verificationCode, existingUser.id);
        } catch (emailError) {
          logger.error("Verification email failed:", emailError.message);
          return res.status(503).json({
            success: false,
            message: "We couldn't send the verification email. Please try again later.",
          });
        }
        return res.status(200).json({
          success: true,
          requiresVerification: true,
          userId: existingUser.id,
          message: "We sent a new code to your email.",
        });
      }
      return res.status(400).json({
        success: false,
        message: "Email is already registered",
      });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);
    const referralCode = generateReferralCode(Date.now().toString());
    const mustVerify = verificationRequired();

    // The referrer is remembered now; the credits come once the account is
    // real (see applyReferralRewards)
    let referrerId = null;
    if (referredByUserId) {
      const referrer = await prisma.user.findUnique({
        where: { referralCode: referredByUserId },
        select: { id: true },
      });
      referrerId = referrer?.id ?? null;
    }

    const code = mustVerify ? freshVerificationCode() : {};
    let user = await prisma.user.create({
      data: {
        name,
        email,
        password: hashedPassword,
        emailVerified: !mustVerify,
        ...code,
        referralCode,
        referredByUserId: referrerId,
        tokensEarned: 0,
        totalTokens: 0,
        referralCount: 0,
      },
    });

    if (mustVerify) {
      try {
        await sendVerificationEmail(email, code.verificationCode, user.id);
      } catch (emailError) {
        // Without the email the account could never be used: undo it
        logger.error("Verification email failed:", emailError.message);
        await prisma.user.delete({ where: { id: user.id } });
        return res.status(503).json({
          success: false,
          message: "We couldn't send the verification email. Please try again later.",
        });
      }
      return res.status(201).json({
        success: true,
        requiresVerification: true,
        message: "Account created. Enter the code we sent to your email.",
        userId: user.id,
        referralApplied: !!referrerId,
      });
    }

    // No verification: the account is ready now
    await assignTrialSubscription(user.id);
    const referralBonus = await applyReferralRewards(user);
    user = await prisma.user.findUnique({ where: { id: user.id } });

    const token = generateToken(user.id);

    res.status(201).json({
      success: true,
      message: "Account created successfully!",
      userId: user.id,
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified,
        totalTokens: user.totalTokens,
        tokensEarned: user.tokensEarned,
      },
      referralApplied: referralBonus > 0,
      referralBonus,
    });
  } catch (error) {
    logger.error("Registration error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to create account",
      error: error.message,
    });
  }
};

export const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    // Validation
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Please provide email and password",
      });
    }

    // Find user by email
    const user = await prisma.user.findUnique({
      where: { email },
    });

    if (!user || user.softDeleted) {
      return res.status(401).json({
        success: false,
        message: "No user found with this email",
      });
    }

    if (user.isBanned) {
      return res.status(403).json({
        success: false,
        banned: true,
        message: "This account has been suspended. Please contact support.",
      });
    }

    // Accounts created with Google sign-in have no password. Older Google
    // accounts stored a hash of their Firebase UID; that is not a secret, so
    // it is never accepted as a password.
    if (!user.password || (user.googleId && password === user.googleId)) {
      return res.status(401).json({
        success: false,
        message: "This account uses Google sign-in. Please continue with Google.",
      });
    }

    // Check password
    const isPasswordMatch = await bcrypt.compare(password, user.password);
    if (!isPasswordMatch) {
      return res.status(401).json({
        success: false,
        message: "Incorrect password",
      });
    }

    // Check if email is verified
    if (!user.emailVerified) {
      return res.status(401).json({
        success: false,
        message:
          "Your email is not verified. Please verify your email to continue.",
        requiresVerification: true,
        userId: user.id,
      });
    }

    // Generate JWT token
    const token = generateToken(user.id);

    // Get active subscription with subscription details
    const activeSubscription = await prisma.userSubscription.findFirst({
      where: {
        userId: user.id,
        active: true,
        OR: [{ expiresAt: { gt: new Date() } }, { expiresAt: null }],
      },
      include: {
        subscription: true,
      },
      orderBy: {
        expiresAt: "asc", // Get the earliest expiring subscription first
      },
    });

    let subscriptionData = null;
    let isTrialActive = false;

    if (!activeSubscription) {
      // Find trial subscription
      const trialSubscription = await prisma.subscription.findFirst({
        where: {
          isTrialPlan: true,
        },
      });

      if (trialSubscription) {
        // Check if user already had this trial before
        const existingTrialSub = await prisma.userSubscription.findFirst({
          where: {
            userId: user.id,
            subscriptionId: trialSubscription.id,
          },
        });

        if (!existingTrialSub) {
          // Calculate expiration date (trial duration in days)
          const expiresAt = new Date();
          expiresAt.setDate(
            expiresAt.getDate() + (trialSubscription.durationDays || 7),
          );

          // Assign trial subscription
          const newSubscription = await prisma.userSubscription.create({
            data: {
              userId: user.id,
              subscriptionId: trialSubscription.id,
              active: true,
              renewalType: "NONE",
              expiresAt,
            },
            include: {
              subscription: true,
            },
          });

          // Update user's total tokens
          const newTotalTokens =
            (user.totalTokens || 0) + trialSubscription.tokens;
          await prisma.user.update({
            where: { id: user.id },
            data: { totalTokens: newTotalTokens },
          });

          subscriptionData = {
            id: newSubscription.id,
            name: newSubscription.subscription.name,
            isTrial: newSubscription.subscription.isTrialPlan,
            tokens: newSubscription.subscription.tokens,
            expiresAt: newSubscription.expiresAt,
            renewalType: newSubscription.renewalType,
            active: newSubscription.active,
            planType: newSubscription.subscription.planType,
          };
          isTrialActive = true;
        }
      }
    } else {
      subscriptionData = {
        id: activeSubscription.id,
        name: activeSubscription.subscription.name,
        isTrial: activeSubscription.subscription.isTrialPlan,
        tokens: activeSubscription.subscription.tokens,
        expiresAt: activeSubscription.expiresAt,
        renewalType: activeSubscription.renewalType,
        active: activeSubscription.active,
        planType: activeSubscription.subscription.planType,
      };
      isTrialActive = activeSubscription.subscription.isTrialPlan;
    }

    // Calculate days remaining if there's an expiration date
    let daysRemaining = null;
    if (subscriptionData?.expiresAt) {
      const now = new Date();
      const expiryDate = new Date(subscriptionData.expiresAt);
      daysRemaining = Math.ceil((expiryDate - now) / (1000 * 60 * 60 * 24));
    }

    // Send response with token and user info
    res.status(200).json({
      success: true,
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified,
        totalTokens: user.totalTokens,
        tokensEarned: user.tokensEarned,
      },
      subscription: subscriptionData,
      subscriptionStatus: {
        hasActiveSubscription: !!subscriptionData,
        isTrialActive,
        daysRemaining,
        isValid: subscriptionData
          ? subscriptionData.expiresAt
            ? new Date(subscriptionData.expiresAt) > new Date()
            : true
          : false,
      },
    });
  } catch (error) {
    logger.error("Login error:", error);
    res.status(500).json({
      success: false,
      message: "An error occurred during login",
      error: error.message,
    });
  }
};

export const verifyEmail = async (req, res) => {
  try {
    const { userId, code } = req.body;

    if (!userId || !code) {
      return res.status(400).json({
        success: false,
        message: "User ID and verification code are required",
      });
    }

    const user = await prisma.user.findUnique({
      where: { id: parseInt(userId) },
    });

    if (!user || user.softDeleted) {
      return res.status(404).json({ success: false, message: "User not found" });
    }
    if (user.emailVerified) {
      return res.status(400).json({ success: false, message: "Email is already verified. Please log in." });
    }
    if (
      !user.verificationCode ||
      user.verificationAttempts >= MAX_CODE_ATTEMPTS ||
      (user.verificationExpiresAt && user.verificationExpiresAt < new Date())
    ) {
      return res.status(400).json({
        success: false,
        expired: true,
        message: "This code has expired. Press Resend to get a new one.",
      });
    }

    if (user.verificationCode !== parseInt(code)) {
      const attempts = user.verificationAttempts + 1;
      await prisma.user.update({
        where: { id: user.id },
        data: { verificationAttempts: attempts },
      });
      const left = MAX_CODE_ATTEMPTS - attempts;
      return res.status(400).json({
        success: false,
        message:
          left > 0
            ? `Wrong code. ${left} ${left === 1 ? "try" : "tries"} left.`
            : "Too many wrong codes. Press Resend to get a new one.",
      });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerified: true,
        verificationCode: null,
        verificationExpiresAt: null,
        verificationAttempts: 0,
      },
    });

    // The account is real now: free trial and referral credits
    await assignTrialSubscription(user.id);
    const referralBonus = await applyReferralRewards(user);
    const fresh = await prisma.user.findUnique({ where: { id: user.id } });

    const token = generateToken(user.id);

    res.status(200).json({
      success: true,
      message: "Email verified successfully",
      token,
      referralBonus,
      user: {
        id: fresh.id,
        name: fresh.name,
        email: fresh.email,
        emailVerified: true,
        totalTokens: fresh.totalTokens,
        tokensEarned: fresh.tokensEarned,
      },
    });
  } catch (error) {
    logger.error("Email verification error:", error);
    res.status(500).json({
      success: false,
      message: "An error occurred during email verification",
      error: error.message,
    });
  }
};
// Resend verification code
export const resendVerification = async (req, res) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: "Email is required",
      });
    }

    // Find user by email
    const user = await prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Check if already verified
    if (user.emailVerified) {
      return res.status(400).json({
        success: false,
        message: "Email is already verified",
      });
    }

    const code = freshVerificationCode();
    await prisma.user.update({ where: { id: user.id }, data: code });

    try {
      await sendVerificationEmail(email, code.verificationCode, user.id);
    } catch (emailError) {
      logger.error("Verification email failed:", emailError.message);
      return res.status(503).json({
        success: false,
        message: "We couldn't send the email. Please try again later.",
      });
    }

    res.status(200).json({
      success: true,
      message: "Verification code sent successfully",
      userId: user.id,
    });
  } catch (error) {
    logger.error("Resend verification error:", error);
    res.status(500).json({
      success: false,
      message: "An error occurred while resending verification code",
      error: error.message,
    });
  }
};

// Forgot password
export const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: "Email is required",
      });
    }

    const user = await prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found with this email",
      });
    }

    const resetCode = Math.floor(100000 + Math.random() * 900000);
    logger.debug("reset password code is: ", resetCode);

    await prisma.user.update({
      where: { id: user.id },
      data: { verificationCode: resetCode },
    });

    await sendPasswordResetEmail(email, resetCode);

    res.status(200).json({
      success: true,
      message: "Password reset code sent to your email",
      userId: user.id,
    });
  } catch (error) {
    logger.error("Forgot password error:", error);
    res.status(500).json({
      success: false,
      message: "An error occurred during password reset request",
      error: error.message,
    });
  }
};

// Reset password
export const resetPassword = async (req, res) => {
  try {
    const { userId, code, newPassword } = req.body;

    if (!userId || !code || !newPassword) {
      return res.status(400).json({
        success: false,
        message: "User ID, verification code, and new password are required",
      });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters",
      });
    }

    // Find user by ID
    const user = await prisma.user.findUnique({
      where: { id: parseInt(userId) },
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Check if code matches
    if (user.verificationCode !== parseInt(code)) {
      return res.status(400).json({
        success: false,
        message: "Invalid verification code",
      });
    }

    // Hash new password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    // Update user password
    await prisma.user.update({
      where: { id: parseInt(userId) },
      data: {
        password: hashedPassword,
        verificationCode: null,
        // Signs out every session, e.g. one opened by whoever knew the old password
        passwordChangedAt: new Date(),
      },
    });

    res.status(200).json({
      success: true,
      message: "Password reset successful",
    });
  } catch (error) {
    logger.error("Reset password error:", error);
    res.status(500).json({
      success: false,
      message: "An error occurred during password reset",
      error: error.message,
    });
  }
};
