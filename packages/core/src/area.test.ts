import { describe, expect, it } from "vitest";
import { colar, copiar, encaixarEmGuias, listarGuias, validar } from "./index";

const base = () =>
  validar({
    schema: "fluxo-word/1.0",
    id: "t",
    tipo: "x",
    titulo: "T",
    tela: { largura: 800, altura: 400 },
    estilos: { destaque1: { preenchimento: "#ffeecc" }, outro: { espessura: 3 } },
    elementos: [
      { id: "g", forma: "grupo", x: 0, y: 0, w: 400, h: 200, texto: "G", filhos: ["a", "b"] },
      { id: "a", forma: "caixa", x: 20, y: 40, w: 100, h: 40, texto: "A", estiloNome: "destaque1" },
      { id: "b", forma: "caixa", x: 200, y: 40, w: 100, h: 40, texto: "B" },
      { id: "fora", forma: "caixa", x: 500, y: 300, w: 100, h: 40, texto: "Fora" },
    ],
    conectores: [
      { id: "k1", de: "a", para: "b", pontos: [[120, 60], [200, 60]] },
      { id: "k2", de: "b", para: "fora" },
    ],
  });

describe("copiar e colar", () => {
  it("copiar leva só os conectores entre os elementos copiados e o conteúdo do grupo", () => {
    const area = copiar(base(), ["g"])!;
    expect(area.elementos.map((e) => e.id).sort()).toEqual(["a", "b", "g"]);
    expect(area.conectores.map((c) => c.id)).toEqual(["k1"]);
    expect(area.estilos).toEqual({ destaque1: { preenchimento: "#ffeecc" } });
  });

  it("copiar sem seleção devolve nada", () => {
    expect(copiar(base(), [])).toBeNull();
  });

  it("colar cria ids novos, desloca tudo e religa conectores e filhos do grupo", () => {
    const d = base();
    const { diagrama, ids } = colar(d, copiar(d, ["g"])!, 20, 10);
    expect(diagrama.elementos).toHaveLength(d.elementos.length + 3);
    expect(new Set(diagrama.elementos.map((e) => e.id)).size).toBe(diagrama.elementos.length);
    const novoGrupo = diagrama.elementos.find((e) => e.id === ids[0])!;
    expect(novoGrupo).toMatchObject({ forma: "grupo", x: 20, y: 10 });
    expect((novoGrupo as { filhos: string[] }).filhos.every((f) => ids.includes(f))).toBe(true);
    const novoConector = diagrama.conectores.find((c) => c.id !== "k1" && c.id !== "k2")!;
    expect(ids).toContain(novoConector.de);
    expect(ids).toContain(novoConector.para);
    expect(novoConector.pontos).toEqual([[140, 70], [220, 70]]);
    expect(() => validar(diagrama)).not.toThrow();
  });

  it("colar em outra figura leva os estilos nomeados sem sobrescrever os dela", () => {
    const origem = base();
    const destino = validar({ ...base(), id: "u", estilos: { destaque1: { preenchimento: "#000000" } }, elementos: [], conectores: [] });
    const { diagrama } = colar(destino, copiar(origem, ["a"])!, 0, 0);
    expect(diagrama.estilos?.destaque1).toEqual({ preenchimento: "#000000" });
    expect(diagrama.elementos).toHaveLength(1);
  });

  it("o conteúdo copiado não muda se o original mudar depois", () => {
    const d = base();
    const area = copiar(d, ["a"])!;
    (d.elementos[1] as { x: number }).x = 999;
    expect(area.elementos[0]).toMatchObject({ x: 20 });
  });
});

describe("guias de alinhamento", () => {
  const outros = [{ x: 100, y: 100, w: 80, h: 40 }];

  it("encaixa a borda esquerda na borda esquerda de outra caixa, dentro da tolerância", () => {
    const r = encaixarEmGuias({ x: 103, y: 300, w: 60, h: 30 }, outros, 6);
    expect(r).toEqual({ dx: -3, dy: 0 });
  });

  it("encaixa centro com centro", () => {
    const r = encaixarEmGuias({ x: 110, y: 300, w: 60, h: 30 }, outros, 6);
    expect(r.dx).toBe(0); // 110+30 = 140 = 100+40
  });

  it("não encaixa além da tolerância", () => {
    expect(encaixarEmGuias({ x: 120, y: 300, w: 60, h: 30 }, outros, 6)).toEqual({ dx: 0, dy: 0 });
  });

  it("lista a guia vertical cobrindo as duas caixas", () => {
    const guias = listarGuias({ x: 100, y: 300, w: 60, h: 30 }, outros);
    const g = guias.find((x) => x.eixo === "x" && x.pos === 100)!;
    expect(g).toMatchObject({ de: 100, ate: 330 });
  });

  it("restringe as referências (redimensionar só a borda direita)", () => {
    const guias = listarGuias({ x: 10, y: 300, w: 90, h: 30 }, outros, [1], []);
    expect(guias.every((g) => g.eixo === "x")).toBe(true);
    expect(guias).toHaveLength(1);
  });
});
