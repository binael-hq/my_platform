/**
 * Staff bulk add — the pure part: turning a pasted list into rows, and checking
 * a row. No React, no server; AddScreen's bulk mode uses it, and the server
 * re-checks every row through `staff.add_member` anyway.
 *
 * A pasted list: one employee per line. Each line is split on tab, comma or
 * semicolon (a copy from Excel / Google Sheets / WhatsApp); every piece is read
 * by WHAT IT LOOKS LIKE, not its position: a piece with "@" is the email, a
 * piece that is an Israeli mobile is the phone, everything else joins into the
 * name. Empty lines are skipped. The FIRST line is skipped when it has no email
 * and no phone (a header: "שם, אימייל, טלפון"). Any other line becomes a row even
 * without an email or phone — so it shows up with its problem for the manager to
 * fix, instead of silently disappearing. A piece that looks like an address but
 * lacks its "@" ("dana.gmail.com") is taken as the email, so it is flagged as an
 * invalid email instead of the row being added by phone alone.
 */
import { normalizeIsraeliMobile } from "@/lib/israeli-phone";
import { isInternalStaffEmail } from "@/lib/staff-email";

/** The most rows one bulk add takes. */
export const BULK_MAX_ROWS = 20;

/** An address missing its "@": Latin, no spaces, ending in a common mail domain
 * ending ("dana.gmail.com", "yossi.walla.co.il"). A name like "J.Smith" or
 * "Dr.Cohen" does not match, so it stays a name. */
const LOOKS_LIKE_ADDRESS = /^[\w.+-]+\.(com|net|org|co\.il|org\.il|net\.il|co|il|io|me)$/i;

export interface BulkRow {
  name: string;
  email: string;
  phone: string;
}

export const EMPTY_ROW: BulkRow = { name: "", email: "", phone: "" };

/** Rows from pasted text (at most {@link BULK_MAX_ROWS}; `truncated` says more were cut). */
export function parseBulkText(text: string): { rows: BulkRow[]; truncated: boolean } {
  const rows: BulkRow[] = [];
  let first = true;
  for (const line of text.split(/\r?\n/)) {
    const pieces = line
      .split(/[\t,;]/)
      .map((p) => p.trim())
      .filter((p) => p !== "");
    if (pieces.length === 0) continue;
    let email = "";
    let phone = "";
    const nameParts: string[] = [];
    for (const piece of pieces) {
      // "@" — or an address missing its "@" ("dana.gmail.com"): kept as the email
      // so the row is flagged, not added by its phone under a garbled name.
      if (!email && (piece.includes("@") || LOOKS_LIKE_ADDRESS.test(piece))) email = piece;
      else if (!phone && normalizeIsraeliMobile(piece)) phone = piece;
      else nameParts.push(piece);
    }
    const isHeader = first && !email && !phone;
    first = false;
    if (isHeader) continue;
    rows.push({ name: nameParts.join(" "), email, phone });
  }
  return { rows: rows.slice(0, BULK_MAX_ROWS), truncated: rows.length > BULK_MAX_ROWS };
}

/** Same shape as the server's check (logic.ts / packages/auth); the server decides. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type RowProblem = "contactMissing" | "emailInvalid" | "phoneInvalid" | null;

/** What is wrong with a row before it is sent, or null. An all-empty row is not
 * checked. An email OR a valid phone is enough (no email → internal address, #48);
 * an address in the internal staff domain is never typed by hand. */
export function rowProblem(row: BulkRow): RowProblem {
  const email = row.email.trim();
  const phone = row.phone.trim();
  if (!email && !phone) return "contactMissing";
  if (email && (!EMAIL_RE.test(email) || isInternalStaffEmail(email))) return "emailInvalid";
  if (phone && !normalizeIsraeliMobile(phone)) return "phoneInvalid";
  return null;
}

export function isBlankRow(row: BulkRow): boolean {
  return !row.name.trim() && !row.email.trim() && !row.phone.trim();
}
