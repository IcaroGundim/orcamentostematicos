import { Fragment, lazy, memo, Suspense, type ReactNode } from 'react';
import { keepTogether, parseAnswer, parseInline, type AnswerBlock } from '@/lib/ai-assistant/answer-markdown';
import { parseChartJson } from '@/lib/ai-assistant/chart-spec';
import { textTable } from '@/lib/ai-assistant/visual-export';
import styles from './assistant.module.css';
import { ChartFigure, CopyFigure, TableFigure } from './visual';

type TexProps = { tex: string; display: boolean };
/** Aba aberta durante uma publicação pede um arquivo que não existe mais: fica o código, não um erro na página. */
const Tex = lazy(() => import('./math').catch(() => ({ default: ({ tex }: TexProps) => <code>{tex}</code> })));

/** Enquanto o desenho da fórmula carrega, aparece o código dela. */
const formula = (tex: string, display: boolean) => (
  <Suspense fallback={<code>{tex}</code>}>
    <Tex tex={tex} display={display} />
  </Suspense>
);

function inline(text: string): ReactNode {
  return parseInline(text).map((part, i) => {
    if (part.type === 'strong') return <strong key={i}>{inline(part.text)}</strong>;
    if (part.type === 'em') return <em key={i}>{inline(part.text)}</em>;
    if (part.type === 'code') return <code key={i}>{part.text}</code>;
    return <Fragment key={i}>{part.type === 'math' ? formula(part.text, false) : keepTogether(part.text)}</Fragment>;
  });
}

interface AnswerProps {
  name: string;
  /** Leva uma pergunta pronta para o campo, sem enviar. */
  onAsk?: (question: string) => void;
}

function Block({ block, name, onAsk }: AnswerProps & { block: AnswerBlock }) {
  switch (block.type) {
    case 'heading':
      return <h3>{inline(block.text)}</h3>;
    case 'paragraph':
      return <p>{inline(block.text)}</p>;
    case 'quote':
      return <blockquote>{block.blocks.map((item, i) => <Block key={i} block={item} name={name} onAsk={onAsk} />)}</blockquote>;
    case 'bullets':
      return <ul>{block.items.map((item, i) => <li key={i}>{inline(item)}</li>)}</ul>;
    case 'numbers':
      return <ol start={block.start}>{block.items.map((item, i) => <li key={i}>{inline(item)}</li>)}</ol>;
    case 'math':
      return (
        <CopyFigure text={block.text} label="Copiar LaTeX">
          <div className={styles.formula} tabIndex={0} role="group" aria-label="Fórmula">{formula(block.text, true)}</div>
        </CopyFigure>
      );
    case 'code':
      return (
        <CopyFigure text={block.text} label="Copiar código">
          <pre className={styles.code} tabIndex={0}><code>{block.text}</code></pre>
        </CopyFigure>
      );
    case 'table':
      return <TableFigure table={textTable(block.title ?? name, block.head, block.rows)} raw={block} cell={inline} />;
    case 'chart': {
      const { spec, problem } = parseChartJson(block.text);
      if (spec) return <ChartFigure spec={spec} onAsk={onAsk} />;
      return <p className={styles.stopped}>Um gráfico desta resposta veio com defeito e não foi desenhado ({problem}) Peça para refazer.</p>;
    }
  }
}

/**
 * A resposta do modelo: o Markdown que ele costuma usar, sempre como texto, nunca como HTML.
 * `name` batiza a tabela que não tem título. O memo evita redesenhar tudo a cada tecla no campo.
 */
export const AnswerBody = memo(function AnswerBody({ content, name, onAsk }: AnswerProps & { content: string }) {
  return (
    <div className={styles.answer}>
      {parseAnswer(content).map((block, i) => (
        <Block key={i} block={block} name={name} onAsk={onAsk} />
      ))}
    </div>
  );
});
