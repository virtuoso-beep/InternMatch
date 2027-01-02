import { type ReactNode, useEffect, useRef, useState } from "react";
import { ChevronDown, Ellipsis } from "lucide-react";
import { Button, cx } from "./ui";

/**
 * "More": what is used now and then, so the main button of a page or row stands alone. Put normal buttons inside;
 * they are drawn as menu lines. They stay mounted while the menu is closed, because some open their own dialog.
 */
export function MoreMenu({
  children,
  label,
  size = "md",
  icon = false,
}: {
  children: ReactNode;
  /** Said to screen readers, for example "More for Ana Cruz". */
  label?: string;
  size?: "md" | "sm";
  /** Three dots instead of the word, for a row of a list. */
  icon?: boolean;
}) {
  const [place, setPlace] = useState<{ top: number; right: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const open = place !== null;
  useEffect(() => {
    if (!open) return;
    const close = () => setPlace(null);
    const outside = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      box.current?.querySelector("button")?.focus();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", close);
    // The menu does not move with the page, so it closes when the page scrolls.
    document.addEventListener("scroll", close, true);
    // Near the bottom of the window it opens above its button.
    const menu = panel.current?.getBoundingClientRect();
    const button = box.current?.getBoundingClientRect();
    if (menu && button && menu.bottom > window.innerHeight - 8 && button.top > menu.height + 12)
      setPlace((now) => now && { ...now, top: button.top - menu.height - 4 });
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", close, true);
    };
  }, [open]);
  return (
    <div ref={box} className="inline-block">
      <Button
        variant={icon ? "ghost" : "outline"}
        size={size}
        {...(icon ? { className: "w-9 px-0 text-muted-foreground" } : {})}
        aria-expanded={open}
        {...(label ? { "aria-label": label } : {})}
        onClick={() => {
          const button = box.current!.getBoundingClientRect();
          setPlace(
            open
              ? null
              : {
                  top: button.bottom + 4,
                  // Kept inside the window on a phone, where the button can be on the left.
                  right: Math.min(window.innerWidth - button.right, window.innerWidth - 248),
                },
          );
        }}
      >
        {icon ? (
          <Ellipsis size={18} aria-hidden="true" />
        ) : (
          <>
            More
            <ChevronDown size={size === "sm" ? 14 : 16} aria-hidden="true" />
          </>
        )}
      </Button>
      <div
        ref={panel}
        style={place ?? undefined}
        onClick={() => setPlace(null)}
        className={cx(
          "fixed z-40 w-60 rounded-lg border border-border bg-popover p-1 text-left shadow-md",
          "[&_a]:flex [&_a]:w-full [&_a]:justify-start [&_a]:border-0 [&_a]:bg-transparent [&_a]:font-medium [&_a]:shadow-none",
          "[&_button]:flex [&_button]:w-full [&_button]:justify-start [&_button]:border-0 [&_button]:bg-transparent [&_button]:font-medium [&_button]:shadow-none",
          !open && "hidden",
        )}
      >
        {children}
      </div>
    </div>
  );
}
