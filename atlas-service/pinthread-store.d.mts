import type { Pin, PinTarget } from "../src/contracts/pinthread.js";
type Store = {
  list(target: PinTarget): Pin[];
  save(id: string, update: (previous?: Pin) => Pin | undefined): Pin | undefined;
};
export function withPins<T>(directory: string, action: (store: Store) => T): T;
