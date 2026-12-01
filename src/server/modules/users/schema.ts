import { z } from "zod";
import { text } from "@/server/core/validation";

const cnic = z.string().trim().regex(/^\d{5}-\d{7}-\d$/, "CNIC must be in the format 12345-1234567-1");
const phone = z.string().trim().regex(/^[+\d][\d\s-]{6,19}$/, "Enter a valid phone number");

// FR-5: Centre Superintendent bio-data, entered by the Superintendent or by the Controller.
export const superintendentSchema = z.object({
  fullName: text(3, 120),
  cnic,
  designation: text(2, 120),
  organization: text(2, 200),
  phone,
  address: text(5, 500),
});

// FR-4 mandatory Setter bio-data.
export const setterBiodataSchema = z.object({
  fullName: text(3, 120),
  cnic,
  qualification: text(2, 200),
  institution: text(2, 200),
  experienceYears: z.number().int().min(0).max(60),
  specialization: text(2, 200),
  phone,
  address: text(5, 500),
  subjectsEligible: text(2, 1000),
});

export const createUserSchema = z.object({
  email: z.string().email(),
  displayName: text(2, 120),
  role: z.enum(["SETTER", "TYPIST", "SUPERINTENDENT"]), // FR-1
  password: z.string().max(200).optional(),
  centreId: z.string().nullable().optional(), // FR-5: link a Superintendent to their centre at creation
});

export const updateUserSchema = z.object({
  isActive: z.boolean().optional(),
  displayName: text(2, 120).optional(),
  unlock: z.boolean().optional(),
});
