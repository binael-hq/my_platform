"use client";

/**
 * Small view building blocks shared by every shopping screen. COPIED from the
 * shifts tool's `views/shared.tsx` (decision: copy, don't share — as shifts did
 * from orders), cut to what the shopping screens use, re-keyed to `shopping.*`
 * i18n and the tool's amber accent. Design-system utilities + i18n only.
 */
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { useI18n, type MessageKey } from "@/i18n";
import type { IntentResult } from "@/cortex/actions";
import { ChevronIcon, CloseIcon, ComposeIcon, InfoIcon, PlusIcon } from "@/components/icons";

/** The failure codes a write can come back with (from {@link IntentResult}). */
export type WriteErrorCode = Extract<IntentResult, { ok: false }>["code"];

export const inputClass =
  "w-full rounded-md bg-screen px-sm py-sm type-body text-ink outline-none placeholder:text-muted";
export const invalidRing = "ring-1 ring-danger";

/** Muted placeholder block (token colour; static for reduced-motion users). */
export const SKELETON = "rounded-md bg-hairline motion-safe:animate-pulse";

/** True while mounted — guards setState after an await (StrictMode-safe re-arm). */
export function useMounted() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}

/**
 * Said by a screen reader while a part of the screen loads — the skeletons
 * themselves are `aria-hidden`, so without this the screen was silent.
 */
export function LoadingAnnouncement() {
  const { t } = useI18n();
  // Mounted empty, then filled: many screen readers (VoiceOver especially)
  // skip a live region that appears with its text already in it.
  const [text, setText] = useState("");
  useEffect(() => {
    const id = window.setTimeout(() => setText(t("shopping.loading")), 100);
    return () => window.clearTimeout(id);
  }, [t]);
  return (
    <p role="status" className="sr-only">
      {text}
    </p>
  );
}

/** "Try again" under a "Couldn't load" message — runs the failed read again. */
export function RetryButton({ onRetry }: { onRetry: () => Promise<unknown> }) {
  const { t } = useI18n();
  // A failed query stays "error" while it retries, so the screen itself shows
  // nothing: the button says "Loading…" until the retry ends.
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      onClick={(e) => {
        // The Home card sits inside a <Link>: retrying must not open the tool.
        e.preventDefault();
        e.stopPropagation();
        if (busy) return;
        setBusy(true);
        void onRetry().finally(() => setBusy(false));
      }}
      aria-disabled={busy}
      className="shrink-0 rounded-pill bg-hairline px-md py-xs type-label text-ink interactive motion-safe:active:scale-[0.97] aria-disabled:opacity-60"
    >
      {t(busy ? "shopping.loading" : "shopping.retry")}
    </button>
  );
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Focus for a modal panel (Modal / Dialog): on open it moves INTO the panel
 * (unless a field inside already took it — children's autofocus effects run
 * first), Tab / Shift+Tab stay inside, and on close it returns to where it was
 * before the panel opened. The keydown listener sits on the panel's own DOM
 * node, so a second panel portalled to <body> (New type from New list) is
 * never trapped by the first.
 */
function useDialogFocus(panelRef: RefObject<HTMLElement | null>) {
  // Read during the FIRST render — before any child effect moves focus.
  const [returnTo] = useState<HTMLElement | null>(() =>
    typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null),
  );
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    if (!panel.contains(document.activeElement)) panel.focus();
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Tab" || !panel) return;
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.offsetParent !== null,
      );
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) {
        e.preventDefault();
        return;
      }
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
    panel.addEventListener("keydown", onKeyDown);
    return () => {
      panel.removeEventListener("keydown", onKeyDown);
      // Back to the opener — if it is still on the screen.
      if (returnTo && returnTo !== document.body && returnTo.isConnected) returnTo.focus();
    };
  }, [panelRef, returnTo]);
}

