import { create } from "zustand";
import type { LucideIcon } from "lucide-react";
import type { Address, MarkColor } from "./types";

export interface MenuItem {
  label: string;
  icon?: LucideIcon;
  keys?: string;
  disabled?: boolean;
  run: () => void;
}
export type MenuEntry =
  | MenuItem
  | "line"
  | {
      mark: Address;
      color: MarkColor | null;
      choose: (color: MarkColor | null) => void;
    };
export interface Menu {
  x: number;
  y: number;
  title: string;
  detail?: string;
  entries: MenuEntry[];
}
interface MenuState {
  menu: Menu | null;
  open: (menu: Menu) => void;
  close: () => void;
}
export const useMenu = create<MenuState>()((set) => ({
  menu: null,
  open: (menu) => set({ menu }),
  close: () => set({ menu: null }),
}));

// A menu opened from the keyboard has no pointer position. It belongs to the
// element that has focus.
export function menuPoint(event: {
  clientX: number;
  clientY: number;
  target: EventTarget | null;
}) {
  if (event.clientX || event.clientY)
    return { x: event.clientX, y: event.clientY };
  const box = (event.target as Element | null)?.getBoundingClientRect?.();
  return box ? { x: box.left + 12, y: box.bottom } : { x: 0, y: 0 };
}
