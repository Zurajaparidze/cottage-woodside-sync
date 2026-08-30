// AES-256-GCM sealing for the iCal import URLs stored in ListingMapping.
// The key comes from ENCRYPTION_KEY (base64, 32 bytes). Ciphertext, IV and auth
// tag are stored as separate Bytes columns (Prisma Bytes === Uint8Array).
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "@/lib/env";

const KEY = Buffer.from(env.ENCRYPTION_KEY, "base64");
const ALGO = "aes-256-gcm";

export interface Sealed {
  enc: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
  tag: Uint8Array<ArrayBuffer>;
}

const copy = (b: Uint8Array): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(b.length);
  out.set(b);
  return out;
};

export function seal(plaintext: string): Sealed {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, KEY, iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { enc: copy(enc), iv: copy(iv), tag: copy(tag) };
}

export function open(sealed: Sealed): string {
  const decipher = createDecipheriv(ALGO, KEY, sealed.iv);
  decipher.setAuthTag(sealed.tag);
  return Buffer.concat([decipher.update(sealed.enc), decipher.final()]).toString("utf8");
}

/** A display-safe rendering of a URL: scheme, host and the last few path chars only. */
export function maskUrl(url: string): string {
  try {
    const u = new URL(url);
    const tail = u.pathname.length > 6 ? `…${u.pathname.slice(-6)}` : u.pathname;
    return `${u.protocol}//${u.host}/${tail}`;
  } catch {
    return "…";
  }
}
