# Fight Club

Site estático, gratuito e sem login que reúne a agenda dos próximos eventos de MMA (UFC, PFL e ONE Championship; KSW e Jungle Fight entram no MVP3). Projeto independente, sem afiliação com nenhuma dessas organizações.

## Como trabalhar comigo

1. Antes de escrever código em cada fase, descreva em até 3 linhas o que vai fazer e espere minha aprovação.
2. Faça um passo por vez. Não avance para a próxima fase sem eu confirmar.
3. Ao terminar um passo, rode o validador (quando existir), abra o site localmente e me diga exatamente o que eu devo testar.
4. Se algo der erro, explique a causa em português simples e proponha a correção antes de aplicar.
5. Faça um commit claro, em português, ao fim de cada etapa que funcionar, e envie para o GitHub.
6. Nunca peça nem aceite senhas, tokens ou chaves no chat. A autenticação do GitHub é feita pelo navegador.
7. Não apague arquivos nem reescreva partes grandes do projeto sem me avisar antes.
8. Não instale dependências pesadas sem explicar por quê.

## Git e commits

- Trabalhar sempre na branch develop. A main só recebe o que está pronto para ir ao ar (a Vercel publica a partir dela, integrada ao repositório do GitHub).
- Todo commit segue Conventional Commits: tipo, dois pontos e descrição em português (ex.: feat: adiciona filtro por tipo de evento).
- Tipos: feat, fix, docs, style, refactor, perf, test, build, ci, chore.

## Restrições do projeto

- 100% gratuito: hospedagem (Vercel, plano gratuito) e qualquer serviço futuro precisam ter plano gratuito. Não pagar nenhum plano, nem no Supabase. O GitHub Pages não é mais usado.
- Sem login, sem banco de dados e sem backend no MVP1. O banco de dados (Supabase) entra no MVP2, veja a seção "MVP2". A partir do MVP4 a restrição de "sem backend" não vale mais: o projeto pode ter backend, desde que continue gratuito (veja a seção "MVP4").
- Sem apostas, odds ou links de casas de apostas.
- Sem logos nem imagens de terceiros. Usar texto e cores próprias. Exceção a partir do MVP3: fotos de lutadores com licença livre ou com permissão por escrito do dono dos direitos, sempre com crédito (o nome do autor ou, quando ele não pedir nome, "Uso autorizado pelo autor"; veja a seção "MVP3"). Fotos oficiais das organizações (UFC, PFL, ONE, KSW, Jungle Fight) só com permissão por escrito delas.
- Rodapé com aviso: site independente, não afiliado a nenhuma das organizações listadas, e data da última atualização dos dados.

## Tecnologia (MVP1)

- HTML, CSS e JavaScript puros. Sem framework e sem etapa de build.
- Dados em data/eventos.json, editado manualmente.
- Datas guardadas em UTC (formato ISO 8601). Na tela, converter para o horário de Brasília (America/Sao_Paulo).
- Layout mobile-first: precisa funcionar bem em tela de celular.

## Estrutura de pastas

