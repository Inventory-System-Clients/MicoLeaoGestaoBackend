// Como o malote aparece em títulos e mensagens: "nº 12 (lacre 004512)".
// Malote antigo, sem número: só o lacre, como antes.
export const rotuloMalote = (malote) =>
  malote?.numeroMalote
    ? `nº ${malote.numeroMalote} (lacre ${malote.numeroLacre})`
    : String(malote?.numeroLacre || "?");
