# Assistente com a assinatura de cada pessoa

O assistente pode responder pelo programa oficial de um laboratório, rodando no servidor com a
assinatura de quem pergunta: **Codex** (ChatGPT), **Claude Code** (Claude) e **Antigravity**
(Google). As chaves de API continuam funcionando ao lado.

**Nada fica ligado até existir `ASSISTANT_AGENTS` no servidor.**

## Regras que o código garante

- Cada login do Orçamentos usa só a própria conta. A pasta sai do usuário da sessão; nenhuma rota
  aceita dizer de quem é a conta.
- Antes de usar um agente, o sistema testa uma conta vazia. Se ela aparecer conectada, o programa
  guarda o login fora da pasta (no cofre do sistema, por exemplo) e o agente fica bloqueado para todos.
- O agente não recebe `DATABASE_URL` nem outra variável do servidor, e só enxerga as consultas do
  orçamento, por um endereço local que dura uma pergunta.
- Excluir ou desativar um usuário, ou trocar a senha dele, apaga as contas conectadas.

As contas ficam em arquivos do usuário Linux que roda o Orçamentos: **quem administra a VPS tem como
lê-las**. Avise as equipes.

## Termos de uso: leia antes de ligar

- **Claude:** os termos da Anthropic dizem que um sistema de terceiros não pode oferecer o login do
  claude.ai nem encaminhar pedidos com contas Pro ou Max. Há uma ressalva para quem entra com a própria
  conta no programa original, mas não está claro que ela cubra este caso. O Claude só
  aparece para os e-mails de `ASSISTANT_CLAUDE_USERS` (separados por vírgula); sem ela, para ninguém. Não
  inclua as equipes até a Anthropic confirmar por escrito. Para elas, o Claude funciona por chave de API.
- **ChatGPT:** não encontramos proibição para este formato, mas a OpenAI recomenda chave de API para
  automação. O login é feito na página da OpenAI; o Orçamentos mostra um código, mas nunca recebe a senha.
- **Antigravity:** o uso do programa oficial é permitido; juntar ou dividir cotas, não.

## Preparar a VPS

Tudo com o **mesmo usuário Linux que roda o Orçamentos** (veja com `ps aux | grep -i next`).

1. Instale os programas que for usar:

   ```bash
   curl -fsSL https://chatgpt.com/codex/install.sh | sh          # Codex
   curl -fsSL https://antigravity.google/cli/install.sh | bash   # Antigravity
   curl -fsSL https://claude.ai/install.sh | bash                # Claude, só com autorização
   ```

   Antigravity e Claude também precisam do comando `script` (pacote `util-linux`; em distribuições
   Debian recentes, `bsdutils`).

2. Crie a pasta das contas, **fora da pasta do projeto**, para a publicação não apagá-la:

   ```bash
   sudo install -d -m 700 -o USUARIO -g USUARIO /var/lib/orcamento-agentes
   ```

3. Acrescente ao ambiente do serviço e reinicie:

   ```bash
   ASSISTANT_AGENTS=codex-cli
   ASSISTANT_AGENTS_DIR=/var/lib/orcamento-agentes
   ```

   Comece só com o Codex; os outros dependem do que está abaixo. Opcionais: `ASSISTANT_AGENTS_MAX` (perguntas ao mesmo
   tempo, padrão 4) e `ASSISTANT_CODEX_PATH`, `ASSISTANT_AGY_PATH`, `ASSISTANT_CLAUDE_PATH`, quando o
   programa não estiver no `PATH` nem em `~/.local/bin`.

4. Mantenha **um único processo** do Next. Os logins em andamento e a trava de uma pergunta por pessoa
   ficam na memória; com PM2 em modo cluster, um processo não veria o login começado no outro.

## O que cada técnico faz

1. Clica em **Ativar o assistente** e escolhe a conta que já tem.
2. No ChatGPT, só na primeira vez, ativa a entrada por código de dispositivo em Configurações,
   Segurança. A OpenAI exige isso; em conta de empresa ou órgão, quem libera é o administrador dela.
3. Clica em **Copiar e abrir a página**, cola o código e confirma. A tela do assistente avança sozinha.

## Conferir antes de liberar às equipes

1. Com o usuário A, clique em **Ativar o assistente**, no canto da tela, e siga os passos.
2. Com o usuário B, em outro navegador, a mesma assinatura precisa aparecer como **Não conectada**.
3. Faça uma pergunta com A e veja as consultas aparecerem nas etapas.
4. Se aparecer "este agente não separa uma conta da outra", não contorne: tire o agente da lista.

5. Cada pessoa precisa do próprio login no Orçamentos. Quem divide um login divide também a assinatura.

## Antes de abrir o Antigravity a todos

Com `ASSISTANT_ANTIGRAVITY_USERS` (e-mails separados por vírgula), ele só aparece para essas pessoas. Sem
a variável, aparece para todos os administradores da SEPLAN. Comece com um e-mail só e confira:

- **Separação das contas.** Conferida na VPS em 22/12/2026, na 1.6.2: no Linux o login fica em arquivo, na
  pasta de cada um. No Windows ele usa o cofre do sistema e ignora a pasta.
- **Restrição.** `agy --agent nao-existe -p oi`, numa pasta vazia, precisa dar erro. Depois, pelo
  assistente, peça o conteúdo de `/etc/hostname`: ele não pode conseguir. Se conseguir, tire o agente
  da lista na hora, porque ele também leria os arquivos do sistema e as contas dos outros.
  Conferida na VPS em 22/12/2026, na 1.6.2: sem as travas ele lê o arquivo; com elas, nenhum dos cinco
  modelos testados conseguiu.

## Quando algo falha

- O motivo técnico sai no registro do servidor, com `[agentes]` no começo.
- "O programa deste agente ainda não foi instalado": o usuário do serviço não encontra o executável.
- Ao instalar ou atualizar o Codex, rode `node scripts/prova-codex.mjs` em `apps/web`, sem precisar de conta. Só libere se
  o fim disser "só as consultas".
- Ao atualizar um programa, repita a conferência acima. As restrições dependem das opções dele; as do
  Codex e do Claude foram conferidas em 21/12/2026 (0.171.0 e 2.1.354).

Código: `apps/web/src/lib/ai-agents/`.
