import { createContext } from "react";

export type ListPaging = {
  anchor: HTMLElement;
  page: number;
  lastPage: number;
  text: string;
  open: (page: number) => void;
};

/** Lets the list at the end of a page share the one pager at the bottom of the window. */
export const ScreenPaging = createContext<{
  joined: string | null;
  register: (id: string, list: ListPaging | null) => void;
}>({ joined: null, register: () => {} });
