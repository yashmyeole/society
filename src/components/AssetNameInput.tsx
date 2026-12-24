"use client";

import { ReadyNameInput } from "@/components/ReadyNameInput";
import { READY_ASSETS } from "@/lib/assetNames";

/** The name of a new fixed asset: one of the usual ones, or any other, written. */
export function AssetNameInput(props: {
  id?: string;
  value: string;
  /** Names of assets that are there already: not offered again. */
  taken: string[];
  autoFocus?: boolean;
  onChange: (name: string) => void;
}) {
  return (
    <ReadyNameInput
      {...props}
      ready={READY_ASSETS}
      label="Fixed asset"
      choose="Which asset?"
      placeholder="Its name, as printed in the balance sheet"
    />
  );
}
