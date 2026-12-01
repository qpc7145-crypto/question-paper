"use client";
import { useEffect, useRef, useState } from "react";

export const CNIC_HINT = "Use 12345-1234567-1 (13 digits)";
const CNIC_RE = /^\d{5}-\d{7}-\d$/;

// Puts the dashes in as you type, so "35202 1234567 1", "3520212345671" or "35202.1234567.1"
// all become 35202-1234567-1.
export function formatCnic(raw: string) {
  const d = raw.replace(/\D/g, "").slice(0, 13);
  if (d.length <= 5) return d;
  if (d.length <= 12) return `${d.slice(0, 5)}-${d.slice(5)}`;
  return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
}

export function cnicError(value: string) {
  if (!value) return "Enter the CNIC";
  return CNIC_RE.test(value) ? null : `${CNIC_HINT}. ${value.replace(/\D/g, "").length} of 13 digits entered.`;
}

// CNIC field with the format checked while typing. The error shows once the user has left the
// field (or tried to submit), and the browser's own popup says the same, not a generic message.
export function CnicInput({ value, onChange, className = "input" }: { value: string; onChange: (v: string) => void; className?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [touched, setTouched] = useState(false);
  const error = cnicError(value);
  useEffect(() => ref.current?.setCustomValidity(error ?? ""), [error]);
  return (
    <>
      <input
        ref={ref}
        className={`${className} ${touched && error ? "border-red-400 focus:border-red-500 focus:ring-red-200" : ""}`}
        required
        inputMode="numeric"
        autoComplete="off"
        placeholder="35202-1234567-1"
        maxLength={15}
        value={value}
        aria-invalid={touched && !!error}
        onChange={(e) => onChange(formatCnic(e.target.value))}
        onBlur={() => setTouched(true)}
        onInvalid={() => setTouched(true)}
      />
      <span className={`mt-1 block text-xs ${touched && error ? "text-red-600" : "text-muted"}`}>{touched && error ? error : CNIC_HINT}</span>
    </>
  );
}
