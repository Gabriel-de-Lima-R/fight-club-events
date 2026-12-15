// Coletor da KSW (MVP4): monta o que seria enviado à função upsert_evento.
// SÓ LÊ (site da KSW e API pública do Supabase). Não grava nada: quem grava é a Function (quando a KSW entrar nela).
// Uso: node scripts/coletor/ksw.js   (modo simulação; salva em scripts/coletor/saida/eventos-ksw.json)
//
// Fonte aberta (o robots.txt da KSW bloqueia /admin, /apiksw e /laravel-filemanager; o /apiksw NÃO é usado):
//   - lista /en/events: um cartão por evento, com link, nome e data (DD-MM-AAAA)
//   - página do evento /en/event/<slug>: nome, título da luta principal (ex.: "KSW LIGHTWEIGHT TITLE"),
//     os dois SOBRENOMES da luta principal, data e hora LOCAL, local ("Arena, Cidade") e os botões de transmissão
//
// REGRA (mantenedor, 2026-12-15): o coletor trata SÓ A LUTA PRINCIPAL e os lutadores ficam só com o SOBRENOME,
// como a página mostra. Não existem na fonte aberta (ficam null): nome completo, cartel e nacionalidade.
// O RESULTADO também fica de fora: só sairia do perfil do lutador, que exigiria o nome completo.
// Evento já cadastrado: nome, local e transmissões conferidos à mão são mantidos; só data/hora e status são atualizados.

const fs = require('fs');
const path = require('path');
const ufc = require('./ufc');
const { lerBanco, esperar, utc, semAcento, chaveNome, lutaPrincipal } = require('./comum');

const URL_LISTA = 'https://www.kswmma.com/en/events';
const URL_EVENTO = 'https://www.kswmma.com/en/event/';
const SAIDA = path.join(__dirname, 'saida', 'eventos-ksw.json');
const ESPERA_MS = 6000; // o robots.txt da KSW não pede espera; mantemos uma pausa educada
const MARGEM_ENCERRAR_MS = 6 * 60 * 60 * 1000; // evento só passa a encerrado 6 h depois do início

// Categorias da KSW (limites em libras). Categoria fora da lista faz o evento FALHAR.
const DIVISOES = {
  flyweight: ['Peso Mosca', 125],
  bantamweight: ['Peso Galo', 135],
  featherweight: ['Peso Pena', 145],
  lightweight: ['Peso Leve', 155],
  welterweight: ['Peso Meio-médio', 170],
  middleweight: ['Peso Médio', 185],
  'light heavyweight': ['Peso Meio-pesado', 205],
  heavyweight: ['Peso Pesado', 265],
};
const FEMININAS = ['strawweight', 'flyweight', 'bantamweight', 'featherweight'];
const DIVISOES_FEMININAS = { strawweight: ['Peso Palha', 115] };

// Cidades conhecidas: país em português e fuso. Cidade fora da lista faz o evento FALHAR (o horário local
// só vira UTC com segurança sabendo o fuso). Poloneses e tchecos usam o mesmo fuso (Europa Central).
const CIDADES = {
  warszawa: ['Polônia', 'Europe/Warsaw'], gliwice: ['Polônia', 'Europe/Warsaw'], szczecin: ['Polônia', 'Europe/Warsaw'],
  kalisz: ['Polônia', 'Europe/Warsaw'], radom: ['Polônia', 'Europe/Warsaw'], gdynia: ['Polônia', 'Europe/Warsaw'],
  rzeszow: ['Polônia', 'Europe/Warsaw'], lodz: ['Polônia', 'Europe/Warsaw'], krakow: ['Polônia', 'Europe/Warsaw'],
  gdansk: ['Polônia', 'Europe/Warsaw'], lublin: ['Polônia', 'Europe/Warsaw'], katowice: ['Polônia', 'Europe/Warsaw'],
  wroclaw: ['Polônia', 'Europe/Warsaw'], poznan: ['Polônia', 'Europe/Warsaw'], torun: ['Polônia', 'Europe/Warsaw'],
  liberec: ['Tchéquia', 'Europe/Prague'], ostrava: ['Tchéquia', 'Europe/Prague'], praga: ['Tchéquia', 'Europe/Prague'],
  prague: ['Tchéquia', 'Europe/Prague'], brno: ['Tchéquia', 'Europe/Prague'],
};

