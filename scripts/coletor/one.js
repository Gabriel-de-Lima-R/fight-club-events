// Coletor da ONE Championship (MVP4): monta o que seria enviado à função upsert_evento.
// SÓ LÊ (site da ONE e API pública do Supabase). Não grava nada: quem grava é a Function.
// Uso: node scripts/coletor/one.js   (modo simulação; salva em scripts/coletor/saida/eventos-one.json)
//
// Fonte aberta (o robots.txt da ONE só bloqueia /wp-admin/):
//   - lista /events/: cartões com link, horário em UTC (data-timestamp), local e título
//   - página do evento: JSON-LD (nome, horário, local) e o card em blocos "event-matchup", com a modalidade
//     de cada luta no título e o selo WIN na foto do vencedor
//   - página do lutador: usada só para descobrir o gênero em categorias ambíguas (Strawweight e Flyweight)
//
// REGRA (mantenedor, 2026-12-15): o coletor trata SÓ UMA LUTA por evento, a luta principal DE MMA.
//   - Evento já cadastrado: mantém a luta cadastrada, se ela ainda estiver no card (mesmo que não seja a
//     primeira de MMA); se não estiver mais, usa a primeira de MMA e o banco gera um alerta.
//   - Evento novo: a primeira luta de MMA do card.
//   - Evento sem nenhuma luta de MMA (ex.: Friday Fights) não é cadastrado.
// NÃO existem na fonte aberta: cartel completo e nacionalidade. Ficam null.

const fs = require('fs');
const path = require('path');
const ufc = require('./ufc');
const { lerBanco, esperar, utc, semAcento, chaveNome, lutaPrincipal } = require('./comum');

const URL_LISTA = 'https://www.onefc.com/events/';
const SAIDA = path.join(__dirname, 'saida', 'eventos-one.json');
const ESPERA_MS = 6000; // o robots.txt da ONE não pede espera; mantemos uma pausa educada

// Divisões de MMA da ONE (os limites em libras são os da ONE, diferentes dos da UFC).
const DIVISOES = {
  atomweight: ['Peso Átomo', 115],
  strawweight: ['Peso Palha', 125],
  flyweight: ['Peso Mosca', 135],
  bantamweight: ['Peso Galo', 145],
  featherweight: ['Peso Pena', 155],
  lightweight: ['Peso Leve', 170],
  welterweight: ['Peso Meio-médio', 185],
  middleweight: ['Peso Médio', 205],
  'light heavyweight': ['Peso Meio-pesado', 225],
  heavyweight: ['Peso Pesado', 265],
};
// Nestas divisões a ONE tem lutas masculinas e femininas com o mesmo nome: o gênero vem da biografia.
const AMBIGUAS = ['strawweight', 'flyweight'];

// País (código ISO do JSON-LD) -> português. Código fora da lista faz o evento FALHAR.
const PAISES = {
  TH: 'Tailândia', JP: 'Japão', SG: 'Singapura', US: 'Estados Unidos', QA: 'Catar', CN: 'China', PH: 'Filipinas',
  MY: 'Malásia', ID: 'Indonésia', KR: 'Coreia do Sul', AU: 'Austrália', IN: 'Índia', AE: 'Emirados Árabes Unidos',
  GB: 'Reino Unido', BR: 'Brasil', VN: 'Vietnã', KH: 'Camboja', MM: 'Mianmar', BD: 'Bangladesh', SA: 'Arábia Saudita',
  FR: 'França', DE: 'Alemanha', ES: 'Espanha', IT: 'Itália', HK: 'Hong Kong', TW: 'Taiwan', MO: 'Macau',
};
const CIDADES = { Tokyo: 'Tóquio', Singapore: 'Singapura', Osaka: 'Osaka', Doha: 'Doha', Manila: 'Manila', Beijing: 'Pequim' };

// ---------- leitura do HTML ----------

