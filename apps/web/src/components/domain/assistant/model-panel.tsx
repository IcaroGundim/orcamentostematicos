'use client';

import { CheckIcon, ChevronDownIcon, RefreshCwIcon, SearchIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FREE_ROUTER_ID } from '@/lib/ai-assistant/model-fallback';
import { AI_LABS, labOf, type AiLab } from '@/lib/ai-assistant/model-lab';
import {
  AI_PROVIDERS,
  AI_PROVIDER_LIST,
  isAgent,
  type AiAgentId,
  type AiModelOption,
  type AiProviderId,
  type ModelCatalogDto,
} from '@/lib/ai-assistant/types';
import styles from './assistant.module.css';
import { LabIcon } from './lab-icon';
import { SlidingPill } from './sliding-pill';

const dollars = (value: number) =>
  `US$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: value > 0 && value < 0.01 ? 4 : 2 })}`;
const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

function describe(model: AiModelOption, hideMaker: boolean): string {
  const maker = model.id === FREE_ROUTER_ID ? 'Escolhe um gratuito disponível a cada pergunta' : hideMaker ? null : model.vendor;
  return [maker, model.expiresAt && `sai do ar em ${shortDate(model.expiresAt)}`].filter(Boolean).join(', ');
}

export interface ModelPanelProps {
  title: string;
  provider: AiProviderId;
  onProvider: (provider: AiProviderId) => void;
  isReady: (provider: AiProviderId) => boolean;
  /** Assinaturas que este servidor aceita. */
  agents: AiAgentId[];
  catalog: ModelCatalogDto;
  /** Modelo que está valendo neste provedor, se for o provedor em uso. */
  current: string | null;
  /** Modelo escolhido que saiu do catálogo e quem responde no lugar. */
  retired: { from: string; to: AiModelOption | null } | null;
  onPick: (provider: AiProviderId, model: AiModelOption) => void;
  onNeedKey: (provider: AiProviderId) => void;
  onRefresh: () => void;
  refreshing: boolean;
  onClose: () => void;
  /** Descendo para sair: ainda na tela, mas já não responde. */
  leaving: boolean;
}

