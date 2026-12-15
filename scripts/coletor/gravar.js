// Gravação no Supabase pelo papel "coletor", usada pelo envio manual e pela Function (MVP4).
// O papel só pode executar upsert_evento: não lê tabelas e não apaga nada.

const fs = require('fs');
const path = require('path');

// Certificado público do Supabase (painel: Database > Settings > SSL Configuration).
const CERTIFICADO = path.join(__dirname, 'supabase-ca.crt');
const CONEXAO = {
  host: 'aws-1-us-west-2.pooler.supabase.com',
  port: 5432,
  database: 'postgres',
  user: 'coletor.nrahgicoirktbgqpjmhu',
};

function criarCliente(senha) {
  const { Client } = require('pg');
  return new Client({
    ...CONEXAO,
    password: senha,
    ssl: { ca: fs.readFileSync(CERTIFICADO, 'utf8') },
    connectionTimeoutMillis: 20000,
  });
}

// Um evento rejeitado não impede os outros. Devolve quantos foram rejeitados e quantos geraram alerta.
async function enviarEventos(cliente, eventos, log) {
  let rejeitados = 0;
  let alertas = 0;
  for (const e of eventos) {
    try {
      const r = await cliente.query('select public.upsert_evento($1::jsonb) as r', [JSON.stringify(e)]);
      if (r.rows[0].r === 'alerta') alertas += 1;
      log(`  ${e.id}: ${r.rows[0].r}`);
    } catch (erro) {
      rejeitados += 1;
      log(`  ${e.id}: REJEITADO (${erro.message})`);
    }
  }
  return { rejeitados, alertas };
}

module.exports = { CERTIFICADO, criarCliente, enviarEventos };
