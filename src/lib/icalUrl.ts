import { assertSafeUrl } from "@/lib/net/ssrf";
import { seal, maskUrl } from "@/lib/crypto";

/** Validate + seal an iCal import URL for storage. Throws SsrfBlockedError if unsafe. */
export async function prepareIcalUrl(raw: string): Promise<{
  icalImportUrlEnc: Uint8Array<ArrayBuffer>;
  icalImportUrlIv: Uint8Array<ArrayBuffer>;
  icalImportUrlTag: Uint8Array<ArrayBuffer>;
  icalImportUrlHint: string;
}> {
  const url = raw.trim();
  await assertSafeUrl(url);
  const sealed = seal(url);
  return {
    icalImportUrlEnc: sealed.enc,
    icalImportUrlIv: sealed.iv,
    icalImportUrlTag: sealed.tag,
    icalImportUrlHint: maskUrl(url),
  };
}
