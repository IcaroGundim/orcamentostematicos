import 'server-only';

import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Report } from '@/lib/ai-assistant/report-format';
import { chartImage } from './chart-image';
import { reportParts } from './content';
import { drawable, FONT_FILES, fontPath, sansWidth } from './fonts';
import { latexDocument } from './latex';

/** Quem administra o servidor pode apontar outro caminho. */
const ENGINE = process.env.REPORT_XELATEX || 'xelatex';
const PASS_TIMEOUT_MS = 40_000;

export class PdfUnavailable extends Error {}

function run(dir: string): Promise<{ ok: boolean; log: string }> {
  const cache = path.join(os.tmpdir(), 'orcamento-latex');
  // Sem os segredos do servidor; `p` proíbe o LaTeX de ler ou gravar fora da pasta.
  const own = process.platform === 'win32' ? process.env : { PATH: process.env.PATH, LANG: 'C.UTF-8', HOME: cache, XDG_CACHE_HOME: cache, TEXMFVAR: path.join(cache, 'texmf-var') };
  return new Promise((resolve, reject) => {
    execFile(
      /* turbopackIgnore: true */ ENGINE,
      ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', 'relatorio.tex'],
      {
        cwd: dir,
        env: { ...own, openin_any: 'p', openout_any: 'p' } as NodeJS.ProcessEnv,
        timeout: PASS_TIMEOUT_MS,
        killSignal: 'SIGKILL',
        maxBuffer: 20_000_000,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error && 'code' in error && error.code === 'ENOENT') reject(new PdfUnavailable('O gerador de PDF não está instalado no servidor.'));
        else resolve({ ok: !error, log: stdout });
      },
    );
  });
}

export async function reportPdf(report: Report): Promise<{ file: Buffer; pages: number }> {
  const parts = reportParts(report, sansWidth);
  await mkdir(path.join(os.tmpdir(), 'orcamento-latex'), { recursive: true });
  const dir = await mkdtemp(path.join(os.tmpdir(), 'relatorio-'));
  try {
    await Promise.all([
      ...(Object.keys(FONT_FILES) as Array<keyof typeof FONT_FILES>).map((name) => copyFile(fontPath(name), path.join(dir, FONT_FILES[name]))),
      copyFile(path.join(process.cwd(), 'assets', 'report-brasao.png'), path.join(dir, 'brasao.png')),
      ...parts.flatMap((part) => (part.type === 'chart' ? [part.spec] : [])).map((spec, i) => writeFile(path.join(dir, `grafico-${i + 1}.png`), chartImage(spec).png)),
    ]);
    // O hyperref carrega a `pzdr` ao abrir, para um recurso que não usamos, e ela não vem no
    // LaTeX básico do Ubuntu. O apelido evita instalar mais um pacote de fontes no servidor.
    await writeFile(path.join(dir, 'texfonts.map'), 'cmr10 pzdr\n');
    for (const plainMath of [false, true]) {
      await writeFile(path.join(dir, 'relatorio.tex'), latexDocument(report, parts, { drawable, fonts: FONT_FILES, plainMath }));
      let result = await run(dir);
      // A segunda passada põe a capa e o sumário no lugar; a terceira só quando a paginação mudou.
      for (let pass = 2; result.ok && pass <= 3 && (pass === 2 || /Rerun to get|may have changed/.test(result.log)); pass += 1) result = await run(dir);
      const lost = [...new Set(result.log.match(/Missing character: .*/g) ?? [])];
      if (lost.length > 0) console.warn('[relatorio] letras que a fonte não tem:', lost.slice(0, 5).join(' | '));
      if (result.ok) {
        return { file: await readFile(path.join(dir, 'relatorio.pdf')), pages: Number(result.log.match(/Output written on [\s\S]*?\((\d+) pages?/)?.[1] ?? 0) };
      }
      console.error('[relatorio] LaTeX recusou o documento:', result.log.slice(result.log.search(/^! /m)).slice(0, 700));
    }
    throw new Error('Não foi possível montar o PDF deste relatório.');
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
