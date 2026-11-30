import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseDirectorySnapshot, type DirectorySnapshot } from "./model.js";

const CURRENT = "directory.current.json";
const PREVIOUS = "directory.previous.json";

export class DirectoryRepository {
  constructor(private readonly directory: string) {}

  async load(): Promise<DirectorySnapshot | null> {
    for (const filename of [CURRENT, PREVIOUS]) {
      try {
        const parsed = parseDirectorySnapshot(
          JSON.parse(await readFile(join(this.directory, filename), "utf8")),
        );
        if (parsed) return parsed;
      } catch {
        /* Try the previous validated snapshot. */
      }
    }
    return null;
  }

  async save(snapshot: DirectorySnapshot): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const temporary = join(
      this.directory,
      `${CURRENT}.${process.pid}.${Date.now()}.tmp`,
    );
    await writeFile(temporary, JSON.stringify(snapshot), {
      encoding: "utf8",
      mode: 0o600,
    });
    // Never replace a good fallback with a corrupt current file after recovery.
    const current = join(this.directory, CURRENT);
    try {
      if (parseDirectorySnapshot(JSON.parse(await readFile(current, "utf8")))) {
        await copyFile(current, join(this.directory, PREVIOUS));
      }
    } catch {
      /* No validated current file to preserve. */
    }
    await rename(temporary, join(this.directory, CURRENT));
  }
}
