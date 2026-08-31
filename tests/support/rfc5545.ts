/** Minimal structural RFC 5545 validator for feeds we generate. Throws on violation. */
export function assertRfc5545(body: string): void {
  const errs: string[] = [];

  if (!body.startsWith("BEGIN:VCALENDAR")) errs.push("must start with BEGIN:VCALENDAR");
  if (!body.trimEnd().endsWith("END:VCALENDAR")) errs.push("must end with END:VCALENDAR");
  if (/[^\r]\n/.test(body) || /^\n/.test(body)) errs.push("contains a bare LF (lines must be CRLF)");

  const lines = body.split("\r\n");
  if (lines.length < 4) errs.push("too few CRLF-separated lines");
  for (const line of lines) {
    if (Buffer.byteLength(line, "utf8") > 75) {
      errs.push(`content line exceeds 75 octets: ${JSON.stringify(line.slice(0, 40))}…`);
    }
  }

  const names = new Set(lines.filter((l) => !/^[ \t]/.test(l)).map((l) => l.split(/[:;]/, 1)[0]));
  for (const req of ["VERSION", "PRODID"]) if (!names.has(req)) errs.push(`missing calendar property ${req}`);

  const vevents = body.split("BEGIN:VEVENT").slice(1).map((s) => s.split("END:VEVENT")[0] ?? "");
  for (const [i, ev] of vevents.entries()) {
    const g = "\r\n" + ev;
    if (!/\r\nUID:/.test(g)) errs.push(`VEVENT #${i + 1} missing UID`);
    if (!/\r\nDTSTART[:;]/.test(g)) errs.push(`VEVENT #${i + 1} missing DTSTART`);
    const s = ev.match(/DTSTART[^:\r\n]*:(\d{8})/)?.[1];
    const e = ev.match(/DTEND[^:\r\n]*:(\d{8})/)?.[1];
    if (s && e && e <= s) errs.push(`VEVENT #${i + 1}: DTEND ${e} not after DTSTART ${s}`);
  }

  if (errs.length) throw new Error("RFC 5545 violations:\n - " + errs.join("\n - "));
}
