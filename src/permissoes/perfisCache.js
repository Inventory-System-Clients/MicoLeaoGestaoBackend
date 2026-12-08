// Perfis em memória (tabela `perfis`). A checagem de acesso roda em toda
// requisição, então lê daqui; quem grava um perfil chama recarregarPerfis().
// Sem import de acessos.js (evita import circular).
import { Perfil } from "../models/index.js";
import { ACOES_POR_CHAVE } from "./catalogo.js";

// Ações que saíram do catálogo (ex.: sangria, 08/12/2026) ficam de fora
const limparPerfil = (perfil) => ({
  ...perfil,
  acoes: Array.isArray(perfil.acoes) ? perfil.acoes.filter((chave) => ACOES_POR_CHAVE.has(chave)) : perfil.acoes,
  limites: perfil.limites
    ? Object.fromEntries(Object.entries(perfil.limites).filter(([chave]) => ACOES_POR_CHAVE.has(chave)))
    : perfil.limites,
});

let porChave = new Map();
let carregado = false;

export const recarregarPerfis = async () => {
  const perfis = await Perfil.findAll({ order: [["ordem", "ASC"], ["nome", "ASC"]] });
  porChave = new Map(perfis.map((p) => [p.chave, limparPerfil(p.toJSON())]));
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