- index.html: agenda e calendário (duas abas)
- css/style.css
- js/app.js: carrega os dados e monta a agenda
- js/calendario.js: grade mensal
- data/eventos.json
- data/lutadores.json: cadastro dos lutadores (id, nome e foto), espelha a tabela fighters (MVP3)
- scripts/validar.js: confere eventos.json e lutadores.json antes de cada commit
- scripts/gerar-sql.js: gera supabase/dados.sql a partir dos JSON (MVP2). LEGADO: não é mais usado desde que o coletor passou a gravar no banco (2026-12-15); veja a seção "MVP2"
- scripts/coletor/ufc.js: coletor da UFC (MVP4). Lê a agenda oficial, compara com o eventos.json e, com --rascunho, gera rascunho dos eventos novos em scripts/coletor/saida/ (ignorada pelo Git)
- scripts/coletor/simular-ufc.js: coletor da UFC em modo simulação (MVP4), só a luta principal; mostra o que seria enviado ao upsert_evento, sem gravar
- scripts/coletor/enviar-ufc.js: envia ao upsert_evento os eventos montados pela simulação; pede a senha do coletor no terminal e confirmação (MVP4)
- scripts/coletor/gravar.js: conexão com o papel coletor e envio ao upsert_evento (MVP4)
- scripts/coletor/comum.js: leitura do banco pela API pública e utilidades usadas pelos coletores (MVP4)
- scripts/coletor/pfl.js: coletor da PFL (MVP4), só a luta principal; roda na Function junto com a UFC
- scripts/coletor/one.js: coletor da ONE (MVP4), só a luta principal de MMA; roda na Function junto com UFC e PFL
- scripts/coletor/ksw.js: coletor da KSW (MVP4), só a luta principal, com nome completo e resultado vindos do perfil do lutador; roda na Function junto com UFC, PFL e ONE
- scripts/coletor/aplicar-rascunho.js: aplica o rascunho no eventos.json e escreve o texto do Pull Request (MVP4)
- scripts/coletor/funcao/: Azure Function semanal (MVP4), que simula por padrão. A pasta scripts/coletor/ é a raiz da Function (host.json, package.json, .funcignore)
- supabase/schema.sql: tabelas e regras de segurança (RLS) do PostgreSQL (MVP2)
- supabase/dados.sql: gerado, não editar à mão (MVP2). LEGADO e não é mais regenerado nem colado no Supabase (decisão do mantenedor, 2026-12-15): apagaria e reinseriria tudo, passando por cima do que o coletor gravou
- supabase/coletor.sql: gravação do coletor automático (MVP4): papel coletor, função upsert_evento e tabelas coletor_log e coletor_alertas. Pode ser rodado de novo
- images/lutadores/: fotos dos lutadores, uma por lutador, já recortadas, em WebP e com o nome em minúsculas (MVP3)
- fonts/: fontes Inter e Barlow Condensed (licença SIL OFL), hospedadas no projeto
- docs/arquitetura.md: diagramas da arquitetura em Mermaid (MVP3)
- README.md

## Formato dos dados (data/eventos.json)

O arquivo tem last_updated (data da última revisão, AAAA-MM-DD), display_timezone ("America/Sao_Paulo") e events (lista de eventos).

Cada evento:
- id: texto único, sem espaços
- is_sample: true para dados de teste/exemplo, false para eventos reais conferidos
- organization: "UFC", "PFL" ou "ONE" (no MVP3 entram "KSW" e "JUNGLE")
- name: nome do evento
- starts_at: data e hora em UTC, formato ISO 8601 terminando em Z (ex.: 2026-10-18T00:00:00Z)
- status: scheduled, live, completed, cancelled ou postponed
- venue: name, city, country (city e country podem ser null)
- broadcast: lista de onde assistir (pode ser vazia). Cada item tem:
  - name: nome do canal ou streaming
  - type: streaming ou tv
  - url: link (pode ser null)
- source_url: link da fonte oficial (pode ser null só em evento de exemplo; obrigatório quando is_sample é false)
- fights: lista de lutas

Cada luta:
- order: posição no card (1, 2, 3... em sequência; a luta 1 é sempre main_event)
- card_section: main_event, co_main, main_card, prelims ou early_prelims
- weight_class: categoria de peso
- weight_limit_lbs: limite de peso em libras
- fighters: lista com 2 lutadores

Cada lutador:
- name
- nationality: nacionalidade, em português (ex.: "Brasileiro", "Canadense"); null quando a fonte oficial não informar
- record: wins, losses, draws, no_contests (números inteiros, 0 ou mais; no_contests pode ser null, pois o site oficial mostra só V-D-E). O record inteiro pode ser null quando a fonte oficial não mostra o cartel completo (ex.: ONE)
- height_ft e reach_in: opcionais, podem ser null
- fighter_id: opcional (ausente ou null). Quando existe, é o identificador fixo do lutador em data/lutadores.json (ex.: "charles-oliveira")

Regras dos dados:
- Não guardar idade (muda com o tempo). Se necessário, guardar a data de nascimento.
- Campos desconhecidos ficam null. Nunca inventar informação.
- Todo evento real precisa ter source_url com fonte oficial conferida.
- Eventos com is_sample: true são só para teste e não podem ir ao ar como dados reais.
- Antes de cada commit, rodar scripts/validar.js. Se falhar, corrigir antes de commitar.
- O hook de pre-commit (.githooks/pre-commit) roda o validador e bloqueia o commit se houver erro. Em um clone novo, ativar com: git config core.hooksPath .githooks

## Plano do MVP1

