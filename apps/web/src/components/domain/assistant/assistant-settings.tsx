'use client';

import { EyeIcon, EyeOffIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  CHAT_FONT_FAMILY_OPTIONS,
  CHAT_FONT_SIZE_OPTIONS,
  isProviderReady,
  withApiKey,
  type AssistantClientConfig,
} from '@/lib/ai-assistant/client-config';
import { labOf } from '@/lib/ai-assistant/model-lab';
import {
  AI_PROVIDERS,
  AI_PROVIDER_LIST,
  isAgent,
  type AgentAccountDto,
  type AiAgentId,
  type AiKeyProviderId,
  type AiProviderId,
} from '@/lib/ai-assistant/types';
import styles from './assistant.module.css';
import type { OnAgentAction } from './connect-guide';
import { LabIcon } from './lab-icon';

type TestState = { status: 'running' } | { status: 'ok'; seconds: number } | { status: 'error'; message: string };

export interface AssistantSettingsProps {
  config: AssistantClientConfig;
  /** Vale e grava na hora. */
  onChange: (update: (config: AssistantClientConfig) => AssistantClientConfig) => void;
  provider: AiProviderId;
  onProvider: (provider: AiProviderId) => void;
  /** Testa a chave com o modelo escolhido; devolve quanto demorou, em segundos. */
  onTest: (provider: AiKeyProviderId, key: string) => Promise<number>;
  /** Assinaturas que este servidor aceita; vazio quando nenhuma foi liberada. */
  accounts: AgentAccountDto[];
  onAccountAction: OnAgentAction;
  onConnect: (agent: AiAgentId) => void;
  /** Passa a responder com uma assinatura já conectada. */
  onUse: (agent: AiAgentId) => void;
}

function Switch({ checked, onChange, labelledBy }: { checked: boolean; onChange: (next: boolean) => void; labelledBy: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      className={styles.switch}
      onClick={() => onChange(!checked)}
    />
  );
}

function Choices<T extends string>({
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
    <div className={styles.option2} role="group" aria-label={label}>
      {label}
      <span className={styles.choices}>
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={option.id === value}
            style={option.css ? { fontFamily: option.css } : undefined}
            onClick={() => onChange(option.id)}
          >
            {option.label}
          </button>
        ))}
      </span>
    </div>
  );
}

/** Campo da chave. Montado de novo a cada provedor (`key`), então o rascunho não vaza de um para outro. */
function KeyField({
  config,
  onChange,
  provider,
  onTest,
}: Pick<AssistantSettingsProps, 'config' | 'onChange' | 'onTest'> & { provider: AiKeyProviderId }) {
  const meta = AI_PROVIDERS[provider];
  const saved = config.apiKeys[provider];
  const [draft, setDraft] = useState(saved);
  const [visible, setVisible] = useState(false);
  const [test, setTest] = useState<TestState | null>(null);
  /** Resposta de um teste antigo não pode valer para uma chave já alterada. */
  const run = useRef(0);

  /** Grava ao sair do campo ou testar: a cada tecla, meia chave já contaria como pronta. */
  function commit(value: string) {
    if (value.trim() !== saved) onChange((current) => withApiKey(current, provider, value));
  }

  function edit(value: string) {
    run.current += 1;
    setDraft(value);
    setTest(null);
  }

  async function runTest() {
    const key = draft.trim();
    if (!key) return;
    commit(key);
    const id = ++run.current;
    setTest({ status: 'running' });
    let result: TestState;
    try {
      result = { status: 'ok', seconds: await onTest(provider, key) };
    } catch (error) {
      result = { status: 'error', message: error instanceof Error ? error.message : 'Não foi possível testar.' };
    }
    if (id === run.current) setTest(result);
  }

  return (
    <section>
      <div className={styles.heading}>
        <label htmlFor="assistant-key">Chave do {meta.shortLabel}</label>
        <a href={meta.keyDocsUrl} target="_blank" rel="noopener noreferrer">
          Criar uma chave
        </a>
      </div>
      <div className={styles.field}>
        <input
          id="assistant-key"
          type={visible ? 'text' : 'password'}
          autoComplete="off"
          spellCheck={false}
          value={draft}
          placeholder={meta.keyPlaceholder}
          aria-describedby="assistant-key-status"
          onChange={(event) => edit(event.target.value)}
          onBlur={() => commit(draft)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void runTest();
          }}
        />
        <button
          type="button"
          className={styles.eye}
          onClick={() => setVisible((shown) => !shown)}
          aria-label={visible ? 'Ocultar chave' : 'Mostrar chave'}
        >
          {visible ? <EyeOffIcon /> : <EyeIcon />}
        </button>
        <button
          type="button"
          className={styles.test}
          onClick={() => void runTest()}
          disabled={!draft.trim() || test?.status === 'running'}
        >
          Testar
        </button>
      </div>
      <p id="assistant-key-status" role="status" className={styles.hint}>
        {test?.status === 'running' ? (
          'Testando a chave com o modelo escolhido…'
        ) : test?.status === 'ok' ? (
          <span className={styles.good}>
            Funcionando. Respondeu em {test.seconds.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s.
          </span>
        ) : test?.status === 'error' ? (
          <span className={styles.bad}>{test.message}</span>
        ) : (
          'Fica neste navegador. O servidor só a repassa ao provedor a cada pergunta, sem gravar.'
        )}
      </p>
      {saved && (
        <button
          type="button"
          className={styles.remove}
          onClick={() => {
            edit('');
            commit('');
          }}
        >
          Remover a chave deste navegador
        </button>
      )}
    </section>
  );
}

