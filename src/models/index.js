import MovimentacaoVeiculo from "./MovimentacaoVeiculo.js";
import GastoVariavel from "./GastoVariavel.js";
import Usuario from "./Usuario.js";
import Loja from "./Loja.js";
import Maquina from "./Maquina.js";
import Produto from "./Produto.js";
import Movimentacao from "./Movimentacao.js";
import MovimentacaoProduto from "./MovimentacaoProduto.js";
import LogAtividade from "./LogAtividade.js";
import UsuarioLoja from "./UsuarioLoja.js";
import EstoqueLoja from "./EstoqueLoja.js";
import MovimentacaoEstoqueLoja from "./MovimentacaoEstoqueLoja.js";
import MovimentacaoEstoqueLojaProduto from "./MovimentacaoEstoqueLojaProduto.js";
import AlertaIgnorado from "./AlertaIgnorado.js";
import Veiculo from "./Veiculo.js";
import RegistroDinheiro from "./RegistroDinheiro.js";
import GastoFixoLoja from "./GastoFixoLoja.js";
import GastoTotalFixoLoja from "./GastoTotalFixoLoja.js";
import ExtintorLoja from "./ExtintorLoja.js";
import FechamentoMensalRelatorio from "./FechamentoMensalRelatorio.js";
import Manutencao from "./Manutencao.js";
import ManutencaoUsuario from "./ManutencaoUsuario.js";
import Sangria from "./Sangria.js";
import AlertaMovimentacao from "./AlertaMovimentacao.js";
import Roteiro from "./Roteiro.js";
import RoteiroItem from "./RoteiroItem.js";
import TreinamentoVideo from "./TreinamentoVideo.js";
import TreinamentoFeedback from "./TreinamentoFeedback.js";
import Fornecedor from "./Fornecedor.js";
import FornecedorProduto from "./FornecedorProduto.js";
import FornecedorAnexo from "./FornecedorAnexo.js";
import DesenvolvimentoSugestao from "./DesenvolvimentoSugestao.js";
import ModoSeguranca from "./ModoSeguranca.js";
import Insumo from "./Insumo.js";
import InsumoCompra from "./InsumoCompra.js";
import InsumoConsumo from "./InsumoConsumo.js";
import PedidoPelucia from "./PedidoPelucia.js";
import ReceitaInsumo from "./ReceitaInsumo.js";
import ComposicaoProduto from "./ComposicaoProduto.js";
import MontagemProduto from "./MontagemProduto.js";
import Peca from "./Peca.js";
import EstoquePecaFuncionario from "./EstoquePecaFuncionario.js";
import MovimentacaoPeca from "./MovimentacaoPeca.js";
import ManutencaoPeca from "./ManutencaoPeca.js";
import ManutencaoPecaQuebrada from "./ManutencaoPecaQuebrada.js";
import Envio from "./Envio.js";
import Lacre from "./Lacre.js";
import Malote from "./Malote.js";
import Transportador from "./Transportador.js";
import ItemLacre from "./ItemLacre.js";
import Compra from "./Compra.js";
import CompraItem from "./CompraItem.js";
import CompraCustoAdicional from "./CompraCustoAdicional.js";
import ContaPagar from "./ContaPagar.js";
import {
  FinEmpresa,
  FinConta,
  FinCategoria,
  FinCentroCusto,
  FinRateio,
  FinLote,
  FinBaixa,
  FinMovimento,
  FinImportacao,
  FinExtratoItem,
  FinAuditoria,
  FinConfig,
  FinSistemaExcluido,
} from "./financeiro.js";
import TransferenciaMaquina from "./TransferenciaMaquina.js";
import SolicitacaoFinanceira from "./SolicitacaoFinanceira.js";
import SugestaoCompra from "./SugestaoCompra.js";
import SugestaoCompraItem from "./SugestaoCompraItem.js";
import TipoMaquina from "./TipoMaquina.js";
import ProjetoLoja from "./ProjetoLoja.js";
import ProjetoLojaMaquina from "./ProjetoLojaMaquina.js";
import ProjetoLojaCusto from "./ProjetoLojaCusto.js";
import ProjetoLojaMidia from "./ProjetoLojaMidia.js";
import ProjetoLojaMaquinaHistorico from "./ProjetoLojaMaquinaHistorico.js";
import ProdutoCustoHistorico from "./ProdutoCustoHistorico.js";
import CotacaoMoeda from "./CotacaoMoeda.js";
import RegistroPonto from "./RegistroPonto.js";
import PontoExtraDia from "./PontoExtraDia.js";
import CategoriaProduto from "./CategoriaProduto.js";
import SubcategoriaProduto from "./SubcategoriaProduto.js";
import LocalPonto from "./LocalPonto.js";
import MetaLoja from "./MetaLoja.js";
import ComissaoMeta from "./ComissaoMeta.js";
import LancamentoMeta from "./LancamentoMeta.js";
import Tarefa from "./Tarefa.js";
import Campanha from "./Campanha.js";
import CampanhaPessoa from "./CampanhaPessoa.js";
import CampanhaCompra from "./CampanhaCompra.js";
import CampanhaVeiculo from "./CampanhaVeiculo.js";
import CampanhaCusto from "./CampanhaCusto.js";
import CampanhaMaquina from "./CampanhaMaquina.js";
import TarefaRepeticao from "./TarefaRepeticao.js";
import Perfil from "./Perfil.js";
import Configuracao from "./Configuracao.js";
import PeriodoCalendario from "./PeriodoCalendario.js";
import Shopping from "./Shopping.js";
import Documento from "./Documento.js";
import RoteiroUsuario from "./RoteiroUsuario.js";
import BlynkLeituraDiaria from "./BlynkLeituraDiaria.js";
import VendaMaquina from "./VendaMaquina.js";
import VendPagoTerminal from "./VendPagoTerminal.js";
import VendPagoFaturamentoDia from "./VendPagoFaturamentoDia.js";
import VendPagoNome from "./VendPagoNome.js";
import WhatsappConfig from "./WhatsappConfig.js";
import AlertaOffline from "./AlertaOffline.js";
import PushInscricao from "./PushInscricao.js";
import PushAlertaVisto from "./PushAlertaVisto.js";
import TipoProduto from "./TipoProduto.js";
// MovimentaÃ§Ã£o de VeÃ­culo -> VeÃ­culo e UsuÃ¡rio
MovimentacaoVeiculo.belongsTo(Veiculo, {
  as: "veiculo",
  foreignKey: "veiculoId",
});
MovimentacaoVeiculo.belongsTo(Usuario, {
  as: "usuario",
  foreignKey: "usuarioId",
});

