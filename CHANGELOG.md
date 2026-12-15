# Changelog — JMB Tecnologia Mail

Versão própria (fork) do [Mailflare](https://github.com/hieunc229/mailflare), mantida pela JMB Tecnologia sob a licença AGPLv3.
O histórico do projeto original fica na pasta `changelog/`.

## v2026.12.15-1

- **Notificação no celular:** a inscrição do aparelho não chegava a ser salva, e o servidor ficava sem ninguém para avisar. Agora o celular refaz a inscrição sozinho quando ela foi criada com outra chave do servidor e espera o service worker ficar pronto antes de se inscrever. O servidor passou a aceitar todos os endereços de notificação do Google, da Apple e da Mozilla, e quando a ativação falha o cartão mostra o motivo.

## v2026.12.14-9

- **Ícone novo do JMB Mail:** um "M" que também é envelope, com a fita da marca (azul → verde → violeta), volume leve (brilho, sombra e dobra nas junções) e fundo azul-noite. Desenhado em vetor e exportado em 4096 px; o original fica em `docs/marca/`. Vale para o aplicativo instalado (Android e iPhone), a aba do navegador e o topo do app.
- **Notificação de e-mail novo no celular:** a Entrada mostra o cartão "Avisar quando chegar e-mail" com o botão Ativar enquanto a permissão não foi dada. No iPhone ele aparece só com o app instalado na tela inicial, que é quando o iOS permite. A notificação chega com o app fechado, em português ("Novo e-mail"), e na barra de status do Android aparece o M branco em vez de um quadrado cinza.
- **Agenda no celular:** a semana inteira cabe na tela, sem rolar para os lados. Os números dos dias ficaram menores, com o dia de hoje num círculo azul, e a coluna das horas ficou mais estreita. A grade abre perto da hora atual e mostra uma linha no horário de agora. O botão central da barra cria um evento, o botão "Novo evento" do topo saiu e ‹ › ▾ ficaram mais leves.
- Em **Arquivos**, o botão central da barra abre "Enviar arquivo" e "Nova pasta".
- **Traduções:** mais de 100 textos que ainda apareciam em inglês, em Contatos, lembretes da Agenda, importações, regras de encaminhamento, cancelamento de inscrição, avisos de anexo, assistente e permissões.
- **Contatos:** o botão "Novo contato" fica acima da barra do rodapé, e as linhas ficaram mais justas para o nome caber.
- **Contas (admin):** o nome aparece inteiro, com a etiqueta "Administrador principal" embaixo.
- **Backups:** o botão vai para baixo do texto no celular.

## v2026.12.14-8

- **Barra fixa no rodapé do celular** (e do aplicativo instalado), com E-mail, Agenda, Escrever, Arquivos e Menu. O E-mail mostra as não lidas da Entrada, e Escrever fica destacado no centro (azul-noite no tema claro, claro no escuro). Ela substitui, no celular, o botão flutuante Escrever, o ☰ e a grade de apps do topo. Aparece em E-mail, Agenda e Arquivos, e some quando uma mensagem está aberta, dando lugar à barra Responder/Encaminhar. Agenda e Arquivos só aparecem se estiverem liberados para o usuário.
- **Menu da conta não é mais cortado no celular:** ele tinha largura fixa de 360 px, e agora ocupa a largura da tela com margem dos dois lados.
- O logotipo do topo ganhou margem à esquerda, já que o ☰ saiu.
- No computador nada muda.

## v2026.12.14-7

- **O produto agora se chama JMB Mail**, como o Gmail se chama Gmail. O nome mudou no aplicativo instalado (manifest), no rodapé, na página Sobre, nos textos das telas, no remetente dos e-mails do sistema e nas notificações. Continua "Desenvolvido por JMB Tecnologia".
- Conferido no Chrome (com janela e perfil normal) nos três domínios: o webmail é reconhecido como aplicativo instalável, sem erros, e o navegador oferece "Instalar".

## v2026.12.14-6

- **Ícone do aplicativo com o logotipo do JMB Mail** (o mesmo do topo do webmail). No Android e no iPhone, o logotipo ocupa o ícone inteiro, sem moldura dupla. A tela de abertura usa o azul-noite do logotipo.
- **Nova identidade do aplicativo no manifest** (`id` `/jmb-mail`, início em `/inbox?app=pwa`). Celulares que guardaram o atalho antigo achavam que o app já estava instalado e não ofereciam instalar de novo.
- **Android sem aviso do Chrome:** o cartão "Instale o JMB Mail" aparece mesmo assim, com o passo a passo pelo menu ⋮ → Instalar app. Quando o Chrome oferece a instalação, o botão abre direto o aviso dele, como antes.

## v2026.12.14-5

- **Aplicativo instalável de verdade no Android.** O link do manifest (`<link rel="manifest">`) e as tags de aplicativo chegavam no fim da página, dentro do `<body>`, porque os metadados do sistema são enviados em partes. O Chrome só lê o manifest dentro do `<head>`. Por isso ele nunca oferecia "Instalar app": criava só um atalho em tela cheia, com a faixa do navegador (título e endereço) por cima. Agora o manifest, o ícone do iPhone e as tags de aplicativo vão fixos no `<head>`. Conferido no próprio Chrome: antes ele não achava manifest nenhum, agora acha e não aponta nenhum erro de instalação.

## v2026.12.14-4

- **Esvaziar Lixeira no celular.** O botão já existia, mas no celular aparecia só como um ícone no fim de uma linha que passava da tela. Agora Lixeira e Spam têm uma faixa no topo com o botão "Esvaziar" escrito, no mesmo estilo do Gmail. No computador nada muda.
- O contador "1 - 3 de 3" saiu do cabeçalho da lista no celular. Assim os botões dessa linha cabem na tela, inclusive com a fonte do aparelho aumentada.
- A página Sobre ganhou a linha "Aplicativo", que mostra como a janela foi aberta (tela cheia ou navegador, instalado pelo Chrome ou não). Serve para descobrir, por um print, por que um celular mostra a barra do Chrome no aplicativo instalado.

## v2026.12.14-3

- **Aviso de "Versão para computador" no celular.** Quando o navegador do celular está com essa opção ligada, o webmail aparece em miniatura e o Chrome só cria um atalho em vez de instalar. Agora o topo da caixa de entrada mostra um aviso grande explicando como desligar e reinstalar. O aviso só aparece em tela de toque quando a página está bem mais larga que a tela.
- **Convite para instalar o aplicativo.** No celular, se o webmail ainda não está instalado, aparece um cartão "Instale o JMB Mail" com o botão Instalar. No Android, abre o aviso do navegador; no iPhone, o passo a passo do Safari. Some depois de instalado, e "Agora não" esconde por 14 dias.

## v2026.12.14-2

- Correção da tela "Sem conexão": em produção, o endereço `/offline.html` redireciona para `/offline`, e uma resposta redirecionada não pode abrir uma página. O service worker agora guarda `/offline` direto (cache renovado).

## v2026.12.14-1

Webmail usável no celular e instalável como aplicativo (PWA).

- **Voltar ao abrir um e-mail no celular.** Antes não havia como sair da mensagem: a seta de voltar só aparecia no computador. Agora ela aparece em toda tela menor que um computador, em todas as pastas, e volta sem deixar a mensagem no histórico (o gesto de voltar do celular não reabre o e-mail).
- **Barra Responder / Responder a todos / Encaminhar** fixa no pé da mensagem aberta, no celular. O botão flutuante Escrever some enquanto ela está na tela, para não cobrir a resposta.
- **Botões do tamanho do dedo:** os da barra da mensagem e os de cada e-mail têm 40 px de área de toque, e os ícones ficaram maiores. Nas caixinhas de seleção da lista, a área de toque passou a ser a faixa inteira à esquerda da linha, então errar a caixinha não abre o e-mail. Cc e Cco também ficaram maiores.
- **Escrever no celular:** o botão Enviar não é mais cortado na beirada direita. Saiu o "Cancelar" duplicado (o × do topo já fecha e guarda o rascunho), e os ícones de anexo, rastreio, lembrete e lixeira ficaram maiores.
- Data da lista em 12 px, no lugar de 11 px.
- **Instalar aplicativo:** botão no menu lateral do celular. No Android, abre o aviso de instalação do navegador. No iPhone, mostra o passo a passo do Safari (Compartilhar → Adicionar à Tela de Início). O botão some depois de instalado e não aparece no computador.
- **Tela "Sem conexão"** quando o aplicativo abre sem internet. Ela volta sozinha quando a conexão retorna. O service worker guarda só essa página: nenhum e-mail nem resposta da API fica salvo no aparelho.
- Cor da barra de status do celular igual ao topo do webmail (clara ou azul-noite, conforme o tema do aparelho), e cores da tela de abertura do aplicativo no azul-noite do ícone.

## v2026.12.05-3

- **Visual próprio, tirado do ícone do app.** A barra lateral (e-mail, Drive, Agenda e o menu do celular) ficou azul-noite, a cor de fundo do ícone, com texto claro. A pasta aberta é marcada pelo traço do envelope (azul → verde → violeta), o único lugar com o degradê além da barra de carregamento. O botão Escrever fica claro sobre o azul-noite.
- **Fonte Lexend** no lugar da Geist, desenhada para reduzir o esforço de leitura. Ela é servida pelo próprio domínio, como antes.
- Cinzas levemente azulados e o azul do ícone nos botões e links, no lugar das cores do Gmail. Tudo feito trocando as variáveis da paleta em `globals.css`. As cores fixas no código viraram os tokens `bg-page`, `bg-panel` e `bg-panel-strong`.
- **Login com a mesma cara:** metade azul-noite com o nome e o título, metade branca com o formulário (no celular, a faixa azul fica em cima).
- **Modo escuro em azul-noite**, no lugar do cinza do Gmail.
- Correções: o nome do app no topo da barra não corta mais ("JMB Tecnolo…"); "Entrada" não gruda mais na contagem; a busca diz só "Pesquisar e-mails".
- Barra lateral conferida em 1517×695 sem rolagem (Caixa de entrada e Drive). Testes: o stub de fontes do teste de traduções passou a conhecer a Lexend.

## v2026.12.05-2

- **Página Sobre** em Configurações (`/settings/about`), aberta a todos os usuários: produto, versão, "Desenvolvido por JMB Tecnologia", a licença (baseado no Mailflare, GNU AGPLv3) e o endereço do código-fonte desta versão.
- O link "Código-fonte" saiu do rodapé da barra lateral. O "JMB Tecnologia Mail v…" do rodapé agora leva à página Sobre, que é onde fica a oferta do código exigida pela AGPLv3 (seção 13). Não remover esse caminho.

## v2026.12.05-1

- **Envio sem contagem regressiva.** Ao enviar, o e-mail sai na hora e aparece só "E-mail enviado!", sem o aviso "Enviando em 15s" com Desfazer/Enviar agora. A opção "Desfazer envio" saiu de Configurações → Escrever. O envio agendado continua igual, com o botão de cancelar.

## v2026.12.04-1

- **Menos erros 1102 (limite de CPU do plano grátis).** A raiz `/` agora é respondida direto pelo Worker, antes de renderizar qualquer coisa ou consultar o banco: 307 para `/inbox` quando existe o cookie `ep_session`, senão para `/login`. A sessão continua sendo validada de verdade na `/inbox`, que manda sessão inválida para o login.
- Branding (nome do app), domínio do login (pelo hostname) e a checagem "já existe um administrador" ficam em memória do isolate por 60 segundos, em vez de ir ao D1 a cada abertura de `/login`, `/forgot-password` e do layout raiz. Erros não são guardados, "ainda não há administrador" nunca é guardado, e salvar o branding limpa o cache do próprio isolate (os outros acompanham em até 60 s). Sem mudança de schema, de migrations nem do hash de senhas (continua bcrypt).
- **Olho nos campos de senha.** Além do login, o botão de mostrar/ocultar passou a valer na troca de senha (Configurações), na redefinição por link, no cadastro, na confirmação de identidade, na criação de conta e na troca de senha de uma conta pelo administrador. Chaves de API e segredos continuam ocultos.
- Corrigido um erro de lint na ponte IMAP (`const` em vez de `let`). Testes: 10 novos para o redirecionamento da raiz e o cache.

## v2026.11.29-1

- **Servidor de e-mail por domínio, automático.** Todo domínio cadastrado no JMB Mail ganha sozinho `imap.`, `smtp.` e `mail.<domínio>`: o serviço `jmb-imap-sync` (a cada 15 minutos) cria o registro DNS na Cloudflare, acrescenta o nome ao nginx e amplia o certificado da ponte, com reinício do serviço. Nada é apagado. Detalhes em `imap-bridge/README.md`.
- Hoje cobre jmbtecnologia.com.br, infinitytea.com.br e nexocartoes.com.br (um certificado de 10 nomes, todos verificados em 993, 143, 465 e 587). O certificado também cobre o domínio principal `jmbtecnologia.com.br`, que respondia nas portas de e-mail com o nome errado e causava o aviso de certificado no Gmail.
- Manual: seção 8.4 passa a citar os nomes de cada domínio. Testes: 4 novos (35 no total).

## v2026.11.28-3

- **Envio por SMTP para todas as contas.** A ponte IMAP agora também aceita SMTP de submissão em `imap.jmbtecnologia.com.br`, porta **465** (SSL/TLS) ou **587** (STARTTLS), com o e-mail e a mesma senha de aplicativo do IMAP. Gmail, Outlook, Apple Mail e Thunderbird passam a enviar, não só ler.
- Como funciona: a ponte recebe a mensagem, envia para o JMB Mail (upload, importação e `EmailSubmission` numa única requisição) e o sistema entrega pelo Resend, com Maileroo de reserva; a cópia fica em Enviados. Se o envio falhar, o rascunho temporário é apagado.
- Regras: autenticação só sob TLS (PLAIN/LOGIN); só aceita remetente que seja identidade da conta; destinatários só do envelope (cópia oculta do Gmail) viram o cabeçalho `Bcc:`; limites de 10 MB, 50 destinatários e 100 mensagens por hora por conta; mesmo bloqueio por falhas de senha do IMAP.
- Configurações → Senhas de aplicativo mostra também servidor e portas de envio. Manual: seção 8.4 atualizada (PDF regenerado). Firewall: portas 465 e 587 liberadas no UFW.
- Testes: 10 novos (envio por 465 e 587, anexo, acentos, Cco, remetente de outra conta, senha errada, falha de envio sem rascunho); 31 no total.

## v2026.11.28-2

- O rodapé passou a mostrar a versão desta edição (ex.: `JMB Tecnologia Mail v2026.11.28-2`) em vez do número `0.5.5` do projeto original. A versão agora vem de `src/lib/app-version.ts` e deve ser atualizada a cada publicação, junto com o CHANGELOG e a tag.
- Removido de Administração o cartão "Atualizar", que comparava com o projeto original (0.5.5) e poderia trazer o código dele por cima desta edição.

## v2026.11.28-1

- **IMAP para todas as contas.** Nova ponte IMAP (`imap-bridge/`): um servidor Node.js que traduz IMAP em JMAP, já que o Cloudflare Workers não aceita conexões IMAP. Gmail (app do celular), Outlook, Apple Mail, Thunderbird e outros leem a caixa por `imap.jmbtecnologia.com.br`, porta 993 (SSL/TLS) ou 143 (STARTTLS), com o e-mail e uma **senha de aplicativo**. Serve todos os domínios do sistema.
- A ponte não guarda e-mails: só UIDs estáveis, UIDVALIDITY e flags locais (SQLite). Cache do que já foi analisado (tamanho, cabeçalho, estrutura MIME) para não rebaixar mensagens.
- Comandos: LOGIN/AUTHENTICATE PLAIN, LIST, STATUS, SELECT/EXAMINE, FETCH (envelope, estrutura, seções, trechos), STORE, SEARCH, COPY/MOVE, EXPUNGE, APPEND (rascunhos), CREATE/RENAME/DELETE, IDLE, NAMESPACE, UNSELECT, UIDPLUS, SPECIAL-USE.
- Regras do JMB Mail refletidas no IMAP: a mensagem só existe em uma pasta (COPY move); `\Deleted` + EXPUNGE manda para a Lixeira e, dentro da Lixeira, apaga de vez; APPEND só em Rascunhos; só `\Seen` e `\Flagged` vão ao servidor (`\Answered`, `\Deleted` e flags livres ficam na ponte). **Ainda não há envio (SMTP)** por IMAP.
- Segurança: só entra com senha de aplicativo (a senha da conta não funciona); bloqueio por IP e usuário depois de 8 falhas em 10 minutos; limite de conexões por IP e por conta; TLS 1.2 ou superior.
- Configurações → Senhas de aplicativo agora mostra servidor e porta do IMAP depois de criar a senha. Manual: seção 8.4 reescrita.
- Publicação: serviço `jmb-imap-bridge` (systemd), certificado do Let's Encrypt com renovação automática, Dovecot antigo restrito a `localhost`. Testado com 21 testes (cliente ImapFlow contra um JMAP de mentira) e, no servidor real, login, pastas, contagens, leitura de metadados, download byte a byte, cabeçalhos e busca.

## v2026.11.20-13

- **Receber pela Cloudflare em domínio externo.** Em Administração → Domínios → Configurar o recebimento → Cloudflare Email Routing, o botão deixou de ficar travado em domínios com DNS fora da Cloudflare: agora é **"Verificar e ativar"**, com a explicação de como trazer o DNS para a Cloudflare. Quando o DNS já está na conta, o domínio é reconhecido, o MX antigo é trocado (com confirmação) e o roteamento é ligado.
- Mensagens claras quando a zona já foi criada na Cloudflare mas os nameservers ainda não foram trocados ou ainda não ativaram, em vez de culpar o token.
- Manual: nova seção 7.2.1 (passar um domínio externo para receber pela Cloudflare).

## v2026.11.20-12

- Removido o botão "Upgrade" do topo das páginas (caixa de entrada, agenda, arquivos, configurações e administração) e o aviso de "licença necessária" da tela de contas. Nesta versão não existe plano pago.

## v2026.11.20-11

- O endereço raiz (ex.: `webmail.infinitytea.com.br`) vai direto para o login, ou para a caixa de entrada se já houver sessão. A página de apresentação do projeto original deixou de aparecer.
- Login em `webmail.<domínio>` (domínio cadastrado no app): o campo mostra `@domínio` fixo e basta digitar o usuário; e-mail completo também é aceito. O domínio é decidido no servidor.
- Campo de senha do login com botão mostrar/ocultar.
- Acesso por `http://` agora redireciona para `https://` em todos os endereços do webmail. Os domínios de clientes (Cloudflare for SaaS) não recebiam o redirecionamento HTTPS da zona.

## v2026.11.20-10

- Corrigido: domínio adicionado com "Pular configuração de DNS" e DNS fora da Cloudflare dava "Zone not found" nos botões "Configurar". Agora ele é convertido em externo (ativo, sem o aviso de DNS pulado) e a mensagem diz em qual provedor criar os registros.

## v2026.11.20-9

- Envios pela reserva Maileroo saem com `tracking: false` (sem reescrever links nem pixel de abertura).
- Reserva ativada na instalação JMB: domínio `jmbtecnologia.com.br` verificado no Maileroo e chave de envio configurada. Teste real: DKIM do domínio e DMARC passando, link intacto, In-Reply-To/References preservados, chegada em ~2,6 s; o Maileroo recusa Message-ID próprio (já descartado pelo código).

## v2026.11.20-8

- **Maileroo como reserva do Resend.** Se o Resend recusar por limite (429), chave (401/403) ou falha dele (5xx), a mensagem sai pelo Maileroo na mesma tentativa; erro de rede repete o Resend uma vez com a mesma chave de idempotência antes da reserva; erro da própria mensagem (400/422) nunca vai para a reserva. Chaves: `MAILEROO_SENDING_KEYS` (JSON domínio→chave) ou `MAILEROO_API_KEY`. Cada uso da reserva fica no log.
- **Recebimento pelo Maileroo** em `/api/inbound/maileroo?token=…` (secret `MAILEROO_WEBHOOK_TOKEN`): baixa a mensagem original, usa o mesmo processamento do Resend, valida e apaga a cópia no Maileroo depois de entregar.
- Limitações: o Maileroo não preserva o Message-ID (respostas podem não agrupar na conversa); mapeamento de imagens inline não documentado.
- Manual: seção 7.3. Testes: `tests/maileroo.test.mjs`.

## v2026.11.20-7

- **Domínios fora da Cloudflare detectados automaticamente.** Ao adicionar um domínio, o sistema consulta a zona na Cloudflare; se ela não existir, consulta os servidores NS, mostra onde está o DNS (Registro.br, Umbler, Locaweb, HostGator, GoDaddy e outros) e grava o domínio como externo: ativo, recebendo e enviando pelo Resend, com a configuração do Resend disparada sozinha. Vale no painel, no onboarding, no primeiro `/setup` e na API.
- Domínio com NS da Cloudflare mas sem zona visível para o token gera um aviso para ajustar o `CF_TOKEN`, em vez de virar externo. Erros da API da Cloudflare continuam aparecendo.
- Corrigido: um resultado atrasado da verificação de domínio podia mostrar "Zone not found" depois de ligar "Pular configuração de DNS".
- "Pular configuração de DNS" traduzido; descrição do diálogo de domínio atualizada.
- Testes novos em `tests/domain-external-dns.test.mjs`.

## v2026.11.20-6

- Repositório renomeado para https://github.com/lucasbecker1983/jmb-tecnologia-mail (o endereço antigo `mailflare-jmb` redireciona). Links do rodapé, do `package.json` e do manual atualizados.

## v2026.11.20-5

- Novo nome: **JMB Tecnologia Mail** em todo o app (nome padrão, títulos, remetente dos e-mails do sistema, notificações, convites de agenda, textos em todos os idiomas). O valor antigo "Mailflare" salvo no banco é tratado como "não personalizado".
- Novo ícone nas cores da JMB (azul, verde e roxo): fonte em `brand/icone.svg`, gerador em `brand/gerar-icones.mjs` (ícones normais, maskable, Apple e favicon).
- PWA para celular: manifesto em português ("JMB Mail"), ícones maskable para Android, ícone do iPhone e atalhos (Caixa de entrada, Escrever e-mail, Agenda).
- Rodapé: "JMB Tecnologia Mail vX · Código-fonte", sem link para o site do original.
- Nomes técnicos internos (`mailflare`: Worker, banco, filas, cookies, cabeçalhos `X-Mailflare-*`) mantidos de propósito para não quebrar recebimento, sessões e compatibilidade.
- Manual: instalação no celular, notificações (chaves VAPID) e nome novo.

## v2026.11.20-4

- Idioma padrão agora é **português do Brasil**: quem ainda não escolheu idioma vê o sistema em PT-BR. O inglês continua disponível no seletor de idioma e segue como catálogo base das traduções.

## v2026.11.20-3

- Manual de instalação e uso em português: `manual/MANUAL.md` e `manual/MANUAL.pdf` (gerado com `node manual/gerar-pdf.mjs`).
- README com aviso da versão JMB e link para o manual.
- `wrangler.jsonc` genérico, sem o `database_id` desta instalação, para outras pessoas instalarem na própria conta.

## v2026.11.20-2

- Código-fonte publicado em https://github.com/lucasbecker1983/mailflare-jmb, com link "Código-fonte" no rodapé (exigência da AGPL).
- Removido o workflow `deploy-update.yml` do original, que substituiria todo o código pela versão upstream.

## v2026.11.20-1

Base: Mailflare 0.5.5 (upstream `cec33ee`).

- Todas as funções liberadas em qualquer instalação: contas ilimitadas, caixas compartilhadas, encaminhamento de e-mail e personalização de marca.
- Removida a página de licenças/compras (Admin → Licenses) e os atalhos para ela.
- JMB Tecnologia como autora da versão modificada (package.json e rodapé "Powered by Mailflare · JMB Tecnologia").
- Testes de licença atualizados para o comportamento sem travas.
