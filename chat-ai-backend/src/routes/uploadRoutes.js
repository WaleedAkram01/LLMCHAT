import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { v4 as uuidv4 } from "uuid";
import { fileURLToPath } from "url";
import { protect } from "../middleware/authMiddleware.js";
import logger from "../utils/logger.js";

const router = express.Router();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const uploadsDir = path.join(__dirname, "../uploads");

// Stored names are "<userId>_<timestamp>_<uuid><ext>" so ownership can be
// checked from the name alone. basename() strips any directory components.
export const resolveUserUpload = (name, userId) => {
  const filename = path.basename(String(name || ""));
  if (!filename.startsWith(`${userId}_`)) return null;
  const filePath = path.join(uploadsDir, filename);
  return fs.existsSync(filePath) ? filePath : null;
};
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, "");
    const uniqueName = `${req.user.id}_${Date.now()}_${uuidv4()}${ext}`;
    cb(null, uniqueName);
  },
});

const fileFilter = (req, file, cb) => {
  const allowedTypes = [
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/gif",
    "image/webp",
    "image/bmp",
    "application/pdf",
    "text/plain",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ];

  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(
      new Error("Invalid file type. Only images and documents are allowed."),
      false
    );
  }
};

const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 5,
  },
});

// Route to handle file uploads
router.post("/upload", protect, upload.array("files", 5), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({
        success: false,
        message: "No files uploaded",
      });
    }

    const uploadedFiles = req.files.map((file) => ({
      id: uuidv4(),
      originalName: file.originalname,
      filename: file.filename,
      // Fixed URL construction - this should match your static route
      url: `${req.protocol}://${req.get("host")}/api/v1/upload/files/${
        file.filename
      }`,
      mimetype: file.mimetype,
      size: file.size,
      uploadedAt: new Date().toISOString(),
    }));

    logger.debug("Files uploaded successfully:");
    uploadedFiles.forEach((file) => {
      logger.debug(`- ${file.originalName} -> ${file.url}`);
    });

    res.status(200).json({
      success: true,
      message: `${uploadedFiles.length} file(s) uploaded successfully`,
      files: uploadedFiles,
    });
  } catch (error) {
    logger.error("Upload error:", error);

    // Clean up uploaded files if there's an error
    if (req.files) {
      req.files.forEach((file) => {
        if (fs.existsSync(file.path)) {
          fs.unlinkSync(file.path);
        }
      });
    }

    if (error.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({
        success: false,
        message: "File size too large. Maximum size is 10MB per file.",
      });
    }

    if (error.code === "LIMIT_FILE_COUNT") {
      return res.status(400).json({
        success: false,
        message: "Too many files. Maximum 5 files allowed.",
      });
    }

    res.status(500).json({
      success: false,
      message: error.message || "Failed to upload files",
    });
  }
});

// Route to serve individual files
// Public so <img> tags can load attachments; names contain an unguessable uuid
router.get("/files/:filename", (req, res) => {
  const filename = path.basename(req.params.filename);
  const filePath = path.join(uploadsDir, filename);

  logger.debug(`Attempting to serve file: ${filename}`);
  logger.debug(`Full path: ${filePath}`);

  // Check if file exists
  if (!fs.existsSync(filePath)) {
    logger.debug(`File not found: ${filePath}`);
    return res.status(404).json({
      success: false,
      message: "File not found",
    });
  }

  // Get file stats for additional info
  const stats = fs.statSync(filePath);
  logger.debug(`File found, size: ${stats.size} bytes`);

  // Set appropriate headers based on file type
  const ext = path.extname(filename).toLowerCase();
  const mimeTypes = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".pdf": "application/pdf",
    ".txt": "text/plain",
    ".doc": "application/msword",
    ".docx":
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  };

  const mimeType = mimeTypes[ext] || "application/octet-stream";
  res.setHeader("Content-Type", mimeType);

  // For images, set cache headers
  if (mimeType.startsWith("image/")) {
    res.setHeader("Cache-Control", "public, max-age=31536000"); // 1 year
  }

  // Send the file
  res.sendFile(filePath, (err) => {
    if (err) {
      logger.error(`Error sending file ${filename}:`, err);
      if (!res.headersSent) {
        res.status(500).json({
          success: false,
          message: "Error serving file",
        });
      }
    } else {
      logger.debug(`File served successfully: ${filename}`);
    }
  });
});

// Route to delete a file
router.delete("/files/:filename", protect, (req, res) => {
  const filename = path.basename(req.params.filename);
  const filePath = resolveUserUpload(filename, req.user.id);

  if (!filePath) {
    return res.status(404).json({
      success: false,
      message: "File not found",
    });
  }

  try {
    fs.unlinkSync(filePath);
    logger.debug(`File deleted: ${filename}`);
    res.json({
      success: true,
      message: "File deleted successfully",
    });
  } catch (error) {
    logger.error(`Error deleting file ${filename}:`, error);
    res.status(500).json({
      success: false,
      message: "Error deleting file",
    });
  }
});

export default router;
