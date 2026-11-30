import { useEffect, useState, type RefObject } from "react";

/** Visibility is demand, not a reason to erase cached row labels. */
export function useVisibleIdentityAddresses(root: RefObject<HTMLElement>, enabled = true): string[] {
  const [visible, setVisible] = useState<string[]>([]);
  useEffect(() => {
    const element = root.current;
    if (!enabled || !element) { setVisible([]); return; }
    const rows = new Set<Element>();
    const shown = new Map<Element, string>();
    const publish = () => setVisible((previous) => {
      const next = [...new Set(shown.values())].sort();
      return previous.join(",") === next.join(",") ? previous : next;
    });
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const address = entry.target.getAttribute("data-identity-address");
        if (entry.isIntersecting && entry.intersectionRatio > 0 && address) shown.set(entry.target, address);
        else shown.delete(entry.target);
      }
      publish();
    }, { threshold: 0.01 });
    const sync = () => {
      const current = new Set(element.querySelectorAll("[data-identity-address]"));
      for (const row of rows) if (!current.has(row)) {
        observer.unobserve(row); rows.delete(row); shown.delete(row);
      }
      for (const row of current) if (!rows.has(row)) { rows.add(row); observer.observe(row); }
      for (const row of shown.keys()) {
        const address = row.getAttribute("data-identity-address");
        if (address) shown.set(row, address);
      }
      publish();
    };
    const mutations = new MutationObserver(sync);
    mutations.observe(element, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-identity-address"] });
    sync();
    return () => { mutations.disconnect(); observer.disconnect(); };
  }, [root, enabled]);
  return enabled ? visible : [];
}
