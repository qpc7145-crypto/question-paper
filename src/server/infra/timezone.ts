// The institution's time zone, for times printed on documents (the browser UI uses the
// viewer's own clock). Set APP_TIME_ZONE to an IANA name; Pakistan Standard Time by default.
export const APP_TIME_ZONE = (() => {
  const tz = process.env.APP_TIME_ZONE || "Asia/Karachi";
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return tz;
  } catch {
    console.error(`[time] APP_TIME_ZONE "${tz}" is not a valid IANA time zone; using UTC`);
    return "UTC";
  }
})();

function fmt(d: Date, timeZone: string, withZone: boolean) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    ...(withZone && { timeZoneName: "short" }),
  }).format(d).replace(",", "");
}

// "30 Nov 2026 15:25 GMT+5 (10:25 UTC)": local time as shown in the app, plus UTC, so a copy
// can be matched against the access log in either.
export function localAndUtc(d: Date) {
  const local = fmt(d, APP_TIME_ZONE, true);
  if (APP_TIME_ZONE === "UTC") return local;
  const utc = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  return `${local} (${utc} UTC)`;
}
