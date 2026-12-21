/**
 * Resposta em etapas: um objeto JSON por linha, enviado assim que acontece.
 * Os dois lados moram juntos, para o formato não divergir (puro, sem `server-only`).
 */

/** Linha vazia de tempos em tempos: proxy que vê silêncio longo derruba a conexão. */
const HEARTBEAT_MS = 10_000;

const HEADERS = {
  'Content-Type': 'application/x-ndjson; charset=utf-8',
  // `no-transform` impede a compressão, que seguraria as linhas até juntar um bloco.
  'Cache-Control': 'no-cache, no-transform',
  // O nginx guarda a resposta inteira antes de repassar, a menos que se peça o contrário.
  'X-Accel-Buffering': 'no',
};

/** `run` manda eventos até terminar; `signal` avisa que quem pediu desistiu. */
export function eventStreamResponse<T>(
  run: (send: (event: T) => void, signal: AbortSignal) => Promise<void>,
): Response {
  const encoder = new TextEncoder();
  const abort = new AbortController();
  let heartbeat: ReturnType<typeof setInterval> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (line: string) => {
        // Depois da desistência o canal já fechou, e escrever nele lança.
        if (!abort.signal.aborted) controller.enqueue(encoder.encode(`${line}\n`));
      };
      heartbeat = setInterval(() => write(''), HEARTBEAT_MS);
      // Sem `await`: o `start` precisa voltar para as linhas começarem a sair.
      void run((event) => write(JSON.stringify(event)), abort.signal)
        .catch((error) => {
          if (!abort.signal.aborted) console.error('[event-stream]', error);
        })
        .finally(() => {
          clearInterval(heartbeat);
          if (!abort.signal.aborted) controller.close();
        });
    },
    cancel() {
      clearInterval(heartbeat);
      abort.abort();
    },
  });
  return new Response(stream, { headers: HEADERS });
}

/** Lê a resposta e entrega cada evento quando a linha dele se completa. */
export async function readEventStream<T>(response: Response, onEvent: (event: T) => void): Promise<void> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  const emit = (line: string) => {
    if (line.trim()) onEvent(JSON.parse(line) as T);
  };
  for (;;) {
    const { done, value } = await reader.read();
    // `stream`: um acento pode chegar dividido entre dois pedaços.
    pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = pending.split('\n');
    pending = lines.pop()!;
    lines.forEach(emit);
    if (done) break;
  }
  emit(pending);
}