- Fase 0: preparação (plano, app, pasta, repositório público no GitHub).
- Fase 1: fundação (Git conectado, CLAUDE.md, estrutura de pastas, eventos.json com os 3 eventos de exemplo atuais (is_sample: true), validador).
- Fase 2: agenda (próximos eventos por data, luta principal em destaque, horário de Brasília, local, onde assistir, link oficial; eventos passados ocultos).
- Fase 3: calendário mensal (navegação entre meses, dias com evento marcados, clique no dia mostra o evento e onde assistir).
- Fase 4: dados reais (10 a 15 eventos conferidos em fonte oficial).
- Fase 5: acabamento (teste no celular, estado vazio, aviso de site independente, data de atualização; filtro por tipo de evento se houver tempo).
- Fase 6: publicar na Vercel (deploy automático a partir do GitHub) e testar a URL pública.

## MVP1 está pronto quando

- abre sem login
- agenda em ordem de data, com a luta principal em destaque
- calendário mensal funcionando, mostrando onde assistir cada evento
- horários em Brasília
- confortável no celular
- cada evento tem link para fonte oficial
- validação do JSON passa
- site publicado e acessível por URL

## MVP2: banco de dados (Supabase)

Objetivo: deixar de usar o JSON como fonte da verdade e passar a usar PostgreSQL no Supabase (plano gratuito), mantendo o site estático, sem login e sem backend próprio.

- O site lê os dados pela API pública do Supabase (fetch, sem biblioteca), só leitura. A Project URL e a chave anon/publishable podem ficar no código; a RLS garante que o acesso anônimo só consegue ler.
- Nunca guardar no repositório nem no chat: senha do banco e chave service_role/secret.
- data/eventos.json e o banco precisam ficar sempre iguais, porque o JSON é o fallback do site. Fluxo manual: editar o JSON, rodar o validador, rodar node scripts/gerar-sql.js e colar supabase/dados.sql no SQL Editor do Supabase (o arquivo apaga e reinsere tudo, então pode ser rodado de novo). ATUALIZAÇÃO (2026-12-15): desde que o coletor grava no banco, o fluxo acima não vale mais. O banco é a fonte da verdade e o JSON é atualizado depois, à mão com o Claude. Correções no banco usam SQL só do evento afetado, e o dados.sql não é mais regenerado nem commitado a cada mudança.
- No plano gratuito o projeto pausa após cerca de 1 semana sem atividade. A pausa não apaga os dados: o projeto fica adormecido e é reativado pelo painel (Restore). O botão de restauração fica disponível por 90 dias após a pausa; depois disso só dá para baixar o backup. Enquanto estiver pausado, o site continua funcionando pelo JSON.
- Etapas: (1) esquema e importação dos dados (feito); (2) site lendo do Supabase com fallback para o JSON; (3) definir como os dados passam a ser editados no banco e o que acontece com o validador.

## MVP3: novas organizações, resultados, fotos e arquitetura

Objetivo: ampliar a cobertura e o conteúdo do site sem perder as regras dos MVPs anteriores (gratuito, sem login, sem backend próprio, JSON como fallback igual ao banco).

### 1. KSW e Jungle Fight
- Novos valores de organization: "KSW" (Konfrontacja Sztuk Walki) e "JUNGLE" (Jungle Fight). Atualizar juntos: check do banco (supabase/schema.sql), validador, filtro, etiquetas, cores, rodapé e páginas Sobre/Guia.
- Fontes oficiais: kswmma.com e junglefc.com.br (site oficial do Jungle Fight).
- Evento com card ainda não anunciado (caso atual do Jungle Fight): fights pode ser uma lista vazia. O validador passa a aceitar isso, e o site mostra "Card a anunciar" no lugar da luta principal. Nunca inventar lutadores.

### 2. Resultado das lutas
- Cada luta ganha o campo result, null (ou ausente) enquanto a luta não aconteceu ou o resultado não foi conferido na fonte oficial.
- result tem só dois campos: outcome (win ou draw) e winner (1 ou 2, posição do vencedor em fighters; null em draw). Não guardamos método, round nem tempo, e no contest fica sem resultado (result null).
- Cenários que o card de luta passada mostra: vitória, empate e resultado não conferido. Luta cancelada é tratada à parte (não tem resultado).
- Visual (esboço aprovado): vencedor em destaque com o selo "Venceu" e perdedor esmaecido; empate com os dois lutadores neutros e o selo "Empate"; sem resultado conferido, o card fica como o de hoje com o selo "Não atualizado".
- Os eventos passados continuam fora da agenda e só aparecem no calendário, ao clicar num dia antigo; o card deles mostra o resultado. Uma área própria de "Resultados" fica para um MVP futuro: por enquanto o resultado só entra na base de dados.

