import katex from 'katex';
import 'katex/dist/katex.min.css';
import { readyTex } from '@/lib/ai-assistant/answer-markdown';

/** Carregado só quando a resposta tem fórmula. `trust: false`: nem link nem HTML vindo do modelo. */
export default function Tex({ tex, display }: { tex: string; display: boolean }) {
  const markup = katex.renderToString(readyTex(tex), {
    displayMode: display,
    throwOnError: false,
    trust: false,
    strict: false,
    maxSize: 20,
    maxExpand: 500,
  });
  return <span dangerouslySetInnerHTML={{ __html: markup }} />;
}
