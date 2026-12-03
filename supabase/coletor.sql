-- Gravação do coletor automático (MVP4).
-- Rodar no painel do Supabase, depois do schema.sql: SQL Editor > New query > colar e executar.
-- Pode ser rodado de novo sem perder dados.
--
-- Regra principal: o coletor NUNCA apaga nada. O que exigiria apagar ou sobrescrever
-- (luta que sumiu, troca de adversário, resultado diferente) vira um alerta em
-- coletor_alertas, para ser resolvido à mão.
--
-- A senha do papel "coletor" NÃO fica neste arquivo. Depois de rodar, definir no SQL Editor
-- (sem salvar a consulta):  alter role coletor with login password '...';
-- Para pausar o coletor:    alter role coletor with nologin;

begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'coletor') then
    create role coletor nologin;
  end if;
end
$$;

-- Registro do que o coletor mudou, para poder desfazer.
create table if not exists public.coletor_log (
  id        bigint generated always as identity primary key,
  criado_em timestamptz not null default now(),
  event_id  text not null,
  acao      text not null check (acao in ('inserido', 'atualizado')),
  antes     jsonb,
  depois    jsonb not null
);

-- Pendências que precisam de uma pessoa. Marcar resolvido_em depois de tratar.
create table if not exists public.coletor_alertas (
  id           bigint generated always as identity primary key,
  criado_em    timestamptz not null default now(),
  event_id     text not null,
  tipo         text not null,
  mensagem     text not null,
  banco        jsonb,
  fonte        jsonb,
  resolvido_em timestamptz
);

-- RLS ligada e sem nenhuma política: a API pública não lê nem escreve aqui.
alter table public.coletor_log     enable row level security;
alter table public.coletor_alertas enable row level security;
revoke all on public.coletor_log, public.coletor_alertas from anon, authenticated;

-- Cria o alerta, a não ser que já exista um igual em aberto (o job roda várias vezes).
create or replace function public.coletor_alertar(
  p_event_id text, p_tipo text, p_mensagem text, p_banco jsonb, p_fonte jsonb
) returns void
language plpgsql
set search_path = ''
as $$
begin
  insert into public.coletor_alertas (event_id, tipo, mensagem, banco, fonte)
  select p_event_id, p_tipo, p_mensagem, p_banco, p_fonte
  where not exists (
    select 1 from public.coletor_alertas a
    where a.resolvido_em is null
      and a.event_id = p_event_id
      and a.tipo = p_tipo
      and a.banco is not distinct from p_banco
      and a.fonte is not distinct from p_fonte
  );
end
$$;

-- Foto do evento inteiro em JSON, usada no log (antes e depois).
create or replace function public.coletor_retrato(p_event_id text) returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'event', to_jsonb(e),
    'broadcast', coalesce((
      select jsonb_agg(to_jsonb(b) order by b.id)
      from public.event_broadcasts b where b.event_id = e.id), '[]'::jsonb),
    'fights', coalesce((
      select jsonb_agg(to_jsonb(f) || jsonb_build_object('fighters', (
               select jsonb_agg(to_jsonb(l) order by l.position)
               from public.fight_fighters l where l.fight_id = f.id))
             order by f."order")
      from public.fights f where f.event_id = e.id), '[]'::jsonb)
  )
  from public.events e where e.id = p_event_id
$$;

-- Identifica uma luta pela dupla de lutadores, em qualquer ordem.
create or replace function public.coletor_dupla(p_a text, p_b text) returns text
language sql
immutable
set search_path = ''
as $$
  select least(lower(btrim(p_a)), lower(btrim(p_b))) || ' x ' || greatest(lower(btrim(p_a)), lower(btrim(p_b)))
$$;