// Relacionamentos
MovimentacaoEstoqueLoja.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });
Loja.hasMany(MovimentacaoEstoqueLoja, {
  foreignKey: "lojaId",
  as: "movimentacoesEstoque",
});

MovimentacaoEstoqueLoja.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "usuario",
});
Usuario.hasMany(MovimentacaoEstoqueLoja, {
  foreignKey: "usuarioId",
  as: "movimentacoesEstoque",
});

// Loja -> MÃ¡quinas
Loja.hasMany(Maquina, { foreignKey: "lojaId", as: "maquinas" });
Maquina.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });
Maquina.belongsTo(Produto, { foreignKey: "produtoId", as: "produto" });

// Shopping -> lojas e máquinas avulsas (Loja com tipo AVULSA)
Shopping.hasMany(Loja, { foreignKey: "shoppingId", as: "lojas" });
Loja.belongsTo(Shopping, { foreignKey: "shoppingId", as: "shopping" });
BlynkLeituraDiaria.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });
VendPagoTerminal.belongsTo(Maquina, { foreignKey: "maquinaId", as: "maquina", constraints: false });
VendPagoNome.belongsTo(Maquina, { foreignKey: "maquinaId", as: "maquina", constraints: false });
ProjetoLoja.belongsTo(Shopping, { foreignKey: "shoppingId", as: "shopping" });
// Documentos em PDF (contrato da loja, documentos do projeto)
Documento.belongsTo(Usuario, { foreignKey: "enviadoPorId", as: "enviadoPor" });
Configuracao.belongsTo(Usuario, { foreignKey: "atualizadoPorId", as: "atualizadoPor", constraints: false });
// Subcategorias de produto (cada uma dentro de uma categoria)
CategoriaProduto.hasMany(SubcategoriaProduto, { foreignKey: "categoriaId", as: "subcategorias", onDelete: "CASCADE" });
SubcategoriaProduto.belongsTo(CategoriaProduto, { foreignKey: "categoriaId", as: "categoria" });

// Estoque emprestado: loja que usa o estoque de outra
Loja.belongsTo(Loja, { foreignKey: "estoqueLojaId", as: "lojaDoEstoque" });

// MÃ¡quina -> MovimentaÃ§Ãµes
Maquina.hasMany(Movimentacao, { foreignKey: "maquinaId", as: "movimentacoes" });
Movimentacao.belongsTo(Maquina, { foreignKey: "maquinaId", as: "maquina" });

// UsuÃ¡rio -> MovimentaÃ§Ãµes
Usuario.hasMany(Movimentacao, { foreignKey: "usuarioId", as: "movimentacoes" });
Movimentacao.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });

// MovimentaÃ§Ã£o <-> Produtos (many-to-many)
Movimentacao.belongsToMany(Produto, {
  through: MovimentacaoProduto,
  foreignKey: "movimentacaoId",
  otherKey: "produtoId",
  as: "produtos",
});

Produto.belongsToMany(Movimentacao, {
  through: MovimentacaoProduto,
  foreignKey: "produtoId",
  otherKey: "movimentacaoId",
  as: "movimentacoes",
});

// Acesso direto Ã  tabela intermediÃ¡ria
Movimentacao.hasMany(MovimentacaoProduto, {
  foreignKey: "movimentacaoId",
  as: "detalhesProdutos",
});
MovimentacaoProduto.belongsTo(Movimentacao, { foreignKey: "movimentacaoId" });
MovimentacaoProduto.belongsTo(Produto, {
  foreignKey: "produtoId",
  as: "produto",
});

// UsuÃ¡rio -> Logs
Usuario.hasMany(LogAtividade, { foreignKey: "usuarioId", as: "logs" });
LogAtividade.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });

// UsuÃ¡rio <-> Lojas (RBAC - many-to-many)
Usuario.belongsToMany(Loja, {
  through: UsuarioLoja,
  foreignKey: "usuarioId",
  otherKey: "lojaId",
  as: "lojasPermitidas",
});

Loja.belongsToMany(Usuario, {
  through: UsuarioLoja,
  foreignKey: "lojaId",
  otherKey: "usuarioId",
  as: "usuariosPermitidos",
});

// Acesso direto Ã  tabela UsuarioLoja
Usuario.hasMany(UsuarioLoja, {
  foreignKey: "usuarioId",
  as: "permissoesLojas",
});
Loja.hasMany(UsuarioLoja, { foreignKey: "lojaId", as: "permissoesUsuarios" });
UsuarioLoja.belongsTo(Usuario, { foreignKey: "usuarioId" });
UsuarioLoja.belongsTo(Loja, { foreignKey: "lojaId" });

