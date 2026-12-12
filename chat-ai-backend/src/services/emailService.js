import nodemailer from "nodemailer";
import invoiceService from "./invoiceService.js";
import logger from "../utils/logger.js";
// EMAIL_TRANSPORT=log writes emails to the log instead of sending them
// (tests and local work without a mail account). Otherwise SMTP.
const transporter =
  process.env.EMAIL_TRANSPORT === "log"
    ? nodemailer.createTransport({ jsonTransport: true })
    : nodemailer.createTransport({
        host: process.env.EMAIL_HOST,
        port: process.env.EMAIL_PORT,
        secure: process.env.EMAIL_SECURE === "true",
        auth: {
          user: process.env.EMAIL_USER,
          pass: process.env.EMAIL_PASSWORD,
        },
      });

// Send verification email
export const sendVerificationEmail = async (email, code, userId) => {
  try {
    const mailOptions = {
      from: `"LLMchat" <${process.env.EMAIL_FROM || process.env.EMAIL_USER}>`,
      to: email,
      subject: "Your LLMchat verification code",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <h2>Verify Your Email</h2>
          <p>Thank you for signing up! Please verify your email address by entering the following code:</p>
          <div style="background-color: #f5f5f5; padding: 15px; text-align: center; font-size: 24px; font-weight: bold; letter-spacing: 5px;">
            ${code}
          </div>
          <p>This code will expire in 10 minutes.</p>
          <p>If you didn't request this, please ignore this email.</p>
        </div>
      `,
    };

    const info = await transporter.sendMail(mailOptions);
    logger.debug("Verification email sent:", info.messageId);
    return true;
  } catch (error) {
    logger.error("Error sending verification email:", error);
    throw error;
  }
};

// Send password reset email
export const sendPasswordResetEmail = async (email, code) => {
  try {
    const mailOptions = {
      from: `"LLMchat" <${process.env.EMAIL_FROM || process.env.EMAIL_USER}>`,
      to: email,
      subject: "Reset Your Password",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <h2>Password Reset Request</h2>
          <p>We received a request to reset your password. Enter the following code to reset your password:</p>
          <div style="background-color: #f5f5f5; padding: 15px; text-align: center; font-size: 24px; font-weight: bold; letter-spacing: 5px;">
            ${code}
          </div>
          <p>This code will expire in 10 minutes.</p>
          <p>If you didn't request this, please ignore this email or contact support if you have concerns.</p>
        </div>
      `,
    };

    const info = await transporter.sendMail(mailOptions);
    logger.debug("Password reset email sent:", info.messageId);
    return true;
  } catch (error) {
    logger.error("Error sending password reset email:", error);
    throw error;
  }
};

// send invoice
export const sendInvoiceEmail = async (user, transaction, subscription) => {
  logger.debug("from email service, sendInvoiceEmail is called");
  try {
    const transactionData = { transaction, user, subscription };
    const pdfBuffer = await invoiceService.generatePDF(transactionData);
    const mailOptions = {
      from: `"LLMchat" <${process.env.EMAIL_FROM || process.env.EMAIL_USER}>`,
      to: user.email,
      subject: `Invoice for ${subscription.name} Subscription`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <h2>Thank you for your subscription!</h2>
          <p>Hi ${user.name || "Customer"},</p>
          <p>Your payment has been processed successfully. Please find your invoice attached.</p>
          
          <div style="background-color: #f5f5f5; padding: 15px; margin: 20px 0;">
            <h3>Subscription Details:</h3>
            <p><strong>Plan:</strong> ${subscription.name}</p>
            <p><strong>Billing:</strong> ${transaction.renewalType}</p>
            <p><strong>Tokens Added:</strong> ${transaction.tokens}</p>
            <p><strong>Amount:</strong> $${transaction.amount}</p>
          </div>
          
          <p>If you have any questions, please don't hesitate to contact our support team.</p>
          <p>Best regards,<br>Your App Team</p>
        </div>
      `,
      attachments: [
        {
          filename: `Invoice-${transaction.id}.pdf`,
          content: pdfBuffer,
          contentType: "application/pdf",
        },
      ],
    };
    const info = await transporter.sendMail(mailOptions);
    logger.info("Invoice email sent: ", info.messageId);
    return true;
  } catch (error) {
    logger.error("Error sending invoice email:", error);
    throw error;
  }
};
