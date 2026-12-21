import cytoscape, { type ElementDefinition, type LayoutOptions } from "cytoscape";
import { useEffect, useRef } from "react";

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const FONT = "13px Vazirmatn", LINE = 18, MAX = 130;
const pen = document.createElement("canvas").getContext("2d")!;
/** Wraps a label and sizes its box here: Cytoscape's own `width: label` is deprecated and hides nodes that have outgoing edges. */
export function fit(text: string, measure: (t: string) => number) {
  const lines = [""];
  for (const word of text.split(/\s+/)) {
    const last = lines[lines.length - 1], next = last ? `${last} ${word}` : word;
    if (last && measure(next) > MAX) lines.push(word); else lines[lines.length - 1] = next;
  }
  return { label: lines.join("\n"), w: Math.ceil(Math.max(...lines.map(measure), 14)), h: lines.length * LINE };
}
const sized = (e: ElementDefinition): ElementDefinition => (e.data.source ? e : { ...e, data: { ...e.data, ...fit(String(e.data.label ?? ""), (t) => pen.measureText(t).width) } });

/** Canvas graph. The page that uses it also lists the same nodes as text, because a canvas says nothing to a screen reader. */
export default function Graph({ elements, layout, onSelect, label }: {
  elements: ElementDefinition[]; layout: LayoutOptions; onSelect: (id: string | null) => void; label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const select = useRef(onSelect);
  select.current = onSelect;
  useEffect(() => {
    const ink = css("--ink"), water = css("--water"), line = css("--line-strong"), deep = css("--deep"), clay = css("--clay"), panel = css("--panel");
    let cy: cytoscape.Core | undefined, gone = false;
    const draw = () => {
    if (gone) return;
    pen.font = FONT;
    cy = cytoscape({
      container: box.current, elements: elements.map(sized), layout, maxZoom: 2, minZoom: 0.15,
      style: [
        { selector: "node", style: { label: "data(label)", "font-family": "Vazirmatn", "font-size": 13, color: ink, "text-wrap": "wrap", "line-height": 1.35, "text-valign": "center",
          width: "data(w)", height: "data(h)", padding: "8px", shape: "rectangle", "background-color": panel, "border-width": 1.5, "border-color": line } },
        { selector: "node.processing", style: { "background-color": deep, "border-color": deep, color: "#fff" } },
        { selector: "node.link", style: { "border-style": "dashed", "border-color": deep, shape: "round-rectangle" } },
        { selector: "node.run", style: { "background-color": deep, "border-color": deep, color: "#fff" } },
        { selector: "node.entity", style: { "border-color": water, "border-width": 2 } },
        { selector: "node.event", style: { shape: "round-rectangle", "background-color": "#EEF2F2" } },
        { selector: "node.ambiguity", style: { "border-style": "dashed", "border-color": clay } },
        { selector: "node.focus", style: { "border-width": 4 } },
        { selector: "node:selected", style: { "overlay-color": water, "overlay-opacity": 0.18, "overlay-padding": 5 } },
        { selector: "edge", style: { width: 1.5, "line-color": line, "target-arrow-color": line, "target-arrow-shape": "triangle", "curve-style": "bezier", label: "data(label)",
          "font-family": "Vazirmatn", "font-size": 11, color: ink, "text-background-color": panel, "text-background-opacity": 0.9, "text-background-padding": "2px" } },
        { selector: "edge.emergence", style: { width: 2.5, "line-color": water, "target-arrow-color": water } },
        { selector: "edge.ambiguity", style: { "line-style": "dashed", "line-color": clay, "target-arrow-color": clay } },
      ],
    });
    cy.on("tap", (e) => select.current(e.target === e.cy ? null : e.target.isNode?.() ? e.target.id() : null));
    cy.fit(undefined, 30);
    if (cy.zoom() > 1.1) { cy.zoom(1.1); cy.center(); }
    };
    // A canvas does not repaint when a web font arrives, so the font comes first.
    document.fonts.load(FONT, "آ").then(draw, draw);
    return () => { gone = true; cy?.destroy(); };
  }, [elements, layout]);
  return <div className="graph" ref={box} role="img" aria-label={label} />;
}
