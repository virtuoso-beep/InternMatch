import { useEffect } from "react";

/**
 * On a phone a wide table is drawn as cards: one per row, with each column's title beside its value, so nothing is
 * cut off at the side. Grids that are read across (they keep their first column in place) stay as tables.
 */
export function useTableCards(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let waiting = 0;
    const set = (element: Element, name: string, value: string) => {
      if (element.getAttribute(name) !== value) element.setAttribute(name, value);
    };
    const draw = () => {
      waiting = 0;
      for (const table of document.querySelectorAll("main table, [role=dialog] table")) {
        const titles = [...table.querySelectorAll("thead tr:last-child > *")];
        if (!titles.length || table.querySelector(".sticky") || table.closest(".sr-only")) continue;
        if (!table.hasAttribute("data-cards")) {
          const wide = table.scrollWidth > (table.parentElement?.clientWidth ?? 0) + 2;
          if (titles.length < 4 && !wide) continue;
          table.setAttribute("data-cards", "");
          // Shown as blocks, a table loses its meaning for screen readers unless it is said again.
          set(table, "role", "table");
        }
        for (const row of table.querySelectorAll("tbody tr")) {
          set(row, "role", "row");
          const cells = [...row.children];
          cells.forEach((cell, index) => {
            set(cell, "role", index === 0 && cell.tagName === "TH" ? "rowheader" : "cell");
            const title = titles[index]?.textContent?.trim() ?? "";
            const plain =
              cells.length === titles.length && index > 0 && !/^(actions?|records)?$/i.test(title);
            set(cell, "data-label", plain ? title : "");
          });
        }
      }
    };
    const plan = () => {
      if (!waiting) waiting = requestAnimationFrame(draw);
    };
    draw();
    const changes = new MutationObserver(plan);
    changes.observe(document.body, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(waiting);
      changes.disconnect();
      for (const table of document.querySelectorAll("[data-cards]"))
        table.removeAttribute("data-cards");
    };
  }, [on]);
}
