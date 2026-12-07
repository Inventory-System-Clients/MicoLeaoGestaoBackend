import { temAcao } from "../permissoes/acessos.js";
import { Veiculo, MovimentacaoVeiculo, GastoVariavel, Roteiro } from "../models/index.js";
import { sequelize } from "../database/connection.js";
import { pegarVeiculo, devolverVeiculo, painelDeVeiculos, viagensDeVeiculos } from "../services/veiculoUso.js";

const TIPOS = ["moto", "carro", "caminhao"];
const responder = (res, err, padrao) => {
  if (err?.status) return res.status(err.status).json({ error: err.message });
  console.error(`[veiculos] ${padrao}:`, err);
  return res.status(500).json({ error: padrao, details: err?.message });
};
// Só os campos de cadastro (emUso é controlado por pegar/devolver)
const dadosDoCadastro = (corpo = {}) => {
  const dados = {};
  for (const campo of ["tipo", "nome", "modelo", "km", "estado", "emoji", "parada", "modo", "nivelCombustivel", "nivelLimpeza", "placa"]) {
    if (corpo[campo] !== undefined) dados[campo] = corpo[campo];
  }
  if (dados.tipo !== undefined && !TIPOS.includes(dados.tipo)) throw Object.assign(new Error("Tipo inválido: escolha moto, carro ou caminhão."), { status: 400 });
  if (dados.nome !== undefined) dados.nome = String(dados.nome).trim();
  if (dados.modelo !== undefined) dados.modelo = String(dados.modelo).trim();
  if (dados.placa !== undefined) dados.placa = String(dados.placa || "").trim().toUpperCase().slice(0, 10) || null;
  if (dados.km !== undefined) {
    const km = Math.floor(Number(dados.km));
    if (!Number.isFinite(km) || km < 0) throw Object.assign(new Error("Quilometragem inválida."), { status: 400 });
    dados.km = km;
  }
  return dados;
};