// Loja <-> Produtos (Estoque - many-to-many)
Loja.belongsToMany(Produto, {
  through: EstoqueLoja,
  foreignKey: "lojaId",
  otherKey: "produtoId",
  as: "estoqueProdutos",
});

Produto.belongsToMany(Loja, {
  through: EstoqueLoja,
  foreignKey: "produtoId",
  otherKey: "lojaId",
  as: "estoqueLoja",
});

// Relacionamento MovimentacaoEstoqueLoja <-> Produto
MovimentacaoEstoqueLoja.hasMany(MovimentacaoEstoqueLojaProduto, {
  foreignKey: "movimentacaoEstoqueLojaId",
  as: "produtosEnviados",
});
MovimentacaoEstoqueLojaProduto.belongsTo(MovimentacaoEstoqueLoja, {
  foreignKey: "movimentacaoEstoqueLojaId",
  as: "movimentacao",
});
MovimentacaoEstoqueLojaProduto.belongsTo(Produto, {
  foreignKey: "produtoId",
  as: "produto",
});
Loja.hasMany(EstoqueLoja, {
  foreignKey: "lojaId",
  as: "estoques",
});
Produto.hasMany(EstoqueLoja, {
  foreignKey: "produtoId",
  as: "estoquesEmLojas",
});
EstoqueLoja.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });
EstoqueLoja.belongsTo(Produto, { foreignKey: "produtoId", as: "produto" });

Loja.hasMany(GastoFixoLoja, {
  foreignKey: "lojaId",
  sourceKey: "id",
  as: "gastosFixos",
});
GastoFixoLoja.belongsTo(Loja, {
  foreignKey: "lojaId",
  targetKey: "id",
  as: "loja",
});

Loja.hasMany(GastoTotalFixoLoja, {
  foreignKey: "lojaId",
  sourceKey: "id",
  as: "gastosFixosTotaisMensais",
});
GastoTotalFixoLoja.belongsTo(Loja, {
  foreignKey: "lojaId",
  targetKey: "id",
  as: "loja",
});

Loja.hasMany(ExtintorLoja, {
  foreignKey: "lojaId",
  sourceKey: "id",
  as: "extintores",
});
ExtintorLoja.belongsTo(Loja, {
  foreignKey: "lojaId",
  targetKey: "id",
  as: "loja",
});

Loja.hasMany(FechamentoMensalRelatorio, {
  foreignKey: "lojaId",
  sourceKey: "id",
  as: "fechamentosMensaisRelatorio",
});
FechamentoMensalRelatorio.belongsTo(Loja, {
  foreignKey: "lojaId",
  targetKey: "id",
  as: "loja",
});

Usuario.hasMany(FechamentoMensalRelatorio, {
  foreignKey: "fechadoPorUsuarioId",
  sourceKey: "id",
  as: "fechamentosMensaisCriados",
});
FechamentoMensalRelatorio.belongsTo(Usuario, {
  foreignKey: "fechadoPorUsuarioId",
  targetKey: "id",
  as: "fechadoPor",
});

Usuario.hasMany(Manutencao, {
  foreignKey: "criadoPorId",
  as: "manutencoesCriadas",
});
Manutencao.belongsTo(Usuario, {
  foreignKey: "criadoPorId",
  as: "criadoPor",
});

Usuario.hasMany(Manutencao, {
  foreignKey: "resolvidoPorId",
  as: "manutencoesResolvidas",
});
Manutencao.belongsTo(Usuario, {
  foreignKey: "resolvidoPorId",
  as: "resolvidoPor",
});
Manutencao.belongsTo(Usuario, { foreignKey: "destinatarioId", as: "destinatario" });
Manutencao.belongsTo(Usuario, { foreignKey: "aceitaPorId", as: "aceitaPor" });
Manutencao.belongsTo(Usuario, { foreignKey: "finalizadaPorId", as: "finalizadaPor" });
Manutencao.belongsTo(Usuario, { foreignKey: "autorizadaPorId", as: "autorizadaPor" });

Manutencao.belongsToMany(Usuario, {
  through: ManutencaoUsuario,
  foreignKey: "manutencaoId",
  otherKey: "usuarioId",
  as: "funcionariosPermitidos",
});

Usuario.belongsToMany(Manutencao, {
  through: ManutencaoUsuario,
  foreignKey: "usuarioId",
  otherKey: "manutencaoId",
  as: "manutencoesPermitidas",
});

Manutencao.hasMany(ManutencaoUsuario, {
  foreignKey: "manutencaoId",
  as: "vinculosUsuarios",
});
ManutencaoUsuario.belongsTo(Manutencao, { foreignKey: "manutencaoId" });
ManutencaoUsuario.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "usuario",
});

Loja.hasMany(Manutencao, {
  foreignKey: "lojaId",
  as: "manutencoes",
});
Manutencao.belongsTo(Loja, {
  foreignKey: "lojaId",
  as: "loja",
});

Maquina.hasMany(Manutencao, {
  foreignKey: "maquinaId",
  as: "manutencoes",
});
Manutencao.belongsTo(Maquina, {
  foreignKey: "maquinaId",
  as: "maquina",
});

Usuario.hasMany(Manutencao, {
  foreignKey: "responsavelId",
  as: "manutencoesResponsavel",
});
Manutencao.belongsTo(Usuario, {
  foreignKey: "responsavelId",
  as: "responsavel",
});

Manutencao.belongsTo(Peca, {
  foreignKey: "pecaPlanejadaId",
  as: "pecaPlanejada",
});
Manutencao.belongsTo(Usuario, {
  foreignKey: "pecaPlanejadaFuncionarioId",
  as: "pecaPlanejadaFuncionario",
});

