// npm run gen-secrets
// Prints ready-to-paste values for the three .env secrets.
import { randomBytes } from "node:crypto";

console.log(`AUTH_SECRET="${randomBytes(32).toString("base64")}"`);
console.log(`ENCRYPTION_KEY="${randomBytes(32).toString("base64")}"`);
console.log(`CRON_SECRET="${randomBytes(32).toString("hex")}"`);
