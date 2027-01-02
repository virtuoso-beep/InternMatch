import { pageRows } from "@/lib/smallScreen";
import { useState, type ReactNode } from "react";
import { ListPager } from "./ui";

/**
 * Shows a list one page at a time, with the same "Showing 1–10 of 42 … · Previous · Page 1 of 5 · Next" pager every
 * other list uses. The list itself is drawn by `children` from the rows of the current page.
 */
export function Paged<T>({
  items,
  noun,
  perPage = 10,
  loose = false,
  children,
}: {
  items: T[];
  noun: string;
  perPage?: number;
  /** The items are separate cards (see ListPager). */
  loose?: boolean;
  children: (shown: T[]) => ReactNode;
}) {
  const [page, setPage] = useState(1);
  const lastPage = Math.max(1, Math.ceil(items.length / perPage));
  const current = Math.min(page, lastPage);
  return (
    <>
      {children(pageRows(items, current, perPage))}
      <ListPager
        page={current}
        lastPage={lastPage}
        total={items.length}
        perPage={perPage}
        noun={noun}
        onPage={setPage}
        loose={loose}
      />
    </>
  );
}
