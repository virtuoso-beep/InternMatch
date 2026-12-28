import { useCallback, useId, useLayoutEffect, useRef, useState, type PointerEvent } from "react";

export type Point = { similarity: number; suitable: boolean };
export type Curve = { intercept: number; slope: number };

const percent = (value: number) => `${Math.round(value * 100)}%`;

const probability = (curve: Curve, x: number) =>
  1 / (1 + Math.exp(-(curve.intercept + curve.slope * x)));

/** How the scores are spread, as one smooth hill per kind of match (0 to 1, each on its own scale). */
function hill(points: Point[], suitable: boolean, at: number[]): number[] {
  const scores = points.filter((p) => p.suitable === suitable).map((p) => p.similarity);
  const soft = 0.008;
  const sums = at.map((x) =>
    scores.reduce((sum, score) => sum + Math.exp(-0.5 * ((x - score) / soft) ** 2), 0),
  );
  const most = Math.max(...sums, 1e-9);
  return sums.map((sum) => (scores.length ? sum / most : 0));
}

/** The Logistic Regression curve over two soft hills that show where the real matches are. Fills its card; moving
 *  over it reads the chance at that score. */
export function MatchingCurve({ curve, points }: { curve: Curve; points: Point[] }) {
  const id = useId().replace(/[^\w-]/g, "");
  const box = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const [hover, setHover] = useState<number | null>(null);
  const measure = useCallback(
    () => setSize({ width: box.current?.clientWidth ?? 0, height: box.current?.clientHeight ?? 0 }),
    [],
  );
  useLayoutEffect(() => {
    measure();
    const observer = new ResizeObserver(measure);
    if (box.current) observer.observe(box.current);
    return () => observer.disconnect();
  }, [measure]);

  const narrow = width < 560;
  const [left, right, top, bottom] = [48, width - 14, 14, height - 46];
  const scores = points.map((point) => point.similarity);
  const cutoff = -curve.intercept / curve.slope;
  // Wide enough for every score and for the whole S: from almost never to almost always.
  const reach = 3.5 / Math.abs(curve.slope);
  const from = Math.max(0, Math.floor(Math.min(cutoff - reach, ...scores) * 20) / 20);
  const to = Math.min(1, Math.ceil(Math.max(cutoff + reach, ...scores) * 20) / 20);
  const x = (value: number) => left + ((value - from) / (to - from)) * (right - left);
  const y = (value: number) => bottom - value * (bottom - top);
  const at = Array.from({ length: 161 }, (_, i) => from + ((to - from) * i) / 160);
  const draw = (values: number[]) =>
    values.map((v, i) => `${i ? "L" : "M"}${x(at[i]!).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const line = draw(at.map((value) => probability(curve, value)));
  const close = `L${right},${bottom}L${left},${bottom}Z`;
  const step = narrow ? 0.1 : 0.05;
  const ticks = Array.from({ length: Math.floor((to - from) / step + 1e-6) + 1 }, (_, i) =>
    Number((from + i * step).toFixed(2)),
  );
  const hasCutoff = curve.slope > 0 && cutoff > from && cutoff < to;
  const chance = hover === null ? 0 : probability(curve, hover);
  const read = (value: number) => Math.min(to, Math.max(from, value));
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const px = event.clientX - event.currentTarget.getBoundingClientRect().left;
    setHover(
      px >= left && px <= right ? from + ((px - left) / (right - left)) * (to - from) : null,
    );
  };
  const start = hover ?? (hasCutoff ? cutoff : (from + to) / 2);
  const keys: Record<string, number> = {
    ArrowRight: start + 0.01,
    ArrowUp: start + 0.01,
    ArrowLeft: start - 0.01,
    ArrowDown: start - 0.01,
    Home: from,
    End: to,
  };
  const text = { fill: "var(--muted-foreground)", fontSize: 12 };

  return (
    <div ref={box} className="relative h-72 min-h-0 w-full md:h-auto md:flex-1">
      {width > 0 && height > 0 && (
        <svg
          width={width}
          height={height}
          role="slider"
          tabIndex={0}
          aria-label="Similarity score. Use the arrow keys to read the chance at each score."
          aria-valuemin={from}
          aria-valuemax={to}
          aria-valuenow={Number(start.toFixed(2))}
          aria-valuetext={`Similarity ${start.toFixed(2)}: ${percent(probability(curve, start))} chance, ${probability(curve, start) >= 0.5 ? "picked" : "not picked"}`}
          className="absolute inset-0 block touch-pan-y rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onKeyDown={(event) => {
            const next = keys[event.key];
            if (next === undefined) return;
            event.preventDefault();
            setHover(read(next));
          }}
          onBlur={() => setHover(null)}
          onPointerDown={move}
          onPointerMove={move}
          onPointerLeave={() => setHover(null)}
        >
          <defs>
            <linearGradient id={`${id}-area`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--ai-line)" stopOpacity={0.2} />
              <stop offset="1" stopColor="var(--ai-line)" stopOpacity={0} />
            </linearGradient>
            <linearGradient id={`${id}-yes`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--ai-yes)" stopOpacity={0.55} />
              <stop offset="1" stopColor="var(--ai-yes)" stopOpacity={0.08} />
            </linearGradient>
            <linearGradient id={`${id}-no`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--muted-foreground)" stopOpacity={0.3} />
              <stop offset="1" stopColor="var(--muted-foreground)" stopOpacity={0.04} />
            </linearGradient>
          </defs>
          {[0, 0.5, 1].map((tick) => (
            <g key={tick}>
              <line
                x1={left}
                x2={right}
                y1={y(tick)}
                y2={y(tick)}
                stroke="var(--border)"
                strokeDasharray={tick === 0.5 ? "4 5" : undefined}
              />
              <text x={left - 8} y={y(tick) + 4} textAnchor="end" {...text}>
                {percent(tick)}
              </text>
            </g>
          ))}
          {ticks.map((tick) => (
            <text
              key={tick}
              x={Math.min(x(tick), right - 4)}
              y={bottom + 18}
              textAnchor="middle"
              {...text}
            >
              {tick.toFixed(2)}
            </text>
          ))}
          <text x={left} y={height - 6} {...text} fontWeight={600}>
            Weak fit
          </text>
          <text x={(left + right) / 2} y={height - 6} textAnchor="middle" {...text}>
            {narrow ? "Similarity score" : "Similarity score between the student and the company"}
          </text>
          <text x={right} y={height - 6} textAnchor="end" {...text} fontWeight={600}>
            Strong fit
          </text>
          <path d={line + close} fill={`url(#${id}-area)`} />
          {[false, true].map((suitable) => {
            const path = draw(hill(points, suitable, at).map((v) => v * 0.42));
            return (
              <g key={String(suitable)}>
                <path d={path + close} fill={`url(#${id}-${suitable ? "yes" : "no"})`} />
                <path
                  d={path}
                  fill="none"
                  stroke={suitable ? "var(--ai-yes)" : "var(--muted-foreground)"}
                  strokeOpacity={suitable ? 0.9 : 0.45}
                  strokeWidth={1.5}
                />
              </g>
            );
          })}
          <path
            d={line}
            fill="none"
            stroke="var(--ai-line)"
            strokeWidth={3.5}
            strokeLinecap="round"
          />
          {hasCutoff && hover === null && (
            <g>
              <circle cx={x(cutoff)} cy={y(0.5)} r={11} fill="var(--ai-line)" fillOpacity={0.15} />
              <circle
                cx={x(cutoff)}
                cy={y(0.5)}
                r={5.5}
                fill="var(--ai-line)"
                stroke="var(--card)"
                strokeWidth={2}
              />
              <g transform={`translate(${x(cutoff) - 142} ${y(0.5) - 36})`}>
                <rect width={128} height={26} rx={13} fill="var(--ai-line)" />
                <text
                  x={64}
                  y={17}
                  textAnchor="middle"
                  fill="var(--brand-foreground)"
                  fontSize={12}
                  fontWeight={600}
                >
                  Picked from {cutoff.toFixed(2)}
                </text>
              </g>
            </g>
          )}
          {hover !== null && (
            <g pointerEvents="none">
              <line
                x1={x(hover)}
                x2={x(hover)}
                y1={top}
                y2={bottom}
                stroke="var(--foreground)"
                strokeOpacity={0.35}
              />
              <circle
                cx={x(hover)}
                cy={y(chance)}
                r={5.5}
                fill="var(--ai-line)"
                stroke="var(--card)"
                strokeWidth={2}
              />
            </g>
          )}
        </svg>
      )}
      {hover !== null && (
        <div
          className="pointer-events-none absolute z-10 w-36 rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-lg"
          style={{
            left: x(hover) + 160 > width ? x(hover) - 156 : x(hover) + 12,
            top: Math.max(0, Math.min(y(chance) - 30, height - 110)),
          }}
        >
          <p className="text-muted-foreground">Similarity {hover.toFixed(2)}</p>
          <p className="mt-0.5 text-base font-semibold text-foreground tabular-nums">
            {percent(chance)} chance
          </p>
          <p className={chance >= 0.5 ? "font-semibold text-foreground" : "text-muted-foreground"}>
            {chance >= 0.5 ? "Picked" : "Not picked"}
          </p>
        </div>
      )}
    </div>
  );
}
