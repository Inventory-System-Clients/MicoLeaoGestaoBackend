// Datas no horário de Brasília (America/Sao_Paulo, -03:00, sem horário de verão).
// O servidor (Render) roda em UTC: `new Date().toISOString().slice(0, 10)`,
// `setHours(0, 0, 0, 0)` e `new Date("AAAA-MM-DDT23:59:59")` sem offset usam o
// dia de Londres, que vira 3h antes do nosso (depois das 21h já é "amanhã").
// Use estas funções sempre que precisar de "hoje" ou do começo/fim de um dia.

export const FUSO_BRASILIA = "-03:00";
const TRES_HORAS = 3 * 60 * 60 * 1000;
const DIA_VALIDO = /^\d{4}-\d{2}-\d{2}$/;

// "AAAA-MM-DD" do momento informado (padrão: agora), no horário de Brasília
export const diaBrasilia = (momento = new Date()) => {
  const data = new Date(momento);
  if (Number.isNaN(data.getTime())) return null;
  return new Date(data.getTime() - TRES_HORAS).toISOString().slice(0, 10);
};

// "AAAA-MM-DD" de hoje em Brasília
export const hojeBrasilia = () => diaBrasilia(new Date());

// Aceita "AAAA-MM-DD" ou um texto/Date com hora (usa só o dia em Brasília)
const normalizarDia = (dia) => {
  const texto = String(dia ?? "").trim();
  if (DIA_VALIDO.test(texto)) return texto;
  return diaBrasilia(dia);
};

// Meia-noite (00:00:00.000) do dia em Brasília, como Date (03:00 UTC)
export const inicioDoDiaBrasilia = (dia = hojeBrasilia()) => {
  const d = normalizarDia(dia);
  return d ? new Date(`${d}T00:00:00.000${FUSO_BRASILIA}`) : null;
};

// Último milissegundo (23:59:59.999) do dia em Brasília, como Date
export const fimDoDiaBrasilia = (dia = hojeBrasilia()) => {
  const d = normalizarDia(dia);
  return d ? new Date(`${d}T23:59:59.999${FUSO_BRASILIA}`) : null;
};

// { ano, mes } (mes de 1 a 12) de hoje em Brasília
export const anoMesBrasilia = (momento = new Date()) => {
  const [ano, mes] = diaBrasilia(momento).split("-").map(Number);
  return { ano, mes };
};
