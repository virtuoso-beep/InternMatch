import { useEffect, useRef, useState } from "react";
import { Eraser, PenLine, Upload } from "lucide-react";
import { FormModal } from "./ui";

const WIDTH = 600;
const HEIGHT = 200;
const INK = "#0b2a6b";

/** Trim the blank margin around the strokes and return a transparent PNG data URL (null when empty). */
function exportCanvas(canvas: HTMLCanvasElement): string | null {
  const context = canvas.getContext("2d");
  if (!context) return null;
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  let top = canvas.height;
  let left = canvas.width;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      if ((data[(y * canvas.width + x) * 4 + 3] ?? 0) > 0) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (right < 0) return null;
  const pad = 6;
  left = Math.max(0, left - pad);
  top = Math.max(0, top - pad);
  const width = Math.min(canvas.width, right + pad) - left;
  const height = Math.min(canvas.height, bottom + pad) - top;
  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  out.getContext("2d")?.drawImage(canvas, left, top, width, height, 0, 0, width, height);
  return out.toDataURL("image/png");
}

/**
 * Sign by drawing with a finger, pen or mouse, or by uploading a photo of a signature.
 * The result is a PNG data URL that is printed above the name on the form and the PDF.
 */
export function SignaturePad({
  open,
  onClose,
  title,
  signer,
  onSign,
  busy = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  signer: string;
  onSign: (signature: string) => void | Promise<void>;
  busy?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setEmpty(true);
      setError(null);
    }
  }, [open]);

  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - box.left) / box.width) * WIDTH,
      y: ((event.clientY - box.top) / box.height) * HEIGHT,
    };
  };
  const context = () => {
    const ctx = canvas.current?.getContext("2d");
    if (ctx) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
    }
    return ctx;
  };
  const clear = () => {
    canvas.current?.getContext("2d")?.clearRect(0, 0, WIDTH, HEIGHT);
    setEmpty(true);
    setError(null);
  };
  const upload = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Choose a picture file (PNG or JPG).");
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const ctx = canvas.current?.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, WIDTH, HEIGHT);
      const scale = Math.min(WIDTH / image.width, HEIGHT / image.height, 1);
      const w = image.width * scale;
      const h = image.height * scale;
      ctx.drawImage(image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
      // A photo of ink on white paper: make the paper transparent so only the ink is printed.
      const pixels = ctx.getImageData(0, 0, WIDTH, HEIGHT);
      for (let i = 0; i < pixels.data.length; i += 4) {
        const light =
          ((pixels.data[i] ?? 0) + (pixels.data[i + 1] ?? 0) + (pixels.data[i + 2] ?? 0)) / 3;
        if (light > 200) pixels.data[i + 3] = 0;
      }
      ctx.putImageData(pixels, 0, 0);
      URL.revokeObjectURL(url);
      setEmpty(false);
      setError(null);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      setError("That picture could not be opened. Try another file.");
    };
    image.src = url;
  };

  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={title}
      description={`Signing as ${signer}. Saved privately and added to the documents you authorize.`}
      submitLabel="Use this signature"
      busyLabel="Signing…"
      busy={busy}
      submitDisabled={empty}
      confirmDiscard={false}
      onSubmit={async () => {
        const signature = canvas.current ? exportCanvas(canvas.current) : null;
        if (!signature) {
          setError("Draw or upload your signature first.");
          return;
        }
        await onSign(signature);
      }}
    >
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <PenLine size={16} aria-hidden="true" />
          Sign inside the box with your finger, pen or mouse.
        </div>
        <div className="relative overflow-hidden rounded-xl border-2 border-dashed border-brand/40 bg-white">
          <canvas
            ref={canvas}
            width={WIDTH}
            height={HEIGHT}
            aria-label="Signature box. Draw your signature here."
            className="block h-auto w-full touch-none cursor-crosshair"
            onPointerDown={(event) => {
              const ctx = context();
              if (!ctx) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              drawing.current = true;
              const { x, y } = point(event);
              ctx.beginPath();
              ctx.moveTo(x, y);
              ctx.lineTo(x + 0.1, y + 0.1);
              ctx.stroke();
              setEmpty(false);
            }}
            onPointerMove={(event) => {
              if (!drawing.current) return;
              const ctx = context();
              const { x, y } = point(event);
              ctx?.lineTo(x, y);
              ctx?.stroke();
            }}
            onPointerUp={() => (drawing.current = false)}
            onPointerLeave={() => (drawing.current = false)}
          />
          <div className="pointer-events-none absolute inset-x-8 bottom-10 border-b border-slate-300" />
          {empty && (
            <span className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-slate-400">
              Sign here
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={clear}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium hover:bg-muted"
          >
            <Eraser size={16} aria-hidden="true" />
            Clear
          </button>
          <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-sm font-medium hover:bg-muted">
            <Upload size={16} aria-hidden="true" />
            Upload a picture instead
            <input
              type="file"
              accept="image/png,image/jpeg"
              className="sr-only"
              onChange={(event) => {
                upload(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </label>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </FormModal>
  );
}