AlertaMovimentacao.belongsTo(Maquina, {
  foreignKey: "maquinaId",
  as: "maquina",
});
AlertaMovimentacao.belongsTo(Loja, {
  foreignKey: "lojaId",
  as: "loja",
});
AlertaMovimentacao.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "usuario",
});
AlertaMovimentacao.belongsTo(Usuario, {
  foreignKey: "resolvidoPorId",
  as: "resolvidoPor",
});

Loja.hasMany(Sangria, {
  foreignKey: "lojaId",
  as: "sangrias",
});
Sangria.belongsTo(Loja, {
  foreignKey: "lojaId",
  as: "loja",
});

Usuario.hasMany(Sangria, {
  foreignKey: "usuarioId",
  as: "sangriasCriadas",
});
Sangria.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "usuario",
});

GastoVariavel.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });
GastoVariavel.belongsTo(Veiculo, { foreignKey: "veiculoId", as: "veiculo" });
Usuario.hasMany(GastoVariavel, {
  foreignKey: "usuarioId",
  as: "gastosVariaveis",
});
Veiculo.hasMany(GastoVariavel, {
  foreignKey: "veiculoId",
  as: "gastosVariaveis",
});

Usuario.hasMany(Roteiro, {
  foreignKey: "usuarioId",
  as: "roteiros",
});
Roteiro.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "funcionario",
});

Veiculo.hasMany(Roteiro, {
  foreignKey: "veiculoId",
  as: "roteiros",
});
Roteiro.belongsTo(Veiculo, {
  foreignKey: "veiculoId",
  as: "veiculo",
});

Roteiro.hasMany(RoteiroItem, {
  foreignKey: "roteiroId",
  as: "itens",
  onDelete: "CASCADE",
});
RoteiroItem.belongsTo(Roteiro, {
  foreignKey: "roteiroId",
  as: "roteiro",
});
RoteiroItem.belongsTo(Loja, {
  foreignKey: "lojaId",
  as: "loja",
});
Loja.hasMany(RoteiroItem, {
  foreignKey: "lojaId",
  as: "itensRoteiro",
});

Usuario.hasMany(TreinamentoVideo, {
  foreignKey: "criadoPorId",
  as: "videosTreinamentoCriados",
});
TreinamentoVideo.belongsTo(Usuario, {
  foreignKey: "criadoPorId",
  as: "criadoPor",
});

Usuario.hasMany(TreinamentoFeedback, {
  foreignKey: "usuarioId",
  as: "feedbacksTreinamento",
});
TreinamentoFeedback.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "usuario",
});

Fornecedor.hasMany(FornecedorProduto, {
  foreignKey: "fornecedorId",
  as: "produtos",
  onDelete: "CASCADE",
});
FornecedorProduto.belongsTo(Fornecedor, {
  foreignKey: "fornecedorId",
  as: "fornecedor",
});

Fornecedor.hasMany(FornecedorAnexo, {
  foreignKey: "fornecedorId",
  as: "anexos",
  onDelete: "CASCADE",
});
FornecedorAnexo.belongsTo(Fornecedor, {
  foreignKey: "fornecedorId",
  as: "fornecedor",
});

Usuario.hasMany(DesenvolvimentoSugestao, {
  foreignKey: "criadoPorId",
  as: "sugestoesDesenvolvimentoCriadas",
});
DesenvolvimentoSugestao.belongsTo(Usuario, {
  foreignKey: "criadoPorId",
  as: "criadoPor",
});
DesenvolvimentoSugestao.belongsTo(Usuario, {
  foreignKey: "respondidoPorId",
  as: "respondidoPor",
});
DesenvolvimentoSugestao.belongsTo(Usuario, {
  foreignKey: "desenvolvidoPorId",
  as: "desenvolvidoPor",
});
DesenvolvimentoSugestao.belongsTo(Usuario, {
  foreignKey: "baixadoPorId",
  as: "baixadoPor",
});

ModoSeguranca.belongsTo(Usuario, {
  foreignKey: "ativadoPorId",
  as: "ativadoPor",
});
ModoSeguranca.belongsTo(Usuario, {
  foreignKey: "desativadoPorId",
  as: "desativadoPor",
});

Insumo.hasMany(InsumoCompra, { foreignKey: "insumoId", as: "compras" });
InsumoCompra.belongsTo(Insumo, { foreignKey: "insumoId", as: "insumo" });
InsumoCompra.belongsTo(Fornecedor, {
  foreignKey: "fornecedorId",
  as: "fornecedor",
});
InsumoCompra.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });

Insumo.hasMany(InsumoConsumo, { foreignKey: "insumoId", as: "consumos" });
InsumoConsumo.belongsTo(Insumo, { foreignKey: "insumoId", as: "insumo" });
InsumoConsumo.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });

Produto.hasMany(ReceitaInsumo, { foreignKey: "produtoId", as: "receita" });
ReceitaInsumo.belongsTo(Produto, { foreignKey: "produtoId", as: "produto" });
Insumo.hasMany(ReceitaInsumo, { foreignKey: "insumoId", as: "receitas" });
ReceitaInsumo.belongsTo(Insumo, { foreignKey: "insumoId", as: "insumo" });

// Produto montado com outros produtos (Depósito Principal)
Produto.hasMany(ComposicaoProduto, { foreignKey: "produtoId", as: "composicao" });
ComposicaoProduto.belongsTo(Produto, { foreignKey: "produtoId", as: "produto" });
// componenteId aponta para produto, insumo ou peça (ver tipo): sem associação fixa
MontagemProduto.belongsTo(Produto, { foreignKey: "produtoId", as: "produto" });
MontagemProduto.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });

