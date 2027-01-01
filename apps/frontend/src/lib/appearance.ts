import { create } from "zustand";
import { persist } from "zustand/middleware";

interface Settings {
  codeSize: number;
  motion: boolean;
  flight: boolean;
}
export const useAppearance = create<
  Settings & { set: (next: Partial<Settings>) => void }
>()(
  persist((set) => ({ codeSize: 15, motion: true, flight: true, set }), {
    name: "vera-display-v1",
  }),
);

export const animate = () =>
  useAppearance.getState().motion &&
  !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
