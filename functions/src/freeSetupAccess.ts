type Row = Record<string, any> | undefined;

/** A one-time setup grants temporary owner editing of a free account only. */
export function freeSetupOpen(setup: Row, carrier: Row, coverage: Row): boolean {
  return setup?.source === "free_setup_v2" && setup?.status === "paid"
    && setup?.workStatus !== "complete" && carrier?.deletingAccount !== true
    && carrier?.billing?.status === "free" && coverage?.status !== "active";
}
