import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { toDbDate } from "@/lib/dates";

export const dynamic = "force-dynamic";
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const zodMessage = (err: unknown): string =>
  err instanceof z.ZodError ? (err.issues[0]?.message ?? "invalid request body") : "invalid request body";

// Append-only: each manual observation is a NEW row. Nothing is overwritten, so
// the set of rows is the competitor's price history — a byproduct of the admin
// logging prices, with no scheduled job.
const observationSchema = z.object({
  amountMinor: z
    .number({ invalid_type_error: "amount must be a number" })
    .int("amount must be a whole number of minor units")
    .min(1, "amount must be greater than zero")
    .max(100_000_00, "amount is too large"),
  currency: z.string().min(1).max(8),
  observedOn: z.string().regex(ISO, "observedOn must be a YYYY-MM-DD date"),
  note: z.string().max(300).nullable().optional(),
});

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  const { id } = await ctx.params;

  const competitor = await prisma.competitor.findUnique({ where: { id }, select: { id: true } });
  if (!competitor) return NextResponse.json({ error: "competitor not found" }, { status: 404 });

  let body: z.infer<typeof observationSchema>;
  try {
    body = observationSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json({ error: zodMessage(err) }, { status: 400 });
  }

  if (body.observedOn > new Date().toISOString().slice(0, 10)) {
    return NextResponse.json({ error: "observedOn cannot be in the future" }, { status: 400 });
  }

  const obs = await prisma.competitorPriceObservation.create({
    data: {
      competitorId: id,
      amountMinor: body.amountMinor,
      currency: body.currency.toUpperCase(),
      observedOn: toDbDate(body.observedOn),
      note: body.note ?? null,
    },
  });
  return NextResponse.json({ observation: { id: obs.id } }, { status: 201 });
}
