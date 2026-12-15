// Urgência de tarefa e manutenção: verde (baixa), amarelo (média), vermelho (alta).
export const URGENCIAS = ["BAIXA", "MEDIA", "ALTA"];
export const URGENCIA_PADRAO = "BAIXA";
export const NOME_URGENCIA = { BAIXA: "baixa", MEDIA: "média", ALTA: "alta" };

// undefined = não mandou; valor inválido = erro (status 400)
export const lerUrgencia = (valor) => {
  if (valor === undefined || valor === null || valor === "") return undefined;
  const v = String(valor).toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (!URGENCIAS.includes(v)) throw Object.assign(new Error("Urgência inválida (use baixa, média ou alta)."), { status: 400 });
  return v;
};