function decodificar(texto) {
  return String(texto)
    .replace(/&#0?39;|&#8217;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;|&#038;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
const semTags = (html) => decodificar(html.replace(/<[^>]*>/g, ' '));

// Lista /events/: um cartão por evento. Layout diferente do esperado faz FALHAR.
function extrairLista(html) {
  // Cada evento da listagem é um "simple-post-card is-event" (o menu do topo repete só os próximos e não conta).
  const cartoes = html.split('<div class="simple-post-card is-event').slice(1);
  const eventos = [];
  for (const cartao of cartoes) {
    const link = cartao.match(/<a class="title" href="https:\/\/www\.onefc\.com\/events\/([a-z0-9-]+)\/?"/);
    const ts = cartao.match(/data-timestamp="(\d+)"/);
    if (!link || !ts) continue;
    eventos.push({ slug: link[1], starts_at: utc(Number(ts[1]) * 1000) });
  }
  if (eventos.length === 0 || eventos.length < cartoes.length) throw new Error('layout inesperado na lista de eventos da ONE');
  return eventos;
}

function lerJsonLd(html) {
  for (const m of html.matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
    let json;
    try {
      json = JSON.parse(m[1]);
    } catch (e) {
      continue;
    }
    const nos = Array.isArray(json['@graph']) ? json['@graph'] : [json];
    const evento = nos.find((n) => n['@type'] === 'Event' || n['@type'] === 'SportsEvent');
    if (evento) return evento;
  }
  return null;
}

// "Flyweight MMA World Championship" -> { divisao: 'flyweight', feminino: false, cinturao: 'world' }. Não MMA -> null.
function interpretarModalidade(titulo) {
  const t = semAcento(titulo).replace(/[^a-z' ]/g, ' ').replace(/\s+/g, ' ').trim();
  const m = t.match(/^(women'?s )?(.*?)\s*\bmma\b\s*(.*)$/);
  if (!m) return null;
  return {
    feminino: Boolean(m[1]),
    divisao: m[2].trim(),
    cinturao: /interim/.test(m[3]) ? 'interino' : /championship|title/.test(m[3]) ? 'cinturao' : null,
  };
}

// Card da página do evento: um bloco por luta, na ordem do card.
function extrairLutas(html) {
  const blocos = html.split('<div class="event-matchup').slice(1);
  return blocos.map((bloco) => {
    const titulo = bloco.match(/<div class="title">\s*([\s\S]*?)\s*<\/div>/);
    const nomes = bloco.match(/<tr class="vs">\s*<td>\s*<a [^>]*title="([^"]+)"[\s\S]*?<th>\s*VS\s*<\/th>\s*<td>\s*<a [^>]*title="([^"]+)"/);
    const faces = [...bloco.matchAll(/<a class="face face([12])"[^>]*href="https:\/\/www\.onefc\.com\/athletes\/([a-z0-9-]+)\/?"[\s\S]*?<div class="sticker([^"]*)">([\s\S]*?)<\/div>/g)];
    const lutadores = [1, 2].map((n) => {
      const f = faces.find((x) => x[1] === String(n));
      return f ? { slug: f[2], nome: nomes ? decodificar(nomes[n]) : null, selo: f[3] + ' ' + semTags(f[4]) } : null;
    });
    return { titulo: titulo ? semTags(titulo[1]) : '', lutadores };
  });
}

// Resultado a partir dos selos: WIN na foto de um lutador (1 ou 2) ou empate. Qualquer outra coisa: sem resultado.
function lerResultado(luta) {
  const [a, b] = luta.lutadores.map((l) => (l ? l.selo : ''));
  const venceu = (s) => /\bis-win\b/.test(s);
  if (venceu(a) && !venceu(b)) return { outcome: 'win', winner: 1 };
  if (venceu(b) && !venceu(a)) return { outcome: 'win', winner: 2 };
  if (/\bis-draw\b/.test(a) && /\bis-draw\b/.test(b)) return { outcome: 'draw', winner: null };
  return null;
}

function extrairEvento(html) {
  const e = lerJsonLd(html);
  if (!e) throw new Error('JSON-LD do evento não encontrado');
  const inicio = String(e.startDate || '');
  const horaVazia = /T00:00:00([+-]\d\d:\d\d|Z)$/.test(inicio);
  const loc = e.location || {};
  const end = loc.address || {};
  return {
    nome: decodificar(e.name || ''),
    starts_at: inicio && !horaVazia && !Number.isNaN(Date.parse(inicio)) ? utc(inicio) : null,
    local: { name: decodificar(loc.name || ''), cidade: decodificar(end.addressLocality || ''), pais: end.addressCountry || '' },
    lutas: extrairLutas(html),
  };
}

// Gênero pela biografia do lutador: só vale se uma contagem de pronomes for bem maior que a outra.
function extrairGenero(html) {
  const texto = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]*>/g, ' ');
  const ele = (texto.match(/\b(he|his|him)\b/gi) || []).length;
  const ela = (texto.match(/\b(she|her|hers)\b/gi) || []).length;
  if (ele >= 3 && ele >= 2 * ela) return 'masculino';
  if (ela >= 3 && ela >= 2 * ele) return 'feminino';
  return null;
}

// ---------- montagem dos eventos ----------

const slugDoSourceUrl = (url) => {
  const m = typeof url === 'string' && url.match(/\/events\/([^/?#]+)/);
  return m ? m[1] : null;
};
const slugTexto = (texto) => semAcento(texto).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const dataEmBrasilia = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const parDe = (nomes) => nomes.map(chaveNome).sort().join('|');

function lutaDoBanco(principal, resultado) {
  return {
    order: 1,
    card_section: 'main_event',
    weight_class: principal.weight_class,
    weight_limit_lbs: principal.weight_limit_lbs,
    fighters: principal.lutadores.map((l) => ({ name: l.name, nationality: null, record: null })),
    result: resultado,
  };
}

// Resultado da luta da página na ordem dos lutadores do banco (o winner acompanha a posição do banco).
function resultadoNaOrdemDoBanco(luta, principal) {
  const r = lerResultado(luta);
  if (!r || r.outcome === 'draw') return r;
  const vencedor = chaveNome(luta.lutadores[r.winner - 1].nome || '');
  const posicao = principal.lutadores.findIndex((l) => chaveNome(l.name) === vencedor);
  return posicao < 0 ? null : { outcome: 'win', winner: posicao + 1 };
}

// Luta nova: categoria pelo título e, se ambígua, gênero pela biografia dos dois lutadores.
async function montarLuta(luta, pegar) {
  const mod = interpretarModalidade(luta.titulo);
  if (!luta.lutadores.every((l) => l && l.nome)) throw new Error(`não consegui ler os dois lutadores de "${luta.titulo}"`);
  const base = DIVISOES[mod.divisao];
  if (!base) throw new Error(`categoria não reconhecida: "${luta.titulo}"`);

  let feminino = mod.feminino || mod.divisao === 'atomweight';
  if (!feminino && AMBIGUAS.includes(mod.divisao)) {
    // Luta de MMA da ONE é sempre entre lutadores do mesmo gênero: basta um identificado com segurança,
    // desde que o outro não contradiga. Nenhum identificado, ou contradição, faz o evento FALHAR.
    const generos = [];
    for (const l of luta.lutadores) generos.push(extrairGenero(await pegar(`https://www.onefc.com/athletes/${l.slug}/`)));
    const achados = [...new Set(generos.filter(Boolean))];
    if (achados.length !== 1) throw new Error(`gênero não identificado com segurança em "${luta.titulo}": conferir à mão`);
    feminino = achados[0] === 'feminino';
  }
  if (feminino && !['atomweight', 'strawweight'].includes(mod.divisao)) throw new Error(`categoria feminina não reconhecida: "${luta.titulo}"`);

  const cinturao = mod.cinturao === 'interino' ? ' · disputa de cinturão interino' : mod.cinturao ? ' · disputa de cinturão' : '';
  return {
    order: 1,
    card_section: 'main_event',
    weight_class: base[0] + (feminino ? ' feminino' : '') + cinturao,
    weight_limit_lbs: base[1],
    fighters: luta.lutadores.map((l) => ({ name: l.nome, nationality: null, record: null })),
    result: lerResultado(luta),
  };
}

function interpretarLocal(local) {
  const pais = PAISES[local.pais];
  if (!local.name || !local.cidade || !pais) throw new Error(`local não reconhecido: ${JSON.stringify(local)}`);
  return { name: local.name, city: CIDADES[local.cidade] || local.cidade, country: pais };
}

async function montarNovo(slug, d, pegar) {
  const mma = d.lutas.filter((l) => interpretarModalidade(l.titulo));
  if (mma.length === 0) return null; // sem MMA: não cadastra
  if (!d.starts_at) throw new Error('horário não informado na página (meia-noite): conferir à mão');
  const luta = await montarLuta(mma[0], pegar);
  const venue = interpretarLocal(d.local);
  const familias = luta.fighters.map((f) => slugTexto(f.name.split(' ').pop()));
  return {
    // Mesmo padrão dos ids cadastrados à mão (ex.: one-samurai-5-2026-11-18-pacio-yamakita).
    id: [/^one/.test(slug) ? slugTexto(slug) : `one-${slugTexto(slug)}`, dataEmBrasilia(d.starts_at), ...familias].join('-'),
    is_sample: false,
    organization: 'ONE',
    name: d.nome,
    starts_at: d.starts_at,
    status: luta.result ? 'completed' : 'scheduled',
    venue,
    broadcast: [],
    source_url: `https://www.onefc.com/events/${slug}/`,
    fights: [luta],
  };
}

// Evento já cadastrado: nome, local e transmissões conferidos à mão são mantidos.
async function montarExistente(nosso, d) {
  const principal = lutaPrincipal(nosso);
  const mma = d ? d.lutas.filter((l) => interpretarModalidade(l.titulo)) : [];
  let fights = principal ? [lutaDoBanco(principal, null)] : [];
  if (principal && mma.length) {
    const nossa = parDe(principal.lutadores.map((l) => l.name));
    const naPagina = mma.find((l) => l.lutadores.every(Boolean) && parDe(l.lutadores.map((x) => x.nome || '')) === nossa);
    if (naPagina) {
      fights[0].result = resultadoNaOrdemDoBanco(naPagina, principal);
    } else if (mma[0].lutadores.every((l) => l && l.nome)) {
      // A luta cadastrada saiu do card: manda a primeira de MMA, com a categoria do banco, e o banco só gera o alerta.
      fights[0].fighters = mma[0].lutadores.map((l) => ({ name: l.nome, nationality: null, record: null }));
    }
  }
  const evento = {
    id: nosso.id,
    is_sample: false,
    organization: 'ONE',
    name: nosso.name,
    starts_at: (d && d.starts_at) || utc(nosso.starts_at),
    status: nosso.status,
    venue: { name: nosso.venue_name, city: nosso.venue_city, country: nosso.venue_country },
    broadcast: nosso.event_broadcasts.map((b) => ({ name: b.name, type: b.type, url: b.url })),
    source_url: nosso.source_url,
    fights,
  };
  if (fights[0] && fights[0].result && nosso.status === 'scheduled') evento.status = 'completed';
  return { evento, mma: mma.length };
}

function descrever(evento, nosso) {
  const luta = evento.fights[0];
  const dupla = (l) => l.map((x) => x.name).join(' x ');
  if (!nosso) return [`NOVO: ${luta ? dupla(luta.fighters) : 'card a anunciar'} em ${evento.starts_at} (${evento.venue.city}, ${evento.venue.country}), ${luta.weight_class}`];
  const itens = [];
  if (utc(nosso.starts_at) !== evento.starts_at) itens.push(`data/hora: ${utc(nosso.starts_at)} -> ${evento.starts_at}`);
  if (nosso.status !== evento.status) itens.push(`status: ${nosso.status} -> ${evento.status}`);
  const principal = lutaPrincipal(nosso);
  if (luta && principal) {
    if (parDe(luta.fighters.map((x) => x.name)) !== parDe(principal.lutadores.map((x) => x.name))) {
      itens.push(`ALERTA, luta principal diferente (nada muda nas lutas): banco "${dupla(principal.lutadores)}", ONE "${dupla(luta.fighters)}"`);
    } else if (luta.result && !principal.result_outcome) {
      itens.push(`resultado: ${luta.result.outcome === 'draw' ? 'empate' : `venceu ${principal.lutadores[luta.result.winner - 1].name}`}`);
    }
  }
  return itens;
}

// Monta os eventos como seriam enviados ao upsert_evento. Não grava nada.
// O segundo parâmetro existe para testar sem acessar a ONE nem o banco.
async function montarEventos(log = console.log, { baixar = ufc.baixar, ler = lerBanco, pausa = esperar, agora = Date.now() } = {}) {
  const banco = await ler('events?select=*,event_broadcasts(*),fights(*,fight_fighters(*))&organization=eq.ONE');
  const porSlug = new Map(banco.map((e) => [slugDoSourceUrl(e.source_url), e]));

  let primeira = true;
  const pegar = async (url) => {
    if (!primeira) await pausa(ESPERA_MS);
    primeira = false;
    return baixar(url);
  };

  const lista = extrairLista(await pegar(URL_LISTA));
  const montados = [];
  const falhas = [];

  for (const site of lista) {
    const nosso = porSlug.get(site.slug);
    const futuro = new Date(site.starts_at).getTime() > agora;
    if (nosso) {
      const principal = lutaPrincipal(nosso);
      const semResultado = !principal || !principal.result_outcome;
      if (nosso.status === 'cancelled' || (!futuro && nosso.status === 'completed' && !semResultado)) continue;
    } else if (!futuro) {
      continue; // evento passado que nunca cadastramos não interessa
    }
    try {
      const d = extrairEvento(await pegar(`https://www.onefc.com/events/${site.slug}/`));
      let evento;
      if (nosso) {
        ({ evento } = await montarExistente(nosso, d));
      } else {
        evento = await montarNovo(site.slug, d, pegar);
        if (!evento) {
          log(`${site.slug}: sem luta de MMA no card, ignorado`);
          continue;
        }
      }
      montados.push(evento);
      const itens = descrever(evento, nosso);
      log(`${evento.id}: ${itens.length ? '' : 'sem mudança'}`);
      itens.forEach((i) => log(`    ${i}`));
    } catch (erro) {
      falhas.push(site.slug);
      log(`${site.slug}: FALHOU (${erro.message})`);
    }
  }
  return { montados, falhas };
}

async function main() {
  const { montados, falhas } = await montarEventos();
  fs.mkdirSync(path.dirname(SAIDA), { recursive: true });
  fs.writeFileSync(SAIDA, JSON.stringify(montados, null, 2) + '\n');
  console.log(`\nSIMULAÇÃO ONE: ${montados.length} evento(s) montado(s), ${falhas.length} falha(s). Nada foi gravado no banco.`);
  if (falhas.length) process.exitCode = 2;
}

if (require.main === module) {
  main().catch((erro) => {
    console.error('Falha na simulação da ONE:', erro.message);
    process.exit(2);
  });
}

module.exports = { montarEventos, extrairLista, extrairEvento, extrairLutas, lerResultado, interpretarModalidade, extrairGenero, DIVISOES };
