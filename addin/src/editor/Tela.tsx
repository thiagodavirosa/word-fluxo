import { useMemo, useRef, useState, type PointerEvent as PE } from "react";
import {
  areaDoDesenho,
  caixaDoRotulo,
  caminhoDoConector,
  comConteudo,
  elementoNoPonto,
  encaixarEmGuias,
  listarGuias,
  type Guia,
  ligarExtremidade,
  limites,
  moverConector,
  moverExtremidade,
  moverRotulo,
  moverSegmento,
  mover,
  pontosDoConector,
  redimensionar,
  renderSvg,
  temCaixa,
  type Caixa,
  type Diagrama,
} from "@word-fluxo/core";

export interface Selecao {
  ids: string[];
  conector: string | null;
}

export type Alvo = { tipo: "e" | "c"; id: string };

interface Props {
  diagrama: Diagrama;
  selecao: Selecao;
  /** "selecionar", "conectar" ou uma forma a inserir ao clicar na tela. */
  ferramenta: string;
  zoom: number;
  grade: boolean;
  /** Conector em criação: elemento de origem já escolhido. */
  origem: string | null;
  editando: { alvo: Alvo; valor: string } | null;
  avisos: Set<string>;
  onSelecionar: (s: Selecao) => void;
  onGestoInicio: () => void;
  onPrever: (d: Diagrama) => void;
  onGestoFim: () => void;
  onClicarVazio: (x: number, y: number) => void;
  /** Preenchido pela tela: converte coordenadas da janela em coordenadas do diagrama (null fora da tela). */
  conversorRef: { current: ((cx: number, cy: number) => [number, number] | null) | null };
  onClicarElemento: (id: string) => void;
  onEditar: (alvo: Alvo) => void;
  onValorEdicao: (v: string) => void;
  onConfirmarEdicao: () => void;
  onCancelarEdicao: () => void;
}

