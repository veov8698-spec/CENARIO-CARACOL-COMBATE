import { useEffect, useRef, useState, useCallback } from "react";
import { createWorld, type WorldHandle, type Mode, type Quality } from "./scene/world";
import type { Finding } from "./scene/audit";

const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: "caminhar", label: "Caminhar", hint: "1ª pessoa" },
  { id: "voo", label: "Voo livre", hint: "Q / E altura" },
  { id: "cinema", label: "Cinemático", hint: "câmera automática" },
];

const statusColor: Record<string, string> = {
  corrigido: "text-emerald-300 border-emerald-500/40 bg-emerald-500/10",
  validado: "text-sky-300 border-sky-500/40 bg-sky-500/10",
  pendente: "text-amber-300 border-amber-500/40 bg-amber-500/10",
  informativo: "text-stone-300 border-stone-500/40 bg-stone-500/10",
};

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const world = useRef<WorldHandle | null>(null);
  const [progress, setProgress] = useState(0);
  const [msg, setMsg] = useState("Iniciando…");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("caminhar");
  const [quality, setQuality] = useState<Quality>("alta");
  const [fx, setFx] = useState({ rays: true, reflect: true, grass: true, bloom: true });
  const [panel, setPanel] = useState(false);
  const [hud, setHud] = useState(true);
  const [tab, setTab] = useState<"todos" | "textura" | "geometria">("todos");
  const [findings, setFindings] = useState<Finding[]>([]);
  const [stats, setStats] = useState({ scanned: 0, detected: 0, fixed: 0, validated: 0, passes: 0, checksOk: 0 });
  const [perf, setPerf] = useState({ fps: 0, tris: 0, calls: 0 });
  const [worldStats, setWorldStats] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!host.current) return;
    let disposed = false;
    let w: WorldHandle | null = null;
    createWorld(host.current, (p, m) => {
      if (!disposed) {
        setProgress(p);
        setMsg(m);
      }
    })
      .then((h) => {
        if (disposed) {
          h.dispose();
          return;
        }
        w = h;
        world.current = h;
        setWorldStats(h.stats);
        const sync = () => {
          setFindings([...h.audit.findings]);
          setStats({ ...h.audit.stats });
        };
        h.audit.listeners.add(sync);
        sync();
        setReady(true);
      })
      .catch((e) => {
        console.error(e);
        setError(String(e?.message ?? e));
      });
    return () => {
      disposed = true;
      w?.dispose();
      world.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const id = setInterval(() => {
      const i = world.current?.info();
      if (i) setPerf({ fps: Math.round(i.fps), tris: i.tris, calls: i.calls });
    }, 700);
    return () => clearInterval(id);
  }, [ready]);

  const changeMode = useCallback((m: Mode) => {
    setMode(m);
    world.current?.setMode(m);
  }, []);
  const changeQ = (q: Quality) => {
    setQuality(q);
    world.current?.setQuality(q);
  };
  const toggle = (k: keyof typeof fx) => {
    const v = !fx[k];
    setFx({ ...fx, [k]: v });
    world.current?.toggle(k, v);
  };

  const shown = findings.filter((f) => tab === "todos" || f.cat === tab);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#0b0f0c] text-stone-100 select-none">
      <div ref={host} className="absolute inset-0" />

      {!ready && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-[radial-gradient(ellipse_at_center,#1b2a1c_0%,#080b08_75%)]">
          <div className="mb-8 text-center">
            <div className="text-xs uppercase tracking-[0.4em] text-emerald-200/60">Cenário 3D cinematográfico</div>
            <h1 className="mt-3 font-serif text-4xl md:text-5xl text-stone-100" style={{ textShadow: "0 2px 30px rgba(200,255,200,.2)" }}>
              Fazenda nas Montanhas
            </h1>
            <p className="mt-3 text-sm text-stone-400">Casa de pedra e tijolo • horta • riacho cristalino • floresta de espécies mistas</p>
          </div>
          {error ? (
            <div className="max-w-lg rounded-lg border border-red-500/40 bg-red-950/50 p-4 text-sm text-red-200">Erro ao iniciar o WebGL: {error}</div>
          ) : (
            <>
              <div className="h-1.5 w-80 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-amber-300 transition-all duration-300" style={{ width: `${Math.round(progress * 100)}%` }} />
              </div>
              <div className="mt-4 h-5 text-xs text-stone-400">{msg}</div>
            </>
          )}
        </div>
      )}

      {ready && hud && (
        <>
          <div className="pointer-events-none absolute left-5 top-5 z-10">
            <div className="text-[10px] uppercase tracking-[0.35em] text-amber-100/70">Propriedade rural</div>
            <div className="font-serif text-2xl text-stone-50 drop-shadow-[0_2px_8px_rgba(0,0,0,.7)]">Fazenda nas Montanhas</div>
          </div>

          <div className="absolute right-5 top-5 z-10 flex flex-col items-end gap-2">
            <div className="flex gap-1 rounded-xl border border-white/10 bg-black/45 p-1 backdrop-blur-md">
              {MODES.map((m) => (
                <button key={m.id} onClick={() => changeMode(m.id)} title={m.hint} className={`rounded-lg px-3 py-1.5 text-xs transition ${mode === m.id ? "bg-amber-200/90 text-stone-900" : "text-stone-200 hover:bg-white/10"}`}>
                  {m.label}
                </button>
              ))}
            </div>
            <div className="flex gap-1 rounded-xl border border-white/10 bg-black/45 p-1 backdrop-blur-md">
              {(["alta", "media", "baixa"] as Quality[]).map((q) => (
                <button key={q} onClick={() => changeQ(q)} className={`rounded-lg px-3 py-1.5 text-xs capitalize transition ${quality === q ? "bg-emerald-200/90 text-stone-900" : "text-stone-200 hover:bg-white/10"}`}>
                  {q === "media" ? "média" : q}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap justify-end gap-1 rounded-xl border border-white/10 bg-black/45 p-1 backdrop-blur-md">
              {([["rays", "Raios de luz"], ["reflect", "Reflexos"], ["bloom", "Bloom"], ["grass", "Vegetação baixa"]] as const).map(([k, l]) => (
                <button key={k} onClick={() => toggle(k)} className={`rounded-lg px-2.5 py-1.5 text-xs transition ${fx[k] ? "bg-white/20 text-white" : "text-stone-400 hover:bg-white/10"}`}>
                  {l}
                </button>
              ))}
            </div>
            <button onClick={() => setPanel((p) => !p)} className={`rounded-xl border px-3 py-2 text-xs backdrop-blur-md transition ${panel ? "border-emerald-300/50 bg-emerald-300/20 text-emerald-100" : "border-white/10 bg-black/45 text-stone-100 hover:bg-white/10"}`}>
              🛡 Agente de auditoria · {stats.fixed} correções
            </button>
          </div>

          <div className="pointer-events-none absolute bottom-4 left-5 z-10 text-[11px] leading-relaxed text-stone-200/80 drop-shadow-[0_1px_4px_rgba(0,0,0,.8)]">
            <div><b className="text-amber-100">WASD / setas</b> mover · <b className="text-amber-100">Shift</b> correr · <b className="text-amber-100">arrastar</b> olhar · <b className="text-amber-100">scroll</b> zoom</div>
            <div className="opacity-70">{perf.fps} fps · {(perf.tris / 1e6).toFixed(2)} M triângulos · {perf.calls} draw calls</div>
          </div>
          <button onClick={() => setHud(false)} className="absolute bottom-4 right-5 z-10 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-[11px] text-stone-300 backdrop-blur-md hover:bg-white/10">
            Ocultar interface
          </button>

          {panel && (
            <div className="absolute right-5 top-[210px] bottom-14 z-20 flex w-[420px] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0c120e]/90 shadow-2xl backdrop-blur-xl">
              <div className="border-b border-white/10 p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-semibold text-stone-100">Agente de auditoria de texturas e modelos</div>
                    <div className="text-[11px] text-stone-400">detecta → corrige a origem → valida · varredura contínua</div>
                  </div>
                  <button onClick={() => world.current?.reaudit()} className="rounded-lg bg-emerald-300/90 px-2.5 py-1.5 text-[11px] font-medium text-stone-900 hover:bg-emerald-200">
                    Reauditar
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-4 gap-2 text-center">
                  {[["Analisados", stats.scanned], ["Detectados", stats.detected], ["Corrigidos", stats.fixed], ["Checks OK", stats.checksOk]].map(([l, v]) => (
                    <div key={l as string} className="rounded-lg bg-white/5 p-2">
                      <div className="text-lg font-semibold tabular-nums text-stone-50">{v}</div>
                      <div className="text-[9px] uppercase tracking-wider text-stone-400">{l}</div>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex gap-1">
                  {(["todos", "textura", "geometria"] as const).map((t) => (
                    <button key={t} onClick={() => setTab(t)} className={`rounded-md px-2.5 py-1 text-[11px] capitalize ${tab === t ? "bg-white/20 text-white" : "text-stone-400 hover:bg-white/10"}`}>
                      {t}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto p-3">
                {shown.length === 0 && <div className="p-4 text-center text-xs text-stone-500">Nenhum achado.</div>}
                {shown.slice(0, 120).map((f) => (
                  <div key={f.id} className={`rounded-lg border p-2.5 text-[11px] ${statusColor[f.status]}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-semibold">{f.kind}</div>
                      <span className="shrink-0 rounded bg-black/30 px-1.5 py-0.5 text-[9px] uppercase tracking-wide">{f.status}</span>
                    </div>
                    <div className="mt-0.5 text-stone-300/90">{f.asset} — {f.detail}</div>
                    {f.fix && <div className="mt-1 text-stone-200/80">↳ {f.fix}</div>}
                  </div>
                ))}
              </div>
              <div className="border-t border-white/10 p-3 text-[10px] leading-relaxed text-stone-400">
                {Object.entries(worldStats).map(([k, v]) => `${k}: ${v.toLocaleString("pt-BR")}`).join(" · ")}
              </div>
            </div>
          )}
        </>
      )}
      {ready && !hud && (
        <button onClick={() => setHud(true)} className="absolute bottom-4 right-5 z-10 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-[11px] text-stone-300 backdrop-blur-md hover:bg-white/10">
          Mostrar interface
        </button>
      )}
    </div>
  );
}
