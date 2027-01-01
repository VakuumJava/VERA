import { useId, type ReactNode } from "react";
import { AlertTriangle, ArrowRight, LoaderCircle, X } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { reason } from "../lib/notice";

export function Owl({
  state = "idle",
  size = 48,
}: {
  state?: "idle" | "working" | "done";
  size?: number;
}) {
  const clip = useId().replace(/:/g, "");
  return (
    <span
      className={`owl owl--${state}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg viewBox="238 36 685 685" width="100%" height="100%">
        <defs>
          <clipPath id={clip}>
            <path d="M327 44 Q317 136 363 181 L342 163 Q362 242 415 271 Q371 287 319 384 L361 352 Q296 441 280 548 L333 484 Q293 535 273 689 L327 610 L295 711 H887 Q853 602 754 553 L763 501 L790 527 Q837 503 835 426 L822 388 Q861 349 846 301 Q889 198 807 127 L811 200 L797 179 Q797 222 772 231 Q676 183 599 183 Q531 115 427 85 L465 123 Q367 86 327 44 Z" />
          </clipPath>
        </defs>
        <image
          href="/logo.webp"
          width="1536"
          height="1024"
          clipPath={`url(#${clip})`}
        />
      </svg>
    </span>
  );
}
export function Empty({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <Owl size={100} />
      <h2>{title}</h2>
      <div className="muted empty-copy">{children}</div>
      {action}
    </div>
  );
}
export function Loading({
  children = "Loading analysis…",
}: {
  children?: ReactNode;
}) {
  return (
    <div className="loading">
      <Owl state="working" size={62} />
      <span>{children}</span>
    </div>
  );
}
export function ErrorState({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  return (
    <div className="error-state" role="alert">
      <AlertTriangle size={18} />
      <div>
        <strong>Unable to complete this action</strong>
        <p>{reason(error)}</p>
        {retry && (
          <button onClick={retry}>
            Retry <ArrowRight size={13} />
          </button>
        )}
      </div>
    </div>
  );
}
export function Status({ value }: { value: string }) {
  return (
    <span className={`status status--${value}`}>
      <span />
      {value.replaceAll("_", " ")}
    </span>
  );
}
export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay" />
        <Dialog.Content className="modal">
          <header>
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close asChild>
              <button className="icon-button" aria-label="Close dialog">
                <X size={17} />
              </button>
            </Dialog.Close>
          </header>
          <Dialog.Description className="muted">
            {description}
          </Dialog.Description>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function BusyButton({
  busy,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean }) {
  return (
    <button {...props} disabled={busy || props.disabled}>
      {busy && <LoaderCircle size={14} className="spin" />}
      {children}
    </button>
  );
}