### 3. Fotos dos lutadores
- Primeira opção: foto com licença livre (ex.: Wikimedia Commons com CC BY, CC BY-SA ou domínio público), com crédito ao autor e link da licença.
- Sem foto livre, só com permissão por escrito do dono dos direitos (fotógrafo, lutador ou organização). O mantenedor guarda a prova da permissão fora do repositório. Nos dados, a licença fica "Uso autorizado pelo autor" e license_url fica null. author e source_url ficam null quando o autor não pediu nome nem link; nesse caso o crédito mostrado é só "Uso autorizado pelo autor". Com licença livre, autor, license_url e source_url são obrigatórios.
- Sem foto conferida, o site continua mostrando as iniciais.
- As fotos ficam no repositório, em images/lutadores/, publicadas pela Vercel (funcionam mesmo com o Supabase pausado). Formato WebP, quadrado, pequeno (cerca de 256 px e até 30 KB).
- Para reaproveitar a foto entre eventos, cada lutador ganha um identificador fixo (fighter_id, ex.: "charles-oliveira"). No banco, isso vira uma tabela fighters (nome, foto, autor, licença e links), referenciada pelas lutas.
- data/lutadores.json espelha a tabela fighters: { "fighters": [ { id, name, photo } ] }. photo é null ou { path, author, license, license_url, source_url }, com path em images/lutadores/ e terminando em .webp. O validador confere os dois arquivos juntos.
- Fluxo de cada foto nova: o mantenedor salva a imagem bruta em images/lutadores/ (qualquer nome e formato) e avisa; ela é recortada num quadrado de 256 px centrado no rosto e substituída pelo arquivo final images/lutadores/<fighter_id>.webp (nome em minúsculas, porque a Vercel diferencia maiúsculas de minúsculas). O original não é guardado no projeto, para não pesar nem ser publicado por engano; quem quiser manter os originais guarda fora da pasta do projeto. Depois: cadastrar em data/lutadores.json, preencher o fighter_id nos eventos, rodar o validador e rodar no Supabase um SQL só dos lutadores e das lutas afetados (não o dados.sql). Evitar fotos com marca de casa de apostas visível. Nunca commitar foto bruta: o validador avisa sobre qualquer arquivo de images/lutadores/ que não esteja em lutadores.json.
- 2026-12-15: foram cadastradas mais 18 fotos (uso autorizado pelo autor), dos próximos eventos e também de lutadores de eventos já encerrados (Jungle Fight 158, ONE Samurai 6). O escopo "só próximos eventos" abaixo passa a incluir esses.
- Escopo atual: só os lutadores das lutas principais dos próximos eventos. Eventos já encerrados e as demais lutas do card ficam com as iniciais.
- Posição na tela: no destaque do topo, a foto fica no lugar das iniciais; nos cards da agenda e do calendário, um círculo pequeno ao lado do nome (foto ou iniciais). Créditos completos numa lista na aba Sobre e no title da foto.

### 4. Arquitetura
- docs/arquitetura.md com diagramas em Mermaid (o GitHub mostra direto): contexto (C4 nível 1), contêineres (C4 nível 2: navegador, Vercel, Supabase, JSON de fallback, scripts) e o modelo de dados (diagrama ER).
- Atualizar os diagramas sempre que uma fase do MVP3 mudar o esquema ou o fluxo dos dados.

### Ordem das fases do MVP3
- Fase 1: arquitetura atual e modelo de dados planejado (base para as fases seguintes).
- Fase 2: KSW e Jungle Fight.
- Fase 3: resultados (esboço visual, dados, selos no card do calendário).
- Fase 4: fotos dos lutadores (identificador fixo, tabela fighters, fotos das lutas principais dos próximos eventos, com crédito).

## MVP4: enriquecer a arquitetura

Objetivo: enriquecer a arquitetura e automatizar a atualização dos dados. Escopo detalhado ainda em definição: descrever e aprovar cada etapa antes de qualquer implementação.

