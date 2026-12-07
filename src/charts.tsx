import { useEffect, useRef, useState, type ReactNode } from "react";
import { fmtMoney } from "../shared/util";

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const shortMoney = (c: number) => {
  const d = c / 100, a = Math.abs(d);
  const s = a >= 10000 ? `$${Math.round(a / 1000)}k` : a >= 1000 ? `$${(a / 1000).toFixed(1).replace(/\.0$/, "")}k` : `$${Math.round(a)}`;
  return (d < 0 ? "−" : "") + s;
};
function niceTicks(min: number, max: number, n = 4): number[] {
  if (max === min) max = min + 1;
  const raw = (max - min) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.floor(min / step) * step; v <= max + step * 0.001; v += step) out.push(Math.round(v));
  return out;
}

// ---------------- Donut ----------------
export interface Slice { id: string; label: string; value: number; color: string }
export function Donut({ data, center, size = 200 }: { data: Slice[]; center?: ReactNode; size?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const total = data.reduce((a, b) => a + Math.max(0, b.value), 0);
  const r = size / 2 - 14, cx = size / 2, cy = size / 2, sw = 26;
  let acc = 0;
  const arcs = data.filter((d) => d.value > 0).map((d) => {
    const a0 = (acc / total) * Math.PI * 2 - Math.PI / 2;
    acc += d.value;
    const a1 = (acc / total) * Math.PI * 2 - Math.PI / 2;
    return { d, a0, a1 };
  });
  const path = (a0: number, a1: number) => {
    if (a1 - a0 >= Math.PI * 2 - 1e-6) a1 = a0 + Math.PI * 2 - 1e-4;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    return `M ${cx + r * Math.cos(a0)} ${cy + r * Math.sin(a0)} A ${r} ${r} 0 ${large} 1 ${cx + r * Math.cos(a1)} ${cy + r * Math.sin(a1)}`;
  };
  const h = hover !== null ? arcs[hover] : null;
  return (
    <div className="chart" style={{ width: size, maxWidth: "100%", margin: "0 auto" }}>
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={"Spending by category: " + data.map((d) => `${d.label} ${fmtMoney(d.value)}`).join(", ")}>
        {total === 0 && <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--grid)" strokeWidth={sw} />}
        {arcs.map((a, i) => (
          <path key={a.d.id} d={path(a.a0, a.a1)} fill="none" stroke={a.d.color} strokeWidth={hover === i ? sw + 6 : sw}
            onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} style={{ cursor: "pointer", transition: "stroke-width .1s" }} />
        ))}
        {/* 2px surface gaps between slices */}
        {arcs.length > 1 && arcs.map((a) => (
          <line key={"g" + a.d.id} x1={cx + (r - sw) * Math.cos(a.a0)} y1={cy + (r - sw) * Math.sin(a.a0)} x2={cx + (r + sw) * Math.cos(a.a0)} y2={cy + (r + sw) * Math.sin(a.a0)} stroke="var(--card)" strokeWidth={2.5} />
        ))}
      </svg>
      <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none", textAlign: "center" }}>
        {h ? <div><div className="bold small">{h.d.label}</div><div className="mid">{fmtMoney(h.d.value, { cents: false })}</div><div className="small muted">{Math.round((h.d.value / total) * 100)}%</div></div> : center}
      </div>
    </div>
  );
}

