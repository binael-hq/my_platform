"use client";

/**
 * The spaces fan (ARCHITECTURE.md #74). A long-press on the Home tab opens it:
 * the user's spaces as small floating word-buttons on a quarter-circle arc
 * around Home (lib/space-fan.ts places them), "כללי" straight above Home, the
 * rest down the arc, "+" last. The active space is in the accent color.
 *
 * NO backdrop and no screen-covering layer: the words float over the page, and
 * a tap anywhere else (a document listener, as BarMenu does) or Escape closes
 * the fan. A tap on a space switches to it through the server-checked
 * `switchSpace`, then a full load of "/" — the same way the Organizations
 * screen switches (#30). "+" opens the small create panel; a long-press on a
 * business its user manages opens the rename panel. "כללי" is never renamed.
 *
 * Rendered in a portal on <body>: a zero-size fixed root (it covers nothing)
 * whose words and panels are each `fixed`, so no scrolling or clipping
 * ancestor of the tab bar can trap them.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusIcon } from "@/components/icons";
import { useI18n, type MessageKey } from "@/i18n";
import { fanLayout, FAN_DEFAULTS } from "@/lib/space-fan";
import { listMySpaces, renameSpace, switchSpace } from "@/lib/spaces.actions";
import type { MySpace } from "@/lib/spaces-core";
import { useLongPress } from "@/lib/use-long-press";
import { CreateSpacePanel, NamePanel } from "./SpacePanel";

import { MY_SPACES_KEY } from "@/lib/shell-layout";
export { MY_SPACES_KEY };

/** Where the fan grows from: Home's icon center, in viewport px. */
export interface FanAnchor {
  x: number;
  y: number;
}

const EDGE = 8;
const WORD =
  "flex max-w-[9rem] items-center justify-center whitespace-nowrap rounded-pill border px-md type-label shadow-lifted touch-manipulation interactive motion-safe:active:scale-[0.97] select-none [-webkit-touch-callout:none]";

type Panel = { kind: "create" } | { kind: "rename"; space: MySpace } | null;

const RENAME_ERRORS: Record<string, MessageKey> = {
  empty: "spaces.errorEmpty",
  tooLong: "spaces.errorTooLong",
  nameExists: "spaces.errorNameExists",
  notAllowed: "spaces.errorNotAllowed",
  failed: "spaces.errorFailed",
};