Decisões já tomadas:
- A restrição "sem backend" foi removida: o projeto pode crescer e ganhar um backend. A restrição "100% gratuito" continua valendo (qualquer custo novo precisa de aprovação explícita antes).
- Ponto de partida: job semanal que busca novos eventos das 5 organizações (UFC, PFL, ONE, KSW, Jungle Fight) e, se funcionar, um segundo job diário que busca o resultado das lutas já realizadas.
- Requisito de negócio (stakeholder, 2026-11-21): usar produtos da Azure e rodar de forma automática, sem intervenção humana. O stakeholder recusou o GitHub Actions. Esse requisito substitui o plano anterior (Actions com Pull Request revisado pelo mantenedor).
- Plano proposto, ainda NÃO aprovado: Azure Functions com Timer Trigger (job semanal de eventos e job diário de resultados), reaproveitando scripts/coletor/ufc.js; gravação direta no Supabase, com a chave de escrita (service_role) guardada no Azure Key Vault ou nas configurações da Function, nunca no repositório nem no chat; deploy sem GitHub Actions (linha de comando ou VS Code); login do az pelo navegador.
- Sem revisão humana, as proteções passam a ser: o validador vira trava (reprovou, nada é gravado), registro do que mudou para poder desfazer, alerta por e-mail se o job falhar e um jeito de pausar o job. Dado novo nunca é inventado e todo evento real precisa de source_url oficial.
- Regras do projeto que esse plano muda e dependem de aprovação explícita do mantenedor: (1) a chave service_role poder existir no Key Vault (hoje é proibida); (2) o eventos.json deixar de ser sempre igual ao banco, ou a Function também atualizá-lo no repositório.
- Custo: a Function tem franquia gratuita, mas exige uma conta de armazenamento que pode custar centavos. Conferir os preços atuais e se a assinatura Azure do mantenedor está no tier gratuito antes de criar qualquer recurso. Azure OpenAI/AI Foundry só se não houver alternativa gratuita.
- Investigação das fontes (2026-11-21): UFC é a mais viável (lista, card e resultado em HTML); PFL tem JSON-LD por evento; ONE e KSW têm lista legível, card a confirmar; Jungle Fight só tem posts de notícia (API WordPress), dados em texto livre. Resultados só foram confirmados na UFC. Os termos de uso das organizações ainda precisam ser lidos pelo mantenedor antes de automatizar de verdade (o robots.txt da UFC pede crawl-delay de 15 s; o do KSW bloqueia /apiksw, que não deve ser usado).

Estado atual:
- Feito: scripts/coletor/ufc.js (relatório de diferenças e rascunho de eventos novos da UFC, testado ao vivo e aprovado pelo validador) e scripts/coletor/aplicar-rascunho.js.
- .github/workflows/coletor-ufc.yml está na main, mas DESATIVADO manualmente (gh workflow disable "Coletor da UFC"). Nunca rodou. O arquivo foi removido em 2026-12-15.
- LEMBRETE: os 3 eventos novos da UFC de jan/fev de 2027 (Rodriguez x Garcia, Bonfim x Brady, Pyfer x Nickal) NÃO foram cadastrados no eventos.json de propósito. Decisão do mantenedor (2026-11-21): cadastrar só quando o coletor rodar na Azure, usando-os como primeiro teste real do fluxo automático. Não cadastrar à mão antes disso.
- Jungle Fight 157 (28/11/2026): card anunciado e cadastrado à mão em 2026-11-21, só com a luta principal informada pelo mantenedor (Marcelo Medeiros x Agy Sardari, peso leve, disputa de cinturão). A fonte oficial (junglefc.com.br) ainda não mostrava o evento nessa data; o source_url continua sendo a home. Completado no mesmo dia: local (SEST SENAT, Itajaí), nacionalidade do Medeiros (Brasileiro) e fotos dos dois lutadores (uso autorizado). Os cartéis não existem na fonte e ficam null. Decisão do mantenedor: o source_url do Jungle Fight 157 não será atualizado, porque o site oficial não monta páginas dedicadas por evento; fica a home (junglefc.com.br). O dados.sql já foi colado no Supabase.

Decisões de 2026-12-03 (substituem, no que divergirem, o plano proposto acima):
- Gravação no Supabase sem a chave service_role: o papel coletor só pode executar a função upsert_evento (supabase/coletor.sql, já aplicado no Supabase). A regra que proíbe a service_role continua valendo.
- O coletor NUNCA apaga nada, nem em luta cancelada. Luta que sumiu, troca de adversário, resultado divergente, status que regride, transmissão que sumiu ou possível duplicado viram alerta em coletor_alertas, resolvido à mão. Evento que passa a cancelado tem o status atualizado e também gera alerta. Cada mudança fica em coletor_log.
- As regras de scripts/validar.js estão repetidas na função coletor_validar: mudou um, mudar o outro.
- eventos.json: a Function não mexe nele. Ele pode ficar desatualizado em relação ao banco e é atualizado depois pelo mantenedor com o Claude. Atenção: depois que o coletor começar a gravar, NÃO colar o dados.sql no Supabase (ele apaga e reinsere tudo); correções manuais usam SQL só do evento afetado.
- Organizações: automatizar UFC primeiro, depois PFL, ONE e KSW. Jungle Fight fica fora por ora. O mantenedor leu os termos de uso e informou que permitem.
- Azure: conta criada com crédito de teste de US$ 200 (cerca de 30 dias), assinatura "Azure subscription 1" ativa, orçamento com alerta de US$ 1 criado, Azure CLI instalado e az login feito. Nenhum recurso criado ainda.
- Senha do papel coletor: ainda não definida (o papel está sem login). Definir só quando a Function existir, direto no SQL Editor e nas configurações dela.

