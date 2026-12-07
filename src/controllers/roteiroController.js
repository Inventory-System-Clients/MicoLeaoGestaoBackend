// Rotas antigas (só consulta). Desde 07/12/2026 as rotas viraram a agenda do
// dia (ver PLANO_AGENDA_DO_DIA.md e services/agendaMigracao.js): não se cria,
// inicia nem finaliza rota mais. Fica a lista das finalizadas, com o horário
// de chegada e saída de cada loja ("📜 Rotas antigas" na página de Rotas).
import { Op } from "sequelize";
import { Envio, Loja, RoteiroUsuario, UsuarioLoja, Roteiro, RoteiroItem, Usuario, Veiculo } from "../models/index.js";
import { temAcao } from "../permissoes/acessos.js";

const includeRoteiro = [
  { model: Usuario, as: "funcionario", attributes: ["id", "nome", "email", "role"] },
  { model: Veiculo, as: "veiculo", attributes: ["id", "nome", "modelo", "tipo", "emoji", "km"] },
  { model: Usuario, as: "criadoPor", attributes: ["id", "nome"] },
  { model: Usuario, as: "pessoas", attributes: ["id", "nome", "role"], through: { attributes: [] } },
  {
    model: RoteiroItem,
    as: "itens",
    include: [{ model: Loja, as: "loja", attributes: ["id", "nome", "endereco", "cidade", "estado"] }],
  },
];

const ordenarItens = (roteiro) => {
  const json = roteiro.toJSON();
  json.itens = (json.itens || []).sort((a, b) => a.ordem - b.ordem);
  return json;
};

// GET /api/roteiros — rotas finalizadas (as 200 mais recentes). A gestão vê
// todas; os outros, as em que estavam, as que criaram e as que passaram
// pelas lojas deles.
export const listarRoteiros = async (req, res) => {
  try {
    const verTodos = temAcao(req.usuario, "roteiros.verTodos");
    let visiveis = {};
    if (!verTodos) {
      const [vinculos, lojasDoUsuario] = await Promise.all([
        RoteiroUsuario.findAll({ where: { usuarioId: req.usuario.id }, attributes: ["roteiroId"] }),
        UsuarioLoja.findAll({ where: { usuarioId: req.usuario.id }, attributes: ["lojaId"] }),
      ]);
      const lojaIds = lojasDoUsuario.map((l) => l.lojaId);
      let daLojaIds = [];
      if (lojaIds.length) {
        const [paradas, envios] = await Promise.all([
          RoteiroItem.findAll({ where: { lojaId: lojaIds }, attributes: ["roteiroId"] }),
          Envio.findAll({ where: { lojaDestinoId: lojaIds, roteiroId: { [Op.ne]: null } }, attributes: ["roteiroId"] }),
        ]);
        daLojaIds = [...paradas, ...envios].map((p) => p.roteiroId);
      }
      visiveis = {
        [Op.or]: [
          { usuarioId: req.usuario.id },
          { criadoPorId: req.usuario.id },
          { id: [...new Set([...vinculos.map((v) => v.roteiroId), ...daLojaIds])] },
        ],
      };
    }
    const roteiros = await Roteiro.findAll({
      where: { [Op.and]: [visiveis, { status: "FINALIZADA" }] },
      include: includeRoteiro,
      order: [["dataFim", "DESC NULLS LAST"]],
    });
    res.json(roteiros.slice(0, 200).map(ordenarItens));
  } catch (error) {
    console.error("Erro ao listar rotas antigas:", error);
    res.status(500).json({ error: "Erro ao listar as rotas antigas" });
  }
};
