'use client';

import { CheckIcon, ChevronRightIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { labOf } from '@/lib/ai-assistant/model-lab';
import { AI_PROVIDERS, type AgentAccountDto, type AiAgentId } from '@/lib/ai-assistant/types';
import styles from './assistant.module.css';
import { LabIcon } from './lab-icon';

export type AgentAction = 'connect' | 'code' | 'cancel' | 'disconnect';
export type OnAgentAction = (agent: AiAgentId, action: AgentAction, code?: string) => Promise<void>;

const HINTS: Record<AiAgentId, string> = {
  'codex-cli': 'Com a conta que você já usa no ChatGPT',
  'claude-cli': 'Com a conta que você já usa no Claude',
  'antigravity-cli': 'Com a sua conta do Google',
};

/** Área de transferência do navegador, com o jeito antigo de reserva: o novo só existe em HTTPS. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement('textarea');
    field.value = text;
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    return copied;
  }
}

export interface ConnectStartProps {
  accounts: AgentAccountDto[];
  onConnect: (agent: AiAgentId) => void;
  onUseKey: () => void;
  onDismiss: () => void;
}

/** Primeira vez: uma pergunta só, no lugar da tela inteira de configurações. */
export function ConnectStart({ accounts, onConnect, onUseKey, onDismiss }: ConnectStartProps) {
  return (
    <div className={styles.guide}>
      <h2>Que conta de IA você já tem?</h2>
      <p>O assistente responde perguntas sobre o orçamento usando a sua assinatura.</p>
      <div className={styles.accounts}>
        {accounts.map(({ agent, problem }) => (
          <button key={agent} type="button" disabled={problem !== null} onClick={() => onConnect(agent)}>
            <LabIcon lab={labOf(agent, '')!} />
            <span>
              <b>{AI_PROVIDERS[agent].shortLabel}</b>
              <small>{problem ?? HINTS[agent]}</small>
            </span>
            {!problem && <ChevronRightIcon aria-hidden />}
          </button>
        ))}
      </div>
      <p className={styles.guideLinks}>
        <button type="button" className={styles.link} onClick={onUseKey}>
          Tenho uma chave de API
        </button>
        <button type="button" className={styles.link} onClick={onDismiss}>
          Agora não
        </button>
      </p>
    </div>
  );
}

function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li>
      <h3>{title}</h3>
      {children}
    </li>
  );
}

export interface ConnectGuideProps {
  agent: AiAgentId;
  account: AgentAccountDto;
  onAction: OnAgentAction;
  /** Conta conectada: passa a responder com ela. */
  onUse: () => void;
  onBack: () => void;
}

