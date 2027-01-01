import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Address } from "../lib/types";

const PER_FILE = 12,
  FILES = 40;
interface Recent {
  files: Record<string, Address[]>;
  visit: (binaryId: string, address: Address) => void;
}
// The last functions opened in each file, newest first.
export const useRecent = create<Recent>()(
  persist(
    (set) => ({
      files: {},
      visit: (binaryId, address) =>
        set(({ files }) => {
          const { [binaryId]: old = [], ...others } = files;
          if (old[0] === address) return { files };
          const kept = Object.entries(others).slice(-(FILES - 1));
          return {
            files: {
              ...Object.fromEntries(kept),
              [binaryId]: [
                address,
                ...old.filter((item) => item !== address),
              ].slice(0, PER_FILE),
            },
          };
        }),
    }),
    { name: "vera-recent-v1" },
  ),
);
