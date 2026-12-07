// Trabalho feito pela Function semanal (MVP4). Por enquanto SÓ SIMULA: não grava no banco.
const { montarEventos } = require('../simular-ufc');

async function coletaSemanal(log) {
  const { montados, falhas } = await montarEventos(log);
  log(`SIMULAÇÃO: ${montados.length} evento(s) montado(s), ${falhas.length} falha(s). Nada foi gravado no banco.`);
  // Falha precisa marcar a execução como erro, para o aviso por e-mail funcionar depois.
  if (falhas.length) throw new Error(`Não consegui ler: ${falhas.join(', ')}`);
}

module.exports = { coletaSemanal };
