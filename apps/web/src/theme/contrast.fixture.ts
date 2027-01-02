type Color = [red: number, green: number, blue: number, alpha: number];

function read(color: string): Color {
  if (color.startsWith('#')) {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
    return [r, g, b, 1];
  }
  const [r, g, b, alpha = 1] = color.match(/[\d.]+/g)!.map(Number);
  return [r, g, b, alpha];
}

const over = ([r, g, b, alpha]: Color, [br, bg, bb]: Color): Color => [
  r * alpha + br * (1 - alpha),
  g * alpha + bg * (1 - alpha),
  b * alpha + bb * (1 - alpha),
  1,
];

function luminance([r, g, b]: Color): number {
  const [lr, lg, lb] = [r, g, b].map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/** Contrast ratio of the WCAG, from 1 to 21. The backgrounds go from the front to the back. */
export function contrast(color: string, ...backgrounds: string[]): number {
  const behind = backgrounds.map(read).reduceRight((back, front) => over(front, back));
  const [light, dark] = [luminance(over(read(color), behind)), luminance(behind)].sort(
    (a, b) => b - a,
  );
  return (light + 0.05) / (dark + 0.05);
}
