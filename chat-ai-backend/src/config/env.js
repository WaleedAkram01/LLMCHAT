import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ensure we always load the backend root .env, regardless of process cwd
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
