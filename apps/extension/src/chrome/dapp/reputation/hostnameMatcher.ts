import type { PhishingSnapshot } from "./snapshot";

type Match = {
  result: boolean;
  type: "blacklist" | "whitelist" | "fuzzy" | "all";
  match?: string;
};
const CID =
  /Qm[1-9A-HJ-NP-Za-km-z]{44,}|b[A-Za-z2-7]{58,}|B[A-Z2-7]{58,}|z[1-9A-HJ-NP-Za-km-z]{48,}|F[0-9A-F]{50,}/u;
const fuzzyForm = (domain: string) => domain.split(".").slice(0, -1).join(".");

function distance(left: string, right: string): number {
  let row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 0; i < left.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < right.length; j++) {
      next.push(
        Math.min(
          next[j] + 1,
          row[j + 1] + 1,
          row[j] + (left[i] === right[j] ? 0 : 1),
        ),
      );
    }
    row = next;
  }
  return row[right.length];
}

/**
 * Hostname-only counterpart of the pinned backend detector's legacy V2 mode.
 * Preserves CID-before-allow, allow-before-block, first-listed suffix, and
 * TLD-stripped fuzzy semantics. Parity tests use the backend's pinned package.
 * It intentionally contains no controller, transport, or remote scanning code.
 */
export class HostnameMatcher {
  private readonly allow: Map<string, number>;
  private readonly block: Map<string, number>;
  constructor(private readonly config: PhishingSnapshot["config"]) {
    const index = (list: string[]) => {
      const result = new Map<string, number>();
      list.forEach((entry, position) => {
        if (!result.has(entry)) result.set(entry, position);
      });
      return result;
    };
    this.allow = index(config.whitelist);
    this.block = index(config.blacklist);
  }

  private suffix(
    host: string,
    entries: Map<string, number>,
  ): string | undefined {
    const parts = host.split(".");
    let rank = Infinity;
    let match: string | undefined;
    for (let i = 0; i < parts.length; i++) {
      const suffix = parts.slice(i).join(".");
      const position = entries.get(suffix);
      if (position !== undefined && position < rank) {
        match = suffix;
        rank = position;
      }
    }
    return match;
  }

  check(url: string): Match {
    const cid = url.match(CID)?.[0];
    if (cid && this.block.has(cid))
      return { result: true, type: "blacklist", match: cid };
    let host: string;
    try {
      host = new URL(url).hostname.replace(/\.$/u, "");
    } catch {
      return { result: false, type: "all" };
    }
    const allowed = this.suffix(host, this.allow);
    if (allowed) return { result: false, type: "whitelist", match: allowed };
    const blocked = this.suffix(host, this.block);
    if (blocked) return { result: true, type: "blacklist", match: blocked };
    const source = fuzzyForm(host).replace(/^www\./u, "");
    if (this.config.tolerance > 0) {
      const match = this.config.fuzzylist.find((target) => {
        const fuzzy = fuzzyForm(target);
        return (
          Math.abs(source.length - fuzzy.length) <= this.config.tolerance &&
          distance(source, fuzzy) <= this.config.tolerance
        );
      });
      if (match) return { result: true, type: "fuzzy", match };
    }
    return { result: false, type: "all" };
  }
}