Produto.hasMany(PedidoPelucia, {
  foreignKey: "produtoId",
  as: "pedidosPelucia",
});
PedidoPelucia.belongsTo(Produto, { foreignKey: "produtoId", as: "produto" });

Produto.hasMany(ProdutoCustoHistorico, {
  foreignKey: "produtoId",
  as: "historicoCustos",
  onDelete: "CASCADE",
});
ProdutoCustoHistorico.belongsTo(Produto, { foreignKey: "produtoId", as: "produto" });
ProdutoCustoHistorico.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });
CotacaoMoeda.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });

// Ponto -> Usuário, local e quem ajustou
Usuario.hasMany(RegistroPonto, { foreignKey: "usuarioId", as: "registrosPonto" });
RegistroPonto.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });
RegistroPonto.belongsTo(Usuario, { foreignKey: "criadoPorId", as: "criadoPor" });
RegistroPonto.belongsTo(Usuario, { foreignKey: "desconsideradaPorId", as: "desconsideradaPor" });
RegistroPonto.belongsTo(LocalPonto, { foreignKey: "localPontoId", as: "local" });
LocalPonto.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });

// Metas por loja -> comissões por usuário; lançamentos do financeiro
MetaLoja.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });
MetaLoja.hasMany(ComissaoMeta, { foreignKey: "metaId", as: "comissoes", onDelete: "CASCADE" });
ComissaoMeta.belongsTo(MetaLoja, { foreignKey: "metaId", as: "meta" });
ComissaoMeta.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });
LancamentoMeta.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });
LancamentoMeta.belongsTo(Usuario, { foreignKey: "criadoPorId", as: "criadoPor" });

// Tarefas e calendário
Tarefa.belongsTo(Usuario, { foreignKey: "criadoPorId", as: "criadoPor" });
Tarefa.belongsTo(Usuario, { foreignKey: "responsavelId", as: "responsavel" });
Tarefa.belongsTo(Usuario, { foreignKey: "feitaPorId", as: "feitaPor" });
Tarefa.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });
Tarefa.belongsTo(TarefaRepeticao, { foreignKey: "repeticaoId", as: "repeticao", constraints: false });

// Campanhas (evento com período, custos e máquinas)
Campanha.belongsTo(Usuario, { foreignKey: "criadoPorId", as: "criadoPor", constraints: false });
Campanha.belongsTo(Usuario, { foreignKey: "responsavelId", as: "responsavel", constraints: false });
Campanha.hasMany(CampanhaPessoa, { foreignKey: "campanhaId", as: "pessoas", onDelete: "CASCADE" });
Campanha.hasMany(CampanhaVeiculo, { foreignKey: "campanhaId", as: "veiculos", onDelete: "CASCADE" });
Campanha.hasMany(CampanhaCusto, { foreignKey: "campanhaId", as: "custos", onDelete: "CASCADE" });
Campanha.hasMany(CampanhaMaquina, { foreignKey: "campanhaId", as: "maquinas", onDelete: "CASCADE" });
Campanha.hasMany(Tarefa, { foreignKey: "campanhaId", as: "tarefas", constraints: false });
Tarefa.belongsTo(Campanha, { foreignKey: "campanhaId", as: "campanha", constraints: false });
CampanhaPessoa.belongsTo(Campanha, { foreignKey: "campanhaId", as: "campanha" });
CampanhaPessoa.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });
CampanhaVeiculo.belongsTo(Campanha, { foreignKey: "campanhaId", as: "campanha" });
CampanhaVeiculo.belongsTo(Veiculo, { foreignKey: "veiculoId", as: "veiculo" });
CampanhaCusto.belongsTo(Campanha, { foreignKey: "campanhaId", as: "campanha" });
CampanhaMaquina.belongsTo(Campanha, { foreignKey: "campanhaId", as: "campanha" });
CampanhaMaquina.belongsTo(Maquina, { foreignKey: "maquinaId", as: "maquina" });
Campanha.hasMany(CampanhaCompra, { foreignKey: "campanhaId", as: "compras", onDelete: "CASCADE" });
CampanhaCompra.belongsTo(Campanha, { foreignKey: "campanhaId", as: "campanha" });
CampanhaCompra.belongsTo(Compra, { foreignKey: "compraId", as: "compra", constraints: false });
TarefaRepeticao.hasMany(Tarefa, { foreignKey: "repeticaoId", as: "tarefas", constraints: false });
TarefaRepeticao.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });
TarefaRepeticao.belongsTo(Usuario, { foreignKey: "criadoPorId", as: "criadoPor" });
PeriodoCalendario.belongsTo(Usuario, { foreignKey: "criadoPorId", as: "criadoPor" });
PedidoPelucia.belongsTo(Usuario, {
  foreignKey: "criadoPorId",
  as: "criadoPor",
});
PedidoPelucia.belongsTo(Usuario, {
  foreignKey: "concluidoPorId",
  as: "concluidoPor",
});
PedidoPelucia.belongsTo(MovimentacaoEstoqueLoja, {
  foreignKey: "movimentacaoEstoqueLojaId",
  as: "movimentacaoEstoqueLoja",
});
PedidoPelucia.hasMany(InsumoConsumo, {
  foreignKey: "pedidoPeluciaId",
  as: "insumosConsumidos",
});
InsumoConsumo.belongsTo(PedidoPelucia, {
  foreignKey: "pedidoPeluciaId",
  as: "pedidoPelucia",
});

