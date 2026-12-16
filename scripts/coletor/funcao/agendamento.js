// Registra a Function na Azure. Agenda: segundas e sextas às 12:00 UTC (9h de Brasília).
const { app } = require('@azure/functions');
const { coletaSemanal } = require('./coleta-semanal');

app.timer('coletorUfcSemanal', {
  schedule: '0 0 12 * * 1,5',
  handler: async (_timer, contexto) => {
    try {
      await coletaSemanal((texto) => contexto.log(texto));
    } catch (erro) {
      // Sem este registro, o log da Azure mostra só "Failed", sem o motivo.
      const senha = process.env.COLETOR_SENHA;
      const motivo = senha ? String(erro.message).split(senha).join('***') : String(erro.message);
      contexto.error(`FALHA: ${motivo}`);
      throw erro;
    }
  },
});
