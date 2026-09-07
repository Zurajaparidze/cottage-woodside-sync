import { z } from "zod";

/** The exact JSON shape the AI must return. Anything else is rejected. */
export const briefOutputSchema = z.object({
  headline: z.string().min(1).max(160),
  topActions: z
    .array(
      z.object({
        text: z.string().min(1).max(240),
        recommendationId: z.string().nullable(),
      }),
    )
    .max(3),
  opportunitySummary: z.string().min(1).max(500),
  freshnessNote: z.string().min(1).max(240),
});

export type BriefOutput = z.infer<typeof briefOutputSchema>;
