/**
 * Serialização do resultado de uma consulta para o modelo (pura, sem I/O).
 *
 * Cortar o texto do JSON no meio entregava ao modelo um pedaço de registro como se
 * fosse o dado inteiro. Aqui o corte é por item: as listas mais pesadas perdem o fim
 * (vêm ordenadas por relevância), os totais ficam intactos e `_truncated` diz quantos
 * itens cada lista tinha.
 */

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

interface ArrayRef {
  path: string;
  list: Json[];
  size: number;
}

/** Reserva para o próprio aviso de corte caber no limite. */
const NOTICE_RESERVE = 600;
const LONG_STRING = 300;

function collectArrays(value: Json, path: string, out: ArrayRef[]): void {
  if (Array.isArray(value)) {
    if (value.length > 1) out.push({ path, list: value, size: JSON.stringify(value).length });
    value.forEach((item, index) => collectArrays(item, `${path}[${index}]`, out));
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) collectArrays(item, path ? `${path}.${key}` : key, out);
  }
}

function shortenStrings(value: Json): Json {
  if (typeof value === 'string') return value.length > LONG_STRING ? `${value.slice(0, LONG_STRING)}…` : value;
  if (Array.isArray(value)) return value.map(shortenStrings);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shortenStrings(item)]));
  }
  return value;
}

export function serializeToolOutput(value: unknown, maxChars: number): string {
  const json = JSON.stringify(value ?? null);
  if (json.length <= maxChars) return json;

  let root = shortenStrings(JSON.parse(json) as Json);
  if (Array.isArray(root) || root === null || typeof root !== 'object') root = { result: root };
  const target = Math.max(200, maxChars - NOTICE_RESERVE);
  const totals = new Map<string, number>();

  // Cada volta encurta a lista mais pesada; o teto evita laço em dado patológico.
  for (let round = 0; round < 200 && JSON.stringify(root).length > target; round += 1) {
    const arrays: ArrayRef[] = [];
    collectArrays(root, '', arrays);
    if (arrays.length === 0) break;
    // Empate de peso entre a lista e a única lista dentro dela: corta a de dentro só
    // quando ela domina, senão a de fora.
    arrays.sort((a, b) => b.size - a.size);
    const heaviest = arrays[0]!;
    if (!totals.has(heaviest.path)) totals.set(heaviest.path, heaviest.list.length);
    heaviest.list.length = Math.max(1, Math.floor(heaviest.list.length * 0.75));
  }

  const lists = [...totals]
    .sort((a, b) => a[0].length - b[0].length)
    .slice(0, 6)
    .map(([path, total]) => ({ list: path, total }));
  const output = JSON.stringify({
    ...(root as { [key: string]: Json }),
    _truncated: {
      note: 'Listas encurtadas por tamanho; os totais continuam completos. Filtre mais ou repita com limite menor, a partir da página 1, para ver o resto.',
      lists,
    },
  });
  if (output.length <= maxChars) return output;
  return JSON.stringify({
    error: 'Resultado grande demais para exibir. Refaça a consulta com mais filtros ou limite menor.',
  });
}
