import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ScreenPaging, type ListPaging } from "./screenPaging";
import { cx, PagerRow } from "./ui";
import { useSimpleLook } from "./look";
import { useTableCards } from "./useTableCards";
import { usePhone } from "@/lib/smallScreen";
import { ArrowUp } from "lucide-react";

/** Height of the bar with Previous and Next, and the space left above the second and later pages. */
const BAR = 56;
const TOP = 20;

type Screen = { from: number; to: number };
type Box = { top: number; bottom: number; height: number; loose: boolean };

/**
 * Places where the content can be divided without cutting anything in two. Whole cards are kept together when
 * they fit; when that would leave the screen mostly empty, a card is divided between its rows instead.
 */
function divide(content: HTMLElement, height: number, end: number, last: number | null): Screen[] {
  const origin = content.getBoundingClientRect().top;
  const boxes: Box[] = [];
  const walk = (element: Element) => {
    for (const child of element.children) {
      const rect = child.getBoundingClientRect();
      const style = getComputedStyle(child);
      if (style.display === "none" || style.position === "fixed" || style.visibility === "hidden")
        continue;
      // Text only for screen readers takes no room.
      if (rect.width <= 1 && rect.height <= 1 && style.display !== "contents") continue;
      if (rect.height > 0 && rect.width > 0 && style.display !== "contents") {
        const name = child.tagName;
        const top = rect.top - origin;
        // A heading stays with what follows it.
        const after = /^(H[1-6]|THEAD|LEGEND)$/.test(name) ? 72 : 0;
        const whole = name === "svg" || name === "CANVAS" || name === "TR" || name === "LI";
        const scrolls =
          /(auto|scroll)/.test(style.overflowY) && child.scrollHeight > child.clientHeight + 1;
        boxes.push({
          top,
          bottom: rect.bottom - origin + after,
          height: rect.height,
          loose: !whole && !scrolls && child.childElementCount > 0,
        });
        if (name === "svg" || name === "CANVAS" || scrolls) continue;
      }
      walk(child);
    }
  };
  walk(content);

  const screens: Screen[] = [];
  // The list that ends the page has the last screen for itself.
  const stop = last ?? end;
  let from = 0;
  while (screens.length < 80) {
    const room = screens.length ? height - TOP : height;
    if (last !== null && stop - from <= room) {
      if (stop - from > 1) screens.push({ from, to: stop });
      screens.push({ from: stop, to: end });
      break;
    }
    if (end - from <= room) {
      screens.push({ from, to: end });
      break;
    }
    let best = from + room;
    let filled = 0;
    for (const share of [0.95, 0.5, 0.25, 0.1, 0]) {
      let cut = from + room;
      const kept = boxes.filter((b) => b.height <= room && (!b.loose || b.height <= room * share));
      for (let moved = true; moved;) {
        moved = false;
        for (const box of kept)
          if (box.top > from + 1 && box.top < cut - 1 && box.bottom > cut + 1) {
            cut = box.top;
            moved = true;
          }
        // Never only the top edge of a card.
        for (const box of boxes)
          if (
            box.loose &&
            box.top > from + 1 &&
            box.top < cut - 1 &&
            cut - box.top < 90 &&
            box.bottom > cut + 24
          ) {
            cut = box.top;
            moved = true;
          }
      }
      if ((cut - from) / room > filled) {
        filled = (cut - from) / room;
        best = cut;
      }
      if (filled >= 0.45) break;
    }
    screens.push({ from, to: best });
    from = best;
  }
  return screens;
}

/** Where the screen of a list starts: as much above it (filters, tabs, title) as fits with its rows. */
function startOf(
  list: HTMLElement,
  content: HTMLElement,
  end: number,
  room: number,
): number | null {
  const origin = content.getBoundingClientRect().top;
  let best: number | null = null;
  for (let node: Element | null = list; node && node !== content; node = node.parentElement)
    for (let one: Element | null = node; one; one = one.previousElementSibling) {
      const rect = one.getBoundingClientRect();
      if (!rect.height) continue;
      const top = rect.top - origin;
      if (end - top > room) return best;
      best = Math.min(best ?? top, top);
    }
  return best;
}

const same = (a: Screen[], b: Screen[]) =>
  a.length === b.length &&
  a.every((s, i) => Math.abs(s.from - b[i]!.from) < 1 && Math.abs(s.to - b[i]!.to) < 1);