type Alca = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
const ALCAS: Alca[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const GRADE = 4;
const AZUL = "#2f6fdc";
const MAGENTA = "#e5006a";
/** Distância, em pixels da tela, a partir da qual uma forma "gruda" no alinhamento de outra. */
const IMA_PX = 6;

function posicaoAlca(c: Caixa, a: Alca): [number, number] {
  const x = a.includes("w") ? c.x : a.includes("e") ? c.x + c.w : c.x + c.w / 2;
  const y = a.includes("n") ? c.y : a.includes("s") ? c.y + c.h : c.y + c.h / 2;
  return [x, y];
}

function novaCaixa(c: Caixa, a: Alca, dx: number, dy: number): Caixa {
  let { x, y, w, h } = c;
  if (a.includes("e")) w += dx;
  if (a.includes("s")) h += dy;
  if (a.includes("w")) {
    x += dx;
    w -= dx;
  }
  if (a.includes("n")) {
    y += dy;
    h -= dy;
  }
  // Não deixa a caixa "virar" ao arrastar além do lado oposto.
  if (w < 16) {
    if (a.includes("w")) x -= 16 - w;
    w = 16;
  }
  if (h < 16) {
    if (a.includes("n")) y -= 16 - h;
    h = 16;
  }
  return { x, y, w, h };
}

type Gesto =
  | { tipo: "mover"; ids: string[]; conector: string | null; inicio: [number, number]; base: Diagrama; movido: boolean; tela: [number, number]; pressionado?: string; duplo?: boolean }
  | { tipo: "laco"; inicio: [number, number]; somar: string[] }
  | { tipo: "ponta"; id: string; ponta: "de" | "para"; base: Diagrama; ultimo: [number, number] }
  | { tipo: "rotulo"; id: string; inicio: [number, number]; base: Diagrama; movido: boolean; tela: [number, number] }
  | { tipo: "segmento"; id: string; i: number; inicio: [number, number]; base: Diagrama }
  | { tipo: "redim"; id: string; alca: Alca; inicio: [number, number]; base: Diagrama; caixa: Caixa };

export function Tela(p: Props) {
  const { diagrama: d, zoom } = p;
  const svgRef = useRef<SVGSVGElement>(null);
  const gesto = useRef<Gesto | null>(null);
  const [laco, setLacoEstado] = useState<Caixa | null>(null);
  const lacoRef = useRef<Caixa | null>(null);
  const setLaco = (c: Caixa | null) => {
    lacoRef.current = c;
    setLacoEstado(c);
  };
  const [guias, setGuias] = useState<Guia[]>([]);
  /** Último clique num elemento, para reconhecer o duplo clique mesmo com a captura do ponteiro (que desvia o evento nativo). */
  const ultimoToque = useRef<{ id: string; t: number; x: number; y: number } | null>(null);
  const { largura, altura } = d.tela;
  const { w: vw, h: vh, k } = areaDoDesenho(d);
  const zk = zoom * k;
  const ima = IMA_PX / zk;

  // O SVG exibido é o mesmo que será inserido no Word; só a camada de interação é desenhada à parte.
  const html = useMemo(() => renderSvg(d), [d]);

  function ponto(e: PE): [number, number] {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const q = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return [q.x, q.y];
  }
  p.conversorRef.current = (cx, cy) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const r = svg.getBoundingClientRect();
    if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return null;
    return [((cx - r.left) / r.width) * vw, ((cy - r.top) / r.height) * vh];
  };
  const caixaRotulo = (c: Diagrama["conectores"][number]) => caixaDoRotulo(d, c);
  const encaixar = (v: number) => (p.grade ? Math.round(v / GRADE) * GRADE : v);

  function capturar(e: PE) {
    try {
      svgRef.current!.setPointerCapture(e.pointerId);
    } catch {
      /* ponteiro sintético (testes): segue sem captura */
    }
  }

  function iniciarMover(e: PE, ids: string[], conector: string | null, pressionado?: string, duplo?: boolean) {
    gesto.current = { tipo: "mover", ids, conector, inicio: ponto(e), base: d, movido: false, tela: [e.clientX, e.clientY], pressionado, duplo };
    p.onGestoInicio();
    capturar(e);
  }

  function aoPressionarElemento(e: PE, id: string) {
    e.stopPropagation();
    e.preventDefault();
    if (p.ferramenta === "conectar") return p.onClicarElemento(id);
    if (p.ferramenta !== "selecionar") return;
    const jaSelecionado = p.selecao.ids.includes(id);
    // Shift ou Ctrl (Cmd) + clique soma ou tira uma forma da seleção.
    const somar = e.shiftKey || e.ctrlKey || e.metaKey;
    const agora = performance.now();
    const ult = ultimoToque.current;
    const duplo = !somar && !!ult && ult.id === id && agora - ult.t < 450 && Math.hypot(e.clientX - ult.x, e.clientY - ult.y) < 6;
    ultimoToque.current = duplo || somar ? null : { id, t: agora, x: e.clientX, y: e.clientY };
    const ids = somar
      ? jaSelecionado
        ? p.selecao.ids.filter((x) => x !== id)
        : [...p.selecao.ids, id]
      : jaSelecionado
        ? p.selecao.ids
        : [id];
    p.onSelecionar({ ids, conector: null });
    if (ids.includes(id)) iniciarMover(e, ids, null, id, duplo);
  }

  function aoPressionarConector(e: PE, id: string) {
    e.stopPropagation();
    e.preventDefault();
    if (p.ferramenta !== "selecionar") return;
    p.onSelecionar({ ids: [], conector: id });
    if (d.conectores.find((c) => c.id === id)?.pontos) iniciarMover(e, [], id);
  }

  function aoPressionarRotulo(e: PE, id: string) {
    e.stopPropagation();
    e.preventDefault();
    if (p.ferramenta !== "selecionar") return;
    p.onSelecionar({ ids: [], conector: id });
    gesto.current = { tipo: "rotulo", id, inicio: ponto(e), base: d, movido: false, tela: [e.clientX, e.clientY] };
    p.onGestoInicio();
    capturar(e);
  }

  function aoPressionarPonta(e: PE, id: string, ponta: "de" | "para") {
    e.stopPropagation();
    e.preventDefault();
    gesto.current = { tipo: "ponta", id, ponta, base: d, ultimo: ponto(e) };
    p.onGestoInicio();
    capturar(e);
  }

  function aoPressionarSegmento(e: PE, id: string, i: number) {
    e.stopPropagation();
    e.preventDefault();
    gesto.current = { tipo: "segmento", id, i, inicio: ponto(e), base: d };
    p.onGestoInicio();
    capturar(e);
  }

  function aoPressionarAlca(e: PE, id: string, alca: Alca) {
    e.stopPropagation();
    const el = d.elementos.find((x) => x.id === id)!;
    gesto.current = { tipo: "redim", id, alca, inicio: ponto(e), base: d, caixa: limites(el) };
    p.onGestoInicio();
    capturar(e);
  }

  /** Caixas com que o gesto se alinha: tudo, menos o que está sendo arrastado e os fundos (grupos e raias). */
  const alvosDeAlinhamento = (base: Diagrama, fora: Set<string>) =>
    base.elementos.filter((x) => !fora.has(x.id) && x.forma !== "grupo" && x.forma !== "raia").map(limites);

  /** Mover: gruda o conjunto arrastado nas bordas e nos centros das outras formas; Alt solta o ímã. */
  function guiasAoMover(g: Extract<Gesto, { tipo: "mover" }>, dx: number, dy: number, livre: boolean) {
    const alvo = comConteudo(g.base, g.ids);
    const moveis = g.base.elementos.filter((x) => alvo.has(x.id)).map(limites);
    if (livre || moveis.length === 0) return { dx, dy, guias: [] as Guia[] };
    const x1 = Math.min(...moveis.map((c) => c.x));
    const y1 = Math.min(...moveis.map((c) => c.y));
    const x2 = Math.max(...moveis.map((c) => c.x + c.w));
    const y2 = Math.max(...moveis.map((c) => c.y + c.h));
    const outros = alvosDeAlinhamento(g.base, alvo);
    const s = encaixarEmGuias({ x: x1 + dx, y: y1 + dy, w: x2 - x1, h: y2 - y1 }, outros, ima);
    const final = { x: x1 + dx + s.dx, y: y1 + dy + s.dy, w: x2 - x1, h: y2 - y1 };
    return { dx: dx + s.dx, dy: dy + s.dy, guias: listarGuias(final, outros) };
  }

  /** Redimensionar: só as bordas que estão sendo puxadas procuram alinhamento. */
  function guiasAoRedimensionar(g: Extract<Gesto, { tipo: "redim" }>, c: Caixa, livre: boolean) {
    const refsX = g.alca.includes("e") ? [1] : g.alca.includes("w") ? [0] : [];
    const refsY = g.alca.includes("s") ? [1] : g.alca.includes("n") ? [0] : [];
    if (livre) return { caixa: c, guias: [] as Guia[] };
    const outros = alvosDeAlinhamento(g.base, new Set([g.id]));
    const s = encaixarEmGuias(c, outros, ima, refsX, refsY);
    let { x, y, w, h } = c;
    if (g.alca.includes("e")) w += s.dx;
    if (g.alca.includes("w")) {
      x += s.dx;
      w -= s.dx;
    }
    if (g.alca.includes("s")) h += s.dy;
    if (g.alca.includes("n")) {
      y += s.dy;
      h -= s.dy;
    }
    const caixa = { x, y, w: Math.max(16, w), h: Math.max(16, h) };
    return { caixa, guias: listarGuias(caixa, outros, refsX, refsY) };
  }

  function aoMover(e: PE) {
    const g = gesto.current;
    if (!g) return;
    const [x, y] = ponto(e);
    if (g.tipo === "ponta") {
      g.ultimo = [x, y];
      p.onPrever(moverExtremidade(g.base, g.id, g.ponta, encaixar(x), encaixar(y)));
      return;
    }
    let dx = x - g.inicio[0];
    let dy = y - g.inicio[1];
    if (g.tipo === "rotulo") {
      if (!g.movido) {
        if (Math.hypot(e.clientX - g.tela[0], e.clientY - g.tela[1]) < 4) return;
        g.movido = true;
      }
      p.onPrever(moverRotulo(g.base, g.id, encaixar(dx), encaixar(dy)));
      return;
    }
    if (g.tipo === "segmento") {
      p.onPrever(moverSegmento(g.base, g.id, g.i, encaixar(dx), encaixar(dy)));
      return;
    }
    if (g.tipo === "laco") {
      setLaco({ x: Math.min(x, g.inicio[0]), y: Math.min(y, g.inicio[1]), w: Math.abs(dx), h: Math.abs(dy) });
      return;
    }
    if (g.tipo === "mover") {
      // Só começa a mover depois de 4 px de arrasto na tela: um clique firme não desloca o elemento.
      if (!g.movido) {
        if (Math.hypot(e.clientX - g.tela[0], e.clientY - g.tela[1]) < 4) return;
        g.movido = true;
      }
      dx = encaixar(dx);
      dy = encaixar(dy);
      if (g.conector) {
        p.onPrever(moverConector(g.base, g.conector, dx, dy));
      } else {
        const r = guiasAoMover(g, dx, dy, e.altKey);
        setGuias(r.guias);
        p.onPrever(mover(g.base, g.ids, r.dx, r.dy));
      }
    } else {
      const c = novaCaixa(g.caixa, g.alca, dx, dy);
      const sx = encaixar(c.x);
      const sy = encaixar(c.y);
      const r = guiasAoRedimensionar(g, { x: sx, y: sy, w: encaixar(c.x + c.w) - sx, h: encaixar(c.y + c.h) - sy }, e.altKey);
      setGuias(r.guias);
      p.onPrever(redimensionar(g.base, g.id, r.caixa));
    }
  }

  function aoSoltar() {
    const g = gesto.current;
    if (!g) return;
    gesto.current = null;
    setGuias([]);
    if (g.tipo === "ponta") {
      // Soltar sobre um elemento prende a ponta nele (no lado mais próximo); no vazio, a ponta fica solta.
      const [x, y] = g.ultimo;
      const c = g.base.conectores.find((k) => k.id === g.id);
      const outro = c ? (g.ponta === "de" ? c.para : c.de) : undefined;
      const el = elementoNoPonto(g.base, x, y, 8, outro ? [outro] : []);
      const solto = moverExtremidade(g.base, g.id, g.ponta, encaixar(x), encaixar(y));
      p.onPrever(el ? ligarExtremidade(solto, g.id, g.ponta, el.id, [x, y]) : solto);
      p.onGestoFim();
      return;
    }
    if (g.tipo === "laco") {
      const laco = lacoRef.current;
      if (laco && (laco.w > 3 || laco.h > 3)) {
        // Grupos e raias só entram se estiverem inteiros no laço; os demais, se tocarem nele.
        const dentroTotal = (c: Caixa) => c.x >= laco.x && c.y >= laco.y && c.x + c.w <= laco.x + laco.w && c.y + c.h <= laco.y + laco.h;
        const toca = (c: Caixa) => c.x < laco.x + laco.w && c.x + c.w > laco.x && c.y < laco.y + laco.h && c.y + c.h > laco.y;
        const ids = d.elementos
          .filter((el) => (el.forma === "grupo" || el.forma === "raia" ? dentroTotal(limites(el)) : toca(limites(el))))
          .map((el) => el.id);
        p.onSelecionar({ ids: [...new Set([...g.somar, ...ids])], conector: null });
      }
      setLaco(null);
      return;
    }
    // Segundo clique rápido, sem arrastar: abre a edição do texto (o texto é editado ao soltar, para o campo não perder o foco).
    if (g.tipo === "mover" && g.duplo && !g.movido && g.pressionado) {
      const el = g.base.elementos.find((x) => x.id === g.pressionado);
      if (el && "texto" in el) p.onEditar({ tipo: "e", id: el.id });
    }
    p.onGestoFim();
  }

  function aoPressionarFundo(e: PE) {
    const [x, y] = ponto(e);
    if (p.ferramenta === "selecionar") {
      // Arrastar no vazio desenha um laço de seleção; um clique simples só limpa a seleção.
      gesto.current = { tipo: "laco", inicio: [x, y], somar: e.shiftKey || e.ctrlKey || e.metaKey ? p.selecao.ids : [] };
      if (!(e.shiftKey || e.ctrlKey || e.metaKey)) p.onSelecionar({ ids: [], conector: null });
      capturar(e);
      return;
    }
    p.onClicarVazio(x, y);
  }

  const unico = p.selecao.ids.length === 1 ? d.elementos.find((e) => e.id === p.selecao.ids[0]) : undefined;
  const lh = 8 / zk;
  const editandoEl = p.editando?.alvo.tipo === "e" ? d.elementos.find((e) => e.id === p.editando!.alvo.id) : undefined;
  const editandoCon = p.editando?.alvo.tipo === "c" ? d.conectores.find((c) => c.id === p.editando!.alvo.id) : undefined;
  let caixaEdicao: Caixa | null = null;
  if (editandoEl) caixaEdicao = limites(editandoEl);
  if (editandoCon) {
    const pts = pontosDoConector(d, editandoCon);
    const r = editandoCon.rotulo;
    const meio = pts[Math.floor(pts.length / 2)] ?? [0, 0];
    caixaEdicao = { x: r?.x ?? meio[0], y: (r?.y ?? meio[1]) - 14, w: 140, h: 24 };
  }

  return (
    <div style={{ position: "relative", userSelect: "none", width: largura * zoom, height: altura * zoom, boxShadow: "0 0 0 1px #c8ccd0, 0 4px 16px rgba(0,0,0,.12)", background: "#fff" }}>
      <div style={{ position: "absolute", inset: 0 }} className="fluxo-svg" dangerouslySetInnerHTML={{ __html: html }} />
      <style>{`.fluxo-svg > svg { width: 100%; height: 100%; display: block; }`}</style>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${vw} ${vh}`}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", cursor: p.ferramenta === "selecionar" ? "default" : "crosshair", touchAction: "none" }}
        onPointerDown={aoPressionarFundo}
        onPointerMove={aoMover}
        onPointerUp={aoSoltar}
        onPointerCancel={aoSoltar}
      >
        {p.grade && (
          <>
            <defs>
              <pattern id="fluxo-grade" width={GRADE * 5} height={GRADE * 5} patternUnits="userSpaceOnUse">
                <path d={`M${GRADE * 5} 0H0V${GRADE * 5}`} fill="none" stroke="#2f6fdc" strokeOpacity={0.32} strokeWidth={0.8} />
              </pattern>
            </defs>
            <rect width={vw} height={vh} fill="url(#fluxo-grade)" pointerEvents="none" />
          </>
        )}
        {d.elementos.map((e) => {
          const c = limites(e);
          const sel = p.selecao.ids.includes(e.id);
          const aviso = p.avisos.has(e.id);
          return (
            <g key={e.id}>
              <rect
                x={c.x}
                y={c.y}
                width={Math.max(c.w, 6)}
                height={Math.max(c.h, 6)}
                fill="transparent"
                role="button"
                aria-label={`${e.forma} ${e.id}${"texto" in e && e.texto ? ": " + e.texto.replace(/\s+/g, " ") : ""}`}
                aria-pressed={sel}
                stroke={sel ? AZUL : aviso ? "#d13438" : p.origem === e.id ? "#107c10" : "none"}
                strokeWidth={sel || aviso || p.origem === e.id ? 1.5 : 0}
                strokeDasharray={sel ? undefined : "4 3"}
                style={{ cursor: p.ferramenta === "selecionar" ? "move" : "pointer" }}
                onPointerDown={(ev) => aoPressionarElemento(ev, e.id)}
                onDoubleClick={() => p.ferramenta === "selecionar" && "texto" in e && p.onEditar({ tipo: "e", id: e.id })}
              />
            </g>
          );
        })}

        {/* Conectores acima dos elementos: sua área de clique é fina e não bloqueia a seleção das formas. */}
        {d.conectores.map((c) => {
          const pts = pontosDoConector(d, c);
          if (pts.length < 2) return null;
          const sel = p.selecao.conector === c.id;
          const trajeto = caminhoDoConector(d, c);
          const ligadoDe = d.elementos.some((e) => e.id === c.de);
          const ligadoPara = d.elementos.some((e) => e.id === c.para);
          const pontas: ["de" | "para", [number, number], boolean][] = [
            ["de", pts[0], ligadoDe],
            ["para", pts[pts.length - 1], ligadoPara],
          ];
          const r = 5 / zk;
          return (
            <g key={c.id}>
              {sel && <path d={trajeto} fill="none" stroke={AZUL} strokeWidth={4} strokeOpacity={0.35} />}
              {(!ligadoDe || !ligadoPara) && !sel && <path d={trajeto} fill="none" stroke="#d13438" strokeWidth={5} strokeOpacity={0.18} strokeDasharray="6 4" pointerEvents="none" />}
              <path
                d={trajeto}
                fill="none"
                stroke="transparent"
                strokeWidth={12}
                style={{ cursor: "pointer", pointerEvents: "stroke" }}
                onPointerDown={(e) => aoPressionarConector(e, c.id)}
                onDoubleClick={() => p.onEditar({ tipo: "c", id: c.id })}
              />
              {c.rotulo && caixaRotulo(c) && (
                <rect
                  x={caixaRotulo(c)!.x}
                  y={caixaRotulo(c)!.y}
                  width={caixaRotulo(c)!.w}
                  height={caixaRotulo(c)!.h}
                  fill="transparent"
                  stroke={sel ? AZUL : "none"}
                  strokeWidth={1 / zk}
                  strokeDasharray={`${3 / zk} ${2 / zk}`}
                  style={{ cursor: p.ferramenta === "selecionar" ? "move" : "default" }}
                  role="button"
                  aria-label={`Texto do conector ${c.id}: arraste para reposicionar`}
                  onPointerDown={(e) => aoPressionarRotulo(e, c.id)}
                  onDoubleClick={() => p.ferramenta === "selecionar" && p.onEditar({ tipo: "c", id: c.id })}
                />
              )}
              {pontas.map(([ponta, [x, y], ligada]) =>
                !ligada || sel ? (
                  <circle
                    key={ponta}
                    cx={x}
                    cy={y}
                    r={r}
                    fill={ligada ? "#fff" : "#d13438"}
                    stroke={ligada ? AZUL : "#fff"}
                    strokeWidth={1.5 / zk}
                    style={{ cursor: "move" }}
                    aria-label={`${ligada ? "Ponta ligada" : "Ponta solta"} (${ponta === "de" ? "início" : "fim"}) do conector ${c.id}`}
                    onPointerDown={(e) => p.ferramenta === "selecionar" && (p.onSelecionar({ ids: [], conector: c.id }), aoPressionarPonta(e, c.id, ponta))}
                  />
                ) : null,
              )}
              {sel &&
                !c.rota?.startsWith("c") &&
                pts.slice(1, -2).map(([x1, y1], k) => {
                  const [x2, y2] = pts[k + 2];
                  const i = k + 1;
                  const horizontal = y1 === y2;
                  return (
                    <rect
                      key={i}
                      x={(x1 + x2) / 2 - r}
                      y={(y1 + y2) / 2 - r}
                      width={2 * r}
                      height={2 * r}
                      fill={AZUL}
                      fillOpacity={0.85}
                      style={{ cursor: horizontal ? "ns-resize" : "ew-resize" }}
                      aria-label={`Mover trecho ${i} do conector ${c.id}`}
                      onPointerDown={(e) => aoPressionarSegmento(e, c.id, i)}
                    />
                  );
                })}
            </g>
          );
        })}

        {laco && <rect x={laco.x} y={laco.y} width={laco.w} height={laco.h} fill={AZUL} fillOpacity={0.08} stroke={AZUL} strokeWidth={1 / zk} strokeDasharray={`${4 / zk} ${3 / zk}`} pointerEvents="none" />}

        {guias.map((g) => {
          const extra = 8 / zk;
          const a = g.de - extra;
          const b = g.ate + extra;
          return (
            <line
              key={`${g.eixo}${g.pos}`}
              x1={g.eixo === "x" ? g.pos : a}
              x2={g.eixo === "x" ? g.pos : b}
              y1={g.eixo === "x" ? a : g.pos}
              y2={g.eixo === "x" ? b : g.pos}
              stroke={MAGENTA}
              strokeWidth={1 / zk}
              strokeDasharray={`${4 / zk} ${3 / zk}`}
              pointerEvents="none"
            />
          );
        })}

        {unico && temCaixa(unico) && p.ferramenta === "selecionar" &&
          ALCAS.map((a) => {
            const [x, y] = posicaoAlca(limites(unico), a);
            return (
              <rect
                key={a}
                x={x - lh / 2}
                y={y - lh / 2}
                width={lh}
                height={lh}
                fill="#fff"
                stroke={AZUL}
                strokeWidth={1.5 / zk}
                style={{ cursor: `${a}-resize` }}
                onPointerDown={(ev) => aoPressionarAlca(ev, unico.id, a)}
              />
            );
          })}
      </svg>

      {p.editando && caixaEdicao && (
        <textarea
          autoFocus
          value={p.editando.valor}
          onChange={(e) => p.onValorEdicao(e.target.value)}
          onBlur={p.onConfirmarEdicao}
          onKeyDown={(e) => {
            if (e.key === "Escape") p.onCancelarEdicao();
            if (e.key === "Enter" && (e.ctrlKey || !e.shiftKey)) {
              e.preventDefault();
              p.onConfirmarEdicao();
            }
            e.stopPropagation();
          }}
          style={{
            position: "absolute",
            left: caixaEdicao.x * zk,
            top: caixaEdicao.y * zk,
            width: Math.max(caixaEdicao.w, 120) * zk,
            minHeight: Math.max(caixaEdicao.h, 28) * zk,
            font: `${13 * zk}px Arial, sans-serif`,
            textAlign: "center",
            border: `2px solid ${AZUL}`,
            borderRadius: 4,
            resize: "none",
            boxSizing: "border-box",
            zIndex: 5,
          }}
        />
      )}
    </div>
  );
}
