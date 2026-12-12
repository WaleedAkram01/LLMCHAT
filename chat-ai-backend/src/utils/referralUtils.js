/**
 * Generates a unique referral code for a user
 * @param {string} userId - The user's ID
 * @returns {string} - A unique referral code
 */
export const generateReferralCode = (userId) => {
  const randomPart = Math.random().toString(36).substring(2, 8);
  return `${userId.substring(0, 5)}-${randomPart}`;
};
