import type { Frame } from "./geometry";

export const frames: Record<Frame, string> = {
  none: "Clean", gallery: "Gallery", pine: "Evergreen",
  candy: "Peppermint", snow: "Snow day", lights: "Fairy lights",
};

type Brush = CanvasRenderingContext2D;

function dot(c: Brush, x: number, y: number, r: number, color: string) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, 2 * Math.PI);
  c.fill();
}
function line(c: Brush, x: number, y: number, x2: number, y2: number, color: string, width: number) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(x2, y2);
  c.stroke();
}

// All four sides use the same drawing units. The border is 100 units deep
// regardless of paper size or DPI, including the small frame swatches.
function sprig(c: Brush, x: number, y: number, angle: number) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  line(c, 0, 0, 115, 0, "#cca767", 2);
  for (let i = 0; i < 21; i++) {
    const length = 27 - .84 * i;
    for (const side of [-1, 1]) {
      line(c, i * 4.7, 0, i * 4.7 + length * 1.2, side * length,
        ["#438965", "#74b380", "#2f785e", "#9dc888"][i % 4], 2.7);
    }
  }
  c.restore();
}

function flake(c: Brush, x: number, y: number, r: number) {
  c.save();
  c.translate(x, y);
  c.rotate(.25);
  for (let i = 0; i < 6; i++) {
    c.rotate(Math.PI / 3);
    line(c, 0, 0, 0, r, "#fff", 2.6);
    for (const d of [-1, 1]) line(c, 0, .52 * r, d * .23 * r, .76 * r, "#deffff", 2.4);
  }
  c.restore();
}

function edge(c: Brush, length: number, theme: Frame) {
  c.save();
  c.beginPath();
  c.rect(0, 0, length, 100);
  c.clip();
  c.lineCap = "round";
  if (theme === "candy") {
    for (let x = -112; x < length + 112; x += 112) {
      line(c, x, 100, x + 56, 0, "#b82438", 36);
      line(c, x + 31, 100, x + 87, 0, "#de4658", 6);
      line(c, x + 57, 100, x + 113, 0, "#42816c", 9);
    }
  }
  if (theme === "pine") {
    const count = Math.max(1, Math.round((length - 100) / 220));
    for (let i = 0; i < count; i++) {
      const x = 50 + (length - 100) * (i + .5) / count;
      sprig(c, x, 38, .17);
      sprig(c, x, 55, Math.PI + .16);
      sprig(c, x, 48, -.17);
      for (const [dx, dy] of [[-9, -8], [13, -2], [-2, 11]]) {
        dot(c, x + dx, 48 + dy, 11, "#972830");
        dot(c, x + dx, 46 + dy, 9, "#ed4d44");
        dot(c, x + dx - 3, 42 + dy, 2.4, "#ffdbae");
      }
      dot(c, x - 42, 30, 5, "#f8d578");
      dot(c, x + 54, 71, 4, "#ffebac");
    }
  }
  if (theme === "snow") {
    for (let i = 1; i < length / 10; i++) {
      dot(c, i * 10, 9 + (i * 71 % 81), i % 4 + .6, i % 2 ? "#acf3ff" : "#ffffff80");
    }
    for (let x = 132; x < length - 85; x += 151) {
      flake(c, x, 49, 31);
      flake(c, x + 65, 43, 14);
    }
  }
  if (theme === "lights") {
    const cord = (x: number) => 30 + 11 * Math.sin(x / 57);
    for (let x = 0; x < length; x += 6) line(c, x, cord(x), x + 6, cord(x + 6), "#6b9d85", 3);
    for (let x = 54, i = 0; x < length - 36; x += 81, i++) {
      c.save();
      c.translate(x, cord(x));
      c.rotate(.31 * Math.cos(i * 2));
      const color = ["#ff706c", "#ffce56", "#59e0af", "#6fbaff", "#fa91cd"][i % 5];
      const glow = c.createRadialGradient(0, 28, 0, 0, 28, 47);
      glow.addColorStop(0, color + "91");
      glow.addColorStop(1, color + "00");
      c.fillStyle = glow;
      c.fillRect(-47, -19, 94, 94);
      c.fillStyle = "#aebb9e";
      c.fillRect(-7, -1, 14, 15);
      c.fillStyle = color;
      c.beginPath();
      c.ellipse(0, 29, 11, 17, 0, 0, Math.PI * 2);
      c.fill();
      dot(c, -3, 23, 3.6, "#fffadd");
      c.restore();
    }
  }
  c.restore();
}

export function drawFrame(c: Brush, frame: Frame, width: number, height: number, border: number) {
  if (frame === "none") return;
  c.save();
  const scale = border / 100, w = width / scale, h = height / scale;
  c.scale(scale, scale);
  c.beginPath();
  c.rect(0, 0, w, h);
  c.rect(100, 100, w - 200, h - 200);
  c.clip("evenodd");
  c.fillStyle = { gallery: "#fff8eb", pine: "#103d32", candy: "#fff8ed", snow: "#245683", lights: "#101f36" }[frame];
  c.fillRect(0, 0, w, h);
  for (const length of [w, h, w, h]) {
    edge(c, length, frame);
    c.translate(length, 0);
    c.rotate(Math.PI / 2);
  }
  const rule = (inset: number, weight: number, color: string) => {
    c.lineWidth = weight;
    c.strokeStyle = color;
    c.strokeRect(inset, inset, w - 2 * inset, h - 2 * inset);
  };
  if (frame === "gallery") {
    rule(15, 30, "#162d3e");
    rule(38, 4, "#af8c54");
    rule(76, 2, "#af8c54");
  }
  if (frame === "snow" || frame === "pine") {
    for (const x of [50, w - 50]) for (const y of [50, h - 50]) {
      if (frame === "snow") flake(c, x, y, 37);
      else {
        dot(c, x, y, 25, "#83633d");
        dot(c, x, y - 1, 21, "#ebb854");
        dot(c, x - 7, y - 9, 7, "#ffeda7");
      }
    }
  }
  rule(96, 8, frame === "snow" ? "#b3eaff" : frame === "candy" ? "#fff4d9" : "#d6b576");
  c.restore();
}
