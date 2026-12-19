import { publish, records, run } from "./store.mjs";
await run({}, (store) => publish(store, records(store)));
