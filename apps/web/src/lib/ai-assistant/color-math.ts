/**
 * Contas de cor (puro): distância entre dois tons, também para quem tem daltonismo. Mesmas
 * fórmulas e limites do validador usado para montar as paletas (OKLab e Machado, 2009).
 */

type Triple = [number, number, number];

const PROTAN = [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]] as const;
const DEUTAN = [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]] as const;

const linear = (hex: string) =>
  [1, 3, 5].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as Triple;

function oklab([r, g, b]: Triple): Triple {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const seenBy = (rgb: Triple, eye: typeof PROTAN | typeof DEUTAN) =>
  eye.map((row) => Math.min(1, Math.max(0, row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2]))) as Triple;
const distance = (a: Triple, b: Triple) => {
  const [x, y] = [oklab(a), oklab(b)];
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};

/** Quanto o branco do fundo se destaca da cor, de 1 (branco) a 21 (preto). */
export function contrastOnWhite(hex: string): number {
  const [r, g, b] = linear(hex);
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

export const difference = (a: string, b: string) => distance(linear(a), linear(b));

/** Lado a lado, os dois tons se distinguem, inclusive em protanopia e deuteranopia. */
export function readsApart(a: string, b: string): boolean {
  const [x, y] = [linear(a), linear(b)];
  return distance(x, y) >= 15 && [PROTAN, DEUTAN].every((eye) => distance(seenBy(x, eye), seenBy(y, eye)) >= 8);
}

/** O mesmo matiz mais claro (`amount` positivo) ou mais escuro. */
export function relight(hex: string, amount: number): string {
  const [L, a, b] = oklab(linear(hex));
  const light = Math.min(0.8, Math.max(0.3, L + amount));
  for (let chroma = 1; chroma > 0; chroma -= 0.1) {
    const [x, y] = [a * chroma, b * chroma];
    const l = (light + 0.3963377774 * x + 0.2158037573 * y) ** 3;
    const m = (light - 0.1055613458 * x - 0.0638541728 * y) ** 3;
    const s = (light - 0.0894841775 * x - 1.291485548 * y) ** 3;
    const rgb = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
    // Fora do que a tela mostra: a mesma luz, com menos saturação.
    if (rgb.some((value) => value < -0.001 || value > 1.001)) continue;
    const byte = (value: number) => {
      const v = Math.min(1, Math.max(0, value));
      return Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055) * 255).toString(16).padStart(2, '0');
    };
    return `#${rgb.map(byte).join('')}`;
  }
  return hex;
}
