// Registra a Function na Azure. Agenda: segundas às 12:00 UTC (9h de Brasília).
const { app } = require('@azure/functions');
const { coletaSemanal } = require('./coleta-semanal');

app.timer('coletorUfcSemanal', {
  schedule: '0 0 12 * * 1',
  handler: (_timer, contexto) => coletaSemanal((texto) => contexto.log(texto)),
});