-- Trava: qualquer dado fora do formato rejeita o evento inteiro (nada é gravado).
-- Repete as regras de scripts/validar.js. Mudou lá, mudar aqui.
create or replace function public.coletor_validar(p jsonb) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_org     text := p->>'organization';
  v_dominio text;
  v_luta    jsonb;
  v_lutador jsonb;
  v_item    jsonb;
  v_res     jsonb;
  v_pos     integer := 0;
  v_campo   text;
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'o evento precisa ser um objeto';
  end if;
  if coalesce(p->>'id', '') !~ '^\S+$' then
    raise exception 'id vazio ou com espaços';
  end if;
  if p->'is_sample' is distinct from 'false'::jsonb then
    raise exception 'o coletor só grava evento real (is_sample: false)';
  end if;

  -- Jungle Fight fica fora da automação.
  v_dominio := case v_org
    when 'UFC' then 'ufc\.com(\.br)?'
    when 'PFL' then 'pflmma\.com'
    when 'ONE' then 'onefc\.com'
    when 'KSW' then 'kswmma\.com'
  end;
  if v_dominio is null then
    raise exception 'organização não permitida: %', v_org;
  end if;
  if coalesce(p->>'source_url', '') !~ ('^https://(www\.)?' || v_dominio || '/\S+$') then
    raise exception 'source_url precisa ser uma página oficial da organização';
  end if;

  if btrim(coalesce(p->>'name', '')) = '' then
    raise exception 'name vazio';
  end if;
  if coalesce(p->>'starts_at', '') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$' then
    raise exception 'starts_at precisa estar em UTC, terminando em Z';
  end if;
  if coalesce(p->>'status', '') not in ('scheduled', 'live', 'completed', 'cancelled', 'postponed') then
    raise exception 'status inválido';
  end if;
  if btrim(coalesce(p#>>'{venue,name}', '')) = '' then
    raise exception 'venue.name vazio';
  end if;

  if jsonb_typeof(p->'broadcast') is distinct from 'array' then
    raise exception 'broadcast precisa ser uma lista';
  end if;
  for v_item in select value from jsonb_array_elements(p->'broadcast') loop
    if btrim(coalesce(v_item->>'name', '')) = '' or coalesce(v_item->>'type', '') not in ('streaming', 'tv') then
      raise exception 'item de broadcast inválido';
    end if;
  end loop;

  if jsonb_typeof(p->'fights') is distinct from 'array' then
    raise exception 'fights precisa ser uma lista';
  end if;
  for v_luta in select value from jsonb_array_elements(p->'fights') with ordinality order by ordinality loop
    v_pos := v_pos + 1;
    if (v_luta->>'order') is distinct from v_pos::text then
      raise exception 'luta %: order fora de sequência', v_pos;
    end if;
    if coalesce(v_luta->>'card_section', '') not in ('main_event', 'co_main', 'main_card', 'prelims', 'early_prelims')
       or (v_pos = 1 and v_luta->>'card_section' <> 'main_event') then
      raise exception 'luta %: card_section inválido', v_pos;
    end if;
    if btrim(coalesce(v_luta->>'weight_class', '')) = '' then
      raise exception 'luta %: weight_class vazio', v_pos;
    end if;
    if jsonb_typeof(v_luta->'weight_limit_lbs') is distinct from 'number' then
      raise exception 'luta %: weight_limit_lbs precisa ser um número', v_pos;
    end if;
    if jsonb_typeof(v_luta->'fighters') is distinct from 'array' or jsonb_array_length(v_luta->'fighters') <> 2 then
      raise exception 'luta %: precisa ter 2 lutadores', v_pos;
    end if;
    for v_lutador in select value from jsonb_array_elements(v_luta->'fighters') loop
      if btrim(coalesce(v_lutador->>'name', '')) = '' then
        raise exception 'luta %: lutador sem nome', v_pos;
      end if;
      if jsonb_typeof(v_lutador->'record') = 'object' then
        foreach v_campo in array array['wins', 'losses', 'draws', 'no_contests'] loop
          if v_campo = 'no_contests' and (v_lutador#>>'{record,no_contests}') is null then
            continue;
          end if;
          if coalesce(v_lutador->'record'->>v_campo, '') !~ '^\d+$' then
            raise exception 'luta %: record.% inválido', v_pos, v_campo;
          end if;
        end loop;
      end if;
    end loop;
    v_res := v_luta->'result';
    if jsonb_typeof(v_res) is not null and jsonb_typeof(v_res) <> 'null' then
      if not coalesce(
           (v_res->>'outcome' = 'win' and v_res->>'winner' in ('1', '2'))
           or (v_res->>'outcome' = 'draw' and v_res->>'winner' is null), false) then
        raise exception 'luta %: result inválido', v_pos;
      end if;
    end if;
  end loop;

  if (select count(distinct public.coletor_dupla(f#>>'{fighters,0,name}', f#>>'{fighters,1,name}'))
      from jsonb_array_elements(p->'fights') f) <> v_pos then
    raise exception 'a mesma dupla aparece em duas lutas';
  end if;
end
$$;

-- Insere ou atualiza um evento, no formato de data/eventos.json. Sem nenhum delete.
-- Devolve: inserido, atualizado, sem_mudanca ou alerta (algo ficou pendente).
create or replace function public.upsert_evento(p_evento jsonb) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id         text := p_evento->>'id';
  v_antigo     public.events%rowtype;
  v_novo       boolean;
  v_antes      jsonb;
  v_depois     jsonb;
  v_item       jsonb;
  v_luta       jsonb;
  v_lutador    jsonb;
  v_res        jsonb;
  v_fight      public.fights%rowtype;
  v_fight_id   bigint;
  v_outcome    text;
  v_winner     smallint;
  v_invertida  boolean;
  v_conflito   boolean;
  v_alerta     boolean := false;
  v_encerrado  boolean;
  v_i          integer;
begin
  perform public.coletor_validar(p_evento);
  perform pg_advisory_xact_lock(hashtext(v_id));

  select * into v_antigo from public.events where id = v_id;
  v_novo := not found;

  if v_novo then
    -- Mesmo evento com outro id? Não duplica: avisa.
    if exists (
      select 1 from public.events e
      where e.source_url = p_evento->>'source_url'
         or (e.organization = p_evento->>'organization'
             and (e.starts_at at time zone 'UTC')::date
                 = ((p_evento->>'starts_at')::timestamptz at time zone 'UTC')::date)
    ) then
      perform public.coletor_alertar(v_id, 'possivel_duplicado',
        'Evento novo parece igual a um já cadastrado (mesma fonte ou mesma organização no mesmo dia). Não foi inserido.',
        null, p_evento);
      return 'alerta';
    end if;

    insert into public.events (id, is_sample, organization, name, starts_at, status,
                               venue_name, venue_city, venue_country, source_url)
    values (v_id, false, p_evento->>'organization', p_evento->>'name',
            (p_evento->>'starts_at')::timestamptz, p_evento->>'status',
            p_evento#>>'{venue,name}', p_evento#>>'{venue,city}', p_evento#>>'{venue,country}',
            p_evento->>'source_url');
  else
    if v_antigo.is_sample or v_antigo.organization <> p_evento->>'organization' then
      perform public.coletor_alertar(v_id, 'evento_incompativel',
        'O id já existe como exemplo ou de outra organização. Nada foi alterado.',
        to_jsonb(v_antigo), p_evento);
      return 'alerta';
    end if;
    v_antes := public.coletor_retrato(v_id);

    -- Evento encerrado ou cancelado não "volta" sozinho.
    if v_antigo.status in ('completed', 'cancelled') and p_evento->>'status' <> v_antigo.status then
      perform public.coletor_alertar(v_id, 'status_regrediu',
        'A fonte mostra outro status para um evento encerrado ou cancelado. O status foi mantido.',
        jsonb_build_object('status', v_antigo.status), jsonb_build_object('status', p_evento->>'status'));
      v_alerta := true;
    elsif p_evento->>'status' = 'cancelled' and v_antigo.status <> 'cancelled' then
      perform public.coletor_alertar(v_id, 'evento_cancelado',
        'O evento passou a cancelado. O status foi atualizado; confira o card e as transmissões.',
        jsonb_build_object('status', v_antigo.status), jsonb_build_object('status', 'cancelled'));
      v_alerta := true;
    end if;

    -- Valor ausente na fonte (null) nunca apaga o que já existe.
    update public.events set
      name          = p_evento->>'name',
      starts_at     = (p_evento->>'starts_at')::timestamptz,
      status        = case when status in ('completed', 'cancelled') then status else p_evento->>'status' end,
      venue_name    = p_evento#>>'{venue,name}',
      venue_city    = coalesce(p_evento#>>'{venue,city}', venue_city),
      venue_country = coalesce(p_evento#>>'{venue,country}', venue_country),
      source_url    = p_evento->>'source_url'
    where id = v_id;
  end if;

  -- Transmissões: acrescenta e atualiza. A que sumiu da fonte é mantida e avisada.
  for v_item in select value from jsonb_array_elements(p_evento->'broadcast') loop
    update public.event_broadcasts set
      type = v_item->>'type',
      url  = coalesce(v_item->>'url', url)
    where event_id = v_id and lower(name) = lower(v_item->>'name');
    if not found then
      insert into public.event_broadcasts (event_id, name, type, url)
      values (v_id, v_item->>'name', v_item->>'type', v_item->>'url');
    end if;
  end loop;

  for v_item in
    select to_jsonb(b) from public.event_broadcasts b
    where b.event_id = v_id
      and not exists (select 1 from jsonb_array_elements(p_evento->'broadcast') n
                      where lower(n->>'name') = lower(b.name))
  loop
    perform public.coletor_alertar(v_id, 'transmissao_sumiu',
      'Uma transmissão cadastrada não aparece mais na fonte. Foi mantida.',
      v_item - 'id', p_evento->'broadcast');
    v_alerta := true;
  end loop;

  -- Card: se alguma luta cadastrada não aparece com a mesma dupla (sumiu ou trocou
  -- de adversário), nenhuma luta do evento é tocada.
  select exists (
    select 1 from public.fights f
    where f.event_id = v_id
      and not exists (
        select 1 from jsonb_array_elements(p_evento->'fights') n
        where public.coletor_dupla(n#>>'{fighters,0,name}', n#>>'{fighters,1,name}') = (
          select public.coletor_dupla(min(l.name) filter (where l.position = 1),
                                      min(l.name) filter (where l.position = 2))
          from public.fight_fighters l where l.fight_id = f.id))
  ) into v_conflito;

  if v_conflito then
    perform public.coletor_alertar(v_id, 'card_divergente',
      'Há luta cadastrada que sumiu ou trocou de adversário na fonte. Nenhuma luta deste evento foi alterada.',
      v_antes->'fights', p_evento->'fights');
    v_alerta := true;
  else
    v_encerrado := not v_novo and v_antigo.status = 'completed';

    -- Libera as posições para reordenar sem repetir (event_id, order).
    update public.fights set "order" = "order" + 1000 where event_id = v_id;

    for v_luta in select value from jsonb_array_elements(p_evento->'fights') loop
      select f.* into v_fight from public.fights f
      where f.event_id = v_id
        and public.coletor_dupla(v_luta#>>'{fighters,0,name}', v_luta#>>'{fighters,1,name}') = (
          select public.coletor_dupla(min(l.name) filter (where l.position = 1),
                                      min(l.name) filter (where l.position = 2))
          from public.fight_fighters l where l.fight_id = f.id);

      v_res := v_luta->'result';
      v_outcome := v_res->>'outcome';
      v_winner := (v_res->>'winner')::smallint;

      if not found then
        insert into public.fights (event_id, "order", card_section, weight_class, weight_limit_lbs,
                                   result_outcome, result_winner)
        values (v_id, (v_luta->>'order')::integer, v_luta->>'card_section', v_luta->>'weight_class',
                (v_luta->>'weight_limit_lbs')::numeric::integer, v_outcome, v_winner)
        returning id into v_fight_id;

        for v_i in 1..2 loop
          v_lutador := v_luta->'fighters'->(v_i - 1);
          insert into public.fight_fighters (fight_id, fighter_id, position, name, nationality,
                                             wins, losses, draws, no_contests, height_ft, reach_in)
          values (v_fight_id,
                  -- Reaproveita o cadastro (e a foto) só com nome idêntico e único.
                  (select min(g.id) from public.fighters g
                   where lower(g.name) = lower(btrim(v_lutador->>'name')) having count(*) = 1),
                  v_i, btrim(v_lutador->>'name'), v_lutador->>'nationality',
                  (v_lutador#>>'{record,wins}')::integer, (v_lutador#>>'{record,losses}')::integer,
                  (v_lutador#>>'{record,draws}')::integer, (v_lutador#>>'{record,no_contests}')::integer,
                  (v_lutador->>'height_ft')::numeric, (v_lutador->>'reach_in')::numeric);
        end loop;
      else
        -- A fonte pode listar a dupla na ordem inversa: o vencedor acompanha a posição do banco.
        select lower(l.name) <> lower(btrim(v_luta#>>'{fighters,0,name}')) into v_invertida
        from public.fight_fighters l where l.fight_id = v_fight.id and l.position = 1;
        if v_invertida and v_winner is not null then
          v_winner := 3 - v_winner;
        end if;

        -- Resultado já gravado nunca é sobrescrito.
        if v_fight.result_outcome is not null and v_outcome is not null
           and (v_fight.result_outcome <> v_outcome or v_fight.result_winner is distinct from v_winner) then
          perform public.coletor_alertar(v_id, 'resultado_divergente',
            'A fonte mostra um resultado diferente do gravado. O gravado foi mantido.',
            to_jsonb(v_fight) - 'order',
            jsonb_build_object('fight', v_luta, 'winner_na_posicao_do_banco', v_winner));
          v_alerta := true;
        end if;

        update public.fights set
          "order"          = (v_luta->>'order')::integer,
          card_section     = v_luta->>'card_section',
          weight_class     = v_luta->>'weight_class',
          weight_limit_lbs = (v_luta->>'weight_limit_lbs')::numeric::integer,
          result_outcome   = coalesce(result_outcome, v_outcome),
          result_winner    = case when result_outcome is null then v_winner else result_winner end
        where id = v_fight.id;

        -- O cartel é o daquele evento: depois da luta, não muda mais.
        if not v_encerrado and v_fight.result_outcome is null and p_evento->>'status' = 'scheduled' then
          for v_lutador in select value from jsonb_array_elements(v_luta->'fighters') loop
            update public.fight_fighters set
              nationality = coalesce(v_lutador->>'nationality', nationality),
              wins        = coalesce((v_lutador#>>'{record,wins}')::integer, wins),
              losses      = coalesce((v_lutador#>>'{record,losses}')::integer, losses),
              draws       = coalesce((v_lutador#>>'{record,draws}')::integer, draws),
              no_contests = coalesce((v_lutador#>>'{record,no_contests}')::integer, no_contests),
              height_ft   = coalesce((v_lutador->>'height_ft')::numeric, height_ft),
              reach_in    = coalesce((v_lutador->>'reach_in')::numeric, reach_in)
            where fight_id = v_fight.id and lower(name) = lower(btrim(v_lutador->>'name'));
          end loop;
        end if;
      end if;
    end loop;
  end if;

  v_depois := public.coletor_retrato(v_id);
  if v_novo or v_antes is distinct from v_depois then
    insert into public.coletor_log (event_id, acao, antes, depois)
    values (v_id, case when v_novo then 'inserido' else 'atualizado' end, v_antes, v_depois);
  end if;

  return case
    when v_alerta then 'alerta'
    when v_novo then 'inserido'
    when v_antes is distinct from v_depois then 'atualizado'
    else 'sem_mudanca'
  end;
end
$$;

-- O papel "coletor" não tem acesso direto a nenhuma tabela: só pode chamar upsert_evento.
revoke all on function public.coletor_alertar(text, text, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.coletor_retrato(text)     from public, anon, authenticated;
revoke all on function public.coletor_dupla(text, text) from public, anon, authenticated;
revoke all on function public.coletor_validar(jsonb)    from public, anon, authenticated;
revoke all on function public.upsert_evento(jsonb)      from public, anon, authenticated;
grant usage on schema public to coletor;
grant execute on function public.upsert_evento(jsonb) to coletor;

commit;