Decisões de 2026-12-05:
- REGRA do coletor: ele trata SÓ A LUTA PRINCIPAL (a única que o site mostra), ou seja, a primeira da página do evento. As outras lutas são ignoradas; as já gravadas no banco ficam intocadas. Qualquer ampliação precisa ser avisada com destaque e aprovada pelo mantenedor antes.
- Troca na luta principal gera o alerta luta_principal_divergente e nada muda nas lutas. Isso substitui a regra anterior de comparar o card inteiro.
- Custo: opção escolhida é construir e testar dentro do crédito de teste e decidir sobre o pay-as-you-go antes de ele acabar. A franquia gratuita não inclui a conta de armazenamento, e depois do upgrade não existe limite de gasto.
- scripts/coletor/simular-ufc.js monta os eventos da UFC e não grava nada (testado ao vivo e contra um Postgres local). Próximas etapas: senha do coletor e primeiro teste gravando; criar a Function; aviso por e-mail e pausa.
- O supabase/coletor.sql com a regra da luta principal já foi aplicado no Supabase, e a senha do papel coletor foi definida pelo mantenedor (só com ele).
- PRIMEIRA GRAVAÇÃO feita em 2026-12-05 com scripts/coletor/enviar-ufc.js: 8 processados, 0 rejeitados (4 eventos novos da UFC, incluindo os 3 que estavam reservados e o UFC 337 sem card; horário de 06/02/2027 corrigido). A partir daqui o banco está à frente do eventos.json: NÃO colar o dados.sql.
- Envio local: scripts/coletor/ tem package.json próprio (biblioteca pg; rodar npm install dentro da pasta) e supabase-ca.crt (certificado público do Supabase). Conexão pelo Session pooler com o usuário coletor.
- Pendente: o UFC de 05/12 gerou o alerta luta_principal_divergente (banco: Adesanya x Magomedov; UFC: Adesanya x Kopylov), a resolver à mão.

