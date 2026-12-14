import type { Caixa } from "./rotas";

/** Linha de alinhamento mostrada ao arrastar: `eixo` "x" é uma linha vertical em x = pos; "y", uma horizontal em y = pos. */
export interface Guia {
  eixo: "x" | "y";
  pos: number;
  de: number;
  ate: number;
}

/** Frações da caixa que procuram alinhamento: 0 = esquerda/topo, 0.5 = centro/meio, 1 = direita/base. */
export type Referencias = number[];
const TODAS: Referencias = [0, 0.5, 1];

const inicio = (c: Caixa, eixo: "x" | "y") => (eixo === "x" ? c.x : c.y);
const tamanho = (c: Caixa, eixo: "x" | "y") => (eixo === "x" ? c.w : c.h);

/** Quanto deslocar a caixa, em cada eixo, para alinhar a referência mais próxima (dentro da tolerância) com a de outra caixa. */
export function encaixarEmGuias(caixa: Caixa, outros: Caixa[], tolerancia: number, refsX: Referencias = TODAS, refsY: Referencias = TODAS): { dx: number; dy: number } {
  const melhor = (eixo: "x" | "y", refs: Referencias) => {
    let delta = 0;
    let menor = tolerancia;
    for (const o of outros) {
      for (const f of refs) {
        for (const g of TODAS) {
          const diff = inicio(o, eixo) + tamanho(o, eixo) * g - (inicio(caixa, eixo) + tamanho(caixa, eixo) * f);
          if (Math.abs(diff) <= menor) {
            menor = Math.abs(diff);
            delta = diff;
          }
        }
      }
    }
    return delta;
  };
  return { dx: melhor("x", refsX), dy: melhor("y", refsY) };
}

/** Linhas de alinhamento entre a caixa (já na posição final) e as outras: cada linha cobre as caixas que ela alinha. */
export function listarGuias(caixa: Caixa, outros: Caixa[], refsX: Referencias = TODAS, refsY: Referencias = TODAS, margem = 0.5): Guia[] {
  const guias = new Map<string, Guia>();
  for (const eixo of ["x", "y"] as const) {
    const outro = eixo === "x" ? "y" : "x";
    for (const o of outros) {
      for (const f of eixo === "x" ? refsX : refsY) {
        for (const g of TODAS) {
          const pos = inicio(o, eixo) + tamanho(o, eixo) * g;
          if (Math.abs(pos - (inicio(caixa, eixo) + tamanho(caixa, eixo) * f)) > margem) continue;
          const de = Math.min(inicio(caixa, outro), inicio(o, outro));
          const ate = Math.max(inicio(caixa, outro) + tamanho(caixa, outro), inicio(o, outro) + tamanho(o, outro));
          const chave = `${eixo}:${pos.toFixed(2)}`;
          const antiga = guias.get(chave);
          guias.set(chave, antiga ? { ...antiga, de: Math.min(antiga.de, de), ate: Math.max(antiga.ate, ate) } : { eixo, pos, de, ate });
        }
      }
    }
  }
  return [...guias.values()];
}
