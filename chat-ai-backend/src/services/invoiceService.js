
import puppeteer from "puppeteer";
import path from "path";
import fs from "fs";
import logger from "../utils/logger.js";

class InvoiceService {
  generateInvoiceHTML(transactionData) {
    const { transaction, user, subscription } = transactionData;

    // Add safety checks and default values
    const invoiceDate = transaction.purchasedAt
      ? new Date(transaction.purchasedAt).toLocaleDateString()
      : new Date(transaction.createdAt).toLocaleDateString();

    const customerName = user.name || "Customer";
    const customerEmail = user.email || "No email provided";
    const subscriptionName = subscription.name || "Unknown Subscription";
    const transactionId = transaction.id || "N/A";
    const tokens = transaction.tokens || 0;
    const amount = transaction.amount || 0;
    const renewalType = transaction.renewalType || "N/A";
    const status = transaction.status || "completed";
    const paymentId = transaction.paymentIntentId || "N/A";

    return `
      <!DOCTYPE html>
      <html>
      <head>
          <meta charset="UTF-8">
          <title>Invoice</title>
          <style>
              body { font-family: Arial, sans-serif; margin: 40px; color: #333; }
              .header { text-align: center; margin-bottom: 30px; border-bottom: 2px solid #eee; padding-bottom: 20px; }
              .invoice-details { margin: 20px 0; }
              .table { width: 100%; border-collapse: collapse; margin: 20px 0; }
              .table th, .table td { border: 1px solid #ddd; padding: 12px; text-align: left; }
              .table th { background-color: #f5f5f5; font-weight: bold; }
              .total { font-weight: bold; background-color: #f9f9f9; }
              .company-info { margin-bottom: 30px; }
              .footer { margin-top: 40px; padding-top: 20px; border-top: 1px solid #eee; font-size: 14px; color: #666; }
          </style>
      </head>
      <body>
          <div class="company-info">
              <h2>Your App Company</h2>
              <p>Invoice for Subscription Services</p>
          </div>
          
          <div class="header">
              <h1>INVOICE</h1>
              <p><strong>Invoice #${transactionId}</strong></p>
              <p>Date: ${invoiceDate}</p>
          </div>
          
          <div class="invoice-details">
              <h3>Bill To:</h3>
              <p><strong>${customerName}</strong></p>
              <p>${customerEmail}</p>
          </div>
          
          <table class="table">
              <thead>
                  <tr>
                      <th>Description</th>
                      <th>Tokens</th>
                      <th>Billing Period</th>
                      <th>Amount</th>
                  </tr>
              </thead>
              <tbody>
                  <tr>
                      <td>${subscriptionName} - ${renewalType}</td>
                      <td>${tokens}</td>
                      <td>${renewalType}</td>
                      <td>$${amount}</td>
                  </tr>
                  <tr class="total">
                      <td colspan="3"><strong>Total</strong></td>
                      <td><strong>$${amount}</strong></td>
                  </tr>
              </tbody>
          </table>
          
          <div class="footer">
              <p><strong>Payment Status:</strong> ${status}</p>
              <p><strong>Payment ID:</strong> ${paymentId}</p>
              <p>Thank you for your subscription!</p>
              <p><em>This is an automatically generated invoice.</em></p>
          </div>
      </body>
      </html>`;
  }

  async generatePDF(transactionData) {
    logger.debug("=== PDF GENERATION START ===");
    logger.debug(
      "Transaction data received:",
      JSON.stringify(transactionData, null, 2)
    );

    let browser;
    try {
      logger.debug("Launching Puppeteer browser...");
      browser = await puppeteer.launch({
        executablePath: "/usr/bin/google-chrome",
        args: [
          "--disable-gpu",
          "--disable-dev-shm-usage",
          "--disable-setuid-sandbox",
          "--no-sandbox",
        ],
        headless: true,
        timeout: 1_000_000_000,
      });

      logger.debug("Browser launched successfully");
      const page = await browser.newPage();
      logger.debug("New page created");

      const html = this.generateInvoiceHTML(transactionData);
      logger.debug("HTML generated, length:", html.length);

      await page.setContent(html, { waitUntil: "networkidle0" });
      logger.debug("HTML content set in page");

      const pdfBuffer = await page.pdf({
        format: "A4",
        printBackground: true,
        margin: {
          top: "20px",
          right: "20px",
          bottom: "20px",
          left: "20px",
        },
      });

      logger.debug("PDF generated successfully, buffer size:", pdfBuffer.length);
      logger.debug("=== PDF GENERATION SUCCESS ===");
      return pdfBuffer;
    } catch (error) {
      logger.error("=== PDF GENERATION ERROR ===");
      logger.error("Error generating PDF:", error);
      logger.error("Stack trace:", error.stack);
      throw error;
    } finally {
      if (browser) {
        try {
          await browser.close();
          logger.debug("Browser closed successfully");
        } catch (closeError) {
          logger.error("Error closing browser:", closeError);
        }
      }
    }
  }
}

export default new InvoiceService();
