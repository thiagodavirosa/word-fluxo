import { describe, expect, it } from "vitest";
import { ajustarLinhas, avisosDeTexto, renderSvg, validar } from "./index";

const figura = (elementos: unknown[]) =>
  validar({ schema: "fluxo-word/1.0", id: "q", tipo: "x", titulo: "Q", tela: { largura: 600, altura: 300 }, elementos, conectores: [] });

const linhasDesenhadas = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]).filter((t) => t !== "Q");

describe("quebra automática de linhas nas formas", () => {
  const longo = "Verificar a conformidade do projeto executivo com as normas vigentes";

  it("quebra o texto de uma caixa que passa da largura", () => {
    const svg = renderSvg(figura([{ id: "a", forma: "caixa", x: 20, y: 20, w: 160, h: 120, texto: longo }]));
    const linhas = linhasDesenhadas(svg);
    expect(linhas.length).toBeGreaterThan(2);
    expect(linhas.join(" ")).toBe(longo);
  });

  it("não mexe em texto que cabe, nem nas quebras escritas pelo usuário", () => {
    const svg = renderSvg(figura([{ id: "a", forma: "caixa", x: 20, y: 20, w: 200, h: 80, texto: "Etapa 1\nconferir" }]));
    expect(linhasDesenhadas(svg)).toEqual(["Etapa 1", "conferir"]);
  });

  it("quebra o texto de decisões e de figuras", () => {
    for (const forma of ["decisao", "terminador", "elipse"]) {
      const linhas = linhasDesenhadas(renderSvg(figura([{ id: "a", forma, x: 20, y: 20, w: 140, h: 140, texto: longo }])));
      expect(linhas.length, forma).toBeGreaterThan(2);
    }
  });

  it("quebra o subtítulo da caixa", () => {
    const linhas = linhasDesenhadas(renderSvg(figura([{ id: "a", forma: "caixa", x: 20, y: 20, w: 140, h: 120, texto: "Título", subtitulo: longo }])));
    expect(linhas[0]).toBe("Título");
    expect(linhas.length).toBeGreaterThan(3);
  });

  it("ajustarLinhas preserva linhas em branco e as que cabem", () => {
    expect(ajustarLinhas("curto\n\nOutra linha bem mais comprida que o limite", 80, 13)).toEqual(["curto", "", "Outra linha", "bem mais", "comprida que", "o limite"]);
  });

  it("o aviso deixa de acusar largura quando a quebra resolve, e só acusa altura ou palavra enorme", () => {
    const cabe = figura([{ id: "a", forma: "caixa", x: 0, y: 0, w: 160, h: 140, texto: longo }]);
    expect(avisosDeTexto(cabe)).toHaveLength(0);
    const baixa = figura([{ id: "a", forma: "caixa", x: 0, y: 0, w: 160, h: 40, texto: longo }]);
    expect(avisosDeTexto(baixa)[0].mensagem).toMatch(/mais alto/);
    const palavra = figura([{ id: "a", forma: "caixa", x: 0, y: 0, w: 60, h: 140, texto: "Anticonstitucionalissimamente" }]);
    expect(avisosDeTexto(palavra)[0].mensagem).toMatch(/Palavra/);
  });
});
