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
 * without an email — so a typo ("dana.gmail.com") shows up as "email missing"
 * for the manager to fix, instead of silently disappearing.
 */
import { normalizeIsraeliMobile } from "@/lib/israeli-phone";

/** The most rows one bulk add takes. */
export const BULK_MAX_ROWS = 20;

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
      if (!email && piece.includes("@")) email = piece;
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

export type RowProblem = "emailMissing" | "emailInvalid" | "phoneInvalid" | null;

/** What is wrong with a row before it is sent, or null. An all-empty row is not checked. */
export function rowProblem(row: BulkRow): RowProblem {
  const email = row.email.trim();
  if (!email) return "emailMissing";
  if (!EMAIL_RE.test(email)) return "emailInvalid";
  if (row.phone.trim() && !normalizeIsraeliMobile(row.phone)) return "phoneInvalid";
  return null;
}

export function isBlankRow(row: BulkRow): boolean {
  return !row.name.trim() && !row.email.trim() && !row.phone.trim();
}
