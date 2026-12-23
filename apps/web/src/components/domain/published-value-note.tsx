import { formatMoney } from '@/lib/api';
import type { ProcurementRecordDto } from '@/lib/procurement';
import { cn } from '@/lib/utils';

/** Sob um valor corrigido: o que o TCE-AC publica e o empenho que comprova o erro. */
export function PublishedValueNote({ record, className }: { record: Pick<ProcurementRecordDto, 'correction'>; className?: string }) {
  const { correction } = record;
  if (!correction) return null;
  return (
    <div
      className={cn('whitespace-normal text-[11px] font-normal leading-snug text-[#805500]', className)}
      title="O valor publicado é exatamente mil vezes o empenhado pelo órgão para o mesmo fornecedor, e não cabe no estimado da licitação. As somas usam o valor do empenho."
    >
      Corrigido pelo empenho {correction.noteNumber}/{correction.noteYear}. O TCE-AC publica {formatMoney(correction.published)}.
    </div>
  );
}
