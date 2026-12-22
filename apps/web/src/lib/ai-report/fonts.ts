import 'server-only';

import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as opentype from 'opentype.js';

/** As fontes vão no projeto: o servidor não tem nenhuma instalada. Licença OFL, junto delas. */
export const FONT_DIR = path.join(process.cwd(), 'assets', 'report-fonts');
export const FONT_FILES = {
  sans: 'Geist_400Regular.ttf',
  sansBold: 'Geist_600SemiBold.ttf',
  serif: 'SourceSerif4_400Regular.ttf',
  serifItalic: 'SourceSerif4_400Regular_Italic.ttf',
  serifBold: 'SourceSerif4_600SemiBold.ttf',
  serifBoldItalic: 'SourceSerif4_600SemiBold_Italic.ttf',
} as const;
export const fontPath = (name: keyof typeof FONT_FILES) => path.join(FONT_DIR, FONT_FILES[name]);

/** Empacotada, a biblioteca é um módulo; direto no Node, vem inteira em `default`. */
const { parse } = opentype.default ?? opentype;

const loaded = new Map<string, opentype.Font>();
function font(name: keyof typeof FONT_FILES): opentype.Font {
  const known = loaded.get(name);
  if (known) return known;
  const file = readFileSync(fontPath(name));
  const opened = parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
  loaded.set(name, opened);
  return opened;
}

/**
 * Largura do texto na fonte das tabelas e dos gráficos, na mesma unidade de `size`. Sem o ajuste
 * entre letras, que gruda o ponto de milhar nos algarismos ("1.234" pareceria "1234").
 */
export const sansWidth = (text: string, size: number, weight = 400): number =>
  font(weight >= 600 ? 'sansBold' : 'sans').getAdvanceWidth(text, size, { kerning: false });

/** Tira o que as duas fontes não desenham (emoji, por exemplo), que sairia como espaço vazio. */
export function drawable(text: string): string {
  return [...text.normalize('NFC')]
    .filter((char) => /[\s\u00a0]/.test(char) || (font('serif').charToGlyphIndex(char) > 0 && font('sans').charToGlyphIndex(char) > 0))
    .join('');
}
