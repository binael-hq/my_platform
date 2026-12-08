"use client";

/**
 * The user's OWN list types (stage 2, decision 4A) — the small pieces the
 * screens share:
 *
 *   TypeFormModal     "New type" / "Edit type": a name (unique per user,
 *                     ignoring case) and one of the accent colours (typeColors.ts).
 *   ManageTypesDialog "Manage types" (☰ on "My lists"): each type with rename /
 *                     recolour and delete (confirmed; its lists stay, typeless).
 *   TypeChoices       a row of choices — "No type", each type, "＋ New type" —
 *                     used by the new-list form and the list's type dialog.
 *   ListTypeDialog    "List type" for one list: pick → saved at once.
 *   TypeDot           the type's colour as a small dot.
 *
 * Every write patches the shared types cache (SHOPPING_TYPES_KEY), so "My
 * lists", its filter and the Home card follow at once. None of this renders
 * while types are unavailable (tables not migrated) — the callers check
 * `available` first.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n, type MessageKey } from "@/i18n";
import { runIntentAction } from "@/cortex/actions";
import { CheckIcon, CloseIcon, PencilIcon, PlusIcon } from "@/components/icons";
import { SHOPPING_TYPES_KEY, useShoppingTypes } from "@/lib/query/useShoppingTypes";
import {
  TYPE_NAME_MAX,
  sameTypeName,
  type CreateTypeResult,
  type ListType,
  type ListTypes,
  type UpdateTypeResult,
} from "../logic";
import { TYPE_COLORS, typeColorClasses, type TypeColor } from "../typeColors";
import {
  Dialog,
  FormActions,
  Modal,
  TextField,
  WriteErrorBanner,
  useMounted,
  type WriteErrorCode,
} from "./shared";

/** The type's colour as a small dot (neutral for none / an unknown colour). */
export function TypeDot({ color, size = "h-3 w-3" }: { color: string | null; size?: string }) {
  return <span aria-hidden="true" className={`${size} shrink-0 rounded-full ${typeColorClasses(color).dot}`} />;
}

/** What a screen reader hears for each colour swatch. */
const COLOR_LABEL: Record<TypeColor, MessageKey> = {
  amber: "shopping.colorAmber",
  green: "shopping.colorGreen",
  coral: "shopping.colorCoral",
  violet: "shopping.colorViolet",
  blue: "shopping.colorBlue",
  teal: "shopping.colorTeal",
};

/**
 * "New type" / "Edit type": name + colour. Without `editing` it creates a type;
 * with it, it renames / recolours that type. Hands the saved type back.
 */
export function TypeFormModal({
  editing,
  onClose,
  onSaved,
}: {
  /** The type to edit; omitted = create a new one. */
  editing?: ListType;
  onClose: () => void;
  onSaved: (type: ListType) => void;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const mounted = useMounted();
  const { types } = useShoppingTypes();
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(editing?.name ?? "");
  // New: the first colour no type uses yet, so new types stand apart.
  // Edit: the type's own colour (an unknown one falls back to the first).
  const [color, setColor] = useState<TypeColor>(() =>
    editing
      ? (TYPE_COLORS.find((c) => c === editing.color) ?? TYPE_COLORS[0])
      : (TYPE_COLORS.find((c) => !types.some((ty) => ty.color === c)) ?? TYPE_COLORS[0]),
  );
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [writeError, setWriteError] = useState<WriteErrorCode | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // This modal can open from inside another form (New list) — keep the
    // submit from reaching it.
    e.stopPropagation();
    if (submitting) return;
    const trimmed = name.replace(/\s+/g, " ").trim();
    if (!trimmed) {
      setFieldError(t("shopping.typeNameRequired"));
      return;
    }
    // Another of MY types by that name (editing: the type itself doesn't count,
    // so "Home" → "home" is allowed).
    if (types.some((ty) => ty.id !== editing?.id && sameTypeName(ty.name, trimmed))) {
      setFieldError(t("shopping.typeNameExists"));
      return;
    }
    if (editing && editing.name === trimmed && editing.color === color) {
      onClose(); // nothing changed
      return;
    }
    setSubmitting(true);
    setWriteError(null);
    const res = editing
      ? await runIntentAction("shopping.update_type", { id: editing.id, name: trimmed, color })
      : await runIntentAction("shopping.create_type", { name: trimmed, color });
    if (!mounted.current) return;
    setSubmitting(false);
    if (!res.ok) {
      setWriteError(res.code);
      return;
    }
    const result = res.data as CreateTypeResult | UpdateTypeResult;
    if ("error" in result) {
      // The server's own checks (this screen's list of types can be stale).
      setFieldError(t(result.error === "notFound" ? "shopping.typeNotFound" : "shopping.typeNameExists"));
      inputRef.current?.focus();
      return;
    }
    const saved = result;
    queryClient.setQueryData<ListTypes>(SHOPPING_TYPES_KEY, (prev) => {
      if (!prev) return prev;
      return editing
        ? { ...prev, types: prev.types.map((ty) => (ty.id === saved.id ? saved : ty)) }
        : { ...prev, types: [...prev.types, saved] };
    });
    onSaved(saved);
  }

  return (
    <Modal
      title={t(editing ? "shopping.editTypeTitle" : "shopping.newTypeTitle")}
      onClose={onClose}
      onSubmit={submit}
    >
      <WriteErrorBanner code={writeError} />
      <TextField
        label={t("shopping.typeName")}
        value={name}
        onChange={(next) => {
          setName(next);
          setFieldError(null);
        }}
        placeholder={t("shopping.typeNamePlaceholder")}
        maxLength={TYPE_NAME_MAX}
        required
        error={fieldError}
        inputRef={inputRef}
      />
      <div className="flex flex-col gap-2xs">
        <span className="type-label text-muted">{t("shopping.typeColor")}</span>
        <div role="radiogroup" aria-label={t("shopping.typeColor")} className="flex flex-wrap gap-sm">
          {TYPE_COLORS.map((c) => {
            const active = c === color;
            return (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={t(COLOR_LABEL[c])}
                onClick={() => setColor(c)}
                className={`flex h-9 w-9 items-center justify-center rounded-full interactive motion-safe:active:scale-[0.95] ${
                  typeColorClasses(c).filled
                } ${active ? "ring-2 ring-ink ring-offset-2 ring-offset-card" : ""}`}
              >
                {active ? <CheckIcon width={16} height={16} aria-hidden /> : null}
              </button>
            );
          })}
        </div>
      </div>
      <FormActions
        submitLabel={t(editing ? "shopping.save" : "shopping.create")}
        onCancel={onClose}
        submitting={submitting}
      />
    </Modal>
  );
}

