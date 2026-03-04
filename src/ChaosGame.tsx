import { useState, useEffect, useRef, useCallback } from "react";

// ── geometry helpers ────────────────────────────────────────────
function regularPolygon(n, cx, cy, r) {
    return Array.from({ length: n }, (_, i) => {
        const a = (2 * Math.PI * i) / n - Math.PI / 2;
        return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
    });
}

function isConvex(verts) {
    const n = verts.length;
    let sign = null;
    for (let i = 0; i < n; i++) {
        const a = verts[i], b = verts[(i + 1) % n], c = verts[(i + 2) % n];
        const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
        if (Math.abs(cross) > 1e-9) {
            const s = cross > 0;
            if (sign === null) sign = s;
            else if (s !== sign) return false;
        }
    }
    return true;
}

function isInsideConvex(p, verts) {
    const n = verts.length;
    for (let i = 0; i < n; i++) {
        const a = verts[i], b = verts[(i + 1) % n];
        if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) < 0) return false;
    }
    return true;
}

function randomInsidePolygon(verts) {
    const xs = verts.map(v => v.x), ys = verts.map(v => v.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    for (; ;) {
        const p = { x: x0 + Math.random() * (x1 - x0), y: y0 + Math.random() * (y1 - y0) };
        if (isInsideConvex(p, verts)) return p;
    }
}

function centroid(verts) {
    return {
        x: verts.reduce((s, v) => s + v.x, 0) / verts.length,
        y: verts.reduce((s, v) => s + v.y, 0) / verts.length,
    };
}

// ── constants ───────────────────────────────────────────────────
const SIZE = 500;
const CX = SIZE / 2, CY = SIZE / 2, R = SIZE * 0.38;
const BATCH = 3000;
const VERTEX_HIT = 14; // px hit radius for drag

const PHASE_INFO = [
    { label: "Enterキー → 多角形内にランダムな点Aを配置する", color: "#a0c8f0" },
    { label: "Enterキー → ランダムに頂点を選択する", color: "#ffd166" },
    { label: "Enterキー → 線分を引き、中点Bを求める", color: "#06d6a0" },
    { label: "Enterキー → BをAとして次のステップへ進む", color: "#ff6b9d" },
];

// ── component ───────────────────────────────────────────────────
export default function ChaosGame() {
    const canvasRef = useRef(null);
    const offscreenRef = useRef(null);
    const animRef = useRef(null);

    // polygon vertices (source of truth)
    const [vertices, setVertices] = useState(() => regularPolygon(3, CX, CY, R));
    const [sidesInput, setSidesInput] = useState("3");
    const verticesRef = useRef(vertices);
    useEffect(() => { verticesRef.current = vertices; }, [vertices]);

    // drag state (mutable, no re-render needed)
    const drag = useRef({ idx: -1, ox: 0, oy: 0 });

    const [mode, setMode] = useState("step");
    const [ratio, setRatio] = useState(0.5);
    const [phase, setPhase] = useState(0);
    const [stepCount, setStepCount] = useState(0);
    const [autoRunning, setAutoRunning] = useState(false);
    const [autoTotal, setAutoTotal] = useState(0);
    const [dotSize, setDotSize] = useState(1.0);
    const dotSizeRef = useRef(1.0);
    useEffect(() => { dotSizeRef.current = dotSize; }, [dotSize]);

    const ratioRef = useRef(ratio);
    useEffect(() => { ratioRef.current = ratio; }, [ratio]);

    const S = useRef({ phase: 0, A: null, V: null, B: null });
    const AU = useRef({ running: false, total: 0, cur: null });

    // ── offscreen init ──────────────────────────────────────────
    const initOffscreen = useCallback(() => {
        const os = document.createElement("canvas");
        os.width = SIZE; os.height = SIZE;
        os.getContext("2d").fillStyle = "#06111f";
        os.getContext("2d").fillRect(0, 0, SIZE, SIZE);
        offscreenRef.current = os;
    }, []);

    // ── main draw ───────────────────────────────────────────────
    const draw = useCallback((verts) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        const v = verts || verticesRef.current;
        ctx.clearRect(0, 0, SIZE, SIZE);
        if (offscreenRef.current) ctx.drawImage(offscreenRef.current, 0, 0);

        // polygon fill (faint) + outline
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(v[0].x, v[0].y);
        v.forEach(pt => ctx.lineTo(pt.x, pt.y));
        ctx.closePath();
        ctx.fillStyle = "rgba(20,60,140,0.06)";
        ctx.fill();
        ctx.strokeStyle = "rgba(70,130,210,0.35)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();

        // vertices + labels
        const s = S.current;
        const cen = centroid(v);
        v.forEach((pt, i) => {
            const chosen = s.V && Math.abs(pt.x - s.V.x) < 0.5 && Math.abs(pt.y - s.V.y) < 0.5;
            ctx.save();
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, chosen ? 10 : 6, 0, Math.PI * 2);
            if (chosen) {
                ctx.fillStyle = "#ffd166"; ctx.shadowColor = "#ffd166"; ctx.shadowBlur = 20;
            } else {
                ctx.fillStyle = "#2d6ec0"; ctx.shadowBlur = 0;
            }
            ctx.fill();
            // drag handle ring
            if (!chosen) {
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
                ctx.strokeStyle = "rgba(80,160,255,0.4)";
                ctx.lineWidth = 1;
                ctx.stroke();
            }
            ctx.restore();

            // label: offset outward from centroid
            const dx = pt.x - cen.x, dy = pt.y - cen.y;
            const len = Math.sqrt(dx * dx + dy * dy) || 1;
            const lx = pt.x + (dx / len) * 18;
            const ly = pt.y + (dy / len) * 18;
            ctx.save();
            ctx.font = "bold 11px 'Courier New'";
            ctx.textAlign = "center"; ctx.textBaseline = "middle";
            ctx.fillStyle = chosen ? "#ffd166" : "rgba(100,160,230,0.5)";
            ctx.fillText(`V${i + 1}`, lx, ly);
            ctx.restore();
        });

        // step mode overlays
        if (mode === "step") {
            if (s.A && s.phase >= 1) {
                ctx.save();
                ctx.beginPath(); ctx.arc(s.A.x, s.A.y, 9, 0, Math.PI * 2);
                ctx.fillStyle = "#ff6b6b"; ctx.shadowColor = "#ff6b6b"; ctx.shadowBlur = 22;
                ctx.fill(); ctx.shadowBlur = 0;
                ctx.fillStyle = "#fff"; ctx.font = "bold 11px 'Courier New'";
                ctx.textAlign = "center"; ctx.textBaseline = "middle";
                ctx.fillText("A", s.A.x, s.A.y); ctx.restore();
            }
            if (s.phase === 3 && s.A && s.V && s.B) {
                ctx.save();
                ctx.setLineDash([5, 4]);
                ctx.beginPath(); ctx.moveTo(s.A.x, s.A.y); ctx.lineTo(s.V.x, s.V.y);
                ctx.strokeStyle = "rgba(255,209,102,0.45)"; ctx.lineWidth = 1.5; ctx.stroke();
                ctx.setLineDash([]);
                ctx.beginPath(); ctx.arc(s.B.x, s.B.y, 9, 0, Math.PI * 2);
                ctx.fillStyle = "#06d6a0"; ctx.shadowColor = "#06d6a0"; ctx.shadowBlur = 22;
                ctx.fill(); ctx.shadowBlur = 0;
                ctx.fillStyle = "#002018"; ctx.font = "bold 11px 'Courier New'";
                ctx.textAlign = "center"; ctx.textBaseline = "middle";
                ctx.fillText("B", s.B.x, s.B.y); ctx.restore();
            }
        }
    }, [mode]);

    // ── drag handlers ───────────────────────────────────────────
    const getCanvasPos = (e) => {
        const r = canvasRef.current.getBoundingClientRect();
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        return {
            x: (clientX - r.left) * (SIZE / r.width),
            y: (clientY - r.top) * (SIZE / r.height),
        };
    };

    const onPointerDown = useCallback((e) => {
        const pos = getCanvasPos(e);
        const v = verticesRef.current;
        const idx = v.findIndex(pt => Math.hypot(pt.x - pos.x, pt.y - pos.y) < VERTEX_HIT);
        if (idx >= 0) {
            drag.current = { idx, ox: pos.x - v[idx].x, oy: pos.y - v[idx].y };
            e.preventDefault();
        }
    }, []);

    const onPointerMove = useCallback((e) => {
        const { idx, ox, oy } = drag.current;
        const canvas = canvasRef.current;
        if (!canvas) return;

        const pos = getCanvasPos(e);
        // update cursor
        if (idx < 0) {
            const v = verticesRef.current;
            const over = v.some(pt => Math.hypot(pt.x - pos.x, pt.y - pos.y) < VERTEX_HIT);
            canvas.style.cursor = over ? "grab" : "default";
            return;
        }
        canvas.style.cursor = "grabbing";
        e.preventDefault();

        const nx = pos.x - ox, ny = pos.y - oy;
        // clamp to canvas
        const clampedX = Math.max(5, Math.min(SIZE - 5, nx));
        const clampedY = Math.max(5, Math.min(SIZE - 5, ny));
        const candidate = verticesRef.current.map((pt, i) =>
            i === idx ? { x: clampedX, y: clampedY } : pt
        );
        if (isConvex(candidate)) {
            setVertices(candidate);
            draw(candidate);
        }
    }, [draw]);

    const onPointerUp = useCallback(() => {
        drag.current.idx = -1;
        if (canvasRef.current) canvasRef.current.style.cursor = "default";
    }, []);

    // attach pointer events
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.addEventListener("mousedown", onPointerDown);
        canvas.addEventListener("mousemove", onPointerMove);
        canvas.addEventListener("mouseup", onPointerUp);
        canvas.addEventListener("mouseleave", onPointerUp);
        canvas.addEventListener("touchstart", onPointerDown, { passive: false });
        canvas.addEventListener("touchmove", onPointerMove, { passive: false });
        canvas.addEventListener("touchend", onPointerUp);
        return () => {
            canvas.removeEventListener("mousedown", onPointerDown);
            canvas.removeEventListener("mousemove", onPointerMove);
            canvas.removeEventListener("mouseup", onPointerUp);
            canvas.removeEventListener("mouseleave", onPointerUp);
            canvas.removeEventListener("touchstart", onPointerDown);
            canvas.removeEventListener("touchmove", onPointerMove);
            canvas.removeEventListener("touchend", onPointerUp);
        };
    }, [onPointerDown, onPointerMove, onPointerUp]);

    // ── sides input → rebuild regular polygon ──────────────────
    const applySides = useCallback((raw) => {
        const n = parseInt(raw, 10);
        if (isNaN(n) || n < 3) return;
        const v = regularPolygon(n, CX, CY, R);
        setVertices(v);
        // reset simulation
        cancelAnimationFrame(animRef.current);
        AU.current = { running: false, total: 0, cur: null };
        setAutoRunning(false); setAutoTotal(0);
        S.current = { phase: 0, A: null, V: null, B: null };
        setPhase(0); setStepCount(0);
        initOffscreen();
        setTimeout(() => draw(v), 16);
    }, [draw, initOffscreen]);

    // ── step logic ──────────────────────────────────────────────
    const advance = useCallback(() => {
        if (mode !== "step") return;
        const s = S.current;
        const v = verticesRef.current;
        if (s.phase === 0) {
            s.A = randomInsidePolygon(v); s.V = null; s.B = null;
            s.phase = 1; setPhase(1);
        } else if (s.phase === 1) {
            s.V = v[Math.floor(Math.random() * v.length)];
            s.phase = 2; setPhase(2);
        } else if (s.phase === 2) {
            s.B = {
                x: s.A.x + (s.V.x - s.A.x) * ratioRef.current,
                y: s.A.y + (s.V.y - s.A.y) * ratioRef.current
            };
            s.phase = 3; setPhase(3);
        } else if (s.phase === 3) {
            const os = offscreenRef.current;
            if (os) {
                const ctx = os.getContext("2d");
                const alpha = Math.min(1, Math.max(0.02, dotSizeRef.current));
                ctx.fillStyle = `rgba(70,200,255,${alpha})`;
                ctx.fillRect(Math.round(s.B.x), Math.round(s.B.y), 1, 1);
            }
            s.A = { ...s.B }; s.V = null; s.B = null;
            s.phase = 1; setPhase(1); setStepCount(c => c + 1);
        }
        draw();
    }, [mode, draw]);

    useEffect(() => {
        if (mode !== "step") return;
        const onKey = e => { if (e.key === "Enter") advance(); };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [mode, advance]);

    // ── auto mode ───────────────────────────────────────────────
    const runBatch = useCallback(() => {
        if (!AU.current.running) return;
        const v = verticesRef.current;
        const os = offscreenRef.current;
        if (!os) return;
        const ctx = os.getContext("2d");
        let cur = AU.current.cur || randomInsidePolygon(v);
        const alpha = Math.min(1, Math.max(0.02, dotSizeRef.current));
        ctx.fillStyle = `rgba(70,200,255,${alpha})`;
        for (let i = 0; i < BATCH; i++) {
            const vt = v[Math.floor(Math.random() * v.length)];
            cur = {
                x: cur.x + (vt.x - cur.x) * ratioRef.current,
                y: cur.y + (vt.y - cur.y) * ratioRef.current
            };
            ctx.fillRect(Math.round(cur.x), Math.round(cur.y), 1, 1);
        }
        AU.current.cur = cur;
        AU.current.total += BATCH;
        setAutoTotal(AU.current.total);
        draw();
        if (AU.current.running) animRef.current = requestAnimationFrame(runBatch);
    }, [draw]);

    const toggleAuto = useCallback(() => {
        if (autoRunning) {
            AU.current.running = false; setAutoRunning(false);
            cancelAnimationFrame(animRef.current);
        } else {
            AU.current.running = true; setAutoRunning(true);
            animRef.current = requestAnimationFrame(runBatch);
        }
    }, [autoRunning, runBatch]);

    // ── full reset ──────────────────────────────────────────────
    const fullReset = useCallback(() => {
        cancelAnimationFrame(animRef.current);
        AU.current = { running: false, total: 0, cur: null };
        setAutoRunning(false); setAutoTotal(0);
        S.current = { phase: 0, A: null, V: null, B: null };
        setPhase(0); setStepCount(0);
        initOffscreen();
        setTimeout(() => draw(), 16);
    }, [initOffscreen, draw]);

    const switchMode = useCallback(m => {
        cancelAnimationFrame(animRef.current);
        AU.current.running = false; setAutoRunning(false);
        setMode(m); setTimeout(() => draw(), 16);
    }, [draw]);

    useEffect(() => { initOffscreen(); }, []);
    useEffect(() => { draw(); }, [draw]);
    // reset when ratio changes
    useEffect(() => { fullReset(); }, [ratio]);

    const info = PHASE_INFO[Math.min(phase, 3)];

    return (
        <div style={{
            minHeight: "100vh", background: "#06111f",
            display: "flex", flexDirection: "column", alignItems: "center",
            justifyContent: "center", padding: "20px 16px",
            fontFamily: "'Courier New', monospace", color: "#90b8e0",
        }}>
            <div style={{ marginBottom: 16, textAlign: "center" }}>
                <div style={{ fontSize: 10, letterSpacing: "0.25em", color: "#1e4a8a", textTransform: "uppercase", marginBottom: 4 }}>
                    CHAOS GAME — FRACTAL ATTRACTOR
                </div>
                <h1 style={{ fontSize: 22, fontWeight: 700, color: "#cce4ff", margin: 0, letterSpacing: "0.04em" }}>
                    点Bの分布観測ツール
                </h1>
            </div>

            <div style={{ display: "flex", gap: 22, alignItems: "flex-start", flexWrap: "wrap", justifyContent: "center" }}>

                {/* ── Canvas ── */}
                <div>
                    <div style={{
                        border: "1px solid rgba(40,90,170,0.35)",
                        boxShadow: "0 0 60px rgba(15,50,140,0.18)",
                        borderRadius: 4, overflow: "hidden",
                    }}>
                        <canvas ref={canvasRef} width={SIZE} height={SIZE} style={{ display: "block" }} />
                    </div>

                    {/* status bar */}
                    <div style={{
                        marginTop: 8, padding: "9px 14px",
                        background: "rgba(8,18,44,0.85)",
                        border: `1px solid ${info.color}33`,
                        borderRadius: 4, display: "flex", alignItems: "center", gap: 10,
                    }}>
                        <div style={{
                            width: 7, height: 7, borderRadius: "50%", flexShrink: 0,
                            background: mode === "step" ? info.color : "#4ab3ff",
                            boxShadow: `0 0 8px ${mode === "step" ? info.color : "#4ab3ff"}`,
                        }} />
                        <div style={{ fontSize: 11.5, color: mode === "step" ? info.color : "#4ab3ff", flex: 1 }}>
                            {mode === "step"
                                ? info.label
                                : autoRunning
                                    ? `描画中… ${autoTotal.toLocaleString()} pts`
                                    : `停止中 — ${autoTotal.toLocaleString()} pts 描画済`}
                        </div>
                        {mode === "step" && (
                            <div style={{ fontSize: 11, color: "#2a4a70", whiteSpace: "nowrap" }}>{stepCount} 回</div>
                        )}
                    </div>

                    {/* drag hint */}
                    <div style={{ marginTop: 5, fontSize: 10, color: "#1e3860", textAlign: "center", letterSpacing: "0.05em" }}>
                        ドラッグで頂点を動かして形を変えられます（凸形状を維持）
                    </div>
                </div>

                {/* ── Controls ── */}
                <div style={{ width: 210, display: "flex", flexDirection: "column", gap: 13 }}>

                    {/* Mode */}
                    <div>
                        <div style={{ fontSize: 10, letterSpacing: "0.15em", color: "#1e4a8a", marginBottom: 7 }}>モード</div>
                        <div style={{ display: "flex", gap: 6 }}>
                            {[["step", "ステップ"], ["auto", "自動"]].map(([m, label]) => (
                                <button key={m} onClick={() => switchMode(m)} style={{
                                    flex: 1, padding: "8px 0", fontSize: 12, cursor: "pointer",
                                    background: mode === m ? "rgba(74,179,255,0.16)" : "rgba(12,25,60,0.6)",
                                    border: mode === m ? "1px solid #4ab3ff" : "1px solid rgba(40,80,155,0.35)",
                                    color: mode === m ? "#d0eaff" : "#3d6898",
                                    borderRadius: 3, fontFamily: "inherit", transition: "all 0.15s",
                                }}>{label}</button>
                            ))}
                        </div>
                    </div>

                    {/* Polygon sides */}
                    <div>
                        <div style={{ fontSize: 10, letterSpacing: "0.15em", color: "#1e4a8a", marginBottom: 7 }}>
                            頂点の数（n角形）
                        </div>
                        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                            <input
                                type="number" min="3" step="1"
                                value={sidesInput}
                                onChange={e => setSidesInput(e.target.value)}
                                onBlur={e => applySides(e.target.value)}
                                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); applySides(sidesInput); } }}
                                style={{
                                    width: 64, padding: "6px 8px", fontSize: 14,
                                    background: "rgba(12,25,60,0.8)",
                                    border: "1px solid rgba(40,80,155,0.5)",
                                    color: "#4ab3ff", borderRadius: 3,
                                    fontFamily: "inherit", textAlign: "center", outline: "none",
                                }}
                            />
                            <span style={{ fontSize: 11, color: "#2a4a70" }}>角形（3以上）</span>
                        </div>
                        <div style={{ fontSize: 9, color: "#1e3860", marginTop: 5 }}>
                            Enterまたはフォーカスアウトで適用
                        </div>
                        {/* quick presets */}
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 7 }}>
                            {[3, 4, 5, 6, 7, 8, 10, 12].map(n => (
                                <button key={n} onClick={() => { setSidesInput(String(n)); applySides(String(n)); }}
                                    style={{
                                        padding: "3px 8px", fontSize: 11, cursor: "pointer",
                                        background: vertices.length === n ? "rgba(74,179,255,0.16)" : "rgba(12,25,60,0.6)",
                                        border: vertices.length === n ? "1px solid #4ab3ff" : "1px solid rgba(40,80,155,0.35)",
                                        color: vertices.length === n ? "#d0eaff" : "#3d6898",
                                        borderRadius: 3, fontFamily: "inherit",
                                    }}>{n}</button>
                            ))}
                        </div>
                    </div>

                    {/* Ratio */}
                    <div>
                        <div style={{ fontSize: 10, letterSpacing: "0.15em", color: "#1e4a8a", marginBottom: 6, display: "flex", justifyContent: "space-between" }}>
                            <span>中点比率</span>
                            <span style={{ color: "#4ab3ff", fontWeight: "bold" }}>{ratio.toFixed(2)}</span>
                        </div>
                        <input type="range" min="0.1" max="0.9" step="0.01"
                            value={ratio} onChange={e => setRatio(parseFloat(e.target.value))}
                            style={{ width: "100%", accentColor: "#4ab3ff", cursor: "pointer" }} />
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9, color: "#1e3860", marginTop: 2 }}>
                            <span>頂点寄り</span><span>A点寄り</span>
                        </div>
                    </div>

                    {/* Dot alpha */}
                    <div>
                        <div style={{ fontSize: 10, letterSpacing: "0.15em", color: "#1e4a8a", marginBottom: 6 }}>
                            点Bの濃さ（アルファ値）
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                            <input type="range" min="0.01" max="1" step="0.01"
                                value={Math.min(dotSize, 1)}
                                onChange={e => setDotSize(parseFloat(e.target.value))}
                                style={{ flex: 1, accentColor: "#4ab3ff", cursor: "pointer" }} />
                            <input type="number" min="0.01" step="0.01" value={dotSize}
                                onChange={e => { const v = parseFloat(e.target.value); if (!isNaN(v) && v > 0) setDotSize(v); }}
                                style={{
                                    width: 56, padding: "3px 5px", fontSize: 12,
                                    background: "rgba(12,25,60,0.8)", border: "1px solid rgba(40,80,155,0.5)",
                                    color: "#4ab3ff", borderRadius: 3, fontFamily: "inherit", textAlign: "right", outline: "none",
                                }} />
                            <span style={{ fontSize: 11, color: "#2a4a70" }}>px</span>
                        </div>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9, color: "#1e3860", marginTop: 2 }}>
                            <span>薄く (0.01)</span><span>濃く (1.0)</span>
                        </div>
                    </div>

                    {/* Buttons */}
                    {mode === "step" ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                            <button onClick={advance} style={{
                                padding: "11px 0", fontSize: 13, fontWeight: "bold", cursor: "pointer",
                                borderRadius: 3, letterSpacing: "0.06em",
                                background: "rgba(74,179,255,0.14)", border: "1px solid rgba(74,179,255,0.55)",
                                color: "#4ab3ff", fontFamily: "inherit",
                            }}>↵ ENTER — 次のステップ</button>
                            <button onClick={fullReset} style={{
                                padding: "8px 0", fontSize: 12, cursor: "pointer", borderRadius: 3,
                                background: "rgba(12,25,60,0.6)", border: "1px solid rgba(40,80,155,0.35)",
                                color: "#3d6898", fontFamily: "inherit",
                            }}>↺ リセット</button>
                        </div>
                    ) : (
                        <div style={{ display: "flex", gap: 7 }}>
                            <button onClick={toggleAuto} style={{
                                flex: 1, padding: "10px 0", fontSize: 13, fontWeight: "bold",
                                cursor: "pointer", borderRadius: 3,
                                background: autoRunning ? "rgba(255,80,80,0.13)" : "rgba(74,179,255,0.14)",
                                border: autoRunning ? "1px solid rgba(255,100,100,0.55)" : "1px solid rgba(74,179,255,0.55)",
                                color: autoRunning ? "#ff8080" : "#4ab3ff",
                                fontFamily: "inherit", transition: "all 0.15s",
                            }}>{autoRunning ? "■ 停止" : "▶ 開始"}</button>
                            <button onClick={fullReset} style={{
                                padding: "10px 14px", fontSize: 13, cursor: "pointer", borderRadius: 3,
                                background: "rgba(12,25,60,0.6)", border: "1px solid rgba(40,80,155,0.35)",
                                color: "#3d6898", fontFamily: "inherit",
                            }}>↺</button>
                        </div>
                    )}

                    {/* Legend */}
                    {mode === "step" && (
                        <div style={{
                            background: "rgba(6,14,38,0.8)", border: "1px solid rgba(30,60,130,0.35)",
                            borderRadius: 4, padding: "10px 13px", fontSize: 11, lineHeight: 1.95,
                        }}>
                            <div style={{ color: "#1e4a8a", marginBottom: 5, letterSpacing: "0.1em" }}>[ 凡例 ]</div>
                            {[
                                { color: "#ff6b6b", label: "点A（現在位置）" },
                                { color: "#ffd166", label: "選ばれた頂点" },
                                { color: "#06d6a0", label: "点B（次の位置）" },
                                { color: "rgba(70,200,255,0.65)", label: "累積された点B" },
                            ].map(({ color, label }) => (
                                <div key={label} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                    <div style={{ width: 8, height: 8, borderRadius: "50%", background: color, flexShrink: 0 }} />
                                    <span style={{ color: "#4a7090" }}>{label}</span>
                                </div>
                            ))}
                        </div>
                    )}

                    {/* Tips */}
                    <div style={{
                        background: "rgba(6,14,38,0.8)", border: "1px solid rgba(30,60,130,0.35)",
                        borderRadius: 4, padding: "10px 13px", fontSize: 11, lineHeight: 1.75, color: "#3d5e80",
                    }}>
                        <div style={{ color: "#1e4a8a", marginBottom: 5, letterSpacing: "0.1em" }}>[ TIP ]</div>
                        <div>三角形 + 0.50<br />→ <span style={{ color: "#4ab3ff" }}>シェルピンスキー三角形</span></div>
                        <div style={{ marginTop: 5 }}>頂点をドラッグして<br />不規則な形にすると<br />歪んだフラクタルが出現</div>
                    </div>
                </div>
            </div>
        </div>
    );
}