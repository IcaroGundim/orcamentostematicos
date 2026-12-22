import { NextRequest, NextResponse } from 'next/server';
import { REPORT_FORMATS } from '@/lib/ai-assistant/report-format';
import { parseReport } from '@/lib/ai-assistant/report-spec';
import { fileName } from '@/lib/ai-assistant/visual-export';
import { buildReport, PdfUnavailable } from '@/lib/ai-report/report';
import { badRequest, getAuthUser, requireRoles } from '@/lib/auth-server';
import { todayInRioBranco } from '@/lib/procurement';

export const dynamic = 'force-dynamic';

const MAX_REQUEST = 400_000;
const TYPES = {
  pdf: ['application/pdf', 'pdf'],
  word: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
} as const;

/**
 * POST /api/assistant/report  { report, format }
 *
 * Monta o arquivo de um relatório da conversa. O texto vem do navegador (é o que ficou no
 * histórico), então passa pela mesma conferência do que o modelo escreveu.
 */
export async function POST(req: NextRequest) {
  const refused = requireRoles(await getAuthUser(req), 'SEPLAN_ADMIN');
  if (refused) return refused;

  const text = await req.text();
  if (text.length > MAX_REQUEST) return badRequest('O relatório é grande demais.');
  let input: { report?: unknown; format?: unknown };
  try {
    input = JSON.parse(text) as typeof input;
  } catch {
    return badRequest('Corpo da requisição inválido.');
  }
  const format = REPORT_FORMATS.find((item) => item === input?.format);
  if (!format) return badRequest('Formato inválido.');
  const { report, problem } = parseReport(input.report, todayInRioBranco());
  if (!report) return badRequest(problem);

  try {
    const { file } = await buildReport(report, format);
    const [type, extension] = TYPES[format];
    return new NextResponse(new Uint8Array(file), {
      headers: {
        'Content-Type': type,
        'Content-Disposition': `attachment; filename="${fileName(report.title)}.${extension}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    console.error('[assistant/report]', error instanceof Error ? error.message : error);
    const message = error instanceof PdfUnavailable ? 'O PDF não está disponível agora. Baixe em Word.' : 'Não foi possível montar o documento. Tente de novo.';
    return NextResponse.json({ message }, { status: 503 });
  }
}
