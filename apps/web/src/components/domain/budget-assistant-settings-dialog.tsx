'use client';

import { EyeIcon, EyeOffIcon, Loader2Icon, XIcon } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AssistantEffortTrack } from '@/components/domain/assistant-effort-track';
import { AssistantModelPicker } from '@/components/domain/assistant-model-picker';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  CHAT_FONT_FAMILY_OPTIONS,
  CHAT_FONT_SIZE_OPTIONS,
  defaultAssistantConfig,
  loadAssistantConfig,
  saveAssistantConfig,
  subscribeOpenAssistantSettings,
  type AssistantClientConfig,
} from '@/lib/ai-assistant/client-config';
import {
  AI_PROVIDERS,
  AI_PROVIDER_LIST,
  type AiProviderId,
  type ModelCatalogDto,
} from '@/lib/ai-assistant/types';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

type TestState = { status: 'running' } | { status: 'ok'; latencyMs: number } | { status: 'error'; message: string };
type SettingsTab = 'provider' | 'chat';

/** O que mostrar até o provedor responder, ou quando ainda não há chave. */
const builtInCatalog = (provider: AiProviderId): ModelCatalogDto => ({
  models: AI_PROVIDERS[provider].models,
  ids: AI_PROVIDERS[provider].models.map((model) => model.id),
  live: false,
  checkedAt: null,
});

const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-(--as-acento) focus-visible:ring-offset-1';
const FIELD_LABEL = 'text-[12.5px] font-semibold text-(--as-texto)';
const TAB =
  'border-b-2 border-transparent px-1 pt-3 pb-2.5 text-[13px] font-medium text-(--as-suave) outline-none hover:text-(--as-texto) focus-visible:text-(--as-acento) data-[state=active]:border-(--as-tinta) data-[state=active]:text-(--as-texto)';

function Switch({
  checked,
  onChange,
  label,
  onDark = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  onDark?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors',
        FOCUS,
        onDark
          ? cn('focus-visible:ring-(--as-realce)', checked ? 'bg-(--as-realce)' : 'bg-white/30')
          : checked
            ? 'bg-(--as-tinta)'
            : 'bg-(--as-suave)/50',
      )}
    >
      <span
        className={cn(
          'size-4.5 rounded-full bg-white transition-transform motion-reduce:transition-none',
          checked ? 'translate-x-[22px]' : 'translate-x-[3px]',
        )}
      />
    </button>
  );
}