Peca.hasMany(EstoquePecaFuncionario, {
  foreignKey: "pecaId",
  as: "estoquesFuncionarios",
});
EstoquePecaFuncionario.belongsTo(Peca, { foreignKey: "pecaId", as: "peca" });
Usuario.hasMany(EstoquePecaFuncionario, {
  foreignKey: "funcionarioId",
  as: "estoquePecas",
});
EstoquePecaFuncionario.belongsTo(Usuario, {
  foreignKey: "funcionarioId",
  as: "funcionario",
});

Peca.hasMany(MovimentacaoPeca, { foreignKey: "pecaId", as: "envios" });
MovimentacaoPeca.belongsTo(Peca, { foreignKey: "pecaId", as: "peca" });
MovimentacaoPeca.belongsTo(Usuario, {
  foreignKey: "funcionarioId",
  as: "funcionario",
});
MovimentacaoPeca.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "enviadoPor",
});

Manutencao.hasMany(ManutencaoPeca, {
  foreignKey: "manutencaoId",
  as: "pecasUsadas",
});
ManutencaoPeca.belongsTo(Manutencao, {
  foreignKey: "manutencaoId",
  as: "manutencao",
});
ManutencaoPeca.belongsTo(Peca, { foreignKey: "pecaId", as: "peca" });
ManutencaoPeca.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });

Manutencao.hasMany(ManutencaoPecaQuebrada, {
  foreignKey: "manutencaoId",
  as: "pecasQuebradas",
});
ManutencaoPecaQuebrada.belongsTo(Manutencao, {
  foreignKey: "manutencaoId",
  as: "manutencao",
});
ManutencaoPecaQuebrada.belongsTo(Peca, { foreignKey: "pecaId", as: "peca" });
ManutencaoPecaQuebrada.belongsTo(Usuario, {
  foreignKey: "funcionarioId",
  as: "funcionario",
});

Loja.hasMany(Envio, { foreignKey: "lojaDestinoId", as: "enviosRecebidos" });
Envio.belongsTo(Loja, { foreignKey: "lojaDestinoId", as: "lojaDestino" });
Envio.belongsTo(Usuario, { foreignKey: "separadoPorId", as: "separadoPor" });
Envio.belongsTo(Transportador, {
  foreignKey: "transportadorId",
  as: "transportador",
});
Roteiro.hasMany(Envio, { foreignKey: "roteiroId", as: "envios" });
// Pessoas da rota (várias): motorista, consultora, gestora...
Roteiro.belongsToMany(Usuario, { through: RoteiroUsuario, foreignKey: "roteiroId", otherKey: "usuarioId", as: "pessoas" });
Roteiro.hasMany(RoteiroUsuario, { foreignKey: "roteiroId", as: "vinculosPessoas" });
Envio.belongsTo(Roteiro, { foreignKey: "roteiroId", as: "roteiro" });
Envio.belongsTo(Tarefa, { foreignKey: "tarefaId", as: "visita", constraints: false });
Tarefa.hasMany(Envio, { foreignKey: "tarefaId", as: "envios", constraints: false });
Roteiro.belongsTo(Usuario, { foreignKey: "criadoPorId", as: "criadoPor" });
Envio.belongsTo(Usuario, {
  foreignKey: "despachadoPorId",
  as: "despachadoPor",
});

Envio.hasMany(Lacre, { foreignKey: "envioId", as: "lacres" });

// Malotes de dinheiro (por loja; usados no Registrar Dinheiro)
Malote.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });
Malote.belongsTo(Maquina, { foreignKey: "maquinaId", as: "maquina", constraints: false });
Loja.hasMany(Malote, { foreignKey: "lojaId", as: "malotes" });
Malote.belongsTo(RegistroDinheiro, { foreignKey: "registroDinheiroId", as: "registroDinheiro" });
RegistroDinheiro.hasMany(Malote, { foreignKey: "registroDinheiroId", as: "malotes" });
Lacre.belongsTo(Envio, { foreignKey: "envioId", as: "envio" });
Lacre.belongsTo(Usuario, { foreignKey: "conferidoPorId", as: "conferidoPor" });

Lacre.hasMany(ItemLacre, { foreignKey: "lacreId", as: "itens" });
ItemLacre.belongsTo(Lacre, { foreignKey: "lacreId", as: "lacre" });
ItemLacre.belongsTo(Produto, { foreignKey: "produtoId", as: "produto" });

Compra.belongsTo(Fornecedor, { foreignKey: "fornecedorId", as: "fornecedor" });
Compra.belongsTo(Usuario, { foreignKey: "criadoPorId", as: "criadoPor" });
Compra.belongsTo(Usuario, { foreignKey: "compradorId", as: "comprador" });
Compra.belongsTo(Usuario, { foreignKey: "recebidoPorId", as: "recebidoPor" });

Compra.hasMany(CompraItem, { foreignKey: "compraId", as: "itens", onDelete: "CASCADE" });
CompraItem.belongsTo(Compra, { foreignKey: "compraId", as: "compra" });
CompraItem.belongsTo(Produto, { foreignKey: "produtoId", as: "produto" });
CompraItem.belongsTo(Insumo, { foreignKey: "insumoId", as: "insumo" });
CompraItem.belongsTo(Peca, { foreignKey: "pecaId", as: "peca" });
CompraItem.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });

Compra.hasMany(CompraCustoAdicional, {
  foreignKey: "compraId",
  as: "custosAdicionais",
  onDelete: "CASCADE",
});
CompraCustoAdicional.belongsTo(Compra, { foreignKey: "compraId", as: "compra" });