Decisões de 2026-12-07:
- Function semanal escrita (segundas, 12:00 UTC), SÓ SIMULAÇÃO, testada no computador chamando o código direto (2 min, 0 falhas). Falta testar dentro do runtime da Azure (exige Node 18+ e Azure Functions Core Tools; o computador tem Node 16).
- Custo: plano Flex Consumption, região East US. A franquia cobre as execuções; a conta de armazenamento fica fora dela (estimativa de centavos de dólar por mês, sem garantia de teto). O mantenedor vai levar os pontos ao stakeholder. Nenhum recurso criado.
- Stakeholder: o projeto precisa ser gratuito pelo menos durante a conta de teste (não fazer upgrade nesse período). Depois, ele avalia viabilizar US$ 1 e perguntou se dá para limitar a isso. Resposta: não há trava; pay-as-you-go não tem limite de gasto e o orçamento só avisa, com atraso de até cerca de um dia.
- ONE: o coletor pega a luta principal DE MMA (a primeira de MMA do card, mesmo que a luta principal do evento seja de outra modalidade). Evento sem luta de MMA não é cadastrado.
- A Function já sabe gravar (scripts/coletor/gravar.js, compartilhado com o enviar-ufc.js), DESLIGADA por padrão: só grava com a configuração COLETOR_GRAVAR=sim e a senha em COLETOR_SENHA. Para pausar, apagar COLETOR_GRAVAR. Falta o aviso por e-mail.
- RECURSOS CRIADOS na Azure (East US), no crédito de teste com limite de gasto ligado: grupo rg-fight-club, armazenamento stfightclube5e31f, Function Flex (Node 22, 512 MB) func-fightclub-coletor-e5e31f e o Application Insights dela. Apagar o grupo remove tudo.
- Publicada com a gravação DESLIGADA e testada na Azure: 8 eventos, 0 falhas, 123 s (a UFC aceitou o acesso). Agenda: segundas 12:00 UTC.
- Publicar de novo: zip com host.json, package.json, package-lock.json, ufc.js, simular-ufc.js, gravar.js, supabase-ca.crt e funcao/, enviado com az functionapp deployment source config-zip --build-remote true.
- 2026-12-10: GRAVAÇÃO LIGADA na Azure e testada (8 processados, 0 rejeitados; inseriu ufc-fn-2027-02-27). COLETOR_GRAVAR precisa ser exatamente "sim" em minúsculas; editar pelo portal com a página desatualizada já regravou "SIM" por cima.
- 2026-12-14: a Function rodou sozinha na segunda (9h de Brasília) e gravou 9 eventos. Custo medido até 14/12: R$ 0,22, quase tudo leituras do armazenamento (cerca de R$ 0,04 por dia, mesmo sem execução; não depende da gravação).
- Evento sem card é gravado como "UFC Fight Night" (sem "TBD x TBD"); quando o card sai, o nome provisório é trocado pelo título da página. Nome conferido à mão é mantido.
- PFL (2026-12-14, só simulação, fora da Function): a fonte aberta (pflmma.com/events, página do evento e do lutador) traz nome, local, horário, luta principal (1º par do JSON-LD, na ordem do card), cartel, envergadura e divisão. NÃO traz resultado, cinturão nem nacionalidade (o card completo vem de /ajax/, proibido pelo robots.txt, e não é usado): esses ficam manuais ou null. Horário de meia-noite no JSON-LD é marcador vazio e é ignorado. Evento da PFL que a lista marca como VIEW RESULTS e está agendado no banco passa a encerrado (sem resultado).
- 2026-12-15: a PFL entrou na Function (UFC e PFL na mesma execução semanal, com falha isolada por organização; o log mostra [UFC] e [PFL]). Testada na Azure com gravação ligada: 11 processados, 0 rejeitados; Khobar e Kigali passaram a encerrados, sem resultado. Fica manual na PFL: resultado, cinturão e nacionalidade.
- Decisão do mantenedor (2026-12-15): NÃO haverá job diário de resultados. O job semanal já grava os resultados dos eventos que passaram (atraso de até 7 dias; hoje só a UFC tem resultado na fonte aberta). ONE e KSW: investigar as fontes antes de construir. Custo: conferir e levar ao stakeholder antes de 02/01.
- Decisão do mantenedor (2026-12-15): o aviso por e-mail por falha da Function NÃO será feito (o stakeholder não achou interessante).
- ONE (2026-12-15, só simulação): a fonte aberta traz lista, horário em UTC, local, card com a modalidade de cada luta e o RESULTADO (selo WIN). Não traz cartel nem nacionalidade (null). Regra: evento cadastrado mantém a luta cadastrada se ela ainda estiver no card; evento novo usa a primeira luta de MMA; evento sem MMA não é cadastrado. Strawweight e Flyweight exigem o gênero pela biografia do lutador (se não for claro, o evento falha em vez de gravar errado). Atenção: no cadastro manual do ONE Samurai 6 a luta principal (Sawada x Nikolakakos) não aparece no card da página.
- 2026-12-15: a ONE entrou na Function (UFC, PFL e ONE na mesma execução semanal, com falha isolada por organização). Testada na Azure com gravação ligada: 11 processados, 0 rejeitados, 184 s; inseriu o ONE Samurai 7 (16/01/2027, Kholmirzaev x Wakamatsu, Peso Mosca, disputa de cinturão). ONE Fight Night 51 e ONE 174 ainda sem card de MMA: entram sozinhos quando houver. Falta só a KSW para as 4 organizações automatizadas (Jungle Fight segue manual).
- 2026-12-16 (decisão do mantenedor, muda a regra da KSW abaixo): o coletor da KSW passa a trazer o NOME COMPLETO e o RESULTADO da luta principal. Acha o perfil pelo sobrenome no sitemap-fighters.xml e confere que o perfil tem aquela luta (número do KSW) no histórico; nenhum ou mais de um perfil faz o evento falhar. Resultado só quando os dois perfis concordam; empate só se a fonte disser; no contest = sem resultado. Evento já cadastrado mantém os nomes do banco (o upsert_evento compara a dupla pelo nome: mandar outro nome geraria alerta). O ksw-125-2027-01-23-lesko-rozanski ficou gravado só com sobrenome (antes da mudança): corrigir à mão com SQL só desse evento, se quiser o nome completo.
- 2026-12-15 (decisão do mantenedor): a Function passa a rodar 2x por semana, segundas e sextas, 12:00 UTC (9h de Brasília). O cron é '0 0 12 * * 1,5' em scripts/coletor/funcao/agendamento.js. Publicada e conferida na Azure. O atraso máximo de um resultado cai de 7 para cerca de 4 dias. As execuções cabem na franquia gratuita; o custo medido vem do armazenamento, não das execuções. Onde este arquivo diz "semanal", leia "2x por semana".
- 2026-12-15: a KSW entrou na Function (UFC, PFL, ONE e KSW na mesma execução semanal). Fonte aberta kswmma.com (lista e página do evento; sem /apiksw). Só a luta principal, sem cartel nem nacionalidade (na entrada, só com sobrenome e sem resultado; veja a decisão de 2026-12-16). Categoria por tabela fixa e fuso pela cidade; o que não estiver na tabela faz o evento falhar. Publicada e testada na Azure com gravação ligada: inseriu o ksw-125-2027-01-23-lesko-rozanski. Agora as 4 organizações automatizadas estão completas (Jungle Fight segue manual).