/**
 * Every page fits the window: what does not fit is on the next page, with Previous, "Page 1 of 3" and Next at the
 * bottom. Pages are divided between cards and rows, and follow the content as it loads or opens. On a phone, and with
 * `scroll`, the page scrolls instead.
 */
export function ScreenPages({
  children,
  scroll = false,
}: {
  children: ReactNode;
  scroll?: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [screens, setScreens] = useState<Screen[]>([{ from: 0, to: 0 }]);
  const [room, setRoom] = useState(0);
  const [index, setIndex] = useState(0);
  const touched = useRef<{ element: Element; at: number } | null>(null);
  const now = useRef({ screens, index });
  const lists = useRef(new Map<string, ListPaging>());
  const [joined, setJoined] = useState<string | null>(null);
  const joinedNow = useRef<string | null>(null);
  const pagerHeight = useRef(56);
  const flips = useRef(0);
  const [, redraw] = useState(0);
  const again = useRef<() => void>(() => {});
  const register = useCallback((id: string, list: ListPaging | null) => {
    if (list) lists.current.set(id, list);
    else lists.current.delete(id);
    redraw((n) => n + 1);
    again.current();
  }, []);
  const paging = useMemo(() => ({ joined, register }), [joined, register]);
  const current = Math.min(index, screens.length - 1);
  now.current = { screens, index: current };
  const phone = usePhone();
  const free = phone || scroll;
  const simple = useSimpleLook();
  const width = simple ? "max-w-[1120px]" : "max-w-[1400px]";
  useTableCards(phone);
  const [deep, setDeep] = useState(false);
  const paged = !free && screens.length > 1;
  const screen = screens[current]!;

  const pageOf = useCallback((element: Element, list: Screen[]) => {
    const root = content.current;
    if (!root?.contains(element)) return -1;
    const top = element.getBoundingClientRect().top - root.getBoundingClientRect().top;
    return Math.max(
      0,
      list.findIndex((s) => top + 2 < s.to),
    );
  }, []);

  useEffect(() => {
    const box = frame.current;
    const root = content.current;
    if (!box || !root) return;
    if (free) {
      setScreens([{ from: 0, to: 0 }]);
      setIndex(0);
      setJoined(null);
      return;
    }
    let waiting = 0;
    const measure = () => {
      waiting = 0;
      const full = box.clientHeight;
      const box2 = root.getBoundingClientRect();
      const end = box2.height - parseFloat(getComputedStyle(root).paddingBottom || "0");
      let next: Screen[] = [{ from: 0, to: end }];
      let list: string | null = null;
      // A joined pager is hidden, which makes the content shorter. It still counts here, or it would come and go.
      const own = joinedNow.current ? pagerHeight.current : 0;
      if (end + own > full - 4 && full >= 160) {
        let start: number | null = null;
        for (const [id, item] of lists.current) {
          const body = item.anchor.previousElementSibling ?? item.anchor.parentElement;
          // Hidden once it is joined: then it has no height, and the end of its list is measured.
          const bottom = Math.max(
            item.anchor.getBoundingClientRect().bottom,
            body?.getBoundingClientRect().bottom ?? 0,
          );
          if (item.anchor.offsetHeight) pagerHeight.current = item.anchor.offsetHeight + 16;
          // The coordinator's lists keep their own last line, so a page never opens on its tabs alone.
          if (simple || item.lastPage < 2 || !body || end - (bottom - box2.top) > 120) continue;
          start = startOf(body as HTMLElement, root, end, full - BAR - TOP);
          if (start !== null && start > 1) list = id;
          else start = null;
        }
        // Should joining ever change the page so much that it undoes itself, the pager stays with its list.
        if (list !== joinedNow.current && ++flips.current > 8) {
          list = null;
          start = null;
        }
        next = divide(root, full - BAR, end, start);
      }
      joinedNow.current = list;
      setJoined(list);
      setRoom(full);
      if (!same(next, now.current.screens)) setScreens(next);
      // What the person just used (a row that opened, a tab) stays in sight.
      const used = touched.current;
      if (used && Date.now() - used.at < 2500 && used.element.isConnected) {
        const at = pageOf(used.element, next);
        if (at >= 0) setIndex(at);
      }
    };
    const plan = () => {
      if (!waiting) waiting = requestAnimationFrame(measure);
    };
    again.current = plan;
    measure();
    const sizes = new ResizeObserver(plan);
    sizes.observe(box);
    sizes.observe(root);
    // A change that keeps the same total height can still move the rows.
    const changes = new MutationObserver(plan);
    changes.observe(root, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(waiting);
      sizes.disconnect();
      changes.disconnect();
    };
  }, [pageOf, free, simple]);

  useEffect(() => {
    if (view.current && !free) view.current.scrollTop = screen.from;
  }, [screen.from, room, paged, free]);

  // Moving with Tab, or finding text with Ctrl+F, turns to the page that holds it.
  const onScroll = () => {
    const box = view.current;
    const list = now.current;
    if (free) {
      if (box) setDeep(box.scrollTop > box.clientHeight * 1.5);
      return;
    }
    if (!box || Math.abs(box.scrollTop - list.screens[list.index]!.from) < 2) return;
    const focused = document.activeElement;
    const middle = box.scrollTop + box.clientHeight / 2;
    let at = focused ? pageOf(focused, list.screens) : -1;
    if (at < 0) at = list.screens.findIndex((s) => middle < s.to);
    if (at < 0) at = list.index;
    box.scrollTop = list.screens[at]!.from;
    setIndex(at);
  };

  const turn = useRef<(by: number) => void>(() => {});
  const go = useCallback((by: number) => turn.current(by), []);

  useEffect(() => {
    if (!paged) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.defaultPrevented || !/^Page(Up|Down)$/.test(event.key)) return;
      if (target.closest("textarea,select,[role=dialog],[role=listbox]")) return;
      event.preventDefault();
      go(event.key === "PageDown" ? 1 : -1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [paged, go]);

  const used = (target: EventTarget) => {
    flips.current = 0;
    touched.current = { element: target as Element, at: Date.now() };
  };

  // One count for the whole page: the screens before the list, then every page of the list.
  const list = joined ? lists.current.get(joined) : undefined;
  const before = screens.length - 1;
  const inList = !!list && current === before;
  const total = list ? before + list.lastPage : screens.length;
  const number = inList ? before + list.page : current + 1;
  const open = (next: number) => {
    touched.current = null;
    if (list && next > before) {
      setIndex(before);
      if (next - before !== list.page) list.open(next - before);
    } else setIndex(next - 1);
  };
  turn.current = (by) => {
    const next = number + by;
    if (next >= 1 && next <= total) open(next);
  };

  return (
    <div ref={frame} className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={view}
        data-screen
        onScroll={onScroll}
        onPointerDownCapture={(event) => used(event.target)}
        onKeyDownCapture={(event) => used(event.target)}
        className={cx(
          "im-screen relative min-h-0 flex-1 overflow-x-hidden max-md:overflow-y-auto max-md:overscroll-contain md:overflow-hidden",
          scroll && "md:overflow-y-auto",
        )}
        style={current > 0 ? { marginTop: TOP } : undefined}
      >
        <div
          ref={content}
          data-screen-content
          className={cx(
            width,
            "mx-auto w-full min-w-0 px-4 py-4 max-md:pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-8 [@media(min-height:800px)]:py-6",
          )}
        >
          <ScreenPaging.Provider value={paging}>{children}</ScreenPaging.Provider>
        </div>
        {paged && (
          <>
            {/* Room for the last page to start at its own top, and a cover over the start of the next page. */}
            <div aria-hidden="true" style={{ height: room }} />
            <div
              aria-hidden="true"
              className="im-screen-cover absolute inset-x-0 z-[15] bg-background"
              style={{ top: screen.to, height: room }}
            />
          </>
        )}
      </div>
      {free && (
        <button
          type="button"
          aria-label="Back to top"
          tabIndex={deep ? 0 : -1}
          aria-hidden={!deep}
          onClick={() =>
            view.current?.scrollTo({
              top: 0,
              behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
            })
          }
          className={cx(
            "absolute right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-20 grid size-11 place-items-center rounded-full border bg-card shadow-lg transition-[opacity,translate] duration-200 motion-reduce:transition-none",
            deep ? "opacity-100" : "pointer-events-none translate-y-3 opacity-0",
          )}
        >
          <ArrowUp size={18} aria-hidden="true" />
        </button>
      )}
      {paged && (
        <div style={{ height: BAR }} className="im-screen-bar shrink-0">
          <PagerRow
            label="Pages of this screen"
            text={inList ? list.text : ""}
            page={number}
            lastPage={total}
            onPage={open}
            className={cx("mx-auto h-full w-full px-4 sm:px-6 lg:px-8", width)}
          />
        </div>
      )}
    </div>
  );
}
