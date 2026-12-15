// Coletor da PFL em MODO SIMULAÇÃO (MVP4): mostra o que seria enviado à função upsert_evento.
// SÓ LÊ (site da PFL e API pública do Supabase). Não grava no banco nem em data/.
// Uso: node scripts/coletor/pfl.js
// Os eventos montados ficam em scripts/coletor/saida/eventos-pfl.json (ignorada pelo Git).
//
// O que a PFL entrega no HTML aberto (o card completo vem de /ajax/, proibido pelo robots.txt, e não é usado):
//   - lista /events: abas Upcoming e Past
//   - página do evento: JSON-LD com nome, local, horário e lutadores NA ORDEM DO CARD (o 1º par é a luta principal)
//   - página do lutador: cartel, envergadura e divisão
// NÃO existem na fonte aberta: resultados, cinturão, nacionalidade. Esses ficam manuais (ou null).
//
// REGRA: o coletor trata SÓ A LUTA PRINCIPAL. As outras lutas são ignoradas.

const fs = require('fs');
const path = require('path');
const ufc = require('./ufc');
const { lerBanco, esperar, utc, semAcento, chaveNome, lutaPrincipal } = require('./comum');

const URL_LISTA = 'https://pflmma.com/events';
const SAIDA = path.join(__dirname, 'saida', 'eventos-pfl.json');
const ESPERA_MS = 10000; // o robots.txt da PFL não pede espera; mantemos uma pausa educada

// Divisão da PFL (sem acento, minúscula, sem apóstrofo) -> nome no nosso padrão e limite em libras.
const DIVISOES = {
  heavyweight: ['Peso Pesado', 265],
  'light heavyweight': ['Peso Meio-pesado', 205],
  middleweight: ['Peso Médio', 185],
  welterweight: ['Peso Meio-médio', 170],
  lightweight: ['Peso Leve', 155],
  featherweight: ['Peso Pena', 145],
  bantamweight: ['Peso Galo', 135],
  flyweight: ['Peso Mosca', 125],
  strawweight: ['Peso Palha', 115],
  'womens lightweight': ['Peso Leve feminino', 155],
  'womens featherweight': ['Peso Pena feminino', 145],
  'womens bantamweight': ['Peso Galo feminino', 135],
  'womens flyweight': ['Peso Mosca feminino', 125],
  'womens strawweight': ['Peso Palha feminino', 115],
};

// País em inglês -> português. País fora desta lista faz o evento FALHAR (nunca grava texto em inglês).
const PAISES = {
  France: 'França', 'Saudi Arabia': 'Arábia Saudita', Rwanda: 'Ruanda', 'United Arab Emirates': 'Emirados Árabes Unidos',
  Qatar: 'Catar', Spain: 'Espanha', Ireland: 'Irlanda', 'Northern Ireland': 'Irlanda do Norte', 'United Kingdom': 'Reino Unido',
  England: 'Inglaterra', Scotland: 'Escócia', Belgium: 'Bélgica', Germany: 'Alemanha', Italy: 'Itália', Poland: 'Polônia',
  Portugal: 'Portugal', Netherlands: 'Países Baixos', Brazil: 'Brasil', Mexico: 'México', Canada: 'Canadá', Australia: 'Austrália',
  Egypt: 'Egito', Morocco: 'Marrocos', Nigeria: 'Nigéria', Ghana: 'Gana', 'South Africa': 'África do Sul', Kenya: 'Quênia',
  Angola: 'Angola', Japan: 'Japão', Turkey: 'Turquia', Kuwait: 'Kuwait', Bahrain: 'Bahrein', Jordan: 'Jordânia',
  Algeria: 'Argélia', Tunisia: 'Tunísia', Israel: 'Israel', Greece: 'Grécia', Austria: 'Áustria', Switzerland: 'Suíça',
  'United States': 'Estados Unidos', USA: 'Estados Unidos',
};

// ---------- leitura do HTML ----------

