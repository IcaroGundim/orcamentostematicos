'use client';

import { CheckIcon, ChevronDownIcon, RefreshCwIcon, SearchIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FREE_ROUTER_ID } from '@/lib/ai-assistant/model-fallback';
import {
  AI_PROVIDERS,
  AI_PROVIDER_LIST,
  type AiModelOption,
  type AiProviderId,
  type ModelCatalogDto,
} from '@/lib/ai-assistant/types';
import styles from './assistant.module.css';

const dollars = (value: number) =>
  `US$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: value > 0 && value < 0.01 ? 4 : 2 })}`;
const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

function describe(model: AiModelOption): string {
  const maker = model.id === FREE_ROUTER_ID ? 'Escolhe um gratuito disponível a cada pergunta' : model.vendor;
  return [maker, model.expiresAt && `sai do ar em ${shortDate(model.expiresAt)}`].filter(Boolean).join(', ');
}

export interface ModelPanelProps {
  title: string;
  provider: AiProviderId;
  onProvider: (provider: AiProviderId) => void;
  hasKey: (provider: AiProviderId) => boolean;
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
}

/** Troca de modelo: sobe do campo de pergunta, por dentro da folha. */
export function ModelPanel({
  title,
  provider,
  onProvider,
  hasKey,
  catalog,
  current,
  retired,
  onPick,
  onNeedKey,
  onRefresh,
  refreshing,
  onClose,
}: ModelPanelProps) {
  const [query, setQuery] = useState('');
  const [onlyFree, setOnlyFree] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const name = AI_PROVIDERS[provider].shortLabel;
  const ready = hasKey(provider);

  useEffect(() => searchRef.current?.focus(), []);

  // Leva a lista até o modelo em uso quando ela abre e quando a do provedor chega.
  useEffect(() => {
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
    const text = plain(`${model.label} ${model.id} ${model.vendor ?? ''} ${model.group ?? ''}`);
    return tokens.every((token) => text.includes(token));
  });
  const groups = new Map<string, AiModelOption[]>();
  for (const model of visible) {
    const group = model.group ?? (catalog.live ? 'Disponíveis para a sua chave' : 'Modelos conhecidos');
    groups.set(group, [...(groups.get(group) ?? []), model]);
  }
  const hasPrices = catalog.models.some((model) => model.price);
  const hasFree = catalog.models.some((model) => model.free);

  function switchProvider(next: AiProviderId) {
    setQuery('');
    setOnlyFree(false);
    onProvider(next);
  }

  return (
    <div className={`${styles.pick} ${styles.onGreen}`} role="dialog" aria-label={title}>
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
        {AI_PROVIDER_LIST.map((item) => (
          <button key={item.id} type="button" aria-pressed={item.id === provider} onClick={() => switchProvider(item.id)}>
            {item.shortLabel}
          </button>
        ))}
      </div>

      {ready ? (
        <>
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
            {[...groups].map(([group, models], i) => (
              <section key={group}>
                <h3>
                  {group}
                  {i === 0 && hasPrices && <span>por milhão de tokens</span>}
                </h3>
                {models.map((model) => (
                  <button
                    key={model.id}
                    type="button"
                    className={styles.option}
                    aria-pressed={model.id === current}
                    onClick={() => onPick(provider, model)}
                  >
                    <span>
                      <b>{model.label}</b>
                      <small>{describe(model)}</small>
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
                    <CheckIcon aria-hidden />
                  </button>
                ))}
              </section>
            ))}
            {visible.length === 0 && (
              <p className={styles.empty}>
                Nenhum modelo com esse nome.{' '}
                {typed.length > 2 && !/\s/.test(typed) && (
                  <button type="button" onClick={() => onPick(provider, { id: typed, label: typed })}>
                    Usar “{typed}” assim mesmo
                  </button>
                )}
              </p>
            )}
          </div>
        </>
      ) : (
        <p className={styles.empty}>
          Para usar um modelo do {name}, guarde antes a sua chave.{' '}
          <button type="button" onClick={() => onNeedKey(provider)}>
            Informar a chave
          </button>
        </p>
      )}
    </div>
  );
}
