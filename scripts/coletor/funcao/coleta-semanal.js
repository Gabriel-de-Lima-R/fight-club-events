// Trabalho feito pela Function semanal (MVP4).
// Só grava no banco se a configuração COLETOR_GRAVAR for exatamente "sim". Sem ela, apenas simula.
// Para pausar: apagar COLETOR_GRAVAR nas configurações da Function
// (ou, no Supabase: alter role coletor with nologin;).

const { montarEventos } = require('../simular-ufc');
const gravacao = require('../gravar');

// O segundo parâmetro existe para testar sem acessar a UFC nem o banco.
async function coletaSemanal(log, { env = process.env, montar = montarEventos, criarCliente = gravacao.criarCliente } = {}) {
  const gravar = env.COLETOR_GRAVAR === 'sim';
  if (gravar && !env.COLETOR_SENHA) throw new Error('COLETOR_GRAVAR está ligado, mas falta a configuração COLETOR_SENHA');

  const { montados, falhas } = await montar(log);
  const problemas = falhas.length ? [`não consegui ler: ${falhas.join(', ')}`] : [];

  if (!gravar) {
    log(`SIMULAÇÃO: ${montados.length} evento(s) montado(s), ${falhas.length} falha(s). Nada foi gravado no banco.`);
  } else {
    const cliente = criarCliente(env.COLETOR_SENHA);
    await cliente.connect();
    try {
      const { rejeitados, alertas } = await gravacao.enviarEventos(cliente, montados, log);
      log(`GRAVAÇÃO: ${montados.length - rejeitados} processado(s), ${rejeitados} rejeitado(s), ${alertas} com alerta, ${falhas.length} falha(s) de leitura.`);
      if (rejeitados) problemas.push(`${rejeitados} evento(s) rejeitado(s) pelo banco`);
    } finally {
      await cliente.end();
    }
  }

  // Marca a execução como erro, para o aviso por e-mail funcionar depois.
  if (problemas.length) throw new Error(problemas.join('; '));
}

module.exports = { coletaSemanal };