// ---------------- Line / band chart ----------------
export interface Series { name: string; color: string; values: (number | null)[]; dashed?: boolean; width?: number }
export interface Band { name: string; color: string; lo: number[]; hi: number[] }
export function LineChart({ labels, series, band, refLine, height = 220, yFmt = shortMoney, tipFmt = (v: number) => fmtMoney(v), xTickEvery, ariaLabel, markIndex }: {
  labels: string[]; series: Series[]; band?: Band; refLine?: { value: number; label: string; color?: string }; height?: number;
  yFmt?: (v: number) => string; tipFmt?: (v: number) => string; xTickEvery?: number; ariaLabel: string; markIndex?: number;
}) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hi, setHi] = useState<number | null>(null);
  const n = labels.length;
  const padL = 46, padR = 12, padT = 12, padB = 26;
  const vals = [...series.flatMap((s) => s.values.filter((v): v is number => v !== null)), ...(band ? [...band.lo, ...band.hi] : []), ...(refLine ? [refLine.value] : [])];
  let min = Math.min(0, ...vals), max = Math.max(1, ...vals);
  const ticks = niceTicks(min, max);
  min = Math.min(min, ticks[0]); max = Math.max(max, ticks[ticks.length - 1]);
  const x = (i: number) => padL + (n <= 1 ? 0 : (i / (n - 1)) * (W - padL - padR));
  const y = (v: number) => padT + (1 - (v - min) / (max - min || 1)) * (height - padT - padB);
  const every = xTickEvery ?? Math.max(1, Math.ceil(n / Math.max(3, Math.floor(W / 90))));
  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const box = (e.target as SVGRectElement).getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * (W - padL - padR);
    setHi(Math.max(0, Math.min(n - 1, Math.round((px / (W - padL - padR)) * (n - 1)))));
  };
  const linePath = (vs: (number | null)[]) => {
    let d = "", pen = false;
    vs.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
    return d;
  };
  return (
    <div className="chart" ref={ref}>
      <svg width={W} height={height} viewBox={`0 0 ${W} ${height}`} role="img" aria-label={ariaLabel}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="var(--grid)" strokeWidth={t === 0 ? 1.5 : 1} />
            <text x={padL - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--ink-3)" fontWeight={700}>{yFmt(t)}</text>
          </g>
        ))}
        {labels.map((l, i) => (i % every === 0 || i === n - 1) && (i === n - 1 || n - 1 - i >= every * 0.6) ? (
          <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} fontSize={11} fill="var(--ink-3)" fontWeight={700}>{l}</text>
        ) : null)}
        {band && <path d={`${band.hi.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join("")}${band.lo.map((_, j) => { const i = band.lo.length - 1 - j; return `L${x(i)},${y(band.lo[i])}`; }).join("")}Z`} fill={band.color} opacity={0.18} />}
        {refLine && (
          <g>
            <line x1={padL} x2={W - padR} y1={y(refLine.value)} y2={y(refLine.value)} stroke={refLine.color ?? "var(--amber)"} strokeDasharray="5 4" strokeWidth={1.5} />
            <text x={W - padR} y={y(refLine.value) - 5} textAnchor="end" fontSize={11} fontWeight={800} fill="var(--ink-2)">{refLine.label}</text>
          </g>
        )}
        {series.map((s) => <path key={s.name} d={linePath(s.values)} fill="none" stroke={s.color} strokeWidth={s.width ?? 2.5} strokeDasharray={s.dashed ? "5 5" : undefined} strokeLinejoin="round" strokeLinecap="round" />)}
        {markIndex !== undefined && series[0]?.values[markIndex] != null && <circle cx={x(markIndex)} cy={y(series[0].values[markIndex]!)} r={5} fill={series[0].color} stroke="var(--card)" strokeWidth={2} />}
        {hi !== null && (
          <g pointerEvents="none">
            <line x1={x(hi)} x2={x(hi)} y1={padT} y2={height - padB} stroke="var(--ink-3)" strokeWidth={1} />
            {series.map((s) => s.values[hi] != null && <circle key={s.name} cx={x(hi)} cy={y(s.values[hi]!)} r={4.5} fill={s.color} stroke="var(--card)" strokeWidth={2} />)}
          </g>
        )}
        <rect x={padL} y={padT} width={W - padL - padR} height={height - padT - padB} fill="transparent" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHi(null)} style={{ touchAction: "pan-y" }} />
      </svg>
      {hi !== null && (
        <div className="tip" style={{ left: Math.min(Math.max(x(hi), 90), W - 90), top: padT + 8 }}>
          <div className="faint" style={{ color: "inherit", opacity: .75 }}>{labels[hi]}</div>
          {band && <div>{band.name}: {tipFmt(band.lo[hi])} – {tipFmt(band.hi[hi])}</div>}
          {series.map((s) => s.values[hi] != null && <div key={s.name}><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 4, background: s.color, marginRight: 6 }} />{s.name}: {tipFmt(s.values[hi]!)}</div>)}
        </div>
      )}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; kind?: "box" | "line" | "dash" }[] }) {
  return <div className="legend">{items.map((i) => <span key={i.label}><i className={i.kind ?? "box"} style={{ background: i.color, borderColor: i.color }} />{i.label}</span>)}</div>;
}