const veiculoController = {
  async listar(req, res) {
    try {
      const veiculos = await Veiculo.findAll({ order: [["nome", "ASC"]] });
      res.json(veiculos);
    } catch (err) {
      console.error("[ERRO] Erro ao buscar veículos:", err);
      res
        .status(500)
        .json({ error: "Erro ao buscar veículos", details: err.message });
    }
  },

  async criar(req, res) {
    try {
      const dados = dadosDoCadastro(req.body);
      if (!dados.tipo) dados.tipo = "carro";
      if (!dados.nome || !dados.modelo) return res.status(400).json({ error: "Informe o nome e o modelo do veículo." });
      const veiculo = await Veiculo.create({ ...dados, emUso: false });
      res.status(201).json(veiculo);
    } catch (err) {
      if (err?.status) return responder(res, err, "Erro ao criar veículo");
      res.status(400).json({ error: "Erro ao criar veículo", details: err.message });
    }
  },

  // Editar cadastro. O km só pode subir aqui se ninguém estiver com o veículo
  // (com alguém, o km é atualizado na devolução); emUso não muda aqui.
  async atualizar(req, res) {
    try {
      const veiculo = await Veiculo.findByPk(req.params.id);
      if (!veiculo) return res.status(404).json({ error: "Veículo não encontrado" });
      const dados = dadosDoCadastro(req.body);
      if (dados.nome === "" || dados.modelo === "") return res.status(400).json({ error: "Informe o nome e o modelo do veículo." });
      if (dados.parada === true && veiculo.emUso) {
        return res.status(409).json({ error: `${veiculo.nome} está em uso. Registre a devolução antes de parar.` });
      }
      // compatibilidade: telas antigas mandavam emUso junto
      if (req.body?.emUso !== undefined && typeof req.body.emUso === "boolean") dados.emUso = req.body.emUso;
      await veiculo.update(dados);
      res.json(veiculo);
    } catch (err) {
      if (err?.status) return responder(res, err, "Erro ao atualizar veículo");
      res.status(400).json({ error: "Erro ao atualizar veículo", details: err.message });
    }
  },

  // Excluir. Sem histórico: exclui direto. Com histórico: só Admin/Desenvolvedor,
  // e só com ?confirmar=1 (a tela mostra antes quanto vai junto). Apaga o
  // histórico de uso do veículo; gastos e rotas antigas ficam, sem o veículo.
  async remover(req, res) {
    try {
      const { id } = req.params;
      const veiculo = await Veiculo.findByPk(id);
      if (!veiculo) return res.status(404).json({ error: "Veículo não encontrado" });
      const [movimentos, gastos] = await Promise.all([
        MovimentacaoVeiculo.count({ where: { veiculoId: id } }),
        GastoVariavel.count({ where: { veiculoId: id } }),
      ]);
      if (movimentos || gastos || veiculo.emUso) {
        if (!temAcao(req.usuario, "veiculos.excluirComHistorico")) {
          return res.status(403).json({
            error: `${veiculo.nome} tem histórico. Excluir veículo com histórico precisa da permissão "Excluir veículo com histórico"; se quiser só tirar de uso, use "Parar".`,
          });
        }
        if (String(req.query.confirmar) !== "1") {
          return res.status(409).json({
            precisaConfirmar: true,
            movimentos,
            gastos,
            emUso: veiculo.emUso,
            error: `${veiculo.nome} tem ${movimentos} registro(s) de uso${gastos ? ` e ${gastos} gasto(s)` : ""}. Confirme para excluir.`,
          });
        }
      }
      await sequelize.transaction(async (transaction) => {
        await MovimentacaoVeiculo.destroy({ where: { veiculoId: id }, transaction });
        await GastoVariavel.update({ veiculoId: null }, { where: { veiculoId: id }, transaction });
        await Roteiro.update({ veiculoId: null }, { where: { veiculoId: id }, transaction });
        await veiculo.destroy({ transaction });
      });
      res.json({ message: "Veículo removido com sucesso", movimentosApagados: movimentos, gastosMantidos: gastos });
    } catch (err) {
      console.error("[veiculos] Erro ao remover veículo:", err);
      res.status(400).json({ error: "Erro ao remover veículo", details: err.message });
    }
  },

  // GET /api/veiculos/painel
  async painel(req, res) {
    try {
      res.json(await painelDeVeiculos());
    } catch (err) {
      responder(res, err, "Erro ao carregar os veículos");
    }
  },

  // GET /api/veiculos/viagens?inicio&fim&veiculoId&usuarioId
  async viagens(req, res) {
    try {
      const { inicio, fim, veiculoId, usuarioId } = req.query;
      res.json(await viagensDeVeiculos({ inicio, fim, veiculoId, usuarioId }));
    } catch (err) {
      responder(res, err, "Erro ao carregar as viagens");
    }
  },

  // POST /api/veiculos/:id/pegar { usuarioId?, km, combustivel, limpeza, estado, modo, obs }
  async pegar(req, res) {
    try {
      const { veiculo, pessoa } = await pegarVeiculo(req.usuario, req.params.id, req.body || {});
      res.status(201).json({ ok: true, pessoa, veiculo: { id: veiculo.id, nome: veiculo.nome, km: veiculo.km } });
    } catch (err) {
      responder(res, err, "Erro ao registrar a saída do veículo");
    }
  },

  // POST /api/veiculos/:id/devolver { km, combustivel, limpeza, estado, obs }
  async devolver(req, res) {
    try {
      const { veiculo, kmRodado } = await devolverVeiculo(req.usuario, req.params.id, req.body || {});
      res.json({ ok: true, kmRodado, veiculo: { id: veiculo.id, nome: veiculo.nome, km: veiculo.km } });
    } catch (err) {
      responder(res, err, "Erro ao registrar a devolução do veículo");
    }
  },
};

export default veiculoController;