/** Troca de modelo: sobe do campo de pergunta, por dentro da folha. */
export function ModelPanel({
  title,
  provider,
  onProvider,
  isReady,
  agents,
  catalog,
  current,
  retired,
  onPick,
  onNeedKey,
  onRefresh,
  refreshing,
  onClose,
  leaving,
}: ModelPanelProps) {
  const [query, setQuery] = useState('');
  const [onlyFree, setOnlyFree] = useState(false);
  const [lab, setLab] = useState<AiLab | null>(null);
  /** De que lado a lista entra: o da aba clicada. `0` na abertura, quando ela só sobe. */
  const [side, setSide] = useState(0);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const name = AI_PROVIDERS[provider].shortLabel;
  const ready = isReady(provider);

  // Sem `preventScroll` o navegador rolaria a folha para achar a busca, que ainda está subindo.
  useEffect(() => searchRef.current?.focus({ preventScroll: true }), []);

  // Leva a lista até o modelo em uso quando ela abre e quando a do provedor chega, antes de aparecer.
  useLayoutEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (listRef.current && row) {
      const list = listRef.current;
      const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
      list.scrollTop = Math.max(0, top - 60);
    }
  }, [catalog, provider]);

  const typed = query.trim();
  const tokens = plain(typed).split(/\s+/).filter(Boolean);
  const visible = catalog.models.filter((model) => {
    if (onlyFree && !model.free) return false;
    if (lab && labOf(provider, model.id) !== lab) return false;
    const text = plain(`${model.label} ${model.id} ${model.vendor ?? ''} ${model.group ?? ''}`);
    return tokens.every((token) => text.includes(token));
  });
  const groups = new Map<string, AiModelOption[]>();
  for (const model of visible) {
    const group =
      model.group ??
      (!catalog.live ? 'Modelos conhecidos' : isAgent(provider) ? 'Incluídos na sua assinatura' : 'Disponíveis para a sua chave');
    groups.set(group, [...(groups.get(group) ?? []), model]);
  }
  const hasPrices = catalog.models.some((model) => model.price);
  const hasFree = catalog.models.some((model) => model.free);

  // O filtro só ajuda onde há mais de um laboratório, isto é, no OpenRouter.
  const present = new Set(catalog.models.map((model) => labOf(provider, model.id)));
  const labs = AI_LABS.filter((item) => present.has(item.id));

  function filterBy(next: AiLab | null) {
    setLab(next);
    if (listRef.current) listRef.current.scrollTop = 0;
  }

  const tabs = [...agents.map((id) => AI_PROVIDERS[id]), ...AI_PROVIDER_LIST];

  function switchProvider(next: AiProviderId) {
    if (next === provider) return;
    const place = (id: AiProviderId) => tabs.findIndex((item) => item.id === id);
    setSide(place(next) > place(provider) ? 1 : -1);
    setQuery('');
    setOnlyFree(false);
    setLab(null);
    onProvider(next);
  }

  return (
    <div className={`${styles.pick} ${styles.onGreen}`} role="dialog" aria-label={title} data-leaving={leaving} inert={leaving}>
      <div className={styles.pickHead}>
        <h2>{title}</h2>
        {ready && (
          <button
            type="button"
            className={styles.round}
            onClick={onRefresh}
            disabled={refreshing}
            aria-label="Atualizar a lista de modelos"
            title={
              catalog.checkedAt
                ? `Lista das ${new Date(catalog.checkedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}. Atualizar`
                : 'Atualizar a lista'
            }
          >
            <RefreshCwIcon className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} />
          </button>
        )}
        <button type="button" className={styles.round} onClick={onClose} aria-label="Fechar a troca de modelo">
          <ChevronDownIcon />
        </button>
      </div>

      <div className={styles.providers}>
        <SlidingPill />
        {tabs.map((item) => (
          <button key={item.id} type="button" aria-pressed={item.id === provider} onClick={() => switchProvider(item.id)}>
            {item.id !== 'openrouter' && <LabIcon lab={labOf(item.id, '')!} />}
            {isAgent(item.id) ? item.label : item.shortLabel}
          </button>
        ))}
      </div>

      {ready && (
        <div className={styles.find}>
          <SearchIcon aria-hidden />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Buscar modelo"
            placeholder="Buscar modelo"
            autoComplete="off"
            spellCheck={false}
          />
          {hasFree && (
            <label>
              <input type="checkbox" checked={onlyFree} onChange={(event) => setOnlyFree(event.target.checked)} />
              Só gratuitos
            </label>
          )}
        </div>
      )}
      <div key={provider} className={styles.tab} data-side={side}>
        {ready ? (
          <>
            {labs.length > 1 && (
              <div className={styles.labs} role="group" aria-label="Filtrar por laboratório">
                <SlidingPill />
                <button type="button" aria-pressed={lab === null} onClick={() => filterBy(null)}>
                  Todos
                </button>
                {labs.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={lab === item.id}
                    aria-label={item.label}
                    title={item.label}
                    onClick={() => filterBy(lab === item.id ? null : item.id)}
                  >
                    <LabIcon lab={item.id} />
                    {lab === item.id && <span>{item.label}</span>}
                  </button>
                ))}
              </div>
            )}
            {retired && (
              <p className={styles.pickNote}>
                <b>{retired.from}</b> saiu do ar.{' '}
                {retired.to ? (
                  <>
                    <b>{retired.to.label}</b> responde no lugar{retired.to.free ? ', também sem custo' : ''}.
                  </>
                ) : (
                  'Escolha outro modelo para continuar.'
                )}
              </p>
            )}
            {!catalog.live && !refreshing && (
              <p className={styles.pickNote}>Não consegui buscar a lista de hoje. Esta pode estar desatualizada.</p>
            )}
            <div className={styles.list} ref={listRef}>
              {/* Trocar o filtro refaz as linhas, que aparecem de leve em vez de piscar. */}
              <div key={`${lab}-${onlyFree}`} className={side || lab || onlyFree ? styles.rows : undefined}>
                {[...groups].map(([group, models], i) => {
                  // Grupo de um laboratório só leva o ícone no título; no misturado, cada linha leva o seu.
                  const makers = new Set(models.map((model) => model.vendor ?? labOf(provider, model.id)));
                  const own = makers.size === 1 && !models[0]!.evergreen ? labOf(provider, models[0]!.id) : null;
                  const mixed = !own && models.some((model) => labOf(provider, model.id));
                  return (
                    <section key={group}>
                      <h3>
                        <b>
                          {own && <LabIcon lab={own} modelId={models[0]!.id} />}
                          {group}
                        </b>
                        {i === 0 && hasPrices && <span>por milhão de tokens</span>}
                      </h3>
                      {models.map((model) => {
                        const maker = labOf(provider, model.id);
                        return (
                          <button
                            key={model.id}
                            type="button"
                            className={styles.option}
                            data-mixed={mixed}
                            aria-pressed={model.id === current}
                            onClick={() => onPick(provider, model)}
                          >
                            {mixed && <i>{maker && <LabIcon lab={maker} modelId={model.id} />}</i>}
                            <span>
                              <b>{model.label}</b>
                              <small>{describe(model, own !== null)}</small>
                            </span>
                            <span className={styles.price}>
                              {model.free ? (
                                'Gratuito'
                              ) : model.price ? (
                                <>
                                  {dollars(model.price.input)} lido
                                  <small>{dollars(model.price.output)} escrito</small>
                                </>
                              ) : null}
                            </span>
                            <CheckIcon aria-hidden className={styles.check} />
                          </button>
                        );
                      })}
                    </section>
                  );
                })}
                {visible.length === 0 && (
                  <p className={styles.empty}>
                    {typed ? 'Nenhum modelo com esse nome.' : 'Nenhum modelo com esses filtros.'}{' '}
                    {typed.length > 2 && !/\s/.test(typed) && (
                      <button type="button" onClick={() => onPick(provider, { id: typed, label: typed })}>
                        Usar “{typed}” assim mesmo
                      </button>
                    )}
                  </p>
                )}
              </div>
            </div>
          </>
        ) : (
          <p className={styles.empty}>
            {isAgent(provider)
              ? `Para usar a cota do seu plano, conecte antes a sua conta do ${name}.`
              : `Para usar um modelo do ${name}, guarde antes a sua chave.`}{' '}
            <button type="button" onClick={() => onNeedKey(provider)}>
              {isAgent(provider) ? 'Conectar agora' : 'Informar a chave'}
            </button>
          </p>
        )}
      </div>
    </div>
  );
}