Compra.hasMany(ContaPagar, { foreignKey: "compraId", as: "contasPagar" });
ContaPagar.belongsTo(Compra, { foreignKey: "compraId", as: "compra" });
ContaPagar.belongsTo(Fornecedor, { foreignKey: "fornecedorId", as: "fornecedor" });
ContaPagar.belongsTo(Usuario, { foreignKey: "criadoPorId", as: "criadoPor" });
ContaPagar.belongsTo(Usuario, { foreignKey: "pagoPorId", as: "pagoPor" });

// Financeiro (14/12/2026) — ver models/financeiro.js
const semFk = { constraints: false };
ContaPagar.belongsTo(FinCategoria, { foreignKey: "categoriaId", as: "categoria", ...semFk });
ContaPagar.belongsTo(FinCentroCusto, { foreignKey: "centroCustoId", as: "centroCusto", ...semFk });
ContaPagar.belongsTo(Loja, { foreignKey: "lojaId", as: "loja", ...semFk });
ContaPagar.belongsTo(FinEmpresa, { foreignKey: "empresaId", as: "empresa", ...semFk });
ContaPagar.belongsTo(FinConta, { foreignKey: "contaPrevistaId", as: "contaPrevista", ...semFk });
ContaPagar.hasMany(FinRateio, { foreignKey: "contaPagarId", as: "rateios", ...semFk });
ContaPagar.hasMany(FinBaixa, { foreignKey: "contaPagarId", as: "baixas", ...semFk });
FinRateio.belongsTo(FinCategoria, { foreignKey: "categoriaId", as: "categoria", ...semFk });
FinRateio.belongsTo(FinCentroCusto, { foreignKey: "centroCustoId", as: "centroCusto", ...semFk });
FinRateio.belongsTo(Loja, { foreignKey: "lojaId", as: "loja", ...semFk });
FinBaixa.belongsTo(ContaPagar, { foreignKey: "contaPagarId", as: "titulo", ...semFk });
FinBaixa.belongsTo(FinConta, { foreignKey: "contaId", as: "conta", ...semFk });
FinBaixa.belongsTo(FinLote, { foreignKey: "loteId", as: "lote", ...semFk });
FinBaixa.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario", ...semFk });
FinLote.hasMany(FinBaixa, { foreignKey: "loteId", as: "baixas", ...semFk });
FinMovimento.belongsTo(FinConta, { foreignKey: "contaId", as: "conta", ...semFk });
FinMovimento.belongsTo(FinBaixa, { foreignKey: "baixaId", as: "baixa", ...semFk });
FinMovimento.belongsTo(FinCategoria, { foreignKey: "categoriaId", as: "categoria", ...semFk });
FinMovimento.belongsTo(Loja, { foreignKey: "lojaId", as: "loja", ...semFk });
FinMovimento.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario", ...semFk });
FinConta.belongsTo(FinEmpresa, { foreignKey: "empresaId", as: "empresa", ...semFk });
FinConta.belongsTo(Loja, { foreignKey: "lojaId", as: "loja", ...semFk });
FinCategoria.belongsTo(FinCategoria, { foreignKey: "parentId", as: "pai", ...semFk });
FinExtratoItem.belongsTo(FinMovimento, { foreignKey: "movimentoId", as: "movimento", ...semFk });
// Solicitações ao Financeiro (14/12/2026)
ContaPagar.belongsTo(Usuario, { foreignKey: "favorecidoUsuarioId", as: "favorecido", ...semFk });
SolicitacaoFinanceira.belongsTo(Usuario, { foreignKey: "criadoPorId", as: "criadoPor", ...semFk });
SolicitacaoFinanceira.belongsTo(Usuario, { foreignKey: "respondidoPorId", as: "respondidoPor", ...semFk });
SolicitacaoFinanceira.belongsTo(Loja, { foreignKey: "lojaId", as: "loja", ...semFk });
SolicitacaoFinanceira.belongsTo(ContaPagar, { foreignKey: "contaPagarId", as: "titulo", ...semFk });
SugestaoCompra.belongsTo(ContaPagar, { foreignKey: "contaPagarGeradaId", as: "contaGerada", ...semFk });

SugestaoCompra.hasMany(SugestaoCompraItem, {
  foreignKey: "sugestaoCompraId",
  as: "itens",
  onDelete: "CASCADE",
});
SugestaoCompraItem.belongsTo(SugestaoCompra, {
  foreignKey: "sugestaoCompraId",
  as: "sugestaoCompra",
});
SugestaoCompraItem.belongsTo(Produto, { foreignKey: "produtoId", as: "produto" });
SugestaoCompraItem.belongsTo(Insumo, { foreignKey: "insumoId", as: "insumo" });
SugestaoCompraItem.belongsTo(Peca, { foreignKey: "pecaId", as: "peca" });
SugestaoCompraItem.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });

SugestaoCompra.belongsTo(Usuario, { foreignKey: "criadoPorId", as: "criadoPor" });
SugestaoCompra.belongsTo(Usuario, {
  foreignKey: "respondidoPorId",
  as: "respondidoPor",
});
SugestaoCompra.belongsTo(Compra, {
  foreignKey: "compraGeradaId",
  as: "compraGerada",
});

RegistroDinheiro.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });
RegistroDinheiro.belongsTo(Maquina, { foreignKey: "maquinaId", as: "maquina" });
RegistroDinheiro.belongsTo(Usuario, {
  foreignKey: "contadoPorId",
  as: "contadoPor",
});
RegistroDinheiro.belongsTo(Usuario, {
  foreignKey: "conferidoPorId",
  as: "conferidoPor",
});
RegistroDinheiro.belongsTo(Usuario, {
  foreignKey: "alertaBlinkResolvidoPorId",
  as: "alertaBlinkResolvidoPor",
});
RegistroDinheiro.belongsTo(Usuario, {
  foreignKey: "alertaFichasBlinkResolvidoPorId",
  as: "alertaFichasBlinkResolvidoPor",
});

