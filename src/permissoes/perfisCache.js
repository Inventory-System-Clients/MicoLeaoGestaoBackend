// Perfis em memória (tabela `perfis`). A checagem de acesso roda em toda
// requisição, então lê daqui; quem grava um perfil chama recarregarPerfis().
// Sem import de acessos.js (evita import circular).
import { Perfil } from "../models/index.js";

let porChave = new Map();
let carregado = false;

export const recarregarPerfis = async () => {
  const perfis = await Perfil.findAll({ order: [["ordem", "ASC"], ["nome", "ASC"]] });
  porChave = new Map(perfis.map((p) => [p.chave, p.toJSON()]));
  carregado = true;
  return [...porChave.values()];
};

export const perfisCarregados = () => carregado;
export const perfilDaChave = (chave) => porChave.get(chave) || null;
export const listaDePerfis = () => [...porChave.values()];
export const chavesDePerfis = () => [...porChave.keys()];

// Scripts sem banco (verificar:permissoes): usa uma lista montada na hora
export const usarPerfisEmMemoria = (lista) => {
  porChave = new Map(lista.map((p) => [p.chave, p]));
  carregado = true;
};
