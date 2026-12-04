import { useLayoutEffect, type RefObject } from "react";

/** Scales `content` (CSS zoom) so its natural width fits `box`. Updates when either changes size. */
export function useFitWidth(
  box: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
  ready: unknown = true,
) {
  useLayoutEffect(() => {
    const outer = box.current;
    const inner = content.current;
    if (!outer || !inner || !ready) return;
    const fit = () => {
      inner.style.zoom = "1";
      const natural = inner.scrollWidth;
      const room = outer.clientWidth;
      const scale = natural > room && natural > 0 ? room / natural : 1;
      inner.style.zoom = String(scale);
    };
    fit();
    const observer = new ResizeObserver(() => fit());
    observer.observe(outer);
    // Content drawn later (docx-preview) changes the natural width.
    const mutations = new MutationObserver(() => fit());
    mutations.observe(inner, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      mutations.disconnect();
    };
  }, [box, content, ready]);
}