/** Back button + title (+ optional subtitle and trailing action). */
export function ToolHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  const { t, dir } = useI18n();
  const router = useRouter();
  return (
    <div className="flex items-center gap-xs">
      <button
        type="button"
        onClick={() => router.back()}
        aria-label={t("common.back")}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-card text-ink interactive motion-safe:active:scale-[0.97]"
      >
        <ChevronIcon style={{ transform: dir === "rtl" ? "scaleX(-1)" : undefined }} />
      </button>
      <div className="flex min-w-0 flex-1 flex-col">
        {subtitle ? <span className="truncate type-label text-muted">{subtitle}</span> : null}
        <h1 className="truncate type-title text-ink">{title}</h1>
      </div>
      {action}
    </div>
  );
}

/** Filled accent pill used for every "add" action. */
export function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="shrink-0 rounded-pill bg-app-amber px-md py-xs type-label text-on-fill interactive motion-safe:active:scale-[0.97]"
    >
      {label}
    </button>
  );
}

/**
 * Header "add" as a round ＋ — the filled circle in the tool's accent that the
 * orders / tasks Home cards use, at the header's 40px button size. `label` is
 * what a screen reader hears.
 */
export function IconAddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-app-amber text-on-fill interactive motion-safe:active:scale-[0.97]"
    >
      <PlusIcon width={20} height={20} />
    </button>
  );
}

/** The honest write-failure banner: denied/unavailable vs failed. */
export function WriteErrorBanner({ code }: { code: WriteErrorCode | null }) {
  const { t } = useI18n();
  if (!code) return null;
  return (
    <p
      role="alert"
      className="flex items-start gap-xs rounded-md bg-danger/10 px-sm py-xs type-label text-danger"
    >
      <InfoIcon width={18} height={18} aria-hidden className="mt-2xs shrink-0" />
      <span>{t(code === "failed" ? "shopping.errorFailed" : "shopping.errorDenied")}</span>
    </p>
  );
}

/** A centred empty/info card with an optional action under it. */
export function EmptyCard({
  titleKey,
  hintKey,
  action,
}: {
  titleKey: MessageKey;
  hintKey?: MessageKey;
  action?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center justify-center gap-xs rounded-lg bg-card px-lg py-2xl text-center">
      <p className="type-heading text-ink">{t(titleKey)}</p>
      {hintKey ? <p className="max-w-[28ch] type-label text-muted">{t(hintKey)}</p> : null}
      {action ? <div className="pt-xs">{action}</div> : null}
    </div>
  );
}

/** Row trailing actions: edit, then a two-tap delete (arm → confirm). */
export function RowActions({
  itemName,
  onEdit,
  confirming,
  onArmDelete,
  onConfirmDelete,
  disabled,
}: {
  /** What the buttons act on — a screen reader hears "Edit: <name>", not
   *  just "Edit" on every row (same pattern as the row's "Mark as bought: …"). */
  itemName: string;
  onEdit: () => void;
  confirming: boolean;
  onArmDelete: () => void;
  onConfirmDelete: () => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const named = (key: MessageKey) => `${t(key)}: ${itemName}`;
  // ✕ is replaced by "Delete?" — move the focus there, or it is lost.
  const confirmRef = useRef<HTMLButtonElement>(null);
  // ... and back to ✕ when "Delete?" disarms (timer / tap elsewhere) while it
  // had the focus — it is removed, and the focus would fall to the page.
  const armRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
    else if (wasConfirming.current && (!document.activeElement || document.activeElement === document.body)) {
      armRef.current?.focus();
    }
    wasConfirming.current = confirming;
  }, [confirming]);
  return (
    <>
      <button
        type="button"
        aria-label={named("shopping.edit")}
        // ListScreen returns the focus here when the inline edit closes.
        data-row-edit=""
        onClick={onEdit}
        disabled={disabled}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-hairline text-muted interactive motion-safe:active:scale-[0.97]"
      >
        <ComposeIcon width={16} height={16} />
      </button>
      {confirming ? (
        <button
          ref={confirmRef}
          type="button"
          // The screen disarms "Delete?" on a tap anywhere ELSE (ListScreen).
          data-confirm-delete=""
          aria-label={named("shopping.confirmDelete")}
          onClick={onConfirmDelete}
          disabled={disabled}
          className="shrink-0 rounded-pill bg-danger px-sm py-2xs type-caption text-on-fill interactive motion-safe:active:scale-[0.97]"
        >
          {t("shopping.confirmDelete")}
        </button>
      ) : (
        <button
          ref={armRef}
          type="button"
          aria-label={named("shopping.delete")}
          onClick={onArmDelete}
          disabled={disabled}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-hairline text-muted interactive motion-safe:active:scale-[0.97]"
        >
          <CloseIcon width={16} height={16} />
        </button>
      )}
    </>
  );
}

