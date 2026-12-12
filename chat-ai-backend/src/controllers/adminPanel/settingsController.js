// Admin-editable app settings (stored in the AppSetting table)
import prisma from "../../config/prisma.js";
import logger from "../../utils/logger.js";
import { GUEST_LIMIT_KEY, getGuestDailyLimit } from "../guestController.js";

export async function getSettings(req, res) {
  try {
    return res.status(200).json({
      status: true,
      data: { guestDailyLimit: await getGuestDailyLimit() },
    });
  } catch (error) {
    logger.error("Error reading settings:", error);
    return res.status(500).json({ status: false, message: "Could not load settings" });
  }
}

export async function updateSettings(req, res) {
  try {
    const { guestDailyLimit } = req.body;
    if (guestDailyLimit !== undefined) {
      await prisma.appSetting.upsert({
        where: { key: GUEST_LIMIT_KEY },
        create: { key: GUEST_LIMIT_KEY, value: String(guestDailyLimit) },
        update: { value: String(guestDailyLimit) },
      });
    }
    return res.status(200).json({
      status: true,
      message: "Settings saved",
      data: { guestDailyLimit: await getGuestDailyLimit() },
    });
  } catch (error) {
    logger.error("Error saving settings:", error);
    return res.status(500).json({ status: false, message: "Could not save settings" });
  }
}
