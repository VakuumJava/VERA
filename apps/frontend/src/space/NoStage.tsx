import { RotateCcw } from "lucide-react";

export function NoStage({ retry }: { retry: () => void }) {
  return (
    <div className="space-failed" role="alert">
      <strong>3D is not available here</strong>
      <p>
        This device did not provide a WebGL context. The panel shows the same
        data.
      </p>
      <button onClick={retry}>
        <RotateCcw size={14} /> Try again
      </button>
    </div>
  );
}
