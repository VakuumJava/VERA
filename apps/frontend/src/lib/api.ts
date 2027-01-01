import { invoke, isTauri } from "@tauri-apps/api/core";
import { notify, notifyError } from "./notice";

let base = "";
let token = "";
export async function initializeConnection() {
  if (isTauri()) {
    const connection = await invoke<{ url: string; token: string }>(
      "connection_info",
    );
    base = connection.url;
    token = connection.token;
  }
}
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
export async function responseFor(
  path: string,
  options: RequestInit = {},
): Promise<Response> {
  const headers: Record<string, string> = { "X-VERA-Client": "workbench" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body && !(options.body instanceof FormData))
    headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(`${base}/api${path}`, {
      ...options,
      headers: { ...headers, ...options.headers },
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new Error("Analysis service is offline. Restart VERA, then retry.");
  }
  if (!response.ok) {
    const error = await response
      .json()
      .catch(() => ({ detail: `Service returned ${response.status}` }));
    throw new ApiError(
      typeof error.detail === "string"
        ? error.detail
        : JSON.stringify(error.detail),
      response.status,
    );
  }
  return response;
}
export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  return (await responseFor(path, options)).json() as Promise<T>;
}

export async function streamJson<T>(
  path: string,
  body: unknown,
  onEvent: (event: T) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await responseFor(path, {
    method: "POST",
    body: JSON.stringify(body),
    signal,
  });
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Streaming is not available in this client");
  const decoder = new TextDecoder();
  let buffer = "";
  const drain = (final = false) => {
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) onEvent(JSON.parse(line) as T);
      newline = buffer.indexOf("\n");
    }
    if (final && buffer.trim()) {
      onEvent(JSON.parse(buffer.trim()) as T);
      buffer = "";
    }
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      drain();
    }
    buffer += decoder.decode();
    drain(true);
  } finally {
    reader.releaseLock();
  }
}
export function events(
  onEvent: (event: { type: string; binary_id?: string }) => void,
) {
  const endpoint = base || window.location.origin;
  const socket = new WebSocket(`${endpoint.replace(/^http/, "ws")}/api/events`);
  socket.onopen = () => {
    if (token) socket.send(JSON.stringify({ token }));
  };
  socket.onmessage = (e) => {
    const event = JSON.parse(e.data);
    if (!["connected", "heartbeat"].includes(event.type)) onEvent(event);
  };
  return () => {
    socket.onmessage = null;
    if (socket.readyState === WebSocket.CONNECTING)
      socket.onopen = () => socket.close();
    else socket.close();
  };
}
// One string is far smaller than a JSON array of numbers, and the shell reads
// it without a copy per byte.
const base64 = (data: Uint8Array) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(new Error("The file could not be prepared."));
    reader.readAsDataURL(new Blob([new Uint8Array(data)]));
  });
export function download(
  name: string,
  content: string | Uint8Array,
  type = "text/plain",
  onSaved?: () => void,
) {
  if (isTauri()) {
    const body =
      typeof content === "string"
        ? Promise.resolve(content)
        : base64(content).then((value) => ({ base64: value }));
    void body
      .then((value) =>
        invoke<string | null>("save_document", { name, content: value }),
      )
      .then((path) => {
        if (path) {
          notify(`Saved ${path}`);
          onSaved?.();
        }
      })
      .catch((error: unknown) => notifyError(error));
    return;
  }
  const body = typeof content === "string" ? content : new Uint8Array(content);
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function bytes(size: number) {
  return size < 1024
    ? `${size} B`
    : size < 1048576
      ? `${(size / 1024).toFixed(1)} KiB`
      : `${(size / 1048576).toFixed(1)} MiB`;
}
export function canonicalAddress(value: string): `0x${string}` | null {
  const v = value.trim().replace(/^0x/i, "");
  return /^[0-9a-fA-F]{1,16}$/.test(v)
    ? `0x${BigInt(`0x${v}`).toString(16)}`
    : null;
}
