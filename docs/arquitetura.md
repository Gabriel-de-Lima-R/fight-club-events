# Arquitetura do Fight Club

Os diagramas estão em Mermaid, e o GitHub os desenha direto na página. Este documento descreve a arquitetura do site e é atualizado sempre que uma mudança altera o esquema do banco ou o caminho dos dados.

## 1. Contexto: quem usa o site e de onde vêm os dados

```mermaid
flowchart LR
    visitante(["Visitante<br/>(celular ou computador, sem login)"])
    mantenedor(["Mantenedor<br/>(confere os dados e corrige à mão)"])

    subgraph fc ["Fight Club"]
        site["Site estático<br/>agenda e calendário (com o resultado das lutas passadas)"]
    end

    coletor["Coletor automático<br/>(Azure Function semanal)"]
    fontes[("Fontes oficiais<br/>UFC, PFL, ONE, KSW e Jungle Fight")]
    fotos[("Fotos com licença livre<br/>(ex.: Wikimedia Commons)<br/>ou autorizadas pelo autor")]

    visitante -->|"abre o site"| site
    mantenedor -->|"confere os dados e os resultados"| fontes
    mantenedor -->|"escolhe fotos e anota o crédito"| fotos
    mantenedor -->|"atualiza"| site
    coletor -->|"lê UFC, PFL, ONE e KSW"| fontes
    coletor -->|"grava eventos e resultados"| site
```

- O site não tem login e não cobra nada de ninguém. Desde o MVP4 o projeto tem uma Azure Function, que roda uma vez por semana e atualiza os dados sozinha.
- As fontes oficiais não são consultadas pelo site. Quem as lê é o coletor (UFC, PFL, ONE e KSW) e o mantenedor (principalmente o Jungle Fight, que continua manual).
- Só entram fotos de lutadores com licença livre ou com permissão por escrito do dono dos direitos, sempre com crédito. A prova da permissão fica com o mantenedor, fora do repositório.

## 2. Contêineres: as peças do sistema

```mermaid
flowchart TB
    visitante(["Visitante"])

    subgraph vercel ["Vercel (plano gratuito)"]
        estaticos["Arquivos estáticos<br/>index.html, css/, js/app.js, js/calendario.js, fonts/"]
        fotos["images/lutadores/<br/>(fotos WebP)"]
        json["data/eventos.json e data/lutadores.json<br/>(fallback)"]
    end

    subgraph supabase ["Supabase (plano gratuito)"]
        api["API REST pública<br/>(somente leitura, RLS)"]
        banco[("PostgreSQL<br/>events, event_broadcasts, fights,<br/>fight_fighters, fighters")]
        api --- banco
    end

    subgraph maquina ["Máquina do mantenedor"]
        editor["Editor de código"]
        validar["scripts/validar.js<br/>(também roda no pre-commit)"]
        gerar["scripts/gerar-sql.js"]
        dadossql["supabase/dados.sql<br/>(legado, não é mais usado)"]
    end

    subgraph azure ["Azure (crédito de teste; Flex Consumption, East US)"]
        funcao["Function (2x por semana)<br/>segundas e sextas, 12:00 UTC<br/>(UFC, PFL, ONE e KSW)"]
        insights["Application Insights<br/>(logs da Function)"]
        funcao -.-> insights
    end

    fontesoficiais[("Sites oficiais<br/>ufc.com.br, pflmma.com,<br/>onefc.com, kswmma.com")]
    github[("GitHub<br/>branches develop e main")]

    visitante -->|"1. carrega a página"| estaticos
    estaticos -->|"2. fetch (8 s de limite)"| api
    estaticos -.->|"3. se o Supabase falhar"| json
    estaticos -->|"4. exibe as fotos"| fotos

    editor -->|"edita"| json
    editor -->|"adiciona o recorte em WebP"| fotos
    json --> validar
    json --> gerar --> dadossql
    editor -->|"SQL só do evento afetado<br/>(SQL Editor)"| banco
    funcao -->|"lê as páginas"| fontesoficiais
    funcao -->|"papel coletor:<br/>só executa upsert_evento"| banco
    editor -->|"git push"| github
    github -->|"deploy automático<br/>(a partir da main)"| vercel
```

