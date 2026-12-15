import { useEffect, useRef, useState, type PointerEvent } from "react";
import { frames, drawFrame } from "./frames";
import { drawInk } from "./sheet";
import type { Design, Frame, Point } from "./geometry";
import s from "./PrintStudio.module.css";

function FrameTile({ frame, selected, pick }: { frame: Frame; selected: boolean; pick: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current?.getContext("2d");
    if (!c) return;
    c.fillStyle = "#edece4";
    c.fillRect(0, 0, 240, 152);
    c.fillStyle = "#bedbcc";
    c.beginPath();
    c.moveTo(0, 0); c.lineTo(125, 0); c.lineTo(42, 152); c.lineTo(0, 152);
    c.fill();
    c.strokeStyle = "#fff";
    c.lineWidth = 10;
    c.beginPath();
    c.moveTo(120, 0); c.lineTo(36, 152);
    c.moveTo(0, 48); c.lineTo(236, 102);
    c.moveTo(165, 0); c.lineTo(139, 152);
    c.stroke();
    c.strokeStyle = "#9fcbdb";
    c.lineWidth = 22;
    c.beginPath(); c.moveTo(95, 152); c.bezierCurveTo(275, 95, 120, 79, 240, 22); c.stroke();
    drawFrame(c, frame, 240, 152, 24);
  }, [frame]);
  return <button type="button" onClick={pick} aria-pressed={selected}>
    <canvas ref={ref} width={240} height={152} aria-hidden="true" />{frames[frame]}
  </button>;
}

function SignaturePad({ ink, change }: { ink: Point[][]; change: (ink: Point[][]) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, 720, 240);
      drawInk(ctx, ink, 720, 240, "#17344a");
    }
  }, [ink]);
  const sample = (e: PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  return <>
    <canvas ref={ref} width={720} height={240} className={s.pad} aria-label="Draw your signature"
      onPointerDown={e => {
        e.currentTarget.setPointerCapture(e.pointerId);
        change([...ink, [sample(e)]]);
      }}
      onPointerMove={e => {
        if (!ink.length || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const last = ink[ink.length - 1];
        change([...ink.slice(0, -1), [...last, sample(e)]]);
      }} />
    <div className={s.split}><span>Sign inside the box</span>
      <button type="button" className={s.link} onClick={() => change([])}>Clear</button>
    </div>
  </>;
}

export default function DesignTools({ design, edit }: { design: Design; edit: (patch: Partial<Design>) => void }) {
  const [draw, setDraw] = useState(!!design.ink.length);
  return <>
    <h3>Frame</h3>
    <div className={s.frames}>
      {(Object.keys(frames) as Frame[]).map(key => <FrameTile key={key} frame={key}
        selected={design.frame === key} pick={() => edit({ frame: key })} />)}
    </div>
    <label className={s.field}>Message
      <input type="text" maxLength={96} placeholder="Happy holidays! 🎄" value={design.caption}
        onChange={e => edit({ caption: e.target.value })} />
    </label>
    <div className={s.emoji}>
      {["🎄","✨","🎁","❄️","🎅","❤️","📍","🐾"].map(emoji =>
        <button type="button" key={emoji} onClick={() => {
          if (design.caption.length + emoji.length <= 96) edit({ caption: design.caption + emoji });
        }}>{emoji}</button>)}
    </div>
    <div className={s.split}><h3>Signature</h3>
      <button type="button" className={s.link} onClick={() => {
        setDraw(!draw);
        edit({ ink: [], signature: "" });
      }}>{draw ? "Type instead" : "Draw by hand"}</button>
    </div>
    {draw ? <SignaturePad ink={design.ink} change={ink => edit({ ink })} /> :
      <input type="text" aria-label="Signature" placeholder="Your name" value={design.signature}
        maxLength={60} onChange={e => edit({ signature: e.target.value })} />}
    <div className={s.styleRow}>
      <label>Ink<input type="color" value={design.color} onChange={e => edit({ color: e.target.value })} /></label>
      <label>Text size<input type="range" min={.5} max={1.8} step={.05} value={design.size}
        onChange={e => edit({ size: +e.target.value })} /></label>
    </div>
    <p>Drag your message and signature on the print to place them.</p>
  </>;
}
