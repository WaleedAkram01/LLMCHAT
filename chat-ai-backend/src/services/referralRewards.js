// The referral program's numbers, in one place. The referral page reads
// them from /referral/info, so the text there always matches.
export const REFERRAL_REWARDS = {
  // Credits for the person who shared the link, per friend who signs up
  referrer: 10000,
  // Credits for the friend, on top of the free trial
  newUser: 5000,
  // Only this many friends earn the referrer credits. Stops someone making
  // fake accounts to farm credits; friends after that are still counted.
  maxRewarded: 20,
};

// Counts one more referral for referrerId and gives the credits while they
// are under the cap. Returns true when credits were given.
export async function rewardReferrer(prisma, referrerId) {
  const rewarded = await prisma.user.updateMany({
    // The cap is checked in the same query, so two sign-ups at once can't
    // both slip past it
    where: { id: referrerId, referralCount: { lt: REFERRAL_REWARDS.maxRewarded } },
    data: {
      referralCount: { increment: 1 },
      tokensEarned: { increment: REFERRAL_REWARDS.referrer },
      totalTokens: { increment: REFERRAL_REWARDS.referrer },
    },
  });
  if (rewarded.count > 0) return true;

  await prisma.user.update({
    where: { id: referrerId },
    data: { referralCount: { increment: 1 } },
  });
  return false;
}