Maquina.hasMany(TransferenciaMaquina, {
  foreignKey: "maquinaId",
  as: "transferencias",
});
TransferenciaMaquina.belongsTo(Maquina, {
  foreignKey: "maquinaId",
  as: "maquina",
});
TransferenciaMaquina.belongsTo(Loja, {
  foreignKey: "lojaOrigemId",
  as: "lojaOrigem",
});
TransferenciaMaquina.belongsTo(Loja, {
  foreignKey: "lojaDestinoId",
  as: "lojaDestino",
});
TransferenciaMaquina.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "usuario",
});

ProjetoLoja.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });
ProjetoLoja.belongsTo(Usuario, { foreignKey: "criadoPorId", as: "criadoPor" });
ProjetoLoja.hasMany(ProjetoLojaMaquina, {
  foreignKey: "projetoLojaId",
  as: "maquinas",
  onDelete: "CASCADE",
});
ProjetoLoja.hasMany(ProjetoLojaCusto, {
  foreignKey: "projetoLojaId",
  as: "custos",
  onDelete: "CASCADE",
});
ProjetoLojaMaquina.belongsTo(ProjetoLoja, {
  foreignKey: "projetoLojaId",
  as: "projeto",
});
ProjetoLojaMaquina.belongsTo(Maquina, { foreignKey: "maquinaId", as: "maquina" });
ProjetoLojaCusto.belongsTo(ProjetoLoja, {
  foreignKey: "projetoLojaId",
  as: "projeto",
});
ProjetoLoja.hasMany(ProjetoLojaMidia, {
  foreignKey: "projetoLojaId",
  as: "midias",
  onDelete: "CASCADE",
});
ProjetoLojaMidia.belongsTo(ProjetoLoja, {
  foreignKey: "projetoLojaId",
  as: "projeto",
});
ProjetoLoja.hasMany(ProjetoLojaMaquinaHistorico, {
  foreignKey: "projetoLojaId",
  as: "historicoMaquinas",
  onDelete: "CASCADE",
});
ProjetoLojaMaquinaHistorico.belongsTo(ProjetoLoja, {
  foreignKey: "projetoLojaId",
  as: "projeto",
});
ProjetoLojaMaquinaHistorico.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "usuario",
});

export {
  WhatsappConfig,
  AlertaOffline,
  PushInscricao,
  PushAlertaVisto,
  TipoProduto,
  BlynkLeituraDiaria,
  VendaMaquina,
  VendPagoTerminal,
  VendPagoFaturamentoDia,
  VendPagoNome,
  Shopping,
  Documento,
  RoteiroUsuario,
  Usuario,
  Loja,
  Maquina,
  Produto,
  Movimentacao,
  MovimentacaoProduto,
  LogAtividade,
  UsuarioLoja,
  EstoqueLoja,
  MovimentacaoEstoqueLoja,
  MovimentacaoEstoqueLojaProduto,
  AlertaIgnorado,
  Veiculo,
  MovimentacaoVeiculo,
  RegistroDinheiro,
  GastoVariavel,
  GastoFixoLoja,
  GastoTotalFixoLoja,
  ExtintorLoja,
  FechamentoMensalRelatorio,
  Manutencao,
  ManutencaoUsuario,
  Sangria,
  AlertaMovimentacao,
  Roteiro,
  RoteiroItem,
  TreinamentoVideo,
  TreinamentoFeedback,
  Fornecedor,
  FornecedorProduto,
  FornecedorAnexo,
  DesenvolvimentoSugestao,
  ModoSeguranca,
  Insumo,
  InsumoCompra,
  InsumoConsumo,
  ReceitaInsumo,
  ComposicaoProduto,
  MontagemProduto,
  PedidoPelucia,
  Peca,
  EstoquePecaFuncionario,
  MovimentacaoPeca,
  ManutencaoPeca,
  ManutencaoPecaQuebrada,
  Envio,
  Lacre,
  Malote,
  ItemLacre,
  Transportador,
  Compra,
  CompraItem,
  CompraCustoAdicional,
  ContaPagar,
  SolicitacaoFinanceira,
  FinEmpresa,
  FinConta,
  FinCategoria,
  FinCentroCusto,
  FinRateio,
  FinLote,
  FinBaixa,
  FinMovimento,
  FinImportacao,
  FinExtratoItem,
  FinAuditoria,
  FinConfig,
  FinSistemaExcluido,
  TransferenciaMaquina,
  SugestaoCompra,
  SugestaoCompraItem,
  TipoMaquina,
  ProjetoLoja,
  ProjetoLojaMaquina,
  ProjetoLojaCusto,
  ProjetoLojaMidia,
  ProjetoLojaMaquinaHistorico,
  ProdutoCustoHistorico,
  CotacaoMoeda,
  RegistroPonto,
  PontoExtraDia,
  CategoriaProduto,
  SubcategoriaProduto,
  LocalPonto,
  MetaLoja,
  ComissaoMeta,
  LancamentoMeta,
  Tarefa,
  TarefaRepeticao,
  Campanha,
  CampanhaPessoa,
  CampanhaVeiculo,
  CampanhaCusto,
  CampanhaMaquina,
  CampanhaCompra,
  PeriodoCalendario,
  Perfil,
  Configuracao,
};
