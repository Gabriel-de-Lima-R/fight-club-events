// Trabalho feito pela Function semanal (MVP4): UFC, PFL, ONE e KSW, uma organização por vez.
// Só grava no banco se a configuração COLETOR_GRAVAR for exatamente "sim". Sem ela, apenas simula.
// Para pausar: apagar COLETOR_GRAVAR nas configurações da Function
// (ou, no Supabase: alter role coletor with nologin;).
//
// A falha de uma organização não impede as outras: o que deu certo é gravado e, no fim,
// a execução vira erro se qualquer parte falhou (para o aviso por e-mail funcionar depois).

const ufc = require('../simular-ufc');
const pfl = require('../pfl');
const one = require('../one');
const ksw = require('../ksw');
const gravacao = require('../gravar');

const ORGANIZACOES = [
  { nome: 'UFC', montar: ufc.montarEventos },
  { nome: 'PFL', montar: pfl.montarEventos },
  { nome: 'ONE', montar: one.montarEventos },
  { nome: 'KSW', montar: ksw.montarEventos },
];

// O segundo parâmetro existe para testar sem acessar os sites nem o banco.
async function coletaSemanal(log, { env = process.env, organizacoes = ORGANIZACOES, criarCliente = gravacao.criarCliente } = {}) {
  const gravar = env.COLETOR_GRAVAR === 'sim';
  if (gravar && !env.COLETOR_SENHA) throw new Error('COLETOR_GRAVAR está ligado, mas falta a configuração COLETOR_SENHA');

  const problemas = [];
  const coletados = [];
  for (const org of organizacoes) {
    const registrar = (texto) => log(`[${org.nome}] ${texto}`);
    try {
      const { montados, falhas } = await org.montar(registrar);
      if (falhas.length) problemas.push(`${org.nome}: não consegui ler: ${falhas.join(', ')}`);
      coletados.push({ org, montados });
    } catch (erro) {
      problemas.push(`${org.nome}: ${erro.message}`);
      registrar(`FALHOU: ${erro.message}`);
    }
  }

  const total = coletados.reduce((soma, c) => soma + c.montados.length, 0);
  if (!gravar) {
    log(`SIMULAÇÃO: ${total} evento(s) montado(s). Nada foi gravado no banco.`);
  } else if (total === 0) {
    log('GRAVAÇÃO: nenhum evento para gravar.');
  } else {
    try {
      const cliente = criarCliente(env.COLETOR_SENHA);
      await cliente.connect();
      try {
        for (const { org, montados } of coletados) {
          const { rejeitados, alertas } = await gravacao.enviarEventos(cliente, montados, (texto) => log(`[${org.nome}] ${texto}`));
          log(`GRAVAÇÃO ${org.nome}: ${montados.length - rejeitados} processado(s), ${rejeitados} rejeitado(s), ${alertas} com alerta.`);
          if (rejeitados) problemas.push(`${org.nome}: ${rejeitados} evento(s) rejeitado(s) pelo banco`);
        }
      } finally {
        await cliente.end();
      }
    } catch (erro) {
      problemas.push(`gravação: ${erro.message}`);
    }
  }

  if (problemas.length) throw new Error(problemas.join('; '));
}

module.exports = { coletaSemanal };