Em aberto:
1. Medir o custo real depois de cerca de uma semana e decidir o que fazer antes do fim do teste (por volta de 02/01/2027).
3. Definir como trazer para o eventos.json os eventos que só existirem no banco.

### Próximos passos (retomar em 2026-12-16)

1. (FEITO em 2026-12-15, KSW na Function) KSW: investigar a fonte aberta (robots.txt, lista de eventos, página do evento, resultado), como foi feito com PFL e ONE. NÃO usar /apiksw (o robots.txt do KSW bloqueia). Construir kswmma.com em modo simulação (scripts/coletor/ksw.js, reaproveitando scripts/coletor/comum.js), testar com páginas salvas e ao vivo, e só depois pedir aprovação para incluir na Function.
2. Custo: levar ao stakeholder os números medidos (R$ 0,22 até 14/12, quase tudo leituras do armazenamento, cerca de R$ 0,04 por dia, projeção perto de R$ 1,20 por mês, ou cerca de US$ 0,20) e a resposta sobre o pay-as-you-go. O teste da Azure acaba por volta de 02/01/2027; sem upgrade a automação para (o site continua no ar, com dados manuais). Conferir no portal (Cost Management + Billing, Budgets) se o orçamento de US$ 1 tem alerta em 50%.
3. Conferir o cadastro manual do ONE Samurai 6: a luta principal cadastrada (Sawada x Nikolakakos) não aparece no card da página da ONE. Conferir também se Abevi x Dzhabrailov é mesmo a principal de MMA do ONE Fight Night 50 (a primeira de MMA da página é Cesar x Anh Do).
4. (FEITO em 2026-12-15, eventos.json sincronizado com o banco à mão; repetir quando precisar) Definir como trazer para o eventos.json o que só existe no banco (resultado do UFC 335, encerramento de PFL Khobar e Kigali, eventos novos da UFC e da ONE). Hoje o validador avisa sobre eventos agendados que já passaram e sobre last_updated antigo. Lembrete: NÃO colar o dados.sql no Supabase.
5. Resultados da PFL (Khobar e Kigali) e cinturão/nacionalidade da PFL: continuam manuais (a fonte aberta não traz).
6. (FEITO em 2026-12-15) Atualizar docs/arquitetura.md com a Azure Function, o Application Insights e o fluxo do coletor (regra do MVP3: atualizar os diagramas quando o fluxo dos dados muda).
7. (FEITO em 2026-12-15) Arrumação: workflow do Actions removido e develop levada para a main. O item 6 (docs/arquitetura.md com a Azure Function) também foi feito.
8. Lembretes de operação: publicar a Function de novo = zip com host.json, package.json, package-lock.json, ufc.js, simular-ufc.js, gravar.js, comum.js, pfl.js, one.js, ksw.js, supabase-ca.crt e funcao/, enviado com az functionapp deployment source config-zip --build-remote true. No portal, COLETOR_GRAVAR deve ser exatamente "sim"; atualizar a página (F5) antes de editar as variáveis.

## Fora dos MVPs (não implementar sem pedido)

Card completo detalhado, resultados ao vivo (durante o evento), favoritos, lembretes, notícias, busca por lutador.