/** Do zero à conta conectada, um passo depois do outro. O código já é pedido ao abrir. */
export function ConnectGuide({ agent, account, onAction, onUse, onBack }: ConnectGuideProps) {
  const name = AI_PROVIDERS[agent].shortLabel;
  const [error, setError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const codeRef = useRef<HTMLInputElement | null>(null);

  const login = account.login && account.login.state !== 'error' && account.login.url ? account.login : null;
  /** Código entregue: a caixa dá lugar ao andamento, no mesmo ponto da tela. */
  const checking = login?.wantsCode === true && (login.state === 'checking' || (busy && pasted.trim() !== ''));
  const problem = error ?? account.problem ?? (busy ? null : account.login?.message);

  async function act(action: AgentAction, code?: string) {
    setBusy(true);
    setError(null);
    setCodeError(null);
    setCopied(null);
    if (action === 'connect') setPasted('');
    try {
      await onAction(agent, action, code);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Não foi possível falar com o servidor.';
      // Código recusado não perde a conexão: é só colar de novo.
      if (action === 'code') setCodeError(message);
      else setError(message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
    if (started.current || account.connected || account.problem || login) return;
    started.current = true;
    void act('connect');
    // Só ao abrir: depois disso, quem pede outro código é a pessoa.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function sendCode(value: string) {
    setPasted(value);
    if (value.trim()) void act('code', value.trim());
  }

  async function pasteCode() {
    const text = await navigator.clipboard?.readText().catch(() => '');
    if (text?.trim()) return sendCode(text);
    codeRef.current?.focus();
    setCodeError('O navegador não deixou ler o código copiado. Clique na caixa e use Ctrl+V.');
  }

  if (account.connected) {
    return (
      <div className={styles.guide}>
        <i className={styles.done} aria-hidden>
          <CheckIcon />
        </i>
        <h2 ref={titleRef} tabIndex={-1}>
          {name} conectado
        </h2>
        <p role="status">
          {account.account ? `Conta: ${account.account}. ` : ''}Pronto, não precisa repetir isto. As perguntas gastam a cota do
          seu plano.
        </p>
        <button type="button" className={styles.connect} onClick={onUse}>
          Fazer uma pergunta
        </button>
      </div>
    );
  }

  return (
    <div className={styles.guide}>
      <h2 ref={titleRef} tabIndex={-1}>
        Conectar o {name}
      </h2>
      {problem ? (
        <>
          <p role="alert" className={styles.bad}>
            {problem}
          </p>
          {!account.problem && (
            <button type="button" className={styles.connect} disabled={busy} onClick={() => void act('connect')}>
              Começar de novo
            </button>
          )}
        </>
      ) : !login ? (
        <p role="status" className={styles.waiting}>
          <i className={styles.ring} aria-hidden /> Preparando a conexão com o {name}…
        </p>
      ) : (
        <>
          <ol>
            {login.wantsCode ? (
              <>
                <Step title="Entre na sua conta">
                  <a className={styles.connect} href={login.url!} target="_blank" rel="noopener noreferrer">
                    Abrir a página de entrada
                  </a>
                  <p>Depois de entrar e autorizar, a página mostra um código. Copie e volte aqui.</p>
                </Step>
                <Step title={checking ? 'Código recebido' : 'Traga o código para cá'}>
                  {checking ? (
                    <p role="status" className={styles.checking}>
                      <i className={styles.ring} aria-hidden /> Conferindo com o {name}. Leva alguns segundos.
                    </p>
                  ) : (
                    <form
                      className={styles.field}
                      onSubmit={(event) => {
                        event.preventDefault();
                        sendCode(pasted);
                      }}
                    >
                      <input
                        ref={codeRef}
                        aria-label="Código da página"
                        placeholder="Código da página"
                        autoComplete="off"
                        spellCheck={false}
                        disabled={busy}
                        value={pasted}
                        aria-invalid={codeError !== null}
                        onChange={(event) => {
                          setPasted(event.target.value);
                          setCodeError(null);
                        }}
                        onPaste={(event) => {
                          // Colar já basta: menos um botão para descobrir.
                          event.preventDefault();
                          sendCode(event.clipboardData.getData('text'));
                        }}
                      />
                      {/* Vazia, a caixa oferece colar; com texto digitado, confirmar. Nunca um botão sem função. */}
                      {pasted.trim() ? (
                        <button key="confirmar" className={styles.test} disabled={busy}>
                          Confirmar
                        </button>
                      ) : (
                        <button key="colar" type="button" className={styles.test} disabled={busy} onClick={() => void pasteCode()}>
                          Colar código
                        </button>
                      )}
                    </form>
                  )}
                  {codeError && (
                    <p role="alert" className={styles.bad}>
                      {codeError}
                    </p>
                  )}
                </Step>
              </>
            ) : (
              <>
                <Step title="Libere a entrada por código">
                  <p>
                    Só na primeira vez. No ChatGPT, em Configurações, Segurança, ative a entrada por código de dispositivo
                    (device code).{' '}
                    <a href="https://chatgpt.com/#settings/Security" target="_blank" rel="noopener noreferrer">
                      Abrir a Segurança
                    </a>
                  </p>
                </Step>
                <Step title="Cole este código no ChatGPT">
                  <code>{login.code}</code>
                  <a
                    className={styles.connect}
                    href={login.url!}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => void copyText(login.code!).then(setCopied)}
                  >
                    Copiar e abrir a página
                  </a>
                  {copied !== null && (
                    <p role="status">
                      {copied ? 'Código copiado. Cole na página que abriu e confirme.' : 'Digite o código na página que abriu e confirme.'}
                    </p>
                  )}
                </Step>
              </>
            )}
          </ol>
          {!login.wantsCode && (
            <p role="status" className={styles.waiting}>
              <i className={styles.ring} aria-hidden /> Esperando a sua confirmação. Esta tela avança sozinha.
            </p>
          )}
          <details>
            <summary>Não deu certo?</summary>
            <ul>
              {!login.wantsCode && (
                <>
                  <li>Se a página recusar o código, confira se a entrada por código foi ativada.</li>
                  <li>Em conta de empresa ou órgão, quem libera é o administrador do ChatGPT.</li>
                </>
              )}
              <li>
                O código vale por 15 minutos.{' '}
                <button type="button" className={styles.link} disabled={busy} onClick={() => void act('connect')}>
                  Pedir outro
                </button>
              </li>
            </ul>
          </details>
        </>
      )}
      <p className={styles.guideLinks}>
        <button type="button" className={styles.link} onClick={onBack}>
          Voltar
        </button>
      </p>
      <p className={styles.privacy}>Só você usa esta conta. O login fica guardado no servidor, separado por usuário.</p>
    </div>
  );
}
