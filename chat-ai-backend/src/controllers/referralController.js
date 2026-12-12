// Shared client: retries when a sleeping Neon database wakes up
import prisma from "../config/prisma.js";
import { generateReferralCode } from "../utils/referralUtils.js";
import logger from "../utils/logger.js";
import { REFERRAL_REWARDS, rewardReferrer } from "../services/referralRewards.js";

// Read at request time so dotenv has already run
const frontendUrl = () =>
  process.env.FRONTEND_URL || "https://chat-ai-frontend-eight.vercel.app";
export const setupUserReferral = async (req, res) => {
  const { userId, referralCode } = req.body;

  try {
    if (!userId) {
      return res
        .status(400)
        .json({ status: false, message: "User ID is required" });
    }

    const newReferralCode = generateReferralCode(userId.toString());

    let referrerUser = null;
    if (referralCode) {
      referrerUser = await prisma.user.findUnique({
        where: { referralCode: referralCode },
      });

      if (!referrerUser) {
        return res
          .status(400)
          .json({ status: false, message: "Invalid referral code" });
      }
    }

    const updatedUser = await prisma.user.update({
      where: { id: parseInt(userId) },
      data: {
        referralCode: newReferralCode,
        referredByUserId: referrerUser?.id || null,
        ...(referrerUser && {
          tokensEarned: { increment: REFERRAL_REWARDS.newUser },
          totalTokens: { increment: REFERRAL_REWARDS.newUser },
        }),
      },
    });

    if (referrerUser) {
      await rewardReferrer(prisma, referrerUser.id);
    }

    return res.status(200).json({
      status: true,
      message: "Referral setup successful",
      data: {
        referralCode: updatedUser.referralCode,
        totalTokens: updatedUser.totalTokens,
        referralLink: `${frontendUrl()}/signup?ref=${updatedUser.referralCode}`,
      },
    });
  } catch (error) {
    logger.error("Error in setupUserReferral:", error);
    return res.status(500).json({ status: false, message: "Server error" });
  }
};

export const getUserReferralInfo = async (req, res) => {
  const { userId } = req.params;

  try {
    if (!userId) {
      return res
        .status(400)
        .json({ status: false, message: "User ID is required" });
    }
    const user = await prisma.user.findUnique({
      where: { id: parseInt(userId) },
      include: {
        referrals: true,
      },
    });

    if (!user) {
      return res.status(404).json({ status: false, message: "User not found" });
    }
    return res.status(200).json({
      status: true,
      data: {
        referralCode: user.referralCode || null,
        referralCount: user.referralCount || 0,
        tokensEarned: user.tokensEarned || 0,
        totalTokens: user.totalTokens || 0,
        rewards: REFERRAL_REWARDS,
        referrals: user.referrals.map((referral) => ({
          id: referral.id,
          name: referral.name,
          email: referral.email,
          createdAt: referral.createdAt,
        })),
        referralLink: user.referralCode
          ? `${frontendUrl()}/signup?ref=${user.referralCode}`
          : null,
      },
    });
  } catch (error) {
    logger.error("Error in getUserReferralInfo:", error);
    return res.status(500).json({ status: false, message: "Server error" });
  }
};

export const findUserByReferralCode = async (req, res) => {
  const { referralCode } = req.params;

  try {
    if (!referralCode) {
      return res
        .status(400)
        .json({ status: false, message: "Referral code is required" });
    }

    const user = await prisma.user.findUnique({
      where: { referralCode },
      select: { id: true, name: true },
    });

    if (!user) {
      return res.status(404).json({
        status: false,
        message: "No user found with this referral code",
      });
    }

    return res.status(200).json({
      status: true,
      data: {
        id: user.id,
        name: user.name,
      },
    });
  } catch (error) {
    logger.error("Error in findUserByReferralCode:", error);
    return res.status(500).json({ status: false, message: "Server error" });
  }
};
