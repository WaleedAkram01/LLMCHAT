import crypto from "node:crypto";

// Encrypts provider API keys at rest with AES-256-GCM.
// Stored format: "enc:v1:<iv>:<authTag>:<ciphertext>" (base64 parts).
// Values without the prefix are legacy plaintext and are returned as-is, so
// existing rows keep working until scripts/encryptModelKeys.js is run.
const PREFIX = "enc:v1:";

const encryptionKey = () => {
  const secret = process.env.KEY_ENCRYPTION_SECRET;
  return secret ? crypto.createHash("sha256").update(secret).digest() : null;
};

export const isEncrypted = (value) =>
  typeof value === "string" && value.startsWith(PREFIX);

export const encryptSecret = (plain) => {
  const key = encryptionKey();
  if (!key || !plain || isEncrypted(plain)) return plain;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + [iv, tag, ciphertext].map((b) => b.toString("base64")).join(":");
};

export const decryptSecret = (stored) => {
  if (!isEncrypted(stored)) return stored;
  const key = encryptionKey();
  if (!key) {
    throw new Error("KEY_ENCRYPTION_SECRET is required to decrypt stored API keys");
  }
  const [iv, tag, ciphertext] = stored
    .slice(PREFIX.length)
    .split(":")
    .map((part) => Buffer.from(part, "base64"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
};
