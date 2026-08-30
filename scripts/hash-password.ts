// npm run hash-password -- 'your password here'
// Prints an argon2id hash for ADMIN_PASSWORD_HASH in .env.
import { hash } from "@node-rs/argon2";

const pw = process.argv[2];
if (!pw) {
  console.error("usage: npm run hash-password -- 'your password here'");
  process.exit(1);
}

const digest = await hash(pw, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
console.log(digest);
