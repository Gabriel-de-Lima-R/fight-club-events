// Coletor da UFC em MODO SIMULAÇÃO (MVP4): mostra o que seria enviado à função upsert_evento.
// SÓ LÊ (site da UFC e API pública do Supabase). Não grava no banco nem em data/.
// Uso: node scripts/coletor/simular-ufc.js
// Os eventos montados ficam em scripts/coletor/saida/eventos-ufc.json (ignorada pelo Git).
//
// REGRA: o coletor trata SÓ A LUTA PRINCIPAL (a primeira da página do evento). As outras lutas
// são ignoradas. Ampliar isso depende de aprovação do mantenedor.

const fs = require('fs');
const path = require('path');
const https = require('https');
const ufc = require('./ufc');

const SAIDA = path.join(__dirname, 'saida', 'eventos-ufc.json');
const APP_JS = path.join(__dirname, '..', '..', 'js', 'app.js');

// Usa o mesmo endereço e a mesma chave pública (somente leitura) que o site.
// Na Azure o js/app.js não existe: os dois valores vêm das configurações da Function.
function acessoPublico() {
  const { SUPABASE_URL, SUPABASE_CHAVE_PUBLICA } = process.env;
  if (SUPABASE_URL && SUPABASE_CHAVE_PUBLICA) return { url: SUPABASE_URL, chave: SUPABASE_CHAVE_PUBLICA };
  const app = fs.readFileSync(APP_JS, 'utf8');
  return {
    url: app.match(/SUPABASE_URL = '([^']+)'/)[1],
    chave: app.match(/SUPABASE_CHAVE_PUBLICA = '([^']+)'/)[1],
  };
}

async function lerBanco(caminho) {
  const { url, chave } = acessoPublico();
  return new Promise((resolve, reject) => {
    const req = https.get(`${url}/rest/v1/${caminho}`, { headers: { apikey: chave } }, (res) => {
      const partes = [];
      res.on('data', (p) => partes.push(p));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`Supabase HTTP ${res.statusCode}`));
        resolve(JSON.parse(Buffer.concat(partes).toString('utf8')));
      });
    });
    req.setTimeout(20000, () => req.destroy(new Error('Tempo esgotado ao ler o Supabase')));
    req.on('error', reject);
  });
}

const utc = (data) => new Date(data).toISOString().replace('.000Z', 'Z');
const chaveNome = (nome) => ufc.semAcento(nome).replace(/[^a-z0-9]+/g, '');

// Evento sem card: a UFC chama de "UFC Fight Night: TBD x TBD". Guardamos só "UFC Fight Night".
const temTbd = (nome) => /\bTBD\b/i.test(nome || '');
const semTbd = (nome) => nome.replace(/:\s*TBD\s*x\s*TBD\s*$/i, '');

// Nome provisório (sem card) é trocado pelo da página quando o card sai. Nome conferido à mão é mantido.
function nomeAtualizado(nosso, detalhe) {
  const provisorio = temTbd(nosso.name) || nosso.name === 'UFC Fight Night';
  if (!provisorio) return nosso.name;
  return detalhe.nome && !temTbd(detalhe.nome) ? detalhe.nome : semTbd(nosso.name);
}

function lutaPrincipal(evento) {
  const luta = evento.fights.find((f) => f.order === 1);
  return luta ? { ...luta, lutadores: [...luta.fight_fighters].sort((a, b) => a.position - b.position) } : null;
}

// Evento já cadastrado precisa ser lido? Futuro ainda aberto, ou passado sem resultado.
function precisaLer(site, nosso) {
  if (nosso.status === 'cancelled') return false;
  if (!site.passado) return nosso.status !== 'completed';
  const luta = lutaPrincipal(nosso);
  return nosso.status !== 'completed' || (luta !== null && !luta.result_outcome);
}

function categoriaNova(detalhe) {
  const cat = ufc.interpretarCategoria(detalhe.categoria || '');
  if (/cinturao/.test(cat.extra)) {
    cat.weight_class += /interino/.test(cat.extra) ? ' · disputa de cinturão interino' : ' · disputa de cinturão';
  }
  return cat;
}

// Evento já cadastrado: nome, cidade e país conferidos à mão são mantidos.
function atualizarExistente(site, detalhe, nosso) {
  const principal = lutaPrincipal(nosso);
  const mesmoLocal = !site.venue || chaveNome(site.venue) === chaveNome(nosso.venue_name);
  const transmissoes = nosso.event_broadcasts.map((b) => ({ name: b.name, type: b.type, url: b.url }));
  // A página de evento passado não anuncia transmissão: mantém a cadastrada.
  if (!site.passado) {
    const temParamount = transmissoes.some((b) => b.name === 'Paramount+');
    if (detalhe.transmissao_paramount && !temParamount) transmissoes.push({ name: 'Paramount+', type: 'streaming', url: null });
  }

  const fights = [];
  if (detalhe.lutadores.length === 2) {
    const mesmos = detalhe.lutadores.map((l) => principal && principal.lutadores.find((n) => chaveNome(n.name) === chaveNome(l.nome)));
    const mesmaDupla = mesmos.every(Boolean);
    const cat = mesmaDupla ? principal : categoriaNova(detalhe);
    fights.push({
      order: 1,
      card_section: 'main_event',
      weight_class: cat.weight_class,
      weight_limit_lbs: cat.weight_limit_lbs,
      fighters: detalhe.lutadores.map((l, i) => ({ name: mesmaDupla ? mesmos[i].name : l.nome, nationality: null, record: null })),
      result: detalhe.resultado,
    });
  }

  return {
    id: nosso.id,
    is_sample: false,
    organization: 'UFC',
    name: nomeAtualizado(nosso, detalhe),
    starts_at: site.starts_at,
    status: detalhe.resultado ? 'completed' : nosso.status,
    venue: { name: mesmoLocal ? nosso.venue_name : site.venue, city: nosso.venue_city, country: nosso.venue_country },
    broadcast: transmissoes,
    source_url: nosso.source_url,
    fights,
  };
}