// ---------- leitura do HTML ----------

function decodificar(texto) {
  return String(texto)
    .replace(/&#0?39;|&#8217;|&apos;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;|&#038;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&oacute;/g, 'ó')
    .replace(/&Scaron;/g, 'Š')
    .replace(/\s+/g, ' ')
    .trim();
}
const semTags = (html) => decodificar(html.replace(/<[^>]*>/g, ' '));

// Lista /en/events: um cartão por evento (link /en/event/<slug>, nome e data). Layout diferente FALHA.
function extrairLista(html) {
  const cartoes = html.split('<div class="col-md-6 mt-5">').slice(1);
  const eventos = [];
  for (const cartao of cartoes) {
    const link = cartao.match(/<a href="https:\/\/www\.kswmma\.com\/en\/event\/([a-z0-9-]+)"/);
    const data = cartao.match(/(\d\d)-(\d\d)-(\d{4})/);
    if (!link || !data) continue;
    eventos.push({ slug: link[1], dia: `${data[3]}-${data[2]}-${data[1]}` });
  }
  if (eventos.length === 0 || eventos.length < cartoes.length) throw new Error('layout inesperado na lista de eventos da KSW');
  return eventos;
}

// Página do evento. Qualquer campo que não estiver no formato esperado FALHA (nunca chuta).
function extrairEvento(html) {
  const nome = html.match(/<h1 class="countdown-gala-name">\s*([\s\S]*?)\s*<\/h1>/);
  const subtitulo = html.match(/<div class="countdown-subtitle">\s*<strong>\s*([\s\S]*?)\s*<\/strong>/);
  const nomes = [...html.matchAll(/<h3 class="title-player">\s*([\s\S]*?)\s*<\/h3>/g)].map((m) => semTags(m[1]));
  const hora = html.match(/<b>\s*(\d{4})-(\d\d)-(\d\d)\s*\|\s*(\d\d):(\d\d)\s*<\/b>\s*<\/div>\s*<div[^>]*>\s*([^<]*?)\s*<\/div>/);
  if (!nome || !hora) throw new Error('página do evento fora do formato esperado');
  const botoes = [...html.matchAll(/<a class="btn button-ppv[^"]*" href="\s*([^"]*?)\s*"[^>]*>\s*<span[^>]*>([\s\S]*?)<\/span>/g)]
    .map((m) => ({ nome: semTags(m[2]), url: decodificar(m[1]) }));
  return {
    nome: semTags(nome[1]),
    titulo: subtitulo ? semTags(subtitulo[1]) : '',
    sobrenomes: nomes,
    local_data: { ano: hora[1], mes: hora[2], dia: hora[3], hora: hora[4], minuto: hora[5] },
    local: decodificar(hora[6]),
    botoes,
  };
}

// ---------- conversões ----------

// Hora local de um fuso -> UTC (procura o instante cujo relógio local no fuso bate com o informado).
function localParaUtc(d, fuso) {
  const alvo = Date.UTC(d.ano, d.mes - 1, d.dia, d.hora, d.minuto);
  const formato = new Intl.DateTimeFormat('en-CA', { timeZone: fuso, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const relogio = (ms) => {
    const p = Object.fromEntries(formato.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  };
  // O deslocamento do fuso é o mesmo perto do alvo; dois passos resolvem inclusive a troca de horário de verão.
  let ms = alvo - (relogio(alvo) - alvo);
  ms = alvo - (relogio(ms) - ms);
  return utc(ms);
}

// "KSW LIGHTWEIGHT TITLE" -> { divisao, feminino, cinturao }. Sem categoria reconhecida: null.
function interpretarTitulo(titulo) {
  const t = semAcento(titulo).replace(/[^a-z' ]/g, ' ').replace(/\s+/g, ' ').trim();
  const m = t.match(/^ksw\s+(women'?s\s+)?(.*?)\s*(interim\s+)?(title|championship)?$/);
  if (!m) return null;
  const divisao = m[2].trim();
  const feminino = Boolean(m[1]);
  const tabela = feminino ? { ...DIVISOES_FEMININAS, ...Object.fromEntries(FEMININAS.map((d) => [d, DIVISOES[d]]).filter((x) => x[1])) } : DIVISOES;
  if (!tabela[divisao]) return null;
  return { divisao, feminino, base: tabela[divisao], cinturao: m[4] ? (m[3] ? 'interino' : 'cinturao') : null };
}

const capitalizar = (texto) =>
  texto.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, sep, letra) => sep + letra.toUpperCase());
// Só passa para maiúsculas/minúsculas se a fonte veio TODA em maiúsculas.
const arrumarCaixa = (texto) => (texto === texto.toUpperCase() ? capitalizar(texto) : texto);

function transmissoes(botoes) {
  return botoes.map((b) => {
    const chave = semAcento(b.nome).replace(/[^a-z]/g, '');
    if (chave === 'kswtv') return { name: 'KSWTV', type: 'streaming', url: 'https://kswtv.com/' };
    if (chave === 'canal') return { name: 'Canal+', type: 'tv', url: null };
    throw new Error(`transmissão não reconhecida: "${b.nome}"`);
  });
}

// ---------- montagem dos eventos ----------

const numeroDoSlug = (texto) => {
  const m = typeof texto === 'string' && texto.match(/ksw-(\d+)/i);
  return m ? Number(m[1]) : null;
};
const slugTexto = (texto) => semAcento(texto).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const dataEmBrasilia = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const sobrenomeDe = (nome) => chaveNome(String(nome).trim().split(/\s+/).pop());

function interpretarLocal(texto) {
  const i = texto.lastIndexOf(',');
  const arena = i > 0 ? texto.slice(0, i).trim() : '';
  const cidade = i > 0 ? texto.slice(i + 1).trim() : '';
  const info = CIDADES[semAcento(cidade).replace(/[^a-z]/g, '')];
  if (!arena || !cidade || !info) throw new Error(`local não reconhecido: "${texto}"`);
  return { venue: { name: arrumarCaixa(arena), city: arrumarCaixa(cidade), country: info[0] }, fuso: info[1] };
}

function montarLuta(d) {
  if (d.sobrenomes.length !== 2 || !d.sobrenomes.every(Boolean)) throw new Error('não consegui ler os dois lutadores da luta principal');
  const mod = interpretarTitulo(d.titulo);
  if (!mod) throw new Error(`categoria não reconhecida: "${d.titulo}"`);
  const cinturao = mod.cinturao === 'interino' ? ' · cinturão interino' : mod.cinturao ? ' · cinturão' : '';
  return {
    order: 1,
    card_section: 'main_event',
    weight_class: mod.base[0] + (mod.feminino ? ' feminino' : '') + cinturao,
    weight_limit_lbs: mod.base[1],
    fighters: d.sobrenomes.map((s) => ({ name: arrumarCaixa(s), nationality: null, record: null })),
    result: null,
  };
}

function montarNovo(slug, d) {
  const { venue, fuso } = interpretarLocal(d.local);
  const luta = montarLuta(d);
  const starts_at = localParaUtc(d.local_data, fuso);
  const numero = numeroDoSlug(slug) || numeroDoSlug(d.nome);
  if (!numero) throw new Error(`número do evento não encontrado em "${slug}"`);
  const [a, b] = luta.fighters.map((f) => f.name);
  return {
    // Mesmo padrão dos ids cadastrados à mão (ex.: ksw-124-2026-12-19-pawlak-kuberski).
    id: [`ksw-${numero}`, dataEmBrasilia(starts_at), slugTexto(a), slugTexto(b)].join('-'),
    is_sample: false,
    organization: 'KSW',
    name: `KSW ${numero}: ${a} x ${b}`,
    starts_at,
    status: 'scheduled',
    venue,
    broadcast: transmissoes(d.botoes),
    source_url: `${URL_EVENTO}${slug}`,
    fights: [luta],
  };
}

function lutaDoBanco(principal) {
  return {
    order: 1,
    card_section: 'main_event',
    weight_class: principal.weight_class,
    weight_limit_lbs: principal.weight_limit_lbs,
    fighters: principal.lutadores.map((l) => ({ name: l.name, nationality: l.nationality, record: null })),
    result: null,
  };
}

// Evento já cadastrado: nome, local, transmissões e lutadores conferidos à mão são mantidos.
function montarExistente(nosso, d, agora) {
  const principal = lutaPrincipal(nosso);
  const fights = principal ? [lutaDoBanco(principal)] : [];
  if (principal && d.sobrenomes.length === 2) {
    const nossos = principal.lutadores.map((l) => sobrenomeDe(l.name)).sort().join('|');
    const daPagina = d.sobrenomes.map(sobrenomeDe).sort().join('|');
    // Luta principal diferente: manda a da página (só com sobrenome) e o banco só gera o alerta.
    if (nossos !== daPagina) fights[0].fighters = d.sobrenomes.map((s) => ({ name: arrumarCaixa(s), nationality: null, record: null }));
  }
  const { fuso } = interpretarLocal(d.local);
  const starts_at = localParaUtc(d.local_data, fuso);
  let status = nosso.status;
  // Evento que já passou e ainda estava agendado passa a encerrado (sem resultado: a fonte aberta não dá sem o nome completo).
  if (status === 'scheduled' && new Date(starts_at).getTime() + MARGEM_ENCERRAR_MS < agora) status = 'completed';
  return {
    id: nosso.id,
    is_sample: false,
    organization: 'KSW',
    name: nosso.name,
    starts_at,
    status,
    venue: { name: nosso.venue_name, city: nosso.venue_city, country: nosso.venue_country },
    broadcast: nosso.event_broadcasts.map((b) => ({ name: b.name, type: b.type, url: b.url })),
    source_url: nosso.source_url,
    fights,
  };
}

function descrever(evento, nosso) {
  const luta = evento.fights[0];
  const dupla = (l) => l.map((x) => x.name).join(' x ');
  if (!nosso) return [`NOVO: ${dupla(luta.fighters)} em ${evento.starts_at} (${evento.venue.city}, ${evento.venue.country}), ${luta.weight_class}`];
  const itens = [];
  if (utc(nosso.starts_at) !== evento.starts_at) itens.push(`data/hora: ${utc(nosso.starts_at)} -> ${evento.starts_at}`);
  if (nosso.status !== evento.status) itens.push(`status: ${nosso.status} -> ${evento.status}`);
  const principal = lutaPrincipal(nosso);
  if (luta && principal) {
    const par = (nomes) => nomes.map(sobrenomeDe).sort().join('|');
    if (par(luta.fighters.map((x) => x.name)) !== par(principal.lutadores.map((x) => x.name))) {
      itens.push(`ALERTA, luta principal diferente (nada muda nas lutas): banco "${dupla(principal.lutadores)}", KSW "${dupla(luta.fighters)}"`);
    }
  }
  return itens;
}

// Monta os eventos como seriam enviados ao upsert_evento. Não grava nada.
// O segundo parâmetro existe para testar sem acessar a KSW nem o banco.
async function montarEventos(log = console.log, { baixar = ufc.baixar, ler = lerBanco, pausa = esperar, agora = Date.now() } = {}) {
  const banco = await ler('events?select=*,event_broadcasts(*),fights(*,fight_fighters(*))&organization=eq.KSW');
  const porNumero = new Map(banco.map((e) => [numeroDoSlug(e.source_url) || numeroDoSlug(e.id), e]));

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
    const numero = numeroDoSlug(site.slug);
    const nosso = numero ? porNumero.get(numero) : null;
    // Só eventos de numeração normal (KSW 125); especiais sem número ficam de fora.
    if (!numero) {
      log(`${site.slug}: sem número de edição, ignorado`);
      continue;
    }
    const futuro = new Date(`${site.dia}T23:59:59Z`).getTime() + 86400000 > agora;
    if (nosso) {
      if (nosso.status === 'cancelled' || nosso.status === 'completed') continue;
    } else if (!futuro) {
      continue; // evento passado que nunca cadastramos não interessa
    }
    try {
      const d = extrairEvento(await pegar(`${URL_EVENTO}${site.slug}`));
      const evento = nosso ? montarExistente(nosso, d, agora) : montarNovo(site.slug, d);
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
  console.log(`\nSIMULAÇÃO KSW: ${montados.length} evento(s) montado(s), ${falhas.length} falha(s). Nada foi gravado no banco.`);
  if (falhas.length) process.exitCode = 2;
}

if (require.main === module) {
  main().catch((erro) => {
    console.error('Falha na simulação da KSW:', erro.message);
    process.exit(2);
  });
}

module.exports = { montarEventos, extrairLista, extrairEvento, interpretarTitulo, localParaUtc, montarNovo, DIVISOES };
