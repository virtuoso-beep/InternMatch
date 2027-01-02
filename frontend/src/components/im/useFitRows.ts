import { useSimpleLook } from "./look";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

type Range = { from: number; to: number };

type List = { rows: HTMLElement[]; children: Element[] };

/** Lists a page of records is drawn in: table bodies, lists and card grids just above the pager. */
function listsAbove(pager: HTMLElement, count: number): List[] {
  if (count < 2) return [];
  for (
    let node: HTMLElement | null = pager;
    node && !node.hasAttribute("data-screen-content");
    node = node.parentElement
  )
    for (let before = node.previousElementSibling; before; before = before.previousElementSibling) {
      // Records shown in groups are marked one by one.
      const marked = [...before.querySelectorAll<HTMLElement>("[data-record]")];
      if (marked.length === count) return [{ rows: marked, children: marked }];
      const found = [before, ...before.querySelectorAll("*")].filter(
        (element) => records(element).length === count,
      );
      if (found.length)
        return found
          .filter((element) => !found.some((o) => o !== element && o.contains(element)))
          .map((element) => ({ rows: records(element), children: [...element.children] }));
    }
  return [];
}

/** The records in a list. A row that only holds the details of the row above it is not counted. */
function records(list: Element) {
  return [...list.children].filter(
    (row): row is HTMLElement =>
      row instanceof HTMLElement &&
      row.tagName !== "STYLE" &&
      !(row.tagName === "TR" && row.childElementCount === 1),
  );
}

/**
 * Fits a list to the window: a page of 50 records from the server is shown a few rows at a time, as many as the
 * screen has room for, so nobody scrolls. The rows of the other pages stay loaded but hidden.
 */