function decodificar(texto) {
  return String(texto)
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

// Lista /events: os links de cada aba. Layout diferente do esperado faz FALHAR (melhor que gravar errado).
function extrairLista(html) {
  const futuro = html.indexOf('id="nav-upcoming"');
  const passado = html.indexOf('id="nav-past"');
  if (futuro < 0 || passado < futuro) throw new Error('layout inesperado na lista de eventos da PFL');
  const unicos = (lista) => [...new Set(lista)];
  // Futuro: qualquer evento dentro da aba Upcoming. Passado: só o que tem o botão "VIEW RESULTS"
  // (o menu e o rodapé do site repetem links de eventos, e não podem contar).
  const futuros = unicos([...html.slice(futuro, passado).matchAll(/href="https:\/\/pflmma\.com\/event\/([a-z0-9-]+)"/g)].map((m) => m[1]));
  const passados = unicos(
    [...html.slice(passado).matchAll(/href="https:\/\/pflmma\.com\/event\/([a-z0-9-]+)"[^>]*>\s*VIEW RESULTS\s*</g)].map((m) => m[1])
  ).filter((slug) => !futuros.includes(slug));
  if (futuros.length + passados.length === 0) throw new Error('nenhum evento encontrado na lista da PFL');
  return { futuros, passados };
}

function lerJsonLd(html) {
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
    let json;
    try {
      json = JSON.parse(m[1]);
    } catch (e) {
      continue;
    }
    const nos = Array.isArray(json['@graph']) ? json['@graph'] : [json];
    const evento = nos.find((n) => n['@type'] === 'SportsEvent');
    if (evento) return evento;
  }
  return null;
}

// Página do evento. O horário só vale se não for meia-noite (marcador vazio que a PFL usa às vezes).
function extrairEvento(html) {
  const e = lerJsonLd(html);
  if (!e) throw new Error('JSON-LD do evento não encontrado');
  const inicio = String(e.startDate || '');
  const horaVazia = /T00:00:00([+-]\d\d:\d\d|Z)$/.test(inicio);
  const status = /EventCancelled/.test(e.eventStatus || '') ? 'cancelled' : /EventPostponed/.test(e.eventStatus || '') ? 'postponed' : 'scheduled';
  return {
    nome: decodificar(e.name || ''),
    local: decodificar(e.description || (e.location && e.location.name) || ''),
    starts_at: inicio && !horaVazia && !Number.isNaN(Date.parse(inicio)) ? utc(inicio) : null,
    status,
    competidores: (e.competitor || []).map((c) => ({ nome: decodificar(c.name || ''), url: c.url || null })).filter((c) => c.nome),
  };
}

// "LDLC Arena, Lyon, France" -> { name, city, country }. "Venue, Pittsburgh, PA" -> Estados Unidos.
function interpretarLocal(texto) {
  const partes = texto.split(',').map((p) => p.trim()).filter(Boolean);
  if (partes.length < 3) throw new Error(`local não reconhecido: "${texto}"`);
  const ultimo = partes[partes.length - 1];
  const pais = /^[A-Z]{2}$/.test(ultimo) ? 'Estados Unidos' : PAISES[ultimo];
  if (!pais) throw new Error(`país sem tradução cadastrada: "${ultimo}"`);
  return { name: partes.slice(0, -2).join(', '), city: partes[partes.length - 2], country: pais };
}

