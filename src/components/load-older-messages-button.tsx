"use client";

import { Loader2 } from "lucide-react";
import { clsx } from "clsx";

/** Shown above the first loaded message while older history may exist. */
export function LoadOlderMessagesButton(props: {
  loading: boolean;
  onClick: () => void;
  compact?: boolean;
}) {
  return (
    <div className="flex justify-center">
      <button
        type="button"
        onClick={props.onClick}
        disabled={props.loading}
        className={clsx(
          "inline-flex items-center gap-1.5 rounded-full bg-white/90 font-medium text-[#0A7EA4] shadow-sm hover:bg-white disabled:opacity-60",
          props.compact ? "px-2.5 py-1 text-[11px]" : "px-3 py-1.5 text-[12px]"
        )}
      >
        {props.loading ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
        {props.loading ? "Loading…" : "Load older messages"}
      </button>
    </div>
  );
}