/**
 * A row of type choices: "No type", each of the user's types, "＋ New type".
 * `value` null = no type. Choosing "＋ New type" opens NewTypeModal, and the
 * new type is chosen at once.
 */
export function TypeChoices({
  value,
  onChange,
  disabled = false,
}: {
  value: string | null;
  onChange: (typeId: string | null) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const { types } = useShoppingTypes();
  const [creating, setCreating] = useState(false);

  const chip = (active: boolean, classes: string) =>
    `flex h-9 items-center gap-2xs rounded-pill px-sm type-label interactive motion-safe:active:scale-[0.97] ${
      active ? classes : "bg-screen text-ink"
    }`;

  return (
    <>
      <div role="radiogroup" aria-label={t("shopping.listType")} className="flex flex-wrap gap-xs">
        <button
          type="button"
          role="radio"
          aria-checked={value === null}
          disabled={disabled}
          onClick={() => onChange(null)}
          className={chip(value === null, typeColorClasses(null).filled)}
        >
          {t("shopping.noType")}
        </button>
        {types.map((ty) => (
          <button
            key={ty.id}
            type="button"
            role="radio"
            aria-checked={value === ty.id}
            disabled={disabled}
            onClick={() => onChange(ty.id)}
            className={chip(value === ty.id, typeColorClasses(ty.color).filled)}
          >
            {value === ty.id ? null : <TypeDot color={ty.color} size="h-2.5 w-2.5" />}
            {ty.name}
          </button>
        ))}
        <button
          type="button"
          disabled={disabled}
          onClick={() => setCreating(true)}
          className="flex h-9 items-center gap-2xs rounded-pill border border-dashed border-hairline px-sm type-label text-muted interactive"
        >
          <PlusIcon width={14} height={14} aria-hidden />
          {t("shopping.newType")}
        </button>
      </div>
      {/* PORTALLED, and walled off: this row can sit INSIDE another modal's
          <form> (New list). React events bubble along the component tree even
          through a portal, so without the wrapper a submit here would also
          submit the outer form, and a tap on this scrim would close it too. */}
      {creating && typeof document !== "undefined"
        ? createPortal(
            <div
              className="contents"
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => e.stopPropagation()}
            >
              <TypeFormModal
                onClose={() => setCreating(false)}
                onSaved={(created) => {
                  setCreating(false);
                  onChange(created.id);
                }}
              />
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/** Save "my type for this list" and patch the shared cache. */
export async function saveListType(
  queryClient: ReturnType<typeof useQueryClient>,
  listId: string,
  typeId: string | null,
): Promise<WriteErrorCode | null> {
  const res = await runIntentAction("shopping.set_list_type", { listId, typeId });
  if (!res.ok) return res.code;
  queryClient.setQueryData<ListTypes>(SHOPPING_TYPES_KEY, (prev) => {
    if (!prev) return prev;
    const links = { ...prev.links };
    if (typeId === null) delete links[listId];
    else links[listId] = typeId;
    return { ...prev, links };
  });
  return null;
}

/** "List type" for one list — choosing saves at once and closes. */
export function ListTypeDialog({ listId, onClose }: { listId: string; onClose: () => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const mounted = useMounted();
  const { typeOf } = useShoppingTypes();
  const [saving, setSaving] = useState(false);
  const [writeError, setWriteError] = useState<WriteErrorCode | null>(null);

  async function choose(typeId: string | null) {
    if (saving) return;
    if (typeId === (typeOf(listId)?.id ?? null)) {
      onClose();
      return;
    }
    setSaving(true);
    setWriteError(null);
    const code = await saveListType(queryClient, listId, typeId);
    if (!mounted.current) return;
    setSaving(false);
    if (code) setWriteError(code);
    else onClose();
  }

  return (
    <Dialog title={t("shopping.listType")} onClose={onClose}>
      <p className="type-caption text-muted">{t("shopping.listTypeHint")}</p>
      <WriteErrorBanner code={writeError} />
      <TypeChoices value={typeOf(listId)?.id ?? null} onChange={(id) => void choose(id)} disabled={saving} />
    </Dialog>
  );
}

/**
 * "Manage types" (☰ on "My lists"): every one of MY types, each with ✎ (rename
 * / recolour — TypeFormModal) and ✕ (delete, after a confirmation), plus
 * "＋ New type". ONE layer at a time — the list, the form or the confirmation —
 * so no modal ever sits inside another.
 */
export function ManageTypesDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { types } = useShoppingTypes();
  const [layer, setLayer] = useState<
    { kind: "list" } | { kind: "new" } | { kind: "edit"; type: ListType } | { kind: "delete"; type: ListType }
  >({ kind: "list" });
  const back = () => setLayer({ kind: "list" });

  if (layer.kind === "new") return <TypeFormModal onClose={back} onSaved={back} />;
  if (layer.kind === "edit") return <TypeFormModal editing={layer.type} onClose={back} onSaved={back} />;
  if (layer.kind === "delete") return <DeleteTypeDialog type={layer.type} onClose={back} />;

  const iconButton =
    "flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-hairline text-muted interactive motion-safe:active:scale-[0.97]";

  return (
    <Dialog title={t("shopping.manageTypes")} onClose={onClose}>
      {types.length === 0 ? (
        <p className="type-label text-muted">{t("shopping.noTypesYet")}</p>
      ) : (
        <ul className="flex flex-col gap-2xs">
          {types.map((ty) => (
            <li key={ty.id} className="flex items-center gap-xs rounded-md bg-screen px-sm py-2xs">
              <TypeDot color={ty.color} />
              <span className="min-w-0 flex-1 truncate type-body text-ink">{ty.name}</span>
              <button
                type="button"
                aria-label={t("shopping.editTypeAria").replace("{name}", ty.name)}
                onClick={() => setLayer({ kind: "edit", type: ty })}
                className={iconButton}
              >
                <PencilIcon width={16} height={16} />
              </button>
              <button
                type="button"
                aria-label={t("shopping.deleteTypeAria").replace("{name}", ty.name)}
                onClick={() => setLayer({ kind: "delete", type: ty })}
                className={iconButton}
              >
                <CloseIcon width={16} height={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-sm pt-xs">
        <button
          type="button"
          onClick={() => setLayer({ kind: "new" })}
          className="flex flex-1 items-center justify-center gap-2xs rounded-md border border-dashed border-hairline py-sm type-label text-muted interactive"
        >
          <PlusIcon width={14} height={14} aria-hidden />
          {t("shopping.newType")}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="flex-1 rounded-md bg-hairline py-sm type-label text-ink interactive motion-safe:active:scale-[0.97]"
        >
          {t("shopping.close")}
        </button>
      </div>
    </Dialog>
  );
}

/** "Delete this type?" — the lists that carried it stay, without a type. */
function DeleteTypeDialog({ type, onClose }: { type: ListType; onClose: () => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const mounted = useMounted();
  const [submitting, setSubmitting] = useState(false);
  const [writeError, setWriteError] = useState<WriteErrorCode | null>(null);

  async function confirm() {
    if (submitting) return;
    setSubmitting(true);
    setWriteError(null);
    const res = await runIntentAction("shopping.delete_type", { id: type.id });
    if (!mounted.current) return;
    setSubmitting(false);
    if (!res.ok) {
      setWriteError(res.code);
      return;
    }
    // The DB cascaded the links away — mirror it: drop the type and every
    // list→type link that pointed at it (the lists themselves are untouched).
    queryClient.setQueryData<ListTypes>(SHOPPING_TYPES_KEY, (prev) => {
      if (!prev) return prev;
      const links = Object.fromEntries(Object.entries(prev.links).filter(([, typeId]) => typeId !== type.id));
      return { ...prev, types: prev.types.filter((ty) => ty.id !== type.id), links };
    });
    onClose();
  }

  return (
    <Dialog title={t("shopping.deleteTypeTitle")} onClose={onClose}>
      <WriteErrorBanner code={writeError} />
      <p className="type-body text-muted">{t("shopping.deleteTypeBody").replace("{name}", type.name)}</p>
      <div className="flex gap-sm pt-xs">
        <button
          type="button"
          onClick={() => void confirm()}
          disabled={submitting}
          className="flex-1 rounded-md bg-danger py-sm type-label text-on-fill interactive motion-safe:active:scale-[0.97]"
        >
          {t("shopping.deleteTypeConfirm")}
        </button>
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="flex-1 rounded-md bg-hairline py-sm type-label text-ink interactive motion-safe:active:scale-[0.97]"
        >
          {t("shopping.cancel")}
        </button>
      </div>
    </Dialog>
  );
}