Como o site carrega os dados ([js/app.js](../js/app.js)):

1. Tenta o Supabase (`events` com `event_broadcasts` e `fights`, e cada luta com `fight_fighters` e `fighters`, numa só consulta). O limite é de 8 segundos.
2. Se o Supabase estiver pausado, demorar ou devolver zero eventos, usa `data/eventos.json` e `data/lutadores.json`. O JSON pode estar um pouco atrás do banco, por isso é sincronizado de tempos em tempos.
3. A data de "última atualização" vem do JSON, porque não está no banco.
4. As fotos vêm sempre da Vercel, nunca do Supabase. Por isso continuam aparecendo mesmo com o banco pausado, e não gastam o espaço do plano gratuito dele.

Como os dados chegam ao banco (desde o MVP4):

1. **Coletor automático (Azure Function).** Toda segunda e sexta às 12:00 UTC (9h de Brasília) a Function lê as fontes abertas de UFC, PFL, ONE e KSW, monta só a **luta principal** de cada evento e chama a função `upsert_evento` do banco. Cada organização roda isolada: se uma falhar, as outras seguem. O código fica em `scripts/coletor/` (`ufc.js` via `simular-ufc.js`, `pfl.js`, `one.js`, `ksw.js`, `gravar.js`, `comum.js` e `funcao/`). A Function só grava com a configuração `COLETOR_GRAVAR=sim`; para pausar, basta apagá-la.
2. **O que o banco faz.** `upsert_evento` ([supabase/coletor.sql](../supabase/coletor.sql)) valida o evento (as mesmas regras do `validar.js`), insere e atualiza, **nunca apaga**, guarda cada mudança em `coletor_log` e cria alertas em `coletor_alertas` (luta principal divergente, resultado divergente, status que regride, transmissão que sumiu). Os alertas são resolvidos à mão.
3. **Jungle Fight e o que o coletor não traz** (resultado e cinturão da PFL, por exemplo) continuam manuais, por SQL só do evento afetado.
4. **JSON.** O banco é a fonte da verdade. `data/eventos.json` e `data/lutadores.json` são o fallback do site e são sincronizados com o banco depois, à mão (com o Claude), seguidos do validador. O `dados.sql` não é mais gerado nem colado, porque apagaria e reinsere tudo, passando por cima do que o coletor gravou.
5. **Fotos.** Só o recorte quadrado de 256 px em WebP, com o nome em minúsculas, fica em `images/lutadores/`; o original não é guardado no projeto, e o validador avisa se sobrar algum arquivo que não esteja em `lutadores.json`.

Segurança: a chave publicável do Supabase fica no código. A RLS só permite leitura para o acesso anônimo. A senha do banco e a chave service_role nunca entram no repositório. A Function usa o papel `coletor`, que só pode executar `upsert_evento`; a senha dele fica só nas configurações da Function (`COLETOR_SENHA`) e com o mantenedor.

Custo: o site (Vercel) e o banco (Supabase) são gratuitos. A Function roda no crédito de teste da Azure; a conta de armazenamento dela custa centavos por mês e não tem teto de gasto depois do upgrade. O teste acaba por volta de 02/01/2027.

## 3. Modelo de dados

Fonte: [supabase/schema.sql](../supabase/schema.sql) e, para as duas tabelas do coletor, [supabase/coletor.sql](../supabase/coletor.sql). Essas duas têm RLS ligada e nenhuma política: a API pública não lê nem escreve nelas.

