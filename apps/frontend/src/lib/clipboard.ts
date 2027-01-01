import { notify } from "./notice";

export async function copyText(value: string, what: string) {
  try {
    await navigator.clipboard.writeText(value);
    notify(`${what} copied`);
  } catch {
    notify("Clipboard unavailable. Select the text and copy it manually.");
  }
}