export function SpaceFan({
  anchor,
  onClose,
  focusFirst = false,
}: {
  anchor: FanAnchor;
  onClose: () => void;
  /** Opened from the keyboard: move the focus into the fan once it is placed. */
  focusFirst?: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: MY_SPACES_KEY, queryFn: listMySpaces, staleTime: 30_000, retry: 1 });
  const spaces = query.data?.spaces ?? [];
  const activeOrgId = query.data?.activeOrgId;

  const [panel, setPanel] = useState<Panel>(null);
  const [switching, setSwitching] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLElement | null>>([]);
  const [widths, setWidths] = useState<number[] | null>(null);

  const labels = [...spaces.map((s) => (s.personal ? t("spaces.general") : s.name)), "+"];
  const labelsKey = labels.join("\u0000");

  // Measure every word once its text is known, BEFORE paint (no jump), then
  // place them with the real widths.
  useLayoutEffect(() => {
    if (!query.data) return;
    setWidths(itemRefs.current.slice(0, labels.length).map((el) => el?.offsetWidth ?? 40));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- labelsKey stands for labels
  }, [labelsKey, query.data]);

  // From the keyboard: once placed, focus the active space (else the first).
  const focused = useRef(false);
  useEffect(() => {
    if (!focusFirst || !widths || focused.current) return;
    focused.current = true;
    const list = query.data?.spaces ?? [];
    const i = Math.max(0, list.findIndex((s) => s.id === query.data?.activeOrgId));
    itemRefs.current[i]?.focus();
  }, [focusFirst, widths, query.data]);

  // The on-screen keyboard (a name panel's field is focused) shrinks the
  // visual viewport without moving `fixed` elements: track how much of the
  // bottom it covers, so the panel stays above it.
  const [keyboard, setKeyboard] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const measure = () => setKeyboard(Math.max(0, window.innerHeight - (vv.offsetTop + vv.height)));
    measure();
    vv.addEventListener("resize", measure);
    vv.addEventListener("scroll", measure);
    return () => {
      vv.removeEventListener("resize", measure);
      vv.removeEventListener("scroll", measure);
    };
  }, []);

  // Close on a tap outside the fan and its panel, and on Escape.
  useEffect(() => {
    function onPointerDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) onClose();
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (panel) setPanel(null);
        else onClose();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose, panel]);

  const vw = typeof document === "undefined" ? 0 : document.documentElement.clientWidth;
  const vh = typeof window === "undefined" ? 0 : window.innerHeight;
  // Home sits on one side of the bar; the arc grows toward the other.
  const toward = anchor.x > vw / 2 ? -1 : 1;
  const slots = widths ? fanLayout(widths) : null;

  const place = (i: number): CSSProperties => {
    const s = slots?.[i];
    const w = widths?.[i] ?? 0;
    // `position` inline: `.interactive` sets `position: relative` from an
    // unlayered rule, which beats Tailwind's layered `fixed` class.
    if (!s) return { position: "fixed", left: 0, top: 0, visibility: "hidden" };
    const cx = anchor.x + toward * s.dx;
    const left = Math.min(Math.max(cx - w / 2, EDGE), vw - EDGE - w);
    return { position: "fixed", left, top: anchor.y + s.dy - FAN_DEFAULTS.itemHeight / 2, height: FAN_DEFAULTS.itemHeight };
  };

  const goTo = async (space: MySpace) => {
    if (switching) return;
    if (space.id === activeOrgId) {
      onClose();
      return;
    }
    setFailed(false);
    setSwitching(space.id);
    const res = await switchSpace(space.id).catch(() => ({ ok: false as const }));
    if (res.ok) {
      window.location.assign("/");
      return;
    }
    setSwitching(null);
    setFailed(true);
  };

  const rename = async (space: MySpace, name: string): Promise<MessageKey | null> => {
    const res = await renameSpace(space.id, name).catch(() => ({ ok: false as const, error: "failed" as const }));
    if (!res.ok) return RENAME_ERRORS[res.error] ?? "spaces.errorFailed";
    await qc.invalidateQueries({ queryKey: MY_SPACES_KEY });
    setPanel(null);
    router.refresh();
    return null;
  };

  // The panel floats above the fan's top word, kept on screen.
  const topSlot = slots ? Math.min(...slots.map((s) => s.dy)) : -FAN_DEFAULTS.radius;
  const panelStyle: CSSProperties = {
    position: "fixed",
    bottom: Math.max(vh - (anchor.y + topSlot - FAN_DEFAULTS.itemHeight / 2) + EDGE, keyboard + EDGE),
    [toward < 0 ? "right" : "left"]: EDGE * 2,
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <div ref={rootRef} role="menu" aria-label={t("spaces.fanLabel")} className="fixed left-0 top-0 z-[60] h-0 w-0">
      {!query.data ? (
        // Still loading, or the read failed: one small word where "כללי"
        // will be, so the long-press visibly did something.
        <p
          role="status"
          style={{
            position: "fixed",
            top: anchor.y - FAN_DEFAULTS.radius - FAN_DEFAULTS.itemHeight / 2,
            [toward < 0 ? "right" : "left"]: EDGE,
          }}
          className={`rounded-pill border border-hairline bg-card px-md py-2xs type-label shadow-lifted ${
            query.isError ? "text-danger" : "text-muted"
          }`}
        >
          {t(query.isError ? "spaces.loadFailed" : "spaces.loading")}
        </p>
      ) : null}
      {query.data
        ? spaces.map((space, i) => (
            <FanWord
              key={space.id}
              refCb={(el) => {
                itemRefs.current[i] = el;
              }}
              style={place(i)}
              label={labels[i]!}
              active={space.id === activeOrgId}
              busy={switching === space.id}
              onTap={() => void goTo(space)}
              onLongPress={
                !space.personal && space.isAdmin ? () => setPanel({ kind: "rename", space }) : undefined
              }
            />
          ))
        : null}
      {query.data ? (
        <button
          ref={(el) => {
            itemRefs.current[spaces.length] = el;
          }}
          type="button"
          role="menuitem"
          aria-label={t("spaces.newSpace")}
          style={{ ...place(spaces.length), width: FAN_DEFAULTS.itemHeight, padding: 0 }}
          onClick={() => setPanel({ kind: "create" })}
          className={`${WORD} border-hairline bg-card text-ink`}
        >
          <PlusIcon width={18} height={18} />
        </button>
      ) : null}

      {failed ? (
        <p
          role="status"
          style={panelStyle}
          className="fixed rounded-pill bg-card px-md py-2xs type-caption text-danger shadow-lifted"
        >
          {t("spaces.switchFailed")}
        </p>
      ) : null}

      {panel?.kind === "create" ? (
        <CreateSpacePanel
          onCancel={() => setPanel(null)}
          style={panelStyle}
        />
      ) : null}
      {panel?.kind === "rename" ? (
        <NamePanel
          key={panel.space.id}
          title={t("spaces.renameTitle")}
          initialName={panel.space.name}
          submitLabel={t("spaces.save")}
          pendingLabel={t("spaces.saving")}
          onSubmit={(name) => rename(panel.space, name)}
          onCancel={() => setPanel(null)}
          style={panelStyle}
        />
      ) : null}
    </div>,
    document.body,
  );
}

function FanWord({
  refCb,
  style,
  label,
  active,
  busy,
  onTap,
  onLongPress,
}: {
  refCb: (el: HTMLButtonElement | null) => void;
  style: CSSProperties;
  label: string;
  active: boolean;
  busy: boolean;
  onTap: () => void;
  onLongPress?: () => void;
}) {
  // Always on: a long-press on a word that cannot be renamed ("כללי", a
  // business the user does not manage) does nothing — and never counts as a
  // tap, so lifting the finger does not switch spaces.
  const { handlers, guardClick } = useLongPress<HTMLButtonElement>(() => onLongPress?.());
  return (
    <button
      ref={refCb}
      type="button"
      role="menuitemradio"
      aria-checked={active}
      aria-busy={busy || undefined}
      style={style}
      {...handlers}
      onClick={(e) => {
        if (guardClick(e)) return;
        onTap();
      }}
      className={`${WORD} ${
        active ? "border-accent bg-accent text-on-fill" : "border-hairline bg-card text-ink"
      } ${busy ? "opacity-60" : ""}`}
    >
      <span className="truncate">{label}</span>
    </button>
  );
}