```mermaid
erDiagram
    events ||--o{ event_broadcasts : "tem"
    events ||--o{ fights : "tem"
    fights ||--|{ fight_fighters : "tem 2"
    fighters |o--o{ fight_fighters : "aparece em"
    events ||--o{ coletor_log : "mudanças do coletor"
    events ||--o{ coletor_alertas : "pendências do coletor"

    events {
        text id PK
        boolean is_sample
        text organization "UFC, PFL, ONE, KSW ou JUNGLE"
        text name
        timestamptz starts_at
        text status
        text venue_name
        text venue_city
        text venue_country
        text source_url
    }
    event_broadcasts {
        bigint id PK
        text event_id FK
        text name
        text type "streaming ou tv"
        text url
    }
    fights {
        bigint id PK
        text event_id FK
        int order "unico por evento"
        text card_section
        text weight_class
        int weight_limit_lbs
        text result_outcome "win ou draw (null = sem resultado conferido)"
        smallint result_winner "1 ou 2 (null no empate)"
    }
    fight_fighters {
        bigint id PK
        bigint fight_id FK
        text fighter_id FK "identificador fixo do lutador"
        smallint position "1 ou 2"
        text name
        text nationality
        int wins
        int losses
        int draws
        int no_contests
        numeric height_ft
        numeric reach_in
    }
    coletor_log {
        bigint id PK
        timestamptz criado_em
        text event_id "sem FK: o log sobrevive ao evento"
        text acao "inserido ou atualizado"
        jsonb antes "retrato do evento antes (para desfazer)"
        jsonb depois
    }
    coletor_alertas {
        bigint id PK
        timestamptz criado_em
        text event_id
        text tipo "ex.: luta_principal_divergente"
        text mensagem
        jsonb banco
        jsonb fonte
        timestamptz resolvido_em "null = pendente"
    }
    fighters {
        text id PK "ex.: charles-oliveira"
        text name
        text photo_path "images/lutadores/arquivo.webp (null = iniciais)"
        text photo_author "nome do autor (null quando só há permissão)"
        text photo_license "ex.: CC BY-SA 4.0 ou Uso autorizado pelo autor"
        text photo_license_url
        text photo_source_url "origem da foto (null quando só há permissão)"
    }
```

Decisões de modelagem:

- **Resultado dentro de `fights`**: como cada luta tem no máximo um resultado, colunas na própria tabela evitam um JOIN a mais. `result_outcome` nulo significa "ainda sem resultado conferido" (o site mostra o selo "Não atualizado"). Só se guarda quem venceu ou se empatou: sem método, round nem tempo. Luta cancelada e luta sem resultado (no contest) ficam sem resultado.
- **Eventos sem card**: um evento com o card ainda não anunciado existe em `events` sem nenhuma linha em `fights`. O site mostra "Card a anunciar" e o validador aceita `fights` vazio. Nunca se inventam lutadores.
- **Cartel em `fight_fighters`**: `wins`, `losses` e os demais ficam na linha do lutador porque são o cartel **naquele evento**.
- **`fight_fighters` mantém `name`**: serve de reserva caso o lutador não tenha registro em `fighters`. `fighter_id` pode ser nulo para lutadores ainda sem cadastro (por isso a relação com `fighters` é opcional no diagrama).
- **Fotos no repositório**: `fighters` guarda só o caminho e o crédito. O arquivo fica em `images/lutadores/`, em WebP, quadrado, com cerca de 256 px e até 30 KB. Lutador sem foto conferida aparece com as iniciais. A foto vem de licença livre (ex.: Wikimedia Commons) ou, sem ela, de permissão por escrito do dono dos direitos; nesse caso a licença fica "Uso autorizado pelo autor" e `photo_license_url`, `photo_author` e `photo_source_url` podem ficar nulos. Por enquanto, só as lutas principais dos próximos eventos têm foto. O banco recusa foto sem crédito (regra `fighters_foto_com_credito`). O crédito aparece no `title` da foto, na lista da aba Sobre e, para licença livre, também no destaque do topo.
- **JSON espelha o banco** (com um pequeno atraso): `data/eventos.json` tem `result` nas lutas e `fighter_id` nos lutadores. `data/lutadores.json` tem os dados de `fighters`.
- **Coletor nunca apaga**: tudo o que ele muda fica em `coletor_log` (com o antes, para desfazer) e o que exige decisão humana vira linha em `coletor_alertas`. `fight_fighters` e `fights` do coletor só trazem a luta principal (`order` 1).