/** Escolha entre poucas opções: quadro único dividido por filetes. */
function OptionRow<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ id: T; label: string; css?: string }>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <fieldset>
      <legend className={FIELD_LABEL}>{label}</legend>
      <div className="mt-1.5 flex divide-x divide-(--as-linha) overflow-hidden rounded-lg border border-(--as-linha)">
        {options.map((option) => (
          <label
            key={option.id}
            style={option.css ? { fontFamily: option.css } : undefined}
            className="flex-1 cursor-pointer px-2 py-2 text-center text-[12.5px] text-(--as-texto) hover:bg-(--as-fundo) has-checked:bg-(--as-tinta) has-checked:text-white has-focus-visible:ring-2 has-focus-visible:ring-(--as-acento) has-focus-visible:ring-inset"
          >
            <input
              type="radio"
              name={label}
              checked={value === option.id}
              onChange={() => onChange(option.id)}
              className="sr-only"
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export interface BudgetAssistantSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function BudgetAssistantSettingsDialog({ open, onOpenChange }: BudgetAssistantSettingsDialogProps) {
  /** O que está gravado no navegador. */
  const [saved, setSaved] = useState<AssistantClientConfig>(defaultAssistantConfig);
  /** O que está na tela: guarda a chave e o modelo de cada provedor, mesmo ao trocar de um para outro. */
  const [draft, setDraft] = useState<AssistantClientConfig>(defaultAssistantConfig);
  const [tab, setTab] = useState<SettingsTab>('provider');
  const [showKey, setShowKey] = useState(false);
  const [keyMissing, setKeyMissing] = useState(false);
  const [tests, setTests] = useState<Partial<Record<AiProviderId, TestState>>>({});
  const [catalogs, setCatalogs] = useState<Partial<Record<AiProviderId, ModelCatalogDto>>>({});
  const [refreshing, setRefreshing] = useState<AiProviderId | null>(null);
  const keyInputRef = useRef<HTMLInputElement | null>(null);
  /** Muda a cada edição ou teste: resposta de um teste antigo não pode valer para a chave nova. */
  const testRun = useRef(0);

  const provider = draft.activeProvider;
  const meta = AI_PROVIDERS[provider];
  const apiKey = draft.apiKeys[provider];
  const model = draft.models[provider];
  const catalog = catalogs[provider] ?? builtInCatalog(provider);
  const modelMeta = catalog.models.find((option) => option.id === model);
  const test = tests[provider];
  const hasChanges = JSON.stringify(draft) !== JSON.stringify(saved);

  // Permite abrir este diálogo pelo ícone de configurações dentro do chat.
  useEffect(() => subscribeOpenAssistantSettings(() => onOpenChange(true)), [onOpenChange]);

  useEffect(() => {
    if (!open) return;
    const stored = loadAssistantConfig();
    setSaved(stored);
    setDraft(stored);
    setTab('provider');
    setShowKey(false);
    setKeyMissing(false);
    setTests({});
    testRun.current += 1;
  }, [open]);

  const loadCatalog = useCallback(async (id: AiProviderId, key: string, fresh = false) => {
    setRefreshing(id);
    try {
      const response = await api<ModelCatalogDto>(`/assistant/models?provider=${id}${fresh ? '&fresh=1' : ''}`, {
        headers: key ? { 'x-ai-api-key': key } : {},
      });
      setCatalogs((current) => ({ ...current, [id]: response }));
    } catch {
      /* mantém a lista que já está na tela */
    } finally {
      setRefreshing((current) => (current === id ? null : current));
    }
  }, []);

  // Busca a lista ao abrir e ao trocar de provedor, com a chave já salva. A chave que
  // está sendo digitada só é usada no teste, para não mandar um pedaço dela a cada tecla.
  const savedKey = saved.apiKeys[provider].trim();
  useEffect(() => {
    if (open && (provider === 'openrouter' || savedKey)) void loadCatalog(provider, savedKey);
  }, [open, provider, savedKey, loadCatalog]);

  function update(patch: Partial<AssistantClientConfig>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  /** Altera a chave ou o modelo do provedor aberto; o teste anterior deixa de valer. */
  function updateConnection(field: 'apiKeys' | 'models', value: string) {
    setDraft((current) => ({ ...current, [field]: { ...current[field], [provider]: value } }));
    setTests((current) => ({ ...current, [provider]: undefined }));
    setKeyMissing(false);
    testRun.current += 1;
  }

  function selectProvider(next: AiProviderId) {
    update({ activeProvider: next });
    setShowKey(false);
    setKeyMissing(false);
  }

  async function handleTest() {
    const run = ++testRun.current;
    const finish = (result: TestState) => {
      if (run === testRun.current) setTests((current) => ({ ...current, [provider]: result }));
    };
    setTests((current) => ({ ...current, [provider]: { status: 'running' } }));
    try {
      const response = await api<{ latencyMs: number }>('/assistant/test', {
        method: 'POST',
        headers: { 'x-ai-api-key': apiKey.trim() },
        body: JSON.stringify({ provider, model: model.trim() || meta.defaultModel }),
      });
      finish({ status: 'ok', latencyMs: response.latencyMs });
      void loadCatalog(provider, apiKey.trim());
    } catch (error) {
      finish({ status: 'error', message: error instanceof Error ? error.message : 'Não foi possível testar.' });
      // A falha pode ser do modelo: com a lista nova, a tela mostra se ele saiu e o que usar.
      void loadCatalog(provider, apiKey.trim(), true);
    }
  }

  function handleSave(event: React.FormEvent) {
    event.preventDefault();
    if (draft.enabled && !apiKey.trim()) {
      setTab('provider');
      setKeyMissing(true);
      // Espera a aba montar o campo antes de levar o foco até ele.
      requestAnimationFrame(() => keyInputRef.current?.focus());
      return;
    }
    const clean = (values: Record<AiProviderId, string>, fallback: (id: AiProviderId) => string) =>
      Object.fromEntries(
        AI_PROVIDER_LIST.map(({ id }) => [id, values[id].trim() || fallback(id)]),
      ) as Record<AiProviderId, string>;
    saveAssistantConfig({
      ...draft,
      apiKeys: clean(draft.apiKeys, () => ''),
      models: clean(draft.models, (id) => AI_PROVIDERS[id].defaultModel),
      customInstructions: draft.customInstructions.trim(),
    });
    onOpenChange(false);
    toast.success(draft.enabled ? 'Configurações salvas.' : 'Configurações salvas. O chat está desligado.');
  }

  /** Vale na hora, sem esperar o Salvar: quem remove uma chave quer que ela suma. */
  function handleRemoveKey() {
    const without = (config: AssistantClientConfig): AssistantClientConfig => ({
      ...config,
      enabled: config.activeProvider === provider ? false : config.enabled,
      apiKeys: { ...config.apiKeys, [provider]: '' },
    });
    const next = without(saved);
    saveAssistantConfig(next);
    setSaved(next);
    setDraft(without);
    setTests((current) => ({ ...current, [provider]: undefined }));
    testRun.current += 1;
    toast.success(`Chave ${meta.shortLabel} removida deste navegador.`);
  }

  function providerStatus(id: AiProviderId): string {
    const typed = draft.apiKeys[id].trim();
    if (!typed) return 'Sem chave';
    if (typed !== saved.apiKeys[id].trim()) return 'Chave não salva';
    return saved.enabled && saved.activeProvider === id ? 'Em uso' : 'Chave salva';
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        data-assistant-settings
        className="assistente flex h-[min(90svh,700px)] flex-col gap-0 overflow-hidden rounded-xl border-(--as-tinta) bg-white p-0 text-(--as-texto) sm:max-w-[760px]"
      >
        <header className="flex shrink-0 items-center gap-4 bg-(--as-tinta) py-3.5 pr-3 pl-5 text-white">
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-[15px] font-semibold text-white">Configurações do assistente</DialogTitle>
            <DialogDescription className="text-[12px] text-white/75">
              Ficam só neste navegador.
            </DialogDescription>
          </div>
          <div className="flex items-center gap-2.5 text-[12.5px]">
            <span aria-hidden>{draft.enabled ? 'Chat ligado' : 'Chat desligado'}</span>
            <Switch
              onDark
              checked={draft.enabled}
              onChange={(enabled) => update({ enabled })}
              label="Mostrar o chat de consulta ao orçamento"
            />
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Fechar"
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-white/80 outline-none hover:bg-(--as-tinta-hover) hover:text-white focus-visible:ring-2 focus-visible:ring-(--as-realce)"
          >
            <XIcon className="size-4" />
          </button>
        </header>

        <form onSubmit={handleSave} className="flex min-h-0 flex-1 flex-col">
          <Tabs.Root
            value={tab}
            onValueChange={(next) => setTab(next as SettingsTab)}
            className="flex min-h-0 flex-1 flex-col"
          >
            <Tabs.List className="flex shrink-0 gap-5 border-b border-(--as-linha) px-5">
              <Tabs.Trigger value="provider" className={TAB}>
                Provedor e modelo
              </Tabs.Trigger>
              <Tabs.Trigger value="chat" className={TAB}>
                Respostas e texto
              </Tabs.Trigger>
            </Tabs.List>

            <Tabs.Content value="provider" className="min-h-0 flex-1 overflow-y-auto outline-none">
              <div className="grid min-h-full sm:grid-cols-[180px_minmax(0,1fr)]">
                <fieldset className="border-(--as-linha) bg-(--as-fundo) p-2.5 max-sm:border-b sm:border-r">
                  <legend className="sr-only">Provedor que responde no chat</legend>
                  <div className="grid gap-1 max-sm:grid-cols-2">
                    {AI_PROVIDER_LIST.map((item) => (
                      <label
                        key={item.id}
                        className="group cursor-pointer rounded-md px-3 py-2 hover:bg-(--as-selecao) has-checked:bg-(--as-tinta) has-checked:text-white has-focus-visible:ring-2 has-focus-visible:ring-(--as-acento)"
                      >
                        <input
                          type="radio"
                          name="assistant-provider"
                          checked={provider === item.id}
                          onChange={() => selectProvider(item.id)}
                          className="sr-only"
                        />
                        <span className="block text-[13px] font-medium">{item.shortLabel}</span>
                        <span className="block text-[11.5px] text-(--as-suave) group-has-checked:text-white/75">
                          {providerStatus(item.id)}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div className="min-w-0 space-y-5 px-5 py-4">
                  <div>
                    <div className="flex items-baseline justify-between gap-3">
                      <label htmlFor="assistant-api-key" className={FIELD_LABEL}>
                        Chave de API do {meta.shortLabel}
                      </label>
                      <a
                        href={meta.keyDocsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={cn('shrink-0 rounded-sm text-[12px] text-(--as-acento) hover:underline', FOCUS)}
                      >
                        Criar uma chave
                      </a>
                    </div>
                    <div className="mt-1.5 flex gap-2">
                      <div className="relative min-w-0 flex-1">
                        <input
                          ref={keyInputRef}
                          id="assistant-api-key"
                          type={showKey ? 'text' : 'password'}
                          autoComplete="off"
                          spellCheck={false}
                          value={apiKey}
                          onChange={(event) => updateConnection('apiKeys', event.target.value)}
                          placeholder={meta.keyPlaceholder}
                          aria-invalid={keyMissing || undefined}
                          aria-describedby="assistant-key-status"
                          className={cn(
                            'h-9 w-full rounded-lg border bg-white pr-10 pl-3 font-mono text-[12.5px] text-(--as-texto) outline-none placeholder:text-(--as-suave) focus:border-(--as-acento)',
                            keyMissing ? 'border-(--as-erro)' : 'border-(--as-linha)',
                          )}
                        />
                        <button
                          type="button"
                          onClick={() => setShowKey((shown) => !shown)}
                          aria-label={showKey ? 'Ocultar chave' : 'Mostrar chave'}
                          className={cn(
                            'absolute top-1/2 right-1.5 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-(--as-suave) hover:text-(--as-texto)',
                            FOCUS,
                          )}
                        >
                          {showKey ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleTest()}
                        disabled={!apiKey.trim() || test?.status === 'running'}
                        className={cn(
                          'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-(--as-tinta) px-3 text-[12.5px] font-medium text-(--as-tinta) hover:bg-(--as-selecao) disabled:border-(--as-linha) disabled:text-(--as-suave) disabled:hover:bg-transparent',
                          FOCUS,
                        )}
                      >
                        {test?.status === 'running' && <Loader2Icon className="size-3.5 animate-spin" />}
                        Testar
                      </button>
                    </div>
                    <div
                      id="assistant-key-status"
                      role="status"
                      className="mt-1.5 flex items-start justify-between gap-3 text-[12px] leading-snug"
                    >
                      {keyMissing ? (
                        <p className="text-(--as-erro)">Informe a chave para usar o chat, ou desligue-o acima.</p>
                      ) : test?.status === 'running' ? (
                        <p className="text-(--as-suave)">Testando a chave com o modelo escolhido…</p>
                      ) : test?.status === 'ok' ? (
                        <p className="font-medium text-(--as-acento)">
                          Chave e modelo funcionando. Resposta em{' '}
                          {(test.latencyMs / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s.
                        </p>
                      ) : test?.status === 'error' ? (
                        <p className="min-w-0 break-words text-(--as-erro)">{test.message}</p>
                      ) : (
                        <p className="text-(--as-suave)">
                          Fica neste navegador. O servidor só a repassa ao provedor a cada pergunta, sem gravar.
                        </p>
                      )}
                      {saved.apiKeys[provider].trim() && (
                        <button
                          type="button"
                          onClick={handleRemoveKey}
                          className={cn('shrink-0 rounded-sm text-(--as-erro) hover:underline', FOCUS)}
                        >
                          Remover chave
                        </button>
                      )}
                    </div>
                  </div>

                  <AssistantModelPicker
                    key={provider}
                    catalog={catalog}
                    providerName={meta.shortLabel}
                    value={model}
                    onChange={(next) => updateConnection('models', next)}
                    onRefresh={() => void loadCatalog(provider, apiKey.trim(), true)}
                    refreshing={refreshing === provider}
                  />

                  <div>
                    <p className={FIELD_LABEL}>Esforço de raciocínio</p>
                    <AssistantEffortTrack
                      variant="full"
                      value={draft.effort}
                      onChange={(effort) => update({ effort })}
                    />
                    {modelMeta?.supportsReasoning === false && draft.effort !== 'auto' && (
                      <p className="mt-1 text-[12px] text-(--as-erro)">
                        Este modelo não informa suporte a raciocínio: o provedor pode ignorar ou recusar o ajuste.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </Tabs.Content>

            <Tabs.Content value="chat" className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 outline-none">
              <div>
                <div className="flex items-baseline justify-between gap-3">
                  <label htmlFor="assistant-instructions" className={FIELD_LABEL}>
                    Instruções para as respostas
                  </label>
                  <span className="text-[12px] text-(--as-suave) tabular-nums">
                    {draft.customInstructions.length}/600
                  </span>
                </div>
                <textarea
                  id="assistant-instructions"
                  rows={3}
                  maxLength={600}
                  value={draft.customInstructions}
                  onChange={(event) => update({ customInstructions: event.target.value })}
                  placeholder="Ex.: responda em tópicos curtos e sempre inclua o percentual liquidado."
                  className="mt-1.5 w-full resize-none rounded-lg border border-(--as-linha) bg-white px-3 py-2 text-[13px] leading-snug outline-none placeholder:text-(--as-suave) focus:border-(--as-acento)"
                />
              </div>

              <div className="flex items-center justify-between gap-4 border-y border-(--as-linha) py-3">
                <div className="min-w-0">
                  <p className={FIELD_LABEL}>Mostrar as consultas feitas</p>
                  <p className="text-[12px] text-(--as-suave)">
                    Lista, abaixo de cada resposta, de onde vieram os números.
                  </p>
                </div>
                <Switch
                  checked={draft.showToolTrace}
                  onChange={(showToolTrace) => update({ showToolTrace })}
                  label="Mostrar as consultas feitas"
                />
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <OptionRow
                  label="Tamanho do texto"
                  options={CHAT_FONT_SIZE_OPTIONS}
                  value={draft.fontSize}
                  onChange={(fontSize) => update({ fontSize })}
                />
                <OptionRow
                  label="Fonte"
                  options={CHAT_FONT_FAMILY_OPTIONS}
                  value={draft.fontFamily}
                  onChange={(fontFamily) => update({ fontFamily })}
                />
              </div>
              <p
                aria-label="Amostra do texto"
                style={{ fontFamily: CHAT_FONT_FAMILY_OPTIONS.find((option) => option.id === draft.fontFamily)?.css }}
                className={CHAT_FONT_SIZE_OPTIONS.find((option) => option.id === draft.fontSize)?.textClass}
              >
                Assim o texto das respostas vai aparecer no chat, com valores como R$ 12.345.678,90 e percentuais
                como 82,17%.
              </p>
            </Tabs.Content>
          </Tabs.Root>

          <footer className="flex shrink-0 items-center gap-2 border-t border-(--as-linha) px-5 py-3">
            <p role="status" className="min-w-0 flex-1 truncate text-[12px] text-(--as-suave)">
              {hasChanges ? 'Há alterações não salvas.' : ''}
            </p>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className={cn(
                'h-9 rounded-lg px-3.5 text-[13px] font-medium text-(--as-texto) hover:bg-(--as-fundo)',
                FOCUS,
              )}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className={cn(
                'h-9 rounded-lg bg-(--as-tinta) px-4 text-[13px] font-medium text-white hover:bg-(--as-tinta-hover)',
                FOCUS,
              )}
            >
              Salvar
            </button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
