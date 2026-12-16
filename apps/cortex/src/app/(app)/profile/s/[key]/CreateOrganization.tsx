"use client";

/**
 * "Open a business" on the Organizations screen (#74): a word-button that
 * opens the SAME small floating panel as the spaces fan's "+" — name only,
 * "Create" and "Cancel". Creating goes through the existing createOrgAction
 * (#30: the caller becomes the business's admin), then the server-checked
 * switch makes it the active space and "/" loads in it (a full load, so the
 * org-unscoped react-query cache is dropped — see OrganizationsScreen).
 *
 * Replaced the inline name form this file used to hold; the mechanism behind
 * it is unchanged.
 */
import { useState } from "react";
import { useI18n } from "@/i18n";
import { PlusIcon } from "@/components/icons";
import { CreateSpacePanel } from "@/components/shell/SpacePanel";

export function CreateOrganization() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  return (
    <div className="relative self-start">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex min-h-11 items-center gap-2xs rounded-pill bg-card px-md type-label text-ink shadow-lifted touch-manipulation interactive motion-safe:active:scale-[0.97]"
      >
        <PlusIcon width={16} height={16} />
        {t("spaces.openBusiness")}
      </button>
      {open ? (
        <CreateSpacePanel onCancel={() => setOpen(false)} className="absolute start-0 top-full z-10 mt-xs" />
      ) : null}
    </div>
  );
}