// Página do lutador: cartel de carreira (V-D-E), envergadura e divisão (no título da página).
function extrairLutador(html) {
  const cartel = html.match(/Career Record:\s*(\d+)-(\d+)-(\d+)/);
  const titulo = html.match(/property="og:title" content="[^"]*?\|\s*PFL\s+([^|"]+?)\s+Bio\s*\|/i);
  const alcance = html.match(/<h3>(\d+(?:\.\d+)?)(?:&quot;|")<\/h3>\s*<h4>ARM REACH<\/h4>/i);
  const divisaoTexto = titulo ? decodificar(titulo[1]) : null;
  return {
    record: cartel ? { wins: +cartel[1], losses: +cartel[2], draws: +cartel[3], no_contests: null } : null,
    reach_in: alcance ? Number(alcance[1]) : null,
    divisaoTexto,
    divisao: divisaoTexto ? semAcento(divisaoTexto).replace(/[^a-z ]/g, '') : null,
  };
}

// ---------- montagem dos eventos ----------

const slugDoSourceUrl = (url) => {
  const m = typeof url === 'string' && url.match(/\/event\/([^/?#]+)/);
  return m ? m[1] : null;
};

const slugTexto = (texto) => semAcento(texto).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function dataEmBrasilia(iso) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

// Luta principal vinda do banco, no formato do upsert_evento (cartel e resultado não mudam).
function lutaDoBanco(principal) {
  return {
    order: 1,
    card_section: 'main_event',
    weight_class: principal.weight_class,
    weight_limit_lbs: principal.weight_limit_lbs,
    fighters: principal.lutadores.map((l) => ({ name: l.name, nationality: null, record: null })),
    result: null,
  };
}

// Luta nova: precisa da página dos dois lutadores (cartel e divisão).
async function montarLuta(a, b, pegar) {
  const dados = [];
  for (const c of [a, b]) {
    if (!c.url || !/^https:\/\/pflmma\.com\/[a-z-]+\/[^/?#]+$/.test(c.url)) throw new Error(`lutador sem página própria: ${c.nome}`);
    dados.push(extrairLutador(await pegar(c.url)));
  }
  if (!dados[0].divisao || dados[0].divisao !== dados[1].divisao) {
    throw new Error(`divisões diferentes ou ausentes (${a.nome}: ${dados[0].divisaoTexto}; ${b.nome}: ${dados[1].divisaoTexto})`);
  }
  const categoria = DIVISOES[dados[0].divisao];
  if (!categoria) throw new Error(`divisão não reconhecida: "${dados[0].divisaoTexto}"`);
  return {
    order: 1,
    card_section: 'main_event',
    weight_class: categoria[0],
    weight_limit_lbs: categoria[1],
    fighters: [a, b].map((c, i) => ({
      name: c.nome,
      nationality: null,
      record: dados[i].record,
      ...(dados[i].reach_in ? { reach_in: dados[i].reach_in } : {}),
    })),
    result: null,
  };
}

async function montarNovo(slug, d, pegar) {
  if (!d.starts_at) throw new Error('horário não informado na página (meia-noite): conferir à mão');
  const venue = interpretarLocal(d.local);
  const fights = d.competidores.length >= 2 ? [await montarLuta(d.competidores[0], d.competidores[1], pegar)] : [];
  const familias = fights.length ? fights[0].fighters.map((f) => slugTexto(f.name.split(' ').pop())) : [];
  return {
    id: ['pfl', slugTexto(venue.city), dataEmBrasilia(d.starts_at), ...familias].join('-'),
    is_sample: false,
    organization: 'PFL',
    name: d.nome,
    starts_at: d.starts_at,
    status: d.status,
    venue,
    broadcast: [],
    source_url: `https://pflmma.com/event/${slug}`,
    fights,
  };
}

// Evento já cadastrado: nome, local e transmissões conferidos à mão são mantidos.
async function montarExistente(nosso, d, pegar) {
  const principal = lutaPrincipal(nosso);
  let fights = principal ? [lutaDoBanco(principal)] : [];
  if (d && d.competidores.length >= 2) {
    const [a, b] = d.competidores;
    if (!principal) {
      fights = [await montarLuta(a, b, pegar)];
    } else {
      const mesmos = [chaveNome(a.nome), chaveNome(b.nome)].sort().join('|');
      const nossos = principal.lutadores.map((l) => chaveNome(l.name)).sort().join('|');
      // Dupla diferente: manda a da fonte com a categoria do banco; o banco só gera o alerta.
      if (mesmos !== nossos) fights[0].fighters = [a, b].map((c) => ({ name: c.nome, nationality: null, record: null }));
    }
  }
  const status = d && d.status !== 'scheduled' ? d.status : nosso.status;
  return {
    id: nosso.id,
    is_sample: false,
    organization: 'PFL',
    name: nosso.name,
    starts_at: (d && d.starts_at) || utc(nosso.starts_at),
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
  if (!nosso) return [`NOVO: ${luta ? dupla(luta.fighters) : 'card a anunciar'} em ${evento.starts_at} (${evento.venue.city}, ${evento.venue.country})`];
  const itens = [];
  if (utc(nosso.starts_at) !== evento.starts_at) itens.push(`data/hora: ${utc(nosso.starts_at)} -> ${evento.starts_at}`);
  if (nosso.status !== evento.status) itens.push(`status: ${nosso.status} -> ${evento.status}`);
  const principal = lutaPrincipal(nosso);
  if (luta && !principal) {
    itens.push(`card anunciado: ${dupla(luta.fighters)}`);
  } else if (luta && principal) {
    const chaves = (l) => l.map((x) => chaveNome(x.name)).sort().join('|');
    if (chaves(luta.fighters) !== chaves(principal.lutadores)) {
      itens.push(`ALERTA, luta principal diferente (nada muda nas lutas): banco "${dupla(principal.lutadores)}", PFL "${dupla(luta.fighters)}"`);
    }
  }
  return itens;
}

// Monta os eventos como seriam enviados ao upsert_evento. Não grava nada.
// O segundo parâmetro existe para testar sem acessar a PFL nem o banco.
async function montarEventos(log = console.log, { baixar = ufc.baixar, ler = lerBanco, pausa = esperar } = {}) {
  const banco = await ler('events?select=*,event_broadcasts(*),fights(*,fight_fighters(*))&organization=eq.PFL');
  const porSlug = new Map(banco.map((e) => [slugDoSourceUrl(e.source_url), e]));

  let primeira = true;
  const pegar = async (url) => {
    if (!primeira) await pausa(ESPERA_MS);
    primeira = false;
    return baixar(url);
  };

  const { futuros, passados } = extrairLista(await pegar(URL_LISTA));
  const montados = [];
  const falhas = [];
  const registrar = (evento, nosso) => {
    montados.push(evento);
    const itens = descrever(evento, nosso);
    log(`${evento.id}: ${itens.length ? '' : 'sem mudança'}`);
    itens.forEach((i) => log(`    ${i}`));
  };

  for (const slug of futuros) {
    try {
      const nosso = porSlug.get(slug);
      const detalhe = extrairEvento(await pegar(`https://pflmma.com/event/${slug}`));
      registrar(nosso ? await montarExistente(nosso, detalhe, pegar) : await montarNovo(slug, detalhe, pegar), nosso);
    } catch (erro) {
      falhas.push(slug);
      log(`${slug}: FALHOU (${erro.message})`);
    }
  }

  // Evento nosso ainda "agendado" que a PFL já listou como passado: vira encerrado (sem resultado: a fonte aberta não traz).
  for (const slug of passados) {
    const nosso = porSlug.get(slug);
    if (!nosso || nosso.status !== 'scheduled') continue;
    try {
      const evento = await montarExistente(nosso, null, pegar);
      evento.status = 'completed';
      registrar(evento, nosso);
    } catch (erro) {
      falhas.push(slug);
      log(`${slug}: FALHOU (${erro.message})`);
    }
  }

  const sumiram = banco.filter((e) => e.status === 'scheduled' && !futuros.includes(slugDoSourceUrl(e.source_url)) && !passados.includes(slugDoSourceUrl(e.source_url)));
  sumiram.forEach((e) => log(`${e.id}: AVISO, agendado no banco, mas fora da lista da PFL (nada foi feito)`));

  return { montados, falhas };
}

async function main() {
  const { montados, falhas } = await montarEventos();
  fs.mkdirSync(path.dirname(SAIDA), { recursive: true });
  fs.writeFileSync(SAIDA, JSON.stringify(montados, null, 2) + '\n');
  console.log(`\nSIMULAÇÃO PFL: ${montados.length} evento(s) montado(s), ${falhas.length} falha(s). Nada foi gravado no banco.`);
  if (falhas.length) process.exitCode = 2;
}

if (require.main === module) {
  main().catch((erro) => {
    console.error('Falha na simulação da PFL:', erro.message);
    process.exit(2);
  });
}

module.exports = { montarEventos, extrairLista, extrairEvento, extrairLutador, interpretarLocal, DIVISOES };
