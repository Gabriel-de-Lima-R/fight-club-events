// Partes comuns aos coletores (MVP4): leitura do banco pela API pública e utilidades.
// SÓ LÊ: usa a mesma chave pública (somente leitura) que o site.

const fs = require('fs');
const path = require('path');
const https = require('https');

const APP_JS = path.join(__dirname, '..', '..', 'js', 'app.js');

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

const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const utc = (data) => new Date(data).toISOString().replace('.000Z', 'Z');
const semAcento = (texto) => texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const chaveNome = (nome) => semAcento(nome).replace(/[^a-z0-9]+/g, '');

// Luta principal (order 1) de um evento lido do banco, com os lutadores em ordem de posição.
function lutaPrincipal(evento) {
  const luta = evento.fights.find((f) => f.order === 1);
  return luta ? { ...luta, lutadores: [...luta.fight_fighters].sort((a, b) => a.position - b.position) } : null;
}

module.exports = { acessoPublico, lerBanco, esperar, utc, semAcento, chaveNome, lutaPrincipal };
