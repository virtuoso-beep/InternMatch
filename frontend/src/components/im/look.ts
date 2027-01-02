import { createContext, useContext, type ReactNode } from "react";

/**
 * The simple look: large titles, one search box, soft status labels and a maroon menu. Students, coordinators,
 * supervisors and deans have it; the administrator keeps the older look. The shell sets it; see [data-look] in
 * styles.css.
 */
export const SimpleLook = createContext(false);
export const useSimpleLook = () => useContext(SimpleLook);

/** This page follows the semester chosen on the Dashboard, so it needs no picker of its own. */
export const SemesterInBar = createContext(false);
export const useSemesterInBar = () => useContext(SemesterInBar);

/** For the right side of the page's title: the semester picker (Dashboard) or its name. Empty where tabs hold it. */
export const SemesterSpot = createContext<ReactNode>(null);
export const useSemesterSpot = () => useContext(SemesterSpot);
