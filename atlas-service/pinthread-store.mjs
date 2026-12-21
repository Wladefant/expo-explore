import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Hold the write lock across read-modify-write so concurrent replies survive.
export function withPins(directory, action) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(directory, "threads.sqlite"), { timeout: 1500 });
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS pins(id TEXT PRIMARY KEY, target TEXT, data TEXT);
      CREATE INDEX IF NOT EXISTS by_target ON pins(target)`);
    const scope = p => JSON.stringify([p.screenId, p.canonicalScreenId, p.runId, p.blobSha]);
    return action({
      list(target) {
        return db.prepare("SELECT data FROM pins WHERE target=? ORDER BY rowid")
          .all(scope(target)).map(row => JSON.parse(row.data));
      },
      save(id, update) {
        db.exec("BEGIN IMMEDIATE");
        const row = db.prepare("SELECT data FROM pins WHERE id=?").get(id);
        const pin = update(row && JSON.parse(row.data));
        if (pin) db.prepare("INSERT OR REPLACE INTO pins VALUES (?,?,?)").run(id, scope(pin), JSON.stringify(pin));
        db.exec("COMMIT");
        return pin;
      },
    });
  } finally {
    db.close();
  }
}
