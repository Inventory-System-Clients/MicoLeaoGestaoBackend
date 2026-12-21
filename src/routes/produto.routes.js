import express from "express";
import {
  listarProdutos,
  obterProduto,
  criarProduto,
  atualizarProduto,
  deletarProduto,
  listarCategorias,
  listarCadastroCategorias,
  criarCategoria,
  renomearCategoria,
  excluirCategoria,
  listarSubcategorias,
  listarTipos,
  listarCadastroTipos,
  criarTipo,
  renomearTipo,
  excluirTipo,
  listarCadastroSubcategorias,
  criarSubcategoria,
  renomearSubcategoria,
  excluirSubcategoria,
} from "../controllers/produtoController.js";
import {
  autenticar,
  autorizarRole,
  registrarLog,
} from "../middlewares/auth.js";

const router = express.Router();

router.get("/", autenticar, listarProdutos);
// Tipos de produto (Prêmio, Limpeza...): lista e cadastro
router.get("/tipos", autenticar, listarTipos);
router.get("/tipos/cadastro", autenticar, autorizarRole("ADMIN", "FUNCIONARIO_CADASTRO"), listarCadastroTipos);
router.post("/tipos", autenticar, autorizarRole("ADMIN", "FUNCIONARIO_CADASTRO"), criarTipo);
router.put("/tipos/:id", autenticar, autorizarRole("ADMIN", "FUNCIONARIO_CADASTRO"), renomearTipo);
router.delete("/tipos/:id", autenticar, autorizarRole("ADMIN", "FUNCIONARIO_CADASTRO"), excluirTipo);
router.get("/categorias", autenticar, listarCategorias);
// Cadastro de categorias (botão na tela de Produtos)
router.get("/categorias/cadastro", autenticar, autorizarRole("ADMIN", "FUNCIONARIO_CADASTRO"), listarCadastroCategorias);
router.post("/categorias", autenticar, autorizarRole("ADMIN", "FUNCIONARIO_CADASTRO"), criarCategoria);
router.put("/categorias/:id", autenticar, autorizarRole("ADMIN", "FUNCIONARIO_CADASTRO"), renomearCategoria);
router.delete("/categorias/:id", autenticar, autorizarRole("ADMIN", "FUNCIONARIO_CADASTRO"), excluirCategoria);
// Subcategorias (dentro de cada categoria; botão na tela de Produtos)
router.get("/subcategorias", autenticar, listarSubcategorias);
router.get("/subcategorias/cadastro", autenticar, autorizarRole("ADMIN", "FUNCIONARIO_CADASTRO"), listarCadastroSubcategorias);
router.post("/subcategorias", autenticar, autorizarRole("ADMIN", "FUNCIONARIO_CADASTRO"), criarSubcategoria);
router.put("/subcategorias/:id", autenticar, autorizarRole("ADMIN", "FUNCIONARIO_CADASTRO"), renomearSubcategoria);
router.delete("/subcategorias/:id", autenticar, autorizarRole("ADMIN", "FUNCIONARIO_CADASTRO"), excluirSubcategoria);
router.get("/:id", autenticar, obterProduto);
router.post(
  "/",
  autenticar,
  autorizarRole("ADMIN", "FUNCIONARIO_CADASTRO"),
  registrarLog("CRIAR_PRODUTO", "Produto"),
  criarProduto
);
router.put(
  "/:id",
  autenticar,
  autorizarRole("ADMIN", "FUNCIONARIO_CADASTRO"),
  registrarLog("EDITAR_PRODUTO", "Produto"),
  atualizarProduto
);
router.delete(
  "/:id",
  autenticar,
  autorizarRole("ADMIN", "FUNCIONARIO_CADASTRO"),
  registrarLog("DELETAR_PRODUTO", "Produto"),
  deletarProduto
);

export default router;
