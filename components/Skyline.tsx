"use client";

import { useEffect, useMemo, useState } from "react";
import type { Dict } from "@/lib/i18n";
import type { Project } from "@/lib/supabase";

const FLOOR_PX = 7;
const BASE_PX = 14;
const MAX_PX = 130;

// Stable left-to-right order (first registered on the left) so buildings never jump around.
export default function Skyline({
  projects,
  t,
  onSelect,
}: {
  projects: Project[];
  t: Dict;
  onSelect: (id: string) => void;
}) {
  const ordered = useMemo(
    () => [...projects].sort((a, b) => a.created_at.localeCompare(b.created_at)),
    [projects],
  );
  const totalFloors = useMemo(() => projects.reduce((a, p) => a + p.floors, 0), [projects]);

  // Remember each project's last floor count; flash the ones that just grew.
  const sig = projects.map((p) => `${p.id}:${p.floors}`).join(",");
  const [lastSig, setLastSig] = useState(sig);
  const [seen, setSeen] = useState<Map<string, number>>(() => new Map(projects.map((p) => [p.id, p.floors])));
  const [grew, setGrew] = useState<Set<string>>(new Set());
  if (sig !== lastSig) {
    const up = new Set<string>();
    for (const p of projects) {
      const before = seen.get(p.id);
      if (before !== undefined && p.floors > before) up.add(p.id);
    }
    setLastSig(sig);
    setSeen(new Map(projects.map((p) => [p.id, p.floors])));
    if (up.size) setGrew(up);
  }
  useEffect(() => {
    if (grew.size === 0) return;
    const id = setTimeout(() => setGrew(new Set()), 2500);
    return () => clearTimeout(id);
  }, [grew]);

  return (
    <section className="skyline relative mb-6 overflow-hidden rounded-2xl border border-white/10">
      <div className="flex items-baseline justify-between px-4 pt-3 text-xs font-semibold tracking-widest text-slate-400">
        <span>{t.skylineTitle}</span>
        <span className="text-amber-300">
          🧱 {totalFloors} {t.floorsTotal}
        </span>
      </div>
      <div className="overflow-x-auto">
        <div className="flex min-w-full items-end gap-1.5 px-4 pt-4" style={{ height: MAX_PX + 40 }}>
          {ordered.length === 0 && (
            <p className="self-center text-sm text-slate-500">{t.skylineEmpty}</p>
          )}
          {ordered.map((p) => {
            const h = Math.min(MAX_PX, BASE_PX + p.floors * FLOOR_PX);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelect(p.id)}
                title={`${p.discovered ? "🔭 " : ""}${p.name} · ${p.maker} · ${p.floors} ${t.commits}`}
                aria-label={`${t.viewProject}: ${p.name}`}
                className="group flex w-9 shrink-0 flex-col items-center"
              >
                <span
                  className={`mb-1 text-[10px] font-bold text-amber-300 transition-opacity ${
                    grew.has(p.id) ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                  }`}
                >
                  {p.floors}
                </span>
                <span
                  className={`building w-full rounded-t-sm ${p.discovered ? "building-found" : ""} ${grew.has(p.id) ? "building-grow" : ""}`}
                  style={{ height: h }}
                />
              </button>
            );
          })}
        </div>
      </div>
      <div className="h-2 bg-slate-900/80" />
      <p className="px-4 py-2 text-xs text-slate-500">{t.skylineHint}</p>
    </section>
  );
}
