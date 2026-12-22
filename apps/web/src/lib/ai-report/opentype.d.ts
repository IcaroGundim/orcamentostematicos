/** Só o que o relatório usa: a biblioteca não traz tipos. */
declare module 'opentype.js' {
  export interface Font {
    getAdvanceWidth(text: string, size: number, options?: { kerning?: boolean }): number;
    charToGlyphIndex(char: string): number;
  }
  export function parse(buffer: ArrayBuffer): Font;
  const whole: { parse: typeof parse } | undefined;
  export default whole;
}
