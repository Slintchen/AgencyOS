import { createContext } from "react";

/** The single live tool tree moves between documents. Never open a second session. */
export const FieldWindow = createContext<HTMLElement | null>(null);