/**
 * Modal shell — same overlay chrome and z-index as shifts' Modal (scrim at
 * z-[70] clears the TabBar; tap on the scrim or Escape closes). The panel is a
 * <form>, so Enter submits.
 */
export function Modal({
  title,
  onClose,
  onSubmit,
  children,
}: {
  title: string;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  children: ReactNode;
}) {
  // Announced as a dialog named by its title, like {@link Dialog}.
  const titleId = useId();
  const panelRef = useRef<HTMLFormElement>(null);
  useDialogFocus(panelRef);
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="ds-backdrop fixed inset-0 z-[70] flex items-center justify-center bg-scrim p-md"
      onClick={onClose}
    >
      <form
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="ds-panel flex outline-none max-h-full w-[min(100%,24rem)] flex-col gap-sm overflow-y-auto rounded-xl bg-card p-lg shadow-lifted"
      >
        <h2 id={titleId} className="type-heading text-ink">{title}</h2>
        {children}
      </form>
    </div>
  );
}

/**
 * Same overlay chrome as {@link Modal}, but the panel is a plain <div> — for a
 * confirmation (no form).
 */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogFocus(panelRef);
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="ds-backdrop fixed inset-0 z-[70] flex items-center justify-center bg-scrim p-md"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="ds-panel flex outline-none max-h-full w-[min(100%,24rem)] flex-col gap-sm overflow-y-auto rounded-xl bg-card p-lg shadow-lifted"
      >
        <h2 className="type-heading text-ink">{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** Primary + cancel buttons for a modal or inline form. */
export function FormActions({
  submitLabel,
  onCancel,
  submitting,
}: {
  submitLabel: string;
  onCancel: () => void;
  submitting: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="flex gap-sm pt-xs">
      <button
        type="submit"
        disabled={submitting}
        className="flex-1 rounded-md bg-app-amber py-sm type-label text-on-fill interactive motion-safe:active:scale-[0.97]"
      >
        {submitLabel}
      </button>
      <button
        type="button"
        onClick={onCancel}
        disabled={submitting}
        className="flex-1 rounded-md bg-hairline py-sm type-label text-ink interactive motion-safe:active:scale-[0.97]"
      >
        {t("shopping.cancel")}
      </button>
    </div>
  );
}

/** A labelled text input with optional required marker and inline error. */
export function TextField({
  label,
  value,
  onChange,
  placeholder,
  maxLength,
  required,
  error,
  inputRef,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  maxLength: number;
  required?: boolean;
  error?: string | null;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  return (
    <label className="flex flex-col gap-2xs type-label text-muted">
      <span>
        {label}
        {required ? (
          <>
            {" "}
            <span aria-hidden="true" className="text-danger">
              *
            </span>
          </>
        ) : null}
      </span>
      <input
        ref={inputRef}
        type="text"
        className={error ? `${inputClass} ${invalidRing}` : inputClass}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
        aria-required={required ? "true" : undefined}
        aria-invalid={error ? true : undefined}
      />
      {error ? (
        <span role="alert" className="type-caption text-danger">
          {error}
        </span>
      ) : null}
    </label>
  );
}
