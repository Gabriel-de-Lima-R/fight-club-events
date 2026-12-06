// Envia ao Supabase os eventos montados pela simulação (MVP4). GRAVA NO BANCO, após confirmação.
// Uso, num terminal interativo:
//   node scripts/coletor/simular-ufc.js    (monta os eventos)
//   node scripts/coletor/enviar-ufc.js     (mostra, pede a senha e a confirmação, e envia)
//
// A senha do papel "coletor" é digitada na hora, não aparece na tela e não é salva.
// O papel só pode executar upsert_evento: não lê tabelas e não apaga nada.

const fs = require('fs');
const path = require('path');
const readline = require('readline');

const ENTRADA = path.join(__dirname, 'saida', 'eventos-ufc.json');
// Certificado público do Supabase (painel: Database > Settings > SSL Configuration).
const CERTIFICADO = path.join(__dirname, 'supabase-ca.crt');
const CONEXAO = {
  host: 'aws-1-us-west-2.pooler.supabase.com',
  port: 5432,
  database: 'postgres',
  user: 'coletor.nrahgicoirktbgqpjmhu',
};
const HORAS_MAXIMAS = 24;

function perguntar(texto, oculto = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let esconder = false;
    const escrever = rl._writeToOutput.bind(rl);
    rl._writeToOutput = (s) => { if (!esconder) escrever(s); };
    rl.question(texto, (resposta) => {
      rl.close();
      if (oculto) process.stdout.write('\n');
      resolve(resposta.trim());
    });
    esconder = oculto;
  });
}

function falhar(mensagem) {
  console.error(mensagem);
  process.exit(1);
}

async function main() {
  if (!process.stdin.isTTY) falhar('Rode este script direto no seu terminal: ele pede a senha.');
  if (!fs.existsSync(ENTRADA)) falhar('Rode antes: node scripts/coletor/simular-ufc.js');
  if (!fs.existsSync(CERTIFICADO)) falhar(`Falta o certificado do Supabase em ${path.relative(process.cwd(), CERTIFICADO)}`);
  const horas = (Date.now() - fs.statSync(ENTRADA).mtimeMs) / 3600000;
  if (horas > HORAS_MAXIMAS) falhar('A simulação tem mais de 24 horas. Rode simular-ufc.js de novo.');

  let Client;
  try {
    ({ Client } = require('pg'));
  } catch (e) {
    falhar('Biblioteca pg ausente. Rode "npm install" dentro da pasta scripts/coletor.');
  }

  const eventos = JSON.parse(fs.readFileSync(ENTRADA, 'utf8'));
  console.log(`${eventos.length} evento(s) montado(s) há ${Math.round(horas * 60)} minuto(s):`);
  for (const e of eventos) {
    const luta = e.fights[0];
    console.log(`  ${e.starts_at}  ${luta ? luta.fighters.map((f) => f.name).join(' x ') : 'card a anunciar'}  (${e.id})`);
  }

  const senha = await perguntar('\nSenha do papel coletor (não aparece na tela): ', true);
  const banco = new Client({
    ...CONEXAO,
    password: senha,
    ssl: { ca: fs.readFileSync(CERTIFICADO, 'utf8') },
    connectionTimeoutMillis: 20000,
  });
  await banco.connect();

  try {
    const quem = await banco.query('select current_user as papel');
    console.log(`Conectado como "${quem.rows[0].papel}".`);
    const resposta = await perguntar('Digite GRAVAR para enviar ao banco (qualquer outra coisa cancela): ');
    if (resposta !== 'GRAVAR') {
      console.log('Cancelado. Nada foi gravado.');
      return;
    }
    let falhas = 0;
    for (const e of eventos) {
      try {
        const r = await banco.query('select public.upsert_evento($1::jsonb) as r', [JSON.stringify(e)]);
        console.log(`  ${e.id}: ${r.rows[0].r}`);
      } catch (erro) {
        falhas += 1;
        console.log(`  ${e.id}: REJEITADO (${erro.message})`);
      }
    }
    console.log(`\nFim. ${eventos.length - falhas} processado(s), ${falhas} rejeitado(s).`);
    if (falhas) process.exitCode = 2;
  } finally {
    await banco.end();
  }
}

main().catch((erro) => falhar(`Falha no envio: ${erro.message}`));