function AccountRow({
  account,
  inUse,
  onAction,
  onConnect,
  onUse,
}: { account: AgentAccountDto; inUse: boolean; onAction: OnAgentAction } & Pick<AssistantSettingsProps, 'onConnect' | 'onUse'>) {
  const { agent, connected, problem } = account;
  const { shortLabel } = AI_PROVIDERS[agent];
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function disconnect() {
    setLeaving(true);
    setError(null);
    await onAction(agent, 'disconnect').catch(() => setError('Não foi possível desconectar. Tente de novo.'));
    setLeaving(false);
  }

  return (
    <div>
      <LabIcon lab={labOf(agent, '')!} />
      <span>
        <b>{shortLabel}</b>
        <small className={error ? styles.bad : undefined}>
          {error ?? problem ?? (connected ? [inUse ? 'Em uso' : 'Conectada', account.account].filter(Boolean).join(', ') : 'Não conectada')}
        </small>
      </span>
      {connected ? (
        <span className={styles.accountActions}>
          {!inUse && (
            <button type="button" className={styles.link} onClick={() => onUse(agent)}>
              Usar
            </button>
          )}
          <button
            type="button"
            className={styles.remove}
            disabled={leaving}
            aria-label={`Desconectar o ${shortLabel}`}
            onClick={() => void disconnect()}
          >
            {leaving ? 'Saindo…' : 'Desconectar'}
          </button>
        </span>
      ) : (
        !problem && (
          <button type="button" className={styles.connect} aria-label={`Conectar o ${shortLabel}`} onClick={() => onConnect(agent)}>
            Conectar
          </button>
        )
      )}
    </div>
  );
}

export function AssistantSettings({
  config,
  onChange,
  provider: chosen,
  onProvider,
  onTest,
  accounts,
  onAccountAction,
  onConnect,
  onUse,
}: AssistantSettingsProps) {
  const provider = isAgent(chosen) ? 'openrouter' : chosen;
  const statusOf = (id: AiKeyProviderId) =>
    !isProviderReady(config, id) ? 'Sem chave' : id === config.activeProvider ? 'Em uso' : 'Chave salva';
  const set = (patch: Partial<AssistantClientConfig>) => onChange((current) => ({ ...current, ...patch }));

  return (
    <div className={styles.settings}>
      <h2>Configurações</h2>
      <div>
        {accounts.length > 0 && (
          <section>
            <h3 className={styles.heading}>Suas assinaturas</h3>
            <div className={styles.accounts}>
              {accounts.map((item) => (
                <AccountRow
                  key={item.agent}
                  account={item}
                  inUse={item.connected && item.agent === config.activeProvider}
                  onAction={onAccountAction}
                  onConnect={onConnect}
                  onUse={onUse}
                />
              ))}
            </div>
          </section>
        )}
        <details className={styles.advanced} open={accounts.length === 0 || !isAgent(chosen)}>
          <summary>Chaves de API</summary>
          <div className={styles.keys}>
            {AI_PROVIDER_LIST.map((item) => (
              <button key={item.id} type="button" aria-pressed={item.id === provider} onClick={() => onProvider(item.id)}>
                {item.shortLabel}
                <i>{statusOf(item.id)}</i>
              </button>
            ))}
          </div>
          <KeyField key={provider} config={config} onChange={onChange} provider={provider} onTest={onTest} />
        </details>
      </div>
      <div>
        <section>
          <div className={styles.option2}>
            <span id="assistant-enabled">
              Assistente ligado
              <small>
                {!config.enabled
                  ? 'O botão não aparece nas telas.'
                  : isProviderReady(config)
                    ? 'O botão aparece no canto da tela.'
                    : accounts.length > 0
                      ? 'Conecte uma assinatura para começar a usar.'
                      : 'Falta uma chave para começar a usar.'}
              </small>
            </span>
            <Switch checked={config.enabled} onChange={(enabled) => set({ enabled })} labelledBy="assistant-enabled" />
          </div>
        </section>
        <section>
          <div className={styles.heading}>
            <label htmlFor="assistant-instructions">Como você quer as respostas</label>
            <span>{config.customInstructions.length}/600</span>
          </div>
          <textarea
            id="assistant-instructions"
            rows={3}
            maxLength={600}
            value={config.customInstructions}
            onChange={(event) => set({ customInstructions: event.target.value })}
            placeholder="Ex.: tópicos curtos, sempre com o percentual liquidado"
          />
        </section>
        <section>
          <div className={styles.option2}>
            <span id="assistant-trace">Mostrar a fonte dos números</span>
            <Switch
              checked={config.showToolTrace}
              onChange={(showToolTrace) => set({ showToolTrace })}
              labelledBy="assistant-trace"
            />
          </div>
          <Choices
            label="Tamanho"
            options={CHAT_FONT_SIZE_OPTIONS}
            value={config.fontSize}
            onChange={(fontSize) => set({ fontSize })}
          />
          <Choices
            label="Letra"
            options={CHAT_FONT_FAMILY_OPTIONS}
            value={config.fontFamily}
            onChange={(fontFamily) => set({ fontFamily })}
          />
        </section>
      </div>
    </div>
  );
}