function descrever(evento, nosso) {
  const luta = evento.fights[0];
  const dupla = (l) => l.map((x) => x.name).join(' x ');
  if (!nosso) return [`NOVO: ${luta ? dupla(luta.fighters) : 'card a anunciar'} em ${evento.starts_at}`];
  const itens = [];
  if (nosso.name !== evento.name) itens.push(`nome: "${nosso.name}" -> "${evento.name}"`);
  if (utc(nosso.starts_at) !== evento.starts_at) itens.push(`data/hora: ${utc(nosso.starts_at)} -> ${evento.starts_at}`);
  if (nosso.venue_name !== evento.venue.name) itens.push(`local: ${nosso.venue_name} -> ${evento.venue.name}`);
  if (nosso.status !== evento.status) itens.push(`status: ${nosso.status} -> ${evento.status}`);
  const principal = lutaPrincipal(nosso);
  const chaves = (l) => l.map((x) => chaveNome(x.name)).sort().join('|');
  if (luta && !principal) {
    itens.push(`card anunciado: ${dupla(luta.fighters)}`);
  } else if ((luta ? chaves(luta.fighters) : '') !== (principal ? chaves(principal.lutadores) : '')) {
    itens.push(`ALERTA, luta principal diferente (nada muda nas lutas): banco "${principal ? dupla(principal.lutadores) : 'sem luta'}", UFC "${luta ? dupla(luta.fighters) : 'a definir'}"`);
  } else if (luta && luta.result && !principal.result_outcome) {
    itens.push(`resultado: ${luta.result.outcome === 'draw' ? 'empate' : `venceu ${luta.fighters[luta.result.winner - 1].name}`}`);
  }
  return itens;
}

// Monta os eventos como seriam enviados ao upsert_evento. Não grava nada.
async function montarEventos(log = console.log) {
  const banco = await lerBanco('events?select=*,event_broadcasts(*),fights(*,fight_fighters(*))&organization=eq.UFC');
  const porSlug = new Map(banco.map((e) => [ufc.slugDoSourceUrl(e.source_url), e]));
  const idsCadastrados = new Set((await lerBanco('fighters?select=id')).map((f) => f.id));

  // Respeita o crawl-delay do robots.txt da UFC entre todas as requisições.
  let primeira = true;
  const pegar = async (url) => {
    if (!primeira) await ufc.esperar(ufc.ESPERA_ENTRE_REQUISICOES_MS);
    primeira = false;
    return ufc.baixar(url);
  };

  const { eventos, cartoesNaPagina } = ufc.extrairEventos(await pegar(ufc.URL_LISTA));
  if (eventos.length === 0 || eventos.length < cartoesNaPagina) throw new Error('layout inesperado na lista de eventos');

  const montados = [];
  const falhas = [];
  for (const site of eventos) {
    const nosso = porSlug.get(site.slug);
    if (nosso ? !precisaLer(site, nosso) : site.passado) continue;
    try {
      const detalhe = ufc.extrairDetalhe(await pegar(site.url));
      const aDefinir = /\bTBD\b/i.test(site.luta_principal);
      if (aDefinir) detalhe.lutadores = [];
      else if (detalhe.lutadores.length !== 2) throw new Error('não consegui ler os dois lutadores da luta principal');

      let evento;
      if (nosso) {
        evento = atualizarExistente(site, detalhe, nosso);
      } else {
        const atletas = {};
        for (const l of detalhe.lutadores) atletas[l.slug] = ufc.extrairAtleta(await pegar(`https://www.ufc.com.br/athlete/${l.slug}`));
        evento = ufc.montarRascunho(site, detalhe, atletas, idsCadastrados).evento;
        if (aDefinir) {
          evento.fights = [];
          evento.name = semTbd(evento.name);
        }
        else Object.assign(evento.fights[0], (({ weight_class, weight_limit_lbs }) => ({ weight_class, weight_limit_lbs }))(categoriaNova(detalhe)));
      }
      if (evento.fights[0] && typeof evento.fights[0].weight_limit_lbs !== 'number') {
        throw new Error(`categoria não reconhecida: "${detalhe.categoria}"`);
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
  console.log(`\nSIMULAÇÃO: ${montados.length} evento(s) montado(s), ${falhas.length} falha(s). Nada foi gravado no banco.`);
  if (falhas.length) process.exitCode = 2;
}

if (require.main === module) {
  main().catch((erro) => {
    console.error('Falha na simulação:', erro.message);
    process.exit(2);
  });
}

module.exports = { montarEventos };
