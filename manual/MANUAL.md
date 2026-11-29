# Manual do JMB Tecnologia Mail

**E-mail, agenda e arquivos com domínio próprio, de graça, na sua conta Cloudflare.**

Versão do manual: novembro de 2026 · Código-fonte: <https://github.com/lucasbecker1983/jmb-tecnologia-mail>

---

## 1. O que é

O **JMB Tecnologia Mail** é o sistema de e-mail da JMB Tecnologia, baseado no [Mailflare](https://github.com/hieunc229/mailflare), um projeto de código aberto de e-mail com domínio próprio (tipo um Google Workspace caseiro), com caixas de e-mail, agenda, agendamentos e arquivos.

A JMB Tecnologia mantém esta versão com **todas as funções liberadas**, sem licença paga:

- contas ilimitadas, cada pessoa com seu próprio login;
- caixas de e-mail pessoais e compartilhadas;
- encaminhamento de e-mail;
- personalização da marca (logo e cores);
- vários domínios na mesma instalação;
- interface em **português do Brasil** por padrão (outros idiomas no seletor de idioma);
- aplicativo para **celular** (PWA), com ícone próprio e notificações de e-mail novo.

> **Nomes técnicos:** por dentro, o Worker, o banco, o bucket e as filas continuam se chamando `mailflare`. Esses nomes aparecem nos comandos deste manual e **não devem ser trocados**, porque o recebimento de e-mail depende deles. Quem usa o sistema só vê "JMB Tecnologia Mail".

O projeto é **distribuído de graça para amigos e parceiros. Ele não é vendido.** O código é aberto, sob a licença AGPLv3 (veja a seção 11).

### Como funciona por dentro

O sistema não roda num servidor seu. Ele roda na **sua conta da Cloudflare**, como um *Worker*:

| Peça | Para que serve | Serviço |
|---|---|---|
| Aplicativo | As telas e a lógica | Cloudflare Workers |
| Banco de dados | Usuários, caixas, mensagens | Cloudflare D1 |
| Arquivos | Corpo dos e-mails, anexos, Drive, backups | Cloudflare R2 |
| Filas | Processar e-mails que chegam e que saem | Cloudflare Queues |
| Receber e-mail | Domínios com DNS na Cloudflare | Cloudflare Email Routing |
| Enviar e-mail (e receber dos outros domínios) | Entrega dos e-mails | Resend |

Você só precisa de um computador para **instalar e atualizar**. Depois disso, tudo fica no ar na Cloudflare.

---

## 2. Quanto custa

Nada, dentro dos limites gratuitos:

| Serviço | Plano gratuito |
|---|---|
| Cloudflare Workers, D1, Queues, Email Routing | Grátis para uso pequeno e médio |
| Cloudflare R2 | 10 GB grátis (a Cloudflare pode pedir um cartão para ativar) |
| Resend | 3 domínios, 100 e-mails por dia e 3.000 por mês, **somando enviados e recebidos** |

O envio de e-mail **pela própria Cloudflare** exige o plano pago de Workers (US$ 5/mês). Este manual usa o **Resend** para enviar, então esse plano **não é necessário**.

---

## 3. O que você precisa

1. **Uma conta na Cloudflare** (gratuita): <https://dash.cloudflare.com>
2. **Um domínio** (ex.: `suaempresa.com.br`). O DNS dele pode estar na Cloudflare ou em outro provedor (Registro.br, Umbler, HostGator etc.), e a seção 7 explica os dois casos.
3. **Uma conta no Resend** (gratuita): <https://resend.com>
4. **Um computador com Linux, macOS ou Windows (WSL)** com:
   - **Node.js 22 ou mais novo** (o Wrangler, ferramenta da Cloudflare, não funciona no Node 20);
   - **git**.

Para conferir:

```bash
node --version   # precisa ser v22 ou maior
git --version
```

---

## 4. Preparar a conta Cloudflare

Faça estes passos uma única vez, no painel da Cloudflare.

### 4.1 Ativar o Workers e escolher o subdomínio

1. Abra **Workers & Pages** no menu lateral.
2. Na primeira vez, a Cloudflare pede um **subdomínio `workers.dev`** para a conta. Escolha um nome seu, como `suaempresa`.
3. O aplicativo vai ficar em `https://mailflare.suaempresa.workers.dev`.

> O nome `mailflare` como subdomínio já pertence a outra conta. Use o nome da sua empresa.

### 4.2 Ativar o R2

1. Abra **R2 Object Storage** no menu lateral.
2. Clique para ativar o serviço e aceite os termos.

### 4.3 Anotar o Account ID

Ele aparece no painel, na lateral direita da página de qualquer domínio, ou na URL (`dash.cloudflare.com/<ACCOUNT_ID>/...`).

### 4.4 Criar os dois tokens

Crie em **Manage Account → Account API Tokens → Create Token**. São **dois tokens diferentes**:

**Token de deploy** (usado só no seu computador, para publicar), com estas permissões na sua conta:

- Workers Scripts: **Edit**
- D1: **Edit**
- Workers R2 Storage: **Edit**
- Queues: **Edit**
- Account Settings: **Read**

**Token de runtime** (o `CF_TOKEN`, que fica guardado dentro do aplicativo). Na política, escolha **Specified Domains** com os domínios que você vai usar e dê:

- DNS: **Edit**
- Zone: **Read**
- Zone Settings: **Edit**
- Email Routing Rules: **Edit**

> Só os domínios com DNS na Cloudflare entram nesse token. Domínios de outros provedores não precisam dele.

> **Segurança:** trate os tokens como senhas. Nunca mande por chat ou e-mail, e nunca coloque num commit. Se vazar, apague o token no painel e crie outro.

---

## 5. Instalar

### 5.1 Baixar o código

```bash
git clone https://github.com/lucasbecker1983/jmb-tecnologia-mail.git
cd jmb-tecnologia-mail
npm install
```

### 5.2 Guardar os segredos de deploy

Crie o arquivo `.env.deploy` na pasta do projeto. O git já ignora esse arquivo.

```bash
cat > .env.deploy <<'EOF'
CLOUDFLARE_API_TOKEN=cole_aqui_o_token_de_deploy
CLOUDFLARE_ACCOUNT_ID=cole_aqui_o_account_id
EOF
chmod 600 .env.deploy
```

Antes de cada comando de Cloudflare, carregue o arquivo no terminal:

```bash
set -a; . ./.env.deploy; set +a
npx wrangler whoami   # deve mostrar a sua conta
```

### 5.3 Criar o banco, o bucket e as filas

```bash
npx wrangler d1 create mailflare
npx wrangler r2 bucket create mailflare-raw
npx wrangler queues create mailflare-inbound
npx wrangler queues create mailflare-outbound
npx wrangler queues create mailflare-agent
```

O primeiro comando mostra um `database_id`. Se ele perguntar *"Would you like Wrangler to add it on your behalf?"*, responda **não** (N), porque ele usaria o nome errado de ligação. Copie o ID e coloque no `wrangler.jsonc`, dentro de `d1_databases`:

```jsonc
"d1_databases": [
    {
        "binding": "DB",
        "database_name": "mailflare",
        "database_id": "COLE-O-ID-AQUI",
        "migrations_dir": "drizzle/migrations",
    },
],
```

Depois avise o git para não enviar esse ID, que é só da sua instalação:

```bash
git update-index --skip-worktree wrangler.jsonc
```

> **Não mude os nomes** `mailflare`, `mailflare-raw` e das filas. O aplicativo depende deles.

### 5.4 Publicar

```bash
set -a; . ./.env.deploy; set +a
npm run deploy
```

No final aparece o endereço, por exemplo `https://mailflare.suaempresa.workers.dev`.

> **Conta nova na Cloudflare:** nos primeiros minutos a Cloudflare pode responder com erros estranhos, como *"This Worker does not exist"* (10007) ou *"Actor migration tag precondition failed"* (10079). Espere um ou dois minutos e rode `npm run deploy` de novo.

### 5.5 Guardar os segredos do aplicativo

Use `printf ... |` para o valor não ficar no histórico do terminal como argumento:

```bash
set -a; . ./.env.deploy; set +a
printf '%s' 'TOKEN_DE_RUNTIME' | npx wrangler secret put CF_TOKEN
printf '%s' 'https://mailflare.suaempresa.workers.dev' | npx wrangler secret put APP_URL
```

- `CF_TOKEN` é o token de runtime da seção 4.4.
- `APP_URL` é o endereço do seu aplicativo. O Resend usa esse endereço para entregar os e-mails recebidos.

**Notificações no celular (recomendado):** gere uma vez o par de chaves de notificação e guarde no `.dev.vars` (arquivo ignorado pelo git). Mantenha sempre o mesmo par, porque trocar as chaves desliga as notificações de quem já ativou.

```bash
npm run push:keys > .vapid.tmp   # gera VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY
grep -E '^VAPID_(PUBLIC|PRIVATE)_KEY=' .vapid.tmp >> .dev.vars
echo 'VAPID_SUBJECT=mailto:contato@suaempresa.com.br' >> .dev.vars
rm .vapid.tmp && chmod 600 .dev.vars
for k in VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY VAPID_SUBJECT; do
  grep "^$k=" .dev.vars | cut -d= -f2- | tr -d '\n' | npx wrangler secret put $k
done
```

A chave do Resend pode ser colada depois, na própria tela do aplicativo (seção 7).

---

## 6. Primeiro acesso (/setup)

1. Abra `https://mailflare.suaempresa.workers.dev/setup`.
2. Digite o domínio principal e espere a mensagem verde de domínio encontrado.
3. **Deixe a chave "Enable sending" DESLIGADA.** Ligada, ela tenta usar o envio pago da Cloudflare e dá o erro *"Cloudflare API 401 ... code 2036: Unauthorized"*.
4. **Não marque "Skip DNS setup"** se o DNS do domínio estiver na Cloudflare.
5. Crie a conta de administrador e a primeira caixa (ex.: `contato`).

Se aparecer erro, **recarregue a página (F5)** antes de tentar de novo. A página guarda as escolhas da tentativa anterior.

> Se o seu domínio principal **não** está com o DNS na Cloudflare, marque **"Skip DNS setup"** no `/setup` e siga a seção 7.2 depois.

---

## 7. Domínios

Ao adicionar um domínio (**Administração → Domínios → Adicionar domínio**), o sistema **descobre sozinho onde está o DNS** e escolhe o caminho. Envio é sempre pelo **Resend**.

| Onde está o DNS do domínio | Recebe por | Envia por |
|---|---|---|
| Na Cloudflare (mesma conta) | Cloudflare Email Routing | Resend |
| Em outro provedor | Resend | Resend |

### 7.0 Chave do Resend

1. Em <https://resend.com/api-keys>, crie uma chave com **Full access**. A chave "Sending access" não deixa o aplicativo cadastrar o domínio sozinho.
2. No aplicativo, em **Admin → Domains**, abra um domínio. No card **Resend**, clique em **Substituir/Salvar chave** e cole a chave.

### 7.1 Domínio com DNS na Cloudflare

O `/setup` já liga o recebimento. Confira estes pontos:

1. **MX de outro serviço:** se o domínio recebia e-mail em outro lugar (Umbler, Locaweb, Google etc.), os MX antigos precisam sair. Remover esses MX **faz o serviço antigo parar de receber**.
2. **SPF:** o registro TXT da raiz que começa com `v=spf1` precisa conter `include:_spf.mx.cloudflare.net`. Com o SPF de outro serviço, a Cloudflare marca o recebimento como *"misconfigured"*.
3. **Envio:** em **Admin → Domains → seu domínio → Setup sending email**, ligue o card **Resend** e clique em **Setup**. Ele cria os registros DKIM e de envio sozinho.

> **Atenção, armadilha:** se o card do Resend mostrar um **MX `receive-...forge.rmta.net` pendente**, **não clique em "Criar DNS ausente"**. Esse MX é de recebimento pelo Resend e, com prioridade 10, ele "rouba" os e-mails da Cloudflare. Nesse caso, desligue o recebimento do domínio no painel do Resend. O envio continua funcionando.
>
> Pelo mesmo motivo, em **"Setup receiving email"** o card ligado deve ser o **Cloudflare**, e não o Resend.

### 7.2 Domínio com DNS em outro provedor

Para domínios que ficam no Registro.br, na Umbler, na Locaweb etc. O DNS **não sai de onde está**: você só cria alguns registros lá.

1. **Administração → Domínios → Adicionar domínio**: digite o domínio e clique fora do campo. **Não ligue "Pular configuração de DNS".**
2. Aparece o aviso azul **"DNS em Registro.br"** (ou o provedor detectado). Clique em **Adicionar domínio**.
3. O sistema já configura o Resend sozinho, nos dois sentidos. Abra o domínio na lista. Os cards do **Resend** em "Setup receiving email" e "Setup sending email" mostram os registros que faltam: **MX** de recebimento, **TXT** de DKIM e os registros de envio.
4. **Crie cada registro no painel do seu provedor de DNS**, apagando MX antigos, se houver. No Registro.br: entre em <https://registro.br>, abra o domínio, vá em **DNS → Editar zona** e use **Nova entrada** para cada registro. No campo de nome, coloque só a parte antes do domínio; para a raiz, deixe em branco.
5. Volte ao aplicativo e clique em **Check status** até tudo ficar verde. A propagação pode levar de alguns minutos a algumas horas.

> O app **não consegue criar os registros** no Registro.br ou em outro provedor; ele só lista o que precisa ser criado.

> Cada domínio externo usa uma das **3 vagas grátis** do Resend.

> Se o aviso disser que o DNS está **na Cloudflare, mas o token não enxerga a zona**, o domínio está em outra conta Cloudflare ou fora das permissões do `CF_TOKEN`. Ajuste o token (seção 4.4) em vez de seguir como externo.

> Aqui o MX do Resend **é o correto**, porque é ele quem recebe esse domínio.

> Trocar o MX faz o provedor antigo parar de receber. Crie as caixas antes e troque o MX por último.

#### 7.2.1 Passar um domínio externo para receber pela Cloudflare

Receber pela Cloudflare é grátis, sem limite de mensagens, e libera a cota e as vagas do Resend e do Maileroo. Para isso o **DNS** do domínio precisa estar na **mesma conta Cloudflare** do aplicativo (o registro do domínio continua onde está, por exemplo no Registro.br).

1. Na Cloudflare: **Adicionar um site → Conectar um domínio**, plano **Free**. Pare na tela dos nameservers.
2. Confira os registros que a Cloudflare importou contra os do provedor atual. Deixe **todos como "DNS only"** (nuvem cinza): o proxy laranja muda o comportamento de sites na Vercel e de outros serviços.
3. Inclua o domínio nas permissões do `CF_TOKEN` (seção 4.4). O valor do token não muda.
4. No registro do domínio (Registro.br: **DNS → Alterar servidores DNS**), troque os nameservers pelos dois que a Cloudflare indicou. Não apague nada no provedor antigo até a Cloudflare marcar o domínio como **Ativo**.
5. No aplicativo: **Administração → Domínios →** o domínio → **Configurar o recebimento de e-mails → Cloudflare Email Routing → Verificar e ativar**. O sistema reconhece a zona, pede confirmação para trocar o MX antigo e liga o roteamento.
6. Depois de testar um e-mail, use **Remover configuração** no card do Resend para liberar o recebimento dele.

> Se a Cloudflare ainda não ativou o domínio, o botão avisa para esperar a troca dos nameservers.

### 7.3 Reserva do Resend: Maileroo (recomendado)

Se o Resend falhar (fora do ar, limite diário estourado, chave recusada), o sistema **envia automaticamente pelo Maileroo**. Nos domínios fora da Cloudflare, o Maileroo também pode ser um **MX de reserva**, que recebe se o Resend estiver inacessível. O plano grátis do Maileroo tem 3.000 envios e 1.000 recebimentos por mês, em até 2 domínios.

1. Crie a conta em <https://maileroo.com> e, em **Domains**, adicione o domínio.
2. Crie no DNS os registros que o Maileroo mostrar:
   - **DKIM** (`smtp._domainkey`);
   - **SPF:** acrescente `include:spf.maileroo.com` ao TXT `v=spf1` que já existe. **Nunca crie um segundo registro SPF.**
3. Em **Sending Keys** do domínio, crie uma chave e guarde como secret (um par domínio → chave, em JSON):

   ```bash
   set -a; . ./.env.deploy; set +a
   printf '%s' '{"suaempresa.com.br":"CHAVE_DO_DOMINIO"}' | npx wrangler secret put MAILEROO_SENDING_KEYS
   ```

4. **Só para domínio com DNS fora da Cloudflare (recebimento de reserva):**
   - Gere um token: `openssl rand -hex 32`.
   - Guarde como secret: `printf '%s' 'TOKEN' | npx wrangler secret put MAILEROO_WEBHOOK_TOKEN`.
   - No Maileroo, crie uma rota de entrada **Catch All** com destino **Webhook**: `https://SEU-ENDERECO/api/inbound/maileroo?token=TOKEN`.
   - No provedor de DNS, adicione o MX do Maileroo com **prioridade maior** que a do Resend (ex.: Resend 10, Maileroo 20). Faça isso **depois** de concluir o Setup do Resend, que estranha MX de outro serviço.

> **Nunca** coloque o MX do Maileroo num domínio que recebe pela Cloudflare. É a mesma armadilha do MX do Resend (seção 7.1).

> **Limitações da reserva:** o Maileroo troca o identificador (Message-ID) dos e-mails, então respostas a mensagens enviadas pela reserva podem não ficar agrupadas na mesma conversa. Imagens dentro do corpo podem chegar como anexo comum. O MX de reserva só ajuda quando o Resend está inacessível, não quando ele aceita a mensagem e falha depois.

---

## 8. Caixas de e-mail e contas

### 8.1 Criar uma caixa

1. **Admin → Mailboxes → New mailbox**.
2. Escolha o **domínio**, o endereço (ex.: `financeiro`) e o nome de exibição.
3. Escolha o tipo:
   - **Personal inbox:** de uma pessoa só. Escolha o dono.
   - **Shared inbox:** compartilhada. Depois de criar, escolha quais contas acessam.
4. Clique em **Create mailbox**. A regra de recebimento é criada sozinha.

### 8.2 Dar login próprio a uma pessoa

Uma caixa criada para o administrador só abre com o login do administrador. Para alguém entrar direto na própria caixa:

1. **Admin → Accounts → New account**.
2. Escolha o **domínio** e o **usuário** (ex.: `maria`) e defina a senha.
3. Isso cria, ao mesmo tempo, o login `maria@seudominio.com.br` e a caixa dela. A pessoa entra com esse e-mail e essa senha.
4. Para ela também ver uma caixa compartilhada (ex.: `financeiro@`), dê o acesso na própria caixa compartilhada.

### 8.3 Instalar no celular

O JMB Tecnologia Mail é um **PWA**: instala direto do navegador, com ícone na tela inicial e sem loja de aplicativos.

**Android (Chrome):**
1. Abra o endereço do sistema (ex.: `https://webmail.suaempresa.com.br`) e entre com o seu e-mail e a sua senha.
2. Toque no menu **⋮** e depois em **Instalar app** (ou **Adicionar à tela inicial**).
3. O ícone **JMB Mail** aparece na tela inicial.

**iPhone (Safari):**
1. Abra o endereço no **Safari** e entre.
2. Toque em **Compartilhar** (quadrado com seta) e depois em **Adicionar à Tela de Início**.
3. Confirme o nome **JMB Mail**.

**Notificações de e-mail novo:** dentro do app, abra **Configurações → Entrada** e ative as notificações push (alertas mesmo com o app fechado). No iPhone isso só funciona com o app instalado na Tela de Início (iOS 16.4 ou mais novo).

### 8.4 Outros aplicativos de e-mail (IMAP e SMTP)

O JMB Mail roda em Cloudflare Workers, que não aceitam IMAP. Por isso a versão JMB inclui uma **ponte IMAP** (pasta `imap-bridge/`): um servidor comum que traduz IMAP e SMTP em JMAP. Com ela, Gmail (app do celular), Outlook, Apple Mail, Thunderbird e outros **leem e enviam** e-mail normalmente.

**Para cada pessoa usar:**

1. No webmail, abra **Configurações → Senhas de aplicativo**, escolha as caixas e clique em **Criar senha de aplicativo**. A senha aparece **uma única vez**.
2. No programa de e-mail, adicione uma conta **IMAP** com:
   - **Servidor:** `imap.jmbtecnologia.com.br`, porta **993**, segurança **SSL/TLS**
   - **Usuário:** o endereço de e-mail completo
   - **Senha:** a senha de aplicativo (**não** a senha da conta)
   - **Envio (SMTP):** servidor `imap.jmbtecnologia.com.br`, porta **465** (SSL/TLS) ou **587** (STARTTLS), com autenticação, mesmo usuário e mesma senha de aplicativo
   - Também funcionam, com o mesmo certificado, os nomes do próprio domínio do e-mail: `imap.`, `smtp.` e `mail.` seguidos do domínio (por exemplo `imap.infinitytea.com.br`). Cada domínio novo cadastrado ganha esses nomes sozinho em até 15 minutos.
3. Cada programa/celular deve ter a sua própria senha de aplicativo; para cortar o acesso de um deles, apague a senha em **Configurações → Chaves de API**.

**Como as coisas se comportam:**

- Pastas: Entrada, Rascunhos, Enviados, Arquivo, Spam, Lixeira e as pastas criadas por você. Caixas compartilhadas aparecem como `endereco@dominio/Pasta`.
- Marcar como lida e estrela valem no webmail e no programa. Respondida e outras marcas ficam só no programa.
- Como cada mensagem só existe em **uma** pasta, "copiar" para outra pasta na prática **move**.
- Apagar manda para a Lixeira; apagar de dentro da Lixeira exclui de vez.
- O programa só consegue **guardar rascunhos** por IMAP. Mensagens enviadas pelo webmail já ficam em Enviados.
- **Enviar** pelo programa funciona: a ponte entrega a mensagem ao JMB Mail, que envia pelo Resend (com reserva) e guarda a cópia em Enviados. Só é aceito remetente que seja um endereço da própria conta. Limites por conta: 10 MB por mensagem, 50 destinatários e 100 mensagens por hora.
- Mensagens enviadas pelo próprio sistema não guardam o arquivo original: ao baixar, o texto é remontado, sem anexos.

**Para quem mantém a ponte** (texto completo em `imap-bridge/README.md`): serviço `jmb-imap-bridge` (systemd), certificado do `imap.jmbtecnologia.com.br` renovado pelo certbot, estado em `/var/lib/jmb-imap-bridge/state.db`. Apagar esse arquivo só obriga os programas a baixar tudo de novo.

---

## 9. Atualizar

### 9.1 Para quem instalou a partir deste repositório

```bash
cd jmb-tecnologia-mail
git pull
npm install
set -a; . ./.env.deploy; set +a
npm run deploy
```

Depois abra **Admin** no aplicativo. Se aparecer **"Update database"**, clique para aplicar as mudanças do banco.

Se o `git pull` reclamar do `wrangler.jsonc`, é porque a atualização mudou esse arquivo. Siga estes passos:

1. Libere o arquivo: `git update-index --no-skip-worktree wrangler.jsonc`.
2. Guarde o seu `database_id` e rode `git checkout wrangler.jsonc`.
3. Rode `git pull`.
4. Coloque o ID de volta no `wrangler.jsonc` e rode de novo `git update-index --skip-worktree wrangler.jsonc`.

> **Nunca use o botão de atualização automática** da tela de Administração (antigo "Update Mailflare"). Ele baixaria o Mailflare original e desfaria as mudanças desta versão. O mecanismo desse botão foi removido nesta versão. Atualize sempre pelos comandos acima.

### 9.2 Para quem mantém esta versão (JMB)

A pasta local tem dois remotos: `origin` (esta versão) e `upstream` (o Mailflare original).

```bash
git fetch upstream
git log --oneline jmb..upstream/main      # o que mudou no original
git diff jmb...upstream/main --stat
git merge upstream/main                    # resolver conflitos, se houver
node --test $(find tests -name '*.test.mjs')
npm run lint && npm run build
```

Então:

1. Anote as mudanças no `CHANGELOG.md`.
2. Crie a tag `vAAAA.MM.DD-N`.
3. Envie para o GitHub (`git push origin jmb:main` e a tag).
4. Rode `npm run deploy`.

Os pontos que a JMB alterou e que podem dar conflito estão listados no `CHANGELOG.md`. Os principais são:

- `src/lib/licenses/service.ts`
- `src/lib/mailboxes/access-utils.ts`
- `src/components/sidebar-footer.tsx`
- a página `/licenses`, que foi removida

---

## 10. Problemas comuns

| Mensagem ou sintoma | Causa | Solução |
|---|---|---|
| `Please enable R2 through the Cloudflare Dashboard [code: 10042]` | R2 não ativado | Seção 4.2 |
| `could not automatically register "mailflare" as your workers.dev subdomain` | Conta sem subdomínio `workers.dev` | Seção 4.1, depois repita o deploy |
| `This Worker does not exist [code: 10007]` ou `migration tag precondition failed [code: 10079]` | Conta nova, Cloudflare ainda propagando | Espere 1–2 minutos e repita `npm run deploy` |
| `Cloudflare API 401 ... email/sending/subdomains: code 2036` | "Enable sending" ligado (envio pago da Cloudflare) ou MX de outro serviço | Seção 6: desligue "Enable sending" e recarregue a página |
| Recebimento *"misconfigured/locked"* na Cloudflare | SPF de outro serviço | Seção 7.1, item 2 |
| Card do Resend com MX `receive-...forge.rmta.net` pendente, num domínio da Cloudflare | Recebimento ligado no Resend | Seção 7.1, armadilha. **Não** crie o MX |
| `POST /api/inbound/resend` responde 503 | Recebimento pelo Resend ainda não configurado | Normal até o primeiro Setup da seção 7.2 |
| `Set APP_URL to your public address` | Falta o `APP_URL` | Seção 5.5 |
| Não consigo entrar direto numa caixa | Caixa pertence à conta do administrador | Seção 8.2 |

---

## 11. Licença e créditos

- Baseado no **Mailflare**, de Hieu Nguyen (<https://github.com/hieunc229/mailflare>), sob a licença **GNU AGPLv3**.
- Modificações da **JMB Tecnologia**, sob a mesma licença.

O que a AGPLv3 permite e pede (em resumo, sem valor de parecer jurídico):

- Você pode **usar, copiar, modificar e repassar** o sistema.
- Se oferecer o sistema pela internet a outras pessoas, elas têm direito ao **código-fonte da versão que você roda**. O link **"Código-fonte"** no rodapé já aponta para este repositório. Se você modificar o código, publique as suas mudanças e troque esse link.
- Mantenha os créditos e a licença.

Esta versão é **compartilhada gratuitamente** pela JMB Tecnologia com amigos e parceiros, sem venda.