export function useFitRows({
  page,
  total,
  perPage,
}: {
  page: number;
  total: number | undefined;
  perPage: number | undefined;
}) {
  const simple = useSimpleLook();
  const anchor = useRef<HTMLDivElement>(null);
  const count = total && perPage ? Math.min(perPage, total - (page - 1) * perPage) : 0;
  const [size, setSize] = useState(perPage ?? 1);
  const [part, setPart] = useState({ page, total, first: 0 });
  const usable = !!total && !!perPage;
  // Even parts of the server's page: 50 records on a screen of 6 rows are 9 parts of 5 or 6, never 8 of 6 and one of 2.
  const parts = usable ? Math.ceil(perPage / Math.min(size, perPage)) : 1;
  const start = (n: number) => Math.round((n * (perPage ?? 0)) / parts);
  const partsOf = (records: number) => {
    let n = 0;
    while (n < parts && start(n) < records) n += 1;
    return n;
  };
  // A new search or another page of records starts at its first rows.
  // The first record shown is kept, so rows that turn out taller never move the reader somewhere else.
  const kept = part.page === page && part.total === total ? part.first : 0;
  let at = 0;
  while (at + 1 < partsOf(count) && start(at + 1) <= kept) at += 1;
  const range = useRef<Range>({ from: 0, to: 0 });
  range.current = { from: start(at), to: start(at + 1) };

  const hidden = useRef(new Set<Element>());
  const clear = useCallback(() => {
    for (const row of hidden.current) row.removeAttribute("data-off-page");
    hidden.current = new Set();
  }, []);
  useEffect(() => clear, [clear]);

  // Hides the rows outside the part shown. Runs after every render, so new rows are covered before they are seen.
  useLayoutEffect(() => {
    const pager = anchor.current;
    if (!pager || !usable || pager.closest("[role=dialog]")) {
      clear();
      return;
    }
    const apply = () => {
      const out = new Set<Element>();
      for (const list of listsAbove(pager, count)) {
        let number = -1;
        const real = new Set<Element>(list.rows);
        for (const row of list.children) {
          if (real.has(row)) number += 1;
          if (number < range.current.from || number >= range.current.to) out.add(row);
        }
      }
      // A row hidden for an earlier search or page can be drawn again: it must be shown.
      for (const row of hidden.current) if (!out.has(row)) row.removeAttribute("data-off-page");
      for (const row of out)
        if (!row.hasAttribute("data-off-page")) row.setAttribute("data-off-page", "");
      hidden.current = out;
    };
    apply();
    // Rows can also be replaced without this pager being drawn again.
    const content = pager.closest("[data-screen-content]");
    if (!content) return;
    const changes = new MutationObserver(apply);
    changes.observe(content, { childList: true, subtree: true });
    return () => changes.disconnect();
  });

  useEffect(() => {
    const pager = anchor.current;
    const view = pager?.closest<HTMLElement>("[data-screen]");
    const content = pager?.closest<HTMLElement>("[data-screen-content]");
    const frame = view?.parentElement;
    if (!pager || !usable || !view || !content || !frame || pager.closest("[role=dialog]")) return;
    let waiting = 0;
    const fit = () => {
      waiting = 0;
      const list = listsAbove(pager, count).find((l) => l.rows.some((row) => row.offsetHeight > 0));
      if (!list) return;
      const shown = list.rows.filter((row) => row.offsetHeight > 0);
      if (!shown.length) return;
      // Cards side by side: a line of them counts once.
      const tops = new Set(shown.map((row) => Math.round(row.getBoundingClientRect().top)));
      const across = Math.max(1, Math.round(shown.length / tops.size));
      const rowsHeight =
        Math.max(...shown.map((row) => row.getBoundingClientRect().bottom)) - Math.min(...tops);
      const height = rowsHeight / tops.size;
      const bounds = content.getBoundingClientRect();
      const end = bounds.height - parseFloat(getComputedStyle(content).paddingBottom || "0");
      const over = end - (frame.clientHeight - 4);
      if (over <= 0) return;
      let lines = tops.size - Math.ceil(over / height);
      if (lines < (across > 1 ? 1 : simple ? 2 : 3)) {
        // It cannot fit with the rest of the page: the list, with its own card and headings, gets one screen.
        const card = shown[0]!.closest("table")?.parentElement ?? shown[0]!.parentElement!;
        const box = card.getBoundingClientRect();
        // The pager and a short note under the list stay on its screen.
        const under = end - (box.bottom - bounds.top);
        const extra = box.height - rowsHeight + (under < 180 ? under : 60);
        const room = frame.clientHeight - 76 - extra;
        if (rowsHeight <= room) return;
        lines = Math.max(1, Math.min(tops.size, Math.floor(room / height)));
      }
      const next = Math.max(1, lines) * across;
      if (next < shown.length) setSize(next);
    };
    const plan = () => {
      if (!waiting) waiting = requestAnimationFrame(fit);
    };
    fit();
    const sizes = new ResizeObserver(plan);
    sizes.observe(content);
    let height = frame.clientHeight;
    const window = new ResizeObserver(() => {
      if (Math.abs(frame.clientHeight - height) < 8) return;
      height = frame.clientHeight;
      setSize(perPage ?? 1);
      plan();
    });
    window.observe(frame);
    return () => {
      cancelAnimationFrame(waiting);
      sizes.disconnect();
      window.disconnect();
    };
  }, [usable, count, perPage, parts, simple]);

  const fullPages = usable ? Math.floor(total / perPage) : 0;
  const rest = usable ? total % perPage : 0;
  return {
    anchor,
    split: usable && parts > 1,
    page: (page - 1) * parts + at + 1,
    lastPage: Math.max(1, fullPages * parts + partsOf(rest)),
    from: usable ? (page - 1) * perPage + start(at) + 1 : 0,
    to: usable ? Math.min(total, (page - 1) * perPage + start(at + 1)) : 0,
    /** Shows a page counted in screens; loads another page of records only when needed. */
    open: (next: number, load: (page: number) => void) => {
      const server = Math.floor((next - 1) / parts) + 1;
      setPart({ page: server, total, first: start((next - 1) % parts) });
      if (server !== page) load(server);
    },
  };
}
