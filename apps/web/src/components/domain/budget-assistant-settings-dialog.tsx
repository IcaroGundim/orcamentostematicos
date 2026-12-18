'use client';

import {
  CheckIcon,
  ChevronDownIcon,
  EyeIcon,
  EyeOffIcon,
  Loader2Icon,
  SearchIcon,
  XIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  CHAT_FONT_FAMILY_OPTIONS,
  CHAT_FONT_SIZE_OPTIONS,
  defaultAssistantConfig,
  loadAssistantConfig,
  saveAssistantConfig,
  subscribeOpenAssistantSettings,
  type AssistantClientConfig,
  type ChatFontFamily,
  type ChatFontSize,
} from '@/lib/ai-assistant/client-config';
import {
  AI_EFFORT_OPTIONS,
  AI_PROVIDERS,
  AI_PROVIDER_LIST,
  type AiModelOption,
  type AiProviderId,
  type AiReasoningEffort,
} from '@/lib/ai-assistant/types';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

function ModelCombobox({
  models,
  value,
  onChange,
}: {
  models: AiModelOption[];
  value: string;
  onChange: (modelId: string) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    searchInputRef.current?.focus();

    function onPointerDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menuOpen]);

  const selectedOption = models.find((m) => m.id === value);
  const trimmedQuery = query.trim();
  const tokens = trimmedQuery.toLowerCase().split(/\s+/).filter(Boolean);

  const filtered =
    tokens.length === 0
      ? models
      : models.filter((m) => {
          const hay = `${m.label} ${m.id} ${m.group ?? ''}`.toLowerCase();
          return tokens.every((t) => hay.includes(t));
        });

  const grouped = (() => {
    const map = new Map<string, AiModelOption[]>();
    for (const m of filtered) {
      const g = m.group ?? '';
      const list = map.get(g) ?? [];
      list.push(m);
      map.set(g, list);
    }
    return [...map.entries()];
  })();

  const exactMatch = trimmedQuery
    ? models.some((m) => m.id.toLowerCase() === trimmedQuery.toLowerCase())
    : true;

  function pick(id: string) {
    onChange(id);
    setMenuOpen(false);
    setQuery('');
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        id="budget-settings-model"
        aria-haspopup="listbox"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((v) => !v)}
        className={cn(
          'flex h-10 w-full items-center justify-between gap-2 rounded-xl border bg-white px-3.5 text-left text-[12.5px] text-[#141714] outline-none transition-colors',
          menuOpen ? 'border-marca' : 'border-[#d7dbd3] hover:border-[#b9bfb5]',
        )}
      >
        <span className="min-w-0 truncate">
          {selectedOption ? (
            <>
              <span>{selectedOption.label}</span>
              {selectedOption.group && (
                <span className="ml-1.5 text-[11px] text-[#7a8079]">{selectedOption.group}</span>
              )}
            </>
          ) : (
            <span className="font-mono text-[12px]">{value || 'Selecionar modelo'}</span>
          )}
        </span>
        <ChevronDownIcon
          className={cn(
            'size-4 shrink-0 text-[#6a7069] transition-transform duration-150',
            menuOpen && 'rotate-180',
          )}
        />
      </button>

      {menuOpen && (
        <div className="absolute right-0 bottom-[calc(100%+6px)] left-0 z-30 overflow-hidden rounded-2xl border border-[#d7dbd3] bg-white shadow-[0_14px_34px_-10px_rgba(20,23,20,0.22)]">
          <div className="flex items-center gap-2 border-b border-[#eceee9] px-3 py-2">
            <SearchIcon className="size-3.5 shrink-0 text-[#7a8079]" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (filtered.length > 0) {
                    pick(filtered[0].id);
                  } else if (trimmedQuery) {
                    pick(trimmedQuery);
                  }
                }
              }}
              placeholder="Buscar modelo ou provedor..."
              className="w-full bg-transparent text-[12.5px] text-[#141714] outline-none placeholder:text-[#989e97]"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                aria-label="Limpar busca"
                className="flex size-5 shrink-0 items-center justify-center rounded-full text-[#7a8079] hover:bg-[#f2f4f0] hover:text-[#141714]"
              >
                <XIcon className="size-3" />
              </button>
            )}
          </div>

          <div role="listbox" className="max-h-56 overflow-y-auto p-1.5">
            {grouped.length === 0 ? (
              <p className="px-2.5 py-3 text-center text-[12px] text-[#7a8079]">
                Nenhum modelo encontrado.
              </p>
            ) : (
              grouped.map(([group, items]) => (
                <div key={group || '__default'} className="mb-1 last:mb-0">
                  {group && (
                    <div className="px-2.5 pt-2 pb-1 text-[10.5px] font-semibold tracking-wide text-[#7a8079] uppercase">
                      {group}
                    </div>
                  )}
                  {items.map((m) => {
                    const isSelected = m.id === value;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => pick(m.id)}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors',
                          isSelected
                            ? 'bg-[#eef4f0] text-[#141714]'
                            : 'text-[#222622] hover:bg-[#f5f6f3]',
                        )}
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-[12.5px] font-medium">
                            {m.label}
                          </span>
                          {m.id !== m.label && (
                            <span className="block truncate font-mono text-[10.5px] text-[#7a8079]">
                              {m.id}
                            </span>
                          )}
                        </span>
                        {isSelected && <CheckIcon className="size-3.5 shrink-0 text-marca" />}
                      </button>
                    );
                  })}
                </div>
              ))
            )}

            {trimmedQuery && !exactMatch && (
              <button
                type="button"
                onClick={() => pick(trimmedQuery)}
                className="mt-1 flex w-full items-center justify-between gap-2 rounded-lg border-t border-[#eceee9] px-2.5 py-2 text-left text-[12px] text-marca hover:bg-[#f5f6f3]"
              >
                <span className="truncate">
                  Usar ID personalizado:{' '}
                  <code className="font-mono font-medium">{trimmedQuery}</code>
                </span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export interface BudgetAssistantSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function BudgetAssistantSettingsDialog({
  open,
  onOpenChange,
}: BudgetAssistantSettingsDialogProps) {
  const [config, setConfig] = useState<AssistantClientConfig>(defaultAssistantConfig);
  const [draftEnabled, setDraftEnabled] = useState(false);
  const [draftProvider, setDraftProvider] = useState<AiProviderId>('openai');
  const [draftKey, setDraftKey] = useState('');
  const [draftModel, setDraftModel] = useState(AI_PROVIDERS.openai.defaultModel);
  const [draftEffort, setDraftEffort] = useState<AiReasoningEffort>('auto');
  const [draftInstructions, setDraftInstructions] = useState('');
  const [draftShowToolTrace, setDraftShowToolTrace] = useState(true);
  const [draftFontSize, setDraftFontSize] = useState<ChatFontSize>('md');
  const [draftFontFamily, setDraftFontFamily] = useState<ChatFontFamily>('default');
  const [showKey, setShowKey] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<
    { ok: true; latencyMs: number } | { ok: false; message: string } | null
  >(null);
  const [openRouterModels, setOpenRouterModels] = useState<AiModelOption[]>(
    AI_PROVIDERS.openrouter.models,
  );
  const openRouterFetchedRef = useRef(false);

  // Permite abrir esta mesma modal a partir do ícone de configurações dentro do chat
  useEffect(() => {
    return subscribeOpenAssistantSettings(() => onOpenChange(true));
  }, [onOpenChange]);

  useEffect(() => {
    if (!open) return;
    const stored = loadAssistantConfig();
    setConfig(stored);
    setDraftEnabled(stored.enabled);
    setDraftProvider(stored.activeProvider);
    setDraftKey(stored.apiKeys[stored.activeProvider] ?? '');
    setDraftModel(
      stored.models[stored.activeProvider] ?? AI_PROVIDERS[stored.activeProvider].defaultModel,
    );
    setDraftEffort(stored.effort ?? 'auto');
    setDraftInstructions(stored.customInstructions ?? '');
    setDraftShowToolTrace(stored.showToolTrace !== false);
    setDraftFontSize(stored.fontSize ?? 'md');
    setDraftFontFamily(stored.fontFamily ?? 'default');
    setShowKey(false);
    setTestResult(null);
  }, [open]);

  useEffect(() => {
    if (!open || !draftEnabled || draftProvider !== 'openrouter' || openRouterFetchedRef.current) {
      return;
    }
    openRouterFetchedRef.current = true;
    void api<{ models: AiModelOption[] }>('/assistant/models')
      .then((res) => {
        if (Array.isArray(res.models) && res.models.length > 0) {
          setOpenRouterModels(res.models);
        }
      })
      .catch(() => {
        /* mantém catálogo embutido */
      });
  }, [open, draftEnabled, draftProvider]);

  const draftMeta = AI_PROVIDERS[draftProvider];
  const availableModels =
    draftProvider === 'openrouter' ? openRouterModels : draftMeta.models;
  const selectedModelMeta = availableModels.find((m) => m.id === draftModel.trim());
  const selectedEffortMeta =
    AI_EFFORT_OPTIONS.find((opt) => opt.id === draftEffort) ?? AI_EFFORT_OPTIONS[0];

  function selectProvider(provider: AiProviderId) {
    setDraftProvider(provider);
    setDraftKey(config.apiKeys[provider] ?? '');
    setDraftModel(config.models[provider] ?? AI_PROVIDERS[provider].defaultModel);
    setShowKey(false);
    setTestResult(null);
  }

  async function handleTestKey() {
    const trimmedKey = draftKey.trim();
    if (!trimmedKey) {
      setTestResult({ ok: false, message: 'Informe a chave de API antes de testar.' });
      return;
    }
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await api<{ ok: boolean; latencyMs: number }>('/assistant/test', {
        method: 'POST',
        headers: { 'x-ai-api-key': trimmedKey },
        body: JSON.stringify({
          provider: draftProvider,
          model: draftModel.trim() || AI_PROVIDERS[draftProvider].defaultModel,
        }),
      });
      setTestResult({ ok: true, latencyMs: res.latencyMs });
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Falha ao validar a chave.',
      });
    } finally {
      setIsTesting(false);
    }
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const trimmedKey = draftKey.trim();

    if (draftEnabled && !trimmedKey) {
      toast.error('Informe sua chave de API para ativar o chat.');
      return;
    }

    const nextModel = draftModel.trim() || AI_PROVIDERS[draftProvider].defaultModel;
    const nextConfig: AssistantClientConfig = {
      enabled: draftEnabled,
      activeProvider: draftProvider,
      apiKeys: {
        ...config.apiKeys,
        [draftProvider]: trimmedKey,
      },
      models: {
        ...config.models,
        [draftProvider]: nextModel,
      },
      effort: draftEffort,
      customInstructions: draftInstructions.trim().slice(0, 600),
      showToolTrace: draftShowToolTrace,
      fontSize: draftFontSize,
      fontFamily: draftFontFamily,
    };
    saveAssistantConfig(nextConfig);
    setConfig(nextConfig);
    onOpenChange(false);
    toast.success(
      draftEnabled ? 'Chat de consulta ao orçamento ativado.' : 'Chat desativado neste navegador.',
    );
  }

  function handleRemoveKey() {
    const nextConfig: AssistantClientConfig = {
      ...config,
      enabled: false,
      apiKeys: {
        ...config.apiKeys,
        [draftProvider]: '',
      },
    };
    saveAssistantConfig(nextConfig);
    setConfig(nextConfig);
    setDraftKey('');
    setDraftEnabled(false);
    toast.success(`Chave ${draftMeta.shortLabel} removida.`);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88svh] flex-col gap-0 rounded-2xl border-[#d7dbd3] p-0 sm:max-w-[460px]">
        <DialogHeader className="shrink-0 border-b border-[#e8eae5] px-5 py-4">
          <DialogTitle className="text-[15px] font-semibold text-[#141714]">
            Configurações
          </DialogTitle>
          <DialogDescription className="text-[12.5px] text-[#6a7069]">
            Preferências salvas apenas neste navegador.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSave} className="flex min-h-0 flex-1 flex-col">
          <div className="space-y-4 overflow-y-auto px-5 py-4">
          {/* Toggle principal do chatbot */}
          <div className="flex items-start justify-between gap-4 rounded-xl border border-[#e5e7e2] bg-[#fafbf9] px-3.5 py-3">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#141714]">
                Consulta ao orçamento (chat)
              </p>
              <p className="mt-0.5 text-[12px] leading-snug text-[#6a7069]">
                Exibe o botão de chat no canto inferior direito usando sua própria chave de API.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={draftEnabled}
              aria-label="Ativar consulta ao orçamento"
              onClick={() => setDraftEnabled((v) => !v)}
              className={cn(
                'relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors',
                draftEnabled ? 'bg-marca' : 'bg-[#d0d5cd]',
              )}
            >
              <span
                className={cn(
                  'inline-block size-4.5 rounded-full bg-white shadow-xs transition-transform',
                  draftEnabled ? 'translate-x-[22px]' : 'translate-x-[3px]',
                )}
              />
            </button>
          </div>

          {draftEnabled && (
            <div className="space-y-4 pt-1">
              {/* Controle segmentado dos provedores */}
              <div className="space-y-1.5">
                <span className="block text-[12px] font-medium text-[#3c413b]">Provedor</span>
                <div className="grid grid-cols-4 rounded-full bg-[#f2f4f0] p-1">
                  {AI_PROVIDER_LIST.map((p) => {
                    const active = draftProvider === p.id;
                    const configured = (config.apiKeys[p.id] ?? '').trim().length > 0;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => selectProvider(p.id)}
                        className={cn(
                          'flex items-center justify-center gap-1 rounded-full px-1 py-1.5 text-[11.5px] font-medium transition-all',
                          active
                            ? 'bg-white text-[#141714] shadow-xs'
                            : 'text-[#5c625b] hover:text-[#141714]',
                        )}
                      >
                        <span>{p.shortLabel}</span>
                        {configured && (
                          <span
                            className="size-1.5 rounded-full bg-marca"
                            aria-label="Chave configurada"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Chave de API */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="budget-settings-key"
                    className="text-[12px] font-medium text-[#3c413b]"
                  >
                    Chave de API
                  </label>
                  <a
                    href={draftMeta.keyDocsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11.5px] text-marca hover:underline"
                  >
                    Gerar chave
                  </a>
                </div>
                <div className="relative">
                  <input
                    id="budget-settings-key"
                    type={showKey ? 'text' : 'password'}
                    autoComplete="off"
                    spellCheck={false}
                    value={draftKey}
                    onChange={(e) => {
                      setDraftKey(e.target.value);
                      setTestResult(null);
                    }}
                    placeholder={draftMeta.keyPlaceholder}
                    className="h-10 w-full rounded-xl border border-[#d7dbd3] bg-white pr-10 pl-3.5 font-mono text-[12.5px] text-[#141714] outline-none transition-colors placeholder:text-[#989e97] focus:border-marca"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? 'Ocultar chave' : 'Mostrar chave'}
                    className="absolute top-1/2 right-2.5 flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-[#6a7069] hover:bg-[#f2f4f0] hover:text-[#141714]"
                  >
                    {showKey ? (
                      <EyeOffIcon className="size-3.5" />
                    ) : (
                      <EyeIcon className="size-3.5" />
                    )}
                  </button>
                </div>
                <p className="text-[11.5px] text-[#7a8079]">
                  Armazenada apenas no localStorage deste navegador; nunca vai para o banco de dados.
                </p>
              </div>

              {/* Modelo */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="budget-settings-model"
                    className="block text-[12px] font-medium text-[#3c413b]"
                  >
                    Modelo
                  </label>
                  {availableModels.length > 8 && (
                    <span className="text-[11px] tabular-nums text-[#7a8079]">
                      {availableModels.length} disponíveis
                    </span>
                  )}
                </div>
                <ModelCombobox
                  models={availableModels}
                  value={draftModel}
                  onChange={(nextModel) => {
                    setDraftModel(nextModel);
                    setTestResult(null);
                  }}
                />
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => void handleTestKey()}
                    disabled={isTesting || !draftKey.trim()}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#d7dbd3] bg-white px-3 py-1 text-[11.5px] font-medium text-[#222622] transition-colors hover:bg-[#f2f4f0] disabled:opacity-45"
                  >
                    {isTesting && <Loader2Icon className="size-3 animate-spin" />}
                    <span>{isTesting ? 'Testando...' : 'Testar chave'}</span>
                  </button>
                  {testResult && (
                    <span
                      className={cn(
                        'min-w-0 truncate text-[11.5px]',
                        testResult.ok ? 'text-marca' : 'text-[#9f2d2d]',
                      )}
                      title={testResult.ok ? undefined : testResult.message}
                    >
                      {testResult.ok
                        ? `Conexão OK · ${testResult.latencyMs}ms`
                        : testResult.message}
                    </span>
                  )}
                </div>
              </div>

              {/* Esforço de raciocínio */}
              <div className="space-y-1.5">
                <span className="block text-[12px] font-medium text-[#3c413b]">
                  Esforço de raciocínio
                </span>
                <div
                  role="radiogroup"
                  aria-label="Esforço de raciocínio"
                  className="grid grid-cols-6 rounded-full bg-[#f2f4f0] p-1"
                >
                  {AI_EFFORT_OPTIONS.map((opt) => {
                    const active = draftEffort === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        title={`${opt.label} — ${opt.description}`}
                        onClick={() => setDraftEffort(opt.id)}
                        className={cn(
                          'rounded-full px-1 py-1.5 text-[11.5px] font-medium transition-all',
                          active
                            ? 'bg-white text-[#141714] shadow-xs'
                            : 'text-[#5c625b] hover:text-[#141714]',
                        )}
                      >
                        {opt.shortLabel}
                      </button>
                    );
                  })}
                </div>
                <p
                  className={cn(
                    'text-[11.5px]',
                    selectedModelMeta?.supportsReasoning === false && draftEffort !== 'auto'
                      ? 'text-[#8a5a18]'
                      : 'text-[#7a8079]',
                  )}
                >
                  {selectedModelMeta?.supportsReasoning === false && draftEffort !== 'auto'
                    ? 'Este modelo não anuncia suporte a raciocínio no OpenRouter; o provedor pode ignorar ou recusar o ajuste.'
                    : selectedEffortMeta.description}
                </p>
              </div>

              {/* Instruções adicionais */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="budget-settings-instructions"
                    className="block text-[12px] font-medium text-[#3c413b]"
                  >
                    Instruções adicionais{' '}
                    <span className="font-normal text-[#7a8079]">(opcional)</span>
                  </label>
                  <span className="text-[11px] tabular-nums text-[#8a9089]">
                    {draftInstructions.length}/600
                  </span>
                </div>
                <textarea
                  id="budget-settings-instructions"
                  rows={2}
                  maxLength={600}
                  value={draftInstructions}
                  onChange={(e) => setDraftInstructions(e.target.value)}
                  placeholder="Ex.: responda em tópicos curtos e sempre inclua o percentual liquidado."
                  className="w-full resize-none rounded-xl border border-[#d7dbd3] bg-white px-3 py-2 text-[12.5px] leading-snug text-[#141714] outline-none transition-colors placeholder:text-[#989e97] focus:border-marca"
                />
              </div>

              {/* Tipografia do chat */}
              <div className="space-y-3 border-t border-[#eceee9] pt-3">
                <div className="space-y-1.5">
                  <span className="block text-[12px] font-medium text-[#3c413b]">
                    Tamanho do texto
                  </span>
                  <div className="grid grid-cols-3 rounded-full bg-[#f2f4f0] p-1">
                    {CHAT_FONT_SIZE_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDraftFontSize(opt.id)}
                        className={cn(
                          'rounded-full py-1.5 text-[12px] font-medium transition-all',
                          draftFontSize === opt.id
                            ? 'bg-white text-[#141714] shadow-xs'
                            : 'text-[#5c625b] hover:text-[#141714]',
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[12px] font-medium text-[#3c413b]">
                    Fonte do texto
                  </span>
                  <div className="grid grid-cols-4 rounded-full bg-[#f2f4f0] p-1">
                    {CHAT_FONT_FAMILY_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDraftFontFamily(opt.id)}
                        style={{ fontFamily: opt.css }}
                        className={cn(
                          'rounded-full py-1.5 text-[12px] font-medium transition-all',
                          draftFontFamily === opt.id
                            ? 'bg-white text-[#141714] shadow-xs'
                            : 'text-[#5c625b] hover:text-[#141714]',
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Exibir consultas ao banco */}
              <div className="flex items-center justify-between gap-4 border-t border-[#eceee9] pt-3">
                <div className="min-w-0">
                  <p className="text-[12.5px] font-medium text-[#141714]">
                    Exibir consultas ao banco
                  </p>
                  <p className="text-[11.5px] text-[#6a7069]">
                    Mostra abaixo da resposta quais tabelas/consultas foram usadas e o tempo.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draftShowToolTrace}
                  aria-label="Exibir consultas ao banco"
                  onClick={() => setDraftShowToolTrace((v) => !v)}
                  className={cn(
                    'relative inline-flex h-5.5 w-10 shrink-0 items-center rounded-full transition-colors',
                    draftShowToolTrace ? 'bg-marca' : 'bg-[#d0d5cd]',
                  )}
                >
                  <span
                    className={cn(
                      'inline-block size-4 rounded-full bg-white shadow-xs transition-transform',
                      draftShowToolTrace ? 'translate-x-[20px]' : 'translate-x-[3px]',
                    )}
                  />
                </button>
              </div>
            </div>
          )}
          </div>

          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#e8eae5] px-5 py-3.5">
            {draftEnabled && (config.apiKeys[draftProvider] ?? '').trim() ? (
              <button
                type="button"
                onClick={handleRemoveKey}
                className="rounded-full px-3 py-1.5 text-[12px] font-medium text-[#9f2d2d] transition-colors hover:bg-[#fdf2f2]"
              >
                Remover chave
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="rounded-full border border-[#d7dbd3] px-3.5 py-1.5 text-[12.5px] font-medium text-[#3c413b] transition-colors hover:bg-[#f2f4f0]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-full bg-marca px-4 py-1.5 text-[12.5px] font-medium text-marca-contraste transition-colors hover:bg-marca-hover"
              >
                Salvar
              </button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
