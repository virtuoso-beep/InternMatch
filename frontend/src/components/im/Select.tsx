import {
  Children,
  Fragment,
  isValidElement,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

type Option = { value: string; label: string; disabled: boolean; group: string | undefined };
/** The same shape a native <select> change gives, so `(event) => set(event.target.value)` keeps working. */
export type SelectChange = { target: { value: string }; currentTarget: { value: string } };

function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return "";
}

function readOptions(children: ReactNode, group?: string, out: Option[] = []): Option[] {
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    const props = child.props as {
      value?: unknown;
      children?: ReactNode;
      disabled?: boolean;
      label?: string;
    };
    if (child.type === "option") {
      const label = textOf(props.children);
      out.push({
        value: props.value === undefined ? label : String(props.value),
        label,
        disabled: !!props.disabled,
        group,
      });
    } else if (child.type === "optgroup") readOptions(props.children, props.label, out);
    else if (child.type === Fragment) readOptions(props.children, group, out);
  });
  return out;
}

const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

/**
 * The app's dropdown. It takes the same <option> children as a native <select>, but opens a list styled like
 * the rest of InternMatch (with a check on the chosen item) instead of the browser's grey box. A hidden native
 * <select> stays underneath for forms, required checks and test scripts.
 */
export function Select({
  value,
  onChange,
  children,
  className,
  disabled = false,
  required,
  name,
  id,
  title,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
}: {
  value?: string | number | undefined;
  onChange?: ((event: SelectChange) => void) | undefined;
  children: ReactNode;
  className?: string | undefined;
  disabled?: boolean | undefined;
  required?: boolean | undefined;
  name?: string | undefined;
  id?: string | undefined;
  title?: string | undefined;
  "aria-label"?: string | undefined;
  "aria-describedby"?: string | undefined;
  "aria-invalid"?: boolean | "true" | "false" | undefined;
}) {
  const options = readOptions(children);
  const chosen = String(value ?? "");
  const current = options.find((option) => option.value === chosen) ?? options[0];
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<{
    left: number;
    width: number;
    top?: number;
    bottom?: number;
    maxHeight: number;
  } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const listId = useId();

  const change = (next: string) => {
    if (next !== chosen) onChange?.({ target: { value: next }, currentTarget: { value: next } });
  };
  const choose = (next: string) => {
    setOpen(false);
    button.current?.focus();
    change(next);
  };
  const position = () => {
    const box = button.current?.getBoundingClientRect();
    if (!box) return;
    const below = window.innerHeight - box.bottom - 8;
    const above = box.top - 8;
    const upward = below < 220 && above > below;
    setPlace({
      left: Math.min(box.left, window.innerWidth - Math.max(box.width, 160) - 8),
      width: box.width,
      ...(upward
        ? { bottom: window.innerHeight - box.top + 4, maxHeight: Math.min(288, above) }
        : { top: box.bottom + 4, maxHeight: Math.min(288, below) }),
    });
  };
  const show = () => {
    if (disabled) return;
    position();
    setActive(Math.max(0, current ? options.indexOf(current) : 0));
    setOpen(true);
  };
  const step = (from: number, by: number) => {
    let index = from;
    for (let n = 0; n < options.length; n++) {
      index = (index + by + options.length) % options.length;
      if (!options[index]?.disabled) return index;
    }
    return from;
  };

  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!button.current?.contains(target) && !list.current?.contains(target)) setOpen(false);
    };
    const follow = (event: Event) => {
      if (list.current?.contains(event.target as Node)) return;
      position();
    };
    document.addEventListener("mousedown", outside);
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => {
      document.removeEventListener("mousedown", outside);
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
    };
  }, [open]);
  useEffect(() => {
    if (open)
      list.current
        ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
        ?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
        event.preventDefault();
        show();
      }
      return;
    }
    if (event.key === "Escape") {
      // Close the list only, not the window it sits in.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === "Tab") setOpen(false);
    else if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => step(index, 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => step(index, -1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActive(step(-1, 1));
    } else if (event.key === "End") {
      event.preventDefault();
      setActive(step(options.length, -1));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const option = options[active];
      if (option && !option.disabled) choose(option.value);
    } else if (event.key.length === 1) {
      // Type the first letters of an item to jump to it.
      const now = Date.now();
      typed.current = {
        text: (now - typed.current.at < 700 ? typed.current.text : "") + event.key.toLowerCase(),
        at: now,
      };
      const found = options.findIndex(
        (option) => !option.disabled && option.label.toLowerCase().startsWith(typed.current.text),
      );
      if (found >= 0) setActive(found);
    }
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        id={id}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        title={title}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
        className={cx(
          "min-h-9 rounded-lg border border-input bg-card pl-3 text-sm text-foreground shadow-xs outline-none focus:border-brand focus:ring-2 focus:ring-brand/20",
          className,
          "relative inline-grid cursor-pointer items-center pr-8 text-left disabled:cursor-not-allowed disabled:opacity-60",
          open && "border-brand ring-2 ring-brand/20",
        )}
      >
        {/* Every label is laid in the same cell, so the box is as wide as the longest one and never resizes. */}
        {options.length <= 60 &&
          options.map((option, index) => (
            <span
              key={`${option.value}-${index}`}
              aria-hidden="true"
              className="invisible col-start-1 row-start-1 h-0 truncate"
            >
              {option.label}
            </span>
          ))}
        <span className="col-start-1 row-start-1 truncate">{current?.label ?? ""}</span>
        <ChevronDown
          size={15}
          aria-hidden="true"
          className={cx(
            "pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground transition-transform duration-150",
            open && "rotate-180",
          )}
        />
      </button>
      <select
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        name={name}
        required={required}
        disabled={disabled}
        value={chosen}
        onChange={(event) => change(event.target.value)}
      >
        {children}
      </select>
      {open &&
        place &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={list}
            id={listId}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: "fixed",
              left: place.left,
              minWidth: Math.max(place.width, 160),
              maxHeight: place.maxHeight,
              ...(place.top !== undefined ? { top: place.top } : { bottom: place.bottom }),
            }}
            className="z-[80] max-w-[min(28rem,calc(100vw-1rem))] overflow-y-auto rounded-lg border border-border bg-popover p-1 text-sm text-popover-foreground shadow-lg animate-in fade-in-0 duration-100"
          >
            {options.map((option, index) => {
              const selected = option.value === current?.value;
              const heading =
                option.group && (index === 0 || options[index - 1]?.group !== option.group);
              return (
                <Fragment key={`${option.value}-${index}`}>
                  {heading && (
                    <p className="px-2.5 pt-2 pb-1 text-xs font-semibold text-muted-foreground">
                      {option.group}
                    </p>
                  )}
                  <div
                    id={`${listId}-${index}`}
                    role="option"
                    data-index={index}
                    aria-selected={selected}
                    aria-disabled={option.disabled || undefined}
                    onMouseEnter={() => !option.disabled && setActive(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => !option.disabled && choose(option.value)}
                    className={cx(
                      "flex cursor-pointer items-center gap-2 rounded-md py-1.5 pr-3 pl-2",
                      index === active && !option.disabled && "bg-muted",
                      selected && "font-medium text-foreground",
                      option.disabled && "cursor-default opacity-40",
                      !option.value && !selected && "text-muted-foreground",
                    )}
                  >
                    <Check
                      size={14}
                      aria-hidden="true"
                      className={cx("shrink-0 text-brand", !selected && "invisible")}
                    />
                    <span className="truncate">{option.label || " "}</span>
                  </div>
                </Fragment>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
