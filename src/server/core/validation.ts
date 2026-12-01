import { z } from "zod";

// A free-text field: surrounding whitespace is trimmed before the length check (so "   "
// is rejected, not saved as a blank title), inner runs of whitespace collapse to one space,
// and it must contain at least one letter or digit.
export const text = (min: number, max: number) =>
  z
    .string()
    .transform((s) => s.trim().replace(/[^\S\n]+/g, " "))
    .pipe(
      z
        .string()
        .min(min, `Must be at least ${min} character${min === 1 ? "" : "s"} (not counting spaces)`)
        .max(max)
        .regex(/[\p{L}\p{N}]/u, "Must contain at least one letter or number"),
    );
