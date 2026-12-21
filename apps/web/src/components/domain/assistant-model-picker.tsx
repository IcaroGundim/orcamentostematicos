'use client';

import { CheckIcon, RefreshCwIcon, SearchIcon, TriangleAlertIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { isListed, replacementsFor } from '@/lib/ai-assistant/model-fallback';
import type { AiModelOption, ModelCatalogDto } from '@/lib/ai-assistant/types';
import { cn } from '@/lib/utils';

export interface AssistantModelPickerProps {
  catalog: ModelCatalogDto;
  /** Nome do provedor, para os avisos. */
  providerName: string;
  value: string;
  onChange: (modelId: string) => void;
  onRefresh: () => void;
  refreshing: boolean;
}

const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Busca e lista de modelos, aberta na própria página: um menu ficava cortado pelo diálogo. */
export function AssistantModelPicker({
  catalog,
  providerName,
  value,
  onChange,
  onRefresh,
  refreshing,
}: AssistantModelPickerProps) {
  const { models } = catalog;
  const [query, setQuery] = useState('');
  const [onlyFree, setOnlyFree] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  const selected = models.find((model) => model.id === value);
  const typed = query.trim();
  const tokens = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const freeCount = models.filter((model) => model.free).length;
  const visible = models.filter((model) => {
    if (onlyFree && !model.free) return false;
    const text = `${model.label} ${model.id} ${model.group ?? ''}`.toLowerCase();
    return tokens.every((token) => text.includes(token));
  });
  const groups = new Map<string, AiModelOption[]>();
  for (const model of visible) {
    const key = model.group ?? '';
    const list = groups.get(key);
    if (list) list.push(model);
    else groups.set(key, [model]);
  }
  const canUseTyped = typed.length > 0 && !models.some((model) => model.id.toLowerCase() === typed.toLowerCase());

  // Só a lista ao vivo prova que um modelo saiu; a de reserva pode é estar velha.
  const retired = catalog.live && value !== '' && !isListed(value, catalog.ids);
  const replacement = retired ? replacementsFor(value, models, 1)[0] : undefined;

  // Leva a lista até o modelo escolhido ao abrir e quando a lista do provedor chega.
  useEffect(() => {
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (list && row) list.scrollTop = row.offsetTop - list.clientHeight / 2 + row.clientHeight / 2;
  }, [models]);

  function pick(modelId: string) {
    onChange(modelId);
    setQuery('');
  }

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor="assistant-model-search" className="text-[12.5px] font-semibold text-(--as-texto)">
          Modelo
        </label>
        <span className="min-w-0 truncate text-[12px] text-(--as-suave)">
          {selected ? selected.label : <span className="font-mono text-[11.5px]">{value}</span>}
        </span>
      </div>

      {retired && (
        <div className="mt-1.5 flex items-start gap-2 text-[12px] leading-snug text-(--as-erro)">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          <p>
            Este modelo saiu do catálogo do {providerName}.{' '}
            {replacement ? (
              <>
                O chat está usando {replacement.label} no lugar.{' '}
                <button type="button" onClick={() => pick(replacement.id)} className="font-semibold underline">
                  Adotar {replacement.label}
                </button>
              </>
            ) : (
              'Escolha outro abaixo.'
            )}
          </p>
        </div>
      )}

      {selected?.expiresAt && (
        <p className="mt-1.5 text-[12px] text-(--as-erro)">
          O provedor anunciou a retirada deste modelo em {shortDate(selected.expiresAt)}. Depois disso, o chat passa
          para o sucessor da mesma linha, se houver.
        </p>
      )}

      <div className="mt-1.5 overflow-hidden rounded-lg border border-(--as-linha) focus-within:border-(--as-acento)">
        <div className="flex items-center gap-2 border-b border-(--as-linha) px-3">
          <SearchIcon className="size-3.5 shrink-0 text-(--as-suave)" />
          <input
            id="assistant-model-search"
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              // Enter escolhe o modelo; sem isto, enviaria o formulário inteiro.
              event.preventDefault();
              if (!typed) return;
              pick(visible[0]?.id ?? typed);
            }}
            placeholder={models.length > 8 ? `Buscar entre ${models.length} modelos` : 'Buscar ou digitar o ID'}
            className="h-9 min-w-0 flex-1 bg-transparent text-[13px] text-(--as-texto) outline-none placeholder:text-(--as-suave)"
          />
          {freeCount > 0 && (
            <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[12px] text-(--as-texto)">
              <input
                type="checkbox"
                checked={onlyFree}
                onChange={(event) => setOnlyFree(event.target.checked)}
                className="size-3.5 accent-(--as-acento)"
              />
              Só gratuitos ({freeCount})
            </label>
          )}
        </div>

        <div ref={listRef} role="listbox" aria-label="Modelos" className="relative max-h-52 overflow-y-auto">
          {[...groups].map(([group, items]) => (
            <div key={group}>
              {group && (
                <p className="sticky top-0 bg-(--as-fundo) px-3 py-1 text-[11.5px] font-semibold text-(--as-suave)">
                  {group}
                </p>
              )}
              {items.map((model) => {
                const isSelected = model.id === value;
                return (
                  <button
                    key={model.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => pick(model.id)}
                    className={cn(
                      'flex w-full items-center gap-2 px-3 py-1.5 text-left outline-none focus-visible:bg-(--as-fundo)',
                      isSelected ? 'bg-(--as-selecao)' : 'hover:bg-(--as-fundo)',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] text-(--as-texto)">{model.label}</span>
                      {model.id !== model.label && (
                        <span className="block truncate font-mono text-[11px] text-(--as-suave)">{model.id}</span>
                      )}
                    </span>
                    {model.expiresAt && (
                      <span className="shrink-0 text-[11.5px] text-(--as-erro)">Sai em {shortDate(model.expiresAt)}</span>
                    )}
                    {model.free && <span className="shrink-0 text-[11.5px] text-(--as-acento)">Gratuito</span>}
                    {isSelected && <CheckIcon className="size-4 shrink-0 text-(--as-acento)" />}
                  </button>
                );
              })}
            </div>
          ))}
          {visible.length === 0 && !canUseTyped && (
            <p className="px-3 py-4 text-[12.5px] text-(--as-suave)">Nenhum modelo com esses filtros.</p>
          )}
          {canUseTyped && (
            <button
              type="button"
              onClick={() => pick(typed)}
              className="flex w-full items-baseline gap-1.5 border-t border-(--as-linha) px-3 py-2 text-left text-[12.5px] text-(--as-acento) hover:bg-(--as-fundo)"
            >
              Usar o ID <span className="min-w-0 truncate font-mono text-[12px]">{typed}</span>
            </button>
          )}
        </div>
      </div>

      <div className="mt-1.5 flex items-center justify-between gap-3 text-[12px] text-(--as-suave)">
        <p role="status">
          {catalog.live && catalog.checkedAt
            ? `Lista do ${providerName} às ${new Date(catalog.checkedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`
            : 'Lista de reserva, pode estar desatualizada. Teste a chave para buscar a atual.'}
        </p>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-sm text-(--as-acento) outline-none hover:underline focus-visible:ring-2 focus-visible:ring-(--as-acento) disabled:opacity-50"
        >
          <RefreshCwIcon className={cn('size-3.5', refreshing && 'animate-spin motion-reduce:animate-none')} />
          Atualizar
        </button>
      </div>
    </div>
  );
}
