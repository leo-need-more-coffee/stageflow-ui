/**
 * A node on the canvas.
 *
 * Its size and the place of every connector come from `nodeLayout` in the
 * core, the same numbers the automatic layout uses, so a laid-out graph never
 * overlaps and the wires meet the card where the layout expected them.
 *
 * Execution runs top to bottom: one inlet on top, the outlets along the
 * bottom, each labelled with its road. Data runs left to right: what a node
 * reads on the left, what it writes on the right.
 */
import { Handle, Position, type NodeProps, type Node } from "@xyflow/react";
import { AlertCircle, Check, ChevronsDownUp, ChevronsUpDown, Hourglass, Loader2, LogOut, Maximize2, X } from "lucide-react";
import { memo } from "react";

import { varColor } from "@/core/colors.js";
import { DATA_ROW_H, DESC_H, HEAD_H, ORDER_BAR_H, SUB_H } from "@/core/geometry.js";
import { kindOf } from "@/core/kinds.js";
import { Arrowed, cn, Tip } from "@/ui/kit";

import { NodeIcon } from "../kindIcon";

export type RunMark = "current" | "paused" | "visited" | "failed" | "awaiting" | null;

export interface CardData extends Record<string, unknown> {
  node: any;
  layout: any;
  env: any;
  rev: number;
  isEntry: boolean;
  run: RunMark;
  issues: string[];
  marked: boolean;
  dim: boolean;
  highlightVar: string | null;
  labels: { entry: string };
  /** a block the run is inside: where it stands in there */
  inside?: string | null;
  insideLabel?: string;
  /** a block: go inside it (the button on the card; a double click does too) */
  onEnter?: () => void;
  enterLabel?: string;
  /** a call: open the function's body in place, or fold it */
  onExpand?: () => void;
  expanded?: boolean;
  /** the function shown in this card's body, when opened */
  expandedKey?: string;
  expandLabel?: string;
  /** lies on the frame of a block it is not part of */
  stray?: { block: string; color: string; label: string; hint: string };
}

export type CardNode = Node<CardData, "card">;

const HEADER_H = HEAD_H + SUB_H;

function RunBadge({ run }: { run: RunMark }) {
  if (!run || run === "visited") {
    return run === "visited"
      ? <span className="flex size-4 items-center justify-center rounded-full bg-accent-soft text-accent"><Check size={11} strokeWidth={3} /></span>
      : null;
  }
  if (run === "failed") return <span className="flex size-4 items-center justify-center rounded-full bg-bad text-white"><X size={11} strokeWidth={3} /></span>;
  if (run === "awaiting") return <Hourglass size={14} className="text-warn" />;
  if (run === "paused") return <span className="size-2 rounded-full bg-warn" />;
  return <Loader2 size={14} className="animate-spin text-accent" />;
}

function DataRow({ label, color, highlighted, mono = true }:
  { label: string; color?: string; highlighted?: boolean; mono?: boolean }) {
  return (
    <div className={cn("flex items-center gap-1.5 truncate px-3 text-[11px] text-muted", mono && "font-mono",
      highlighted && "text-fg")}
      style={{ height: DATA_ROW_H }}>
      {color ? <span className="size-1.5 shrink-0 rounded-full" style={{ background: color }} /> : null}
      <span className="flex min-w-0 items-center truncate"><Arrowed text={label} size={10} /></span>
    </div>
  );
}

function NodeCardImpl({ data, selected }: NodeProps<CardNode>) {
  const { node, layout, env, run, issues, marked, dim, highlightVar, isEntry, labels, stray } = data;
  const kind = kindOf(node);
  const description = layout.hasDescription ? kind.description(node, env) : "";
  const subtitle = kind.subtitle(node, env);
  const orders = layout.orders as any[];

  const ring = run === "failed" ? "ring-2 ring-bad"
    : run === "awaiting" ? "ring-2 ring-warn"
    : run === "current" || run === "paused" ? "ring-2 ring-accent"
    : selected ? "ring-2 ring-accent/70"
    : marked ? "ring-2 ring-info"
    : issues.length ? "ring-1 ring-bad/50"
    : "";

  return (
    <div
      className={cn(
        "group relative rounded-[10px] border border-border bg-surface shadow-card transition-[opacity,box-shadow]",
        ring, dim && "opacity-45",
      )}
      style={{ width: layout.width, height: layout.height }}
    >
      {stray
        ? (
          <>
            {/* not part of the block whose frame it sits on: outlined apart */}
            <div className="pointer-events-none absolute -inset-[5px] rounded-[14px] border-[1.5px] border-dashed border-warn/80" />
            <Tip content={stray.hint} side="top">
              <div className="absolute -top-[15px] left-3 flex h-[18px] items-center gap-1 rounded-full border border-warn/40 bg-surface px-1.5 text-[10.5px] font-medium text-warn shadow-card">
                <LogOut size={10} strokeWidth={2.25} />
                {stray.label}
              </div>
            </Tip>
          </>
        )
        : null}
      {/* the inlet: any order edge comes in here */}
      {node.type !== "entry"
        ? <Handle type="target" position={Position.Top} id="in" style={{ left: layout.width / 2 }} />
        : null}
      {/* where the dashed line to the subpipeline's frame starts */}
      {node.type === "subpipeline"
        ? <Handle type="source" position={Position.Right} id="sub" isConnectable={false} className="!opacity-0" style={{ top: HEADER_H / 2 }} />
        : null}

      <div className="flex items-center gap-2.5 px-3" style={{ height: HEADER_H }}>
        <NodeIcon node={node} env={env} size={28} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-mono text-[12.5px] font-medium text-fg">{node.id}</span>
            {isEntry && node.type !== "entry"
              ? <span className="rounded bg-surface-2 px-1 text-[10px] font-medium text-muted">{labels.entry}</span>
              : null}
          </div>
          {data.inside
            ? (
              <div className="truncate text-[11.5px] font-medium text-accent">
                {data.insideLabel} <span className="font-mono">{data.inside}</span>
              </div>
            )
            : <div className="truncate text-[11.5px] text-muted">{subtitle}</div>}
        </div>
        {issues.length
          ? (
            <Tip content={issues.join("\n")} side="top">
              <AlertCircle size={15} className="shrink-0 text-bad" />
            </Tip>
          )
          : null}
        <RunBadge run={run} />
        {data.onExpand
          ? (
            <Tip content={data.expandLabel} side="top">
              <button type="button" aria-label={data.expandLabel}
                className={cn("nodrag flex size-6 shrink-0 items-center justify-center rounded hover:bg-surface-2 hover:text-fg hover:opacity-100 group-hover:opacity-100",
                  data.expanded ? "text-accent opacity-100" : "text-subtle opacity-60")}
                onClick={(e) => { e.stopPropagation(); data.onExpand?.(); }}>
                {data.expanded ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
              </button>
            </Tip>
          )
          : null}
        {data.onEnter
          ? (
            <Tip content={data.enterLabel} side="top">
              <button type="button" aria-label={data.enterLabel}
                className="nodrag flex size-6 shrink-0 items-center justify-center rounded text-subtle opacity-60 hover:bg-surface-2 hover:text-fg hover:opacity-100 group-hover:opacity-100"
                onClick={(e) => { e.stopPropagation(); data.onEnter?.(); }}>
                <Maximize2 size={13} />
              </button>
            </Tip>
          )
          : null}
      </div>

      {description
        ? (
          <div className="line-clamp-2 px-3 text-[11px] leading-[14px] text-subtle" style={{ height: DESC_H }}>
            {description}
          </div>
        )
        : null}

      {layout.ins.map((port: any, i: number) => {
        const name = port.refs?.[0]?.name;
        return (
          <div key={`in${i}`} className="relative">
            <DataRow label={port.label} color={name ? varColor(name) : undefined}
              highlighted={Boolean(highlightVar && port.refs?.some((r: any) => r.name === highlightVar))} />
            <Handle type="target" position={Position.Left} id={`din${i}`} isConnectable={false}
              className="!size-1.5 !border-0" style={{ top: DATA_ROW_H / 2, background: name ? varColor(name) : undefined }} />
          </div>
        );
      })}
      {layout.values.map((row: any, i: number) => (
        <div key={`v${i}`} className="flex items-center gap-1.5 truncate px-3 font-mono text-[11px]" style={{ height: DATA_ROW_H }}>
          <span className="text-muted">{row.name}</span>
          <span className="text-subtle">=</span>
          <span className="truncate text-fg/80">{row.text}</span>
        </div>
      ))}
      {layout.outs.map((port: any, j: number) => {
        const name = port.variable?.name;
        return (
          <div key={`out${j}`} className="relative">
            <div className="flex justify-end">
              <DataRow label={port.label} color={name ? varColor(name) : undefined}
                highlighted={highlightVar === name} />
            </div>
            <Handle type="source" position={Position.Right} id={`dout${j}`} isConnectable={false}
              className="!size-1.5 !border-0" style={{ top: DATA_ROW_H / 2, background: name ? varColor(name) : undefined }} />
          </div>
        );
      })}

      {layout.bodyH
        ? (
          // the function's body: its own cards are drawn over this, live
          <div className="pointer-events-none absolute inset-x-2 rounded-lg border border-dashed border-border-strong bg-canvas"
            style={{ top: layout.bodyTop, height: layout.bodyH - 8 }} />
        )
        : null}
      {orders.length
        ? (
          <div className="absolute inset-x-0 bottom-0 flex border-t border-border" style={{ height: ORDER_BAR_H }}>
            {orders.map((port, k) => (
              <div key={k} className="relative flex min-w-0 flex-1 items-center justify-center px-1">
                <span className={cn("truncate text-[10.5px] font-medium",
                  port.add ? "text-subtle" : port.get?.() ? "text-muted" : "text-subtle")}>
                  {port.label}
                </span>
                <Handle type="source" position={Position.Bottom} id={`o${k}`}
                  className={cn(port.dashed && "!bg-transparent !border-edge !border-dashed", port.add && "!bg-surface !border-edge")}
                  style={{ left: "50%" }} />
              </div>
            ))}
          </div>
        )
        : null}
    </div>
  );
}

export const NodeCard = memo(NodeCardImpl, (a, b) =>
  a.data.rev === b.data.rev && a.selected === b.selected && a.data.run === b.data.run
  && a.data.dim === b.data.dim && a.data.marked === b.data.marked
  && a.data.highlightVar === b.data.highlightVar && a.data.layout === b.data.layout
  && a.data.stray?.block === b.data.stray?.block && a.data.inside === b.data.inside
  && a.data.expanded === b.data.expanded);

/** A block's frame: the body of a try, a loop or a parallel branch. */
export interface RegionData extends Record<string, unknown> {
  title: string;
  color: string;
}

export type RegionNode = Node<RegionData, "region">;

export function RegionFrame({ data }: NodeProps<RegionNode>) {
  return (
    <div className="pointer-events-none size-full rounded-xl border border-dashed"
      style={{
        borderColor: `color-mix(in oklab, ${data.color} 45%, transparent)`,
        background: `color-mix(in oklab, ${data.color} 5%, transparent)`,
      }}>
      <div className="px-3 pt-1.5 font-mono text-[11px] font-medium"
        style={{ color: `color-mix(in oklab, ${data.color} 80%, var(--fg))` }}>
        {data.title}
      </div>
    </div>
  );
}

/** A subpipeline beside the main graph: its nodes live inside, editable. */
export interface FrameData extends Record<string, unknown> {
  key: string;
  count: number;
  callers: number;
  editing: boolean;
  onOpen: (key: string) => void;
  labels: { sub: string };
  summary: string;
  openTitle: string;
  emptyText: string;
}

export type FrameNode = Node<FrameData, "frame">;

export function SubgraphFrame({ data }: NodeProps<FrameNode>) {
  return (
    <div className={cn("size-full rounded-2xl border bg-surface/40 transition-colors",
      data.editing ? "border-accent/60" : "border-border-strong")}>
      <Handle type="target" position={Position.Left} id="frame" isConnectable={false} className="!opacity-0" style={{ top: 20 }} />
      <div className="sf-frame-handle flex h-10 cursor-grab items-center gap-2 rounded-t-2xl border-b border-border bg-surface/80 px-3 active:cursor-grabbing">
        <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10.5px] font-medium text-muted">{data.labels.sub}</span>
        <span className="font-mono text-[12.5px] font-medium">{data.key}</span>
        <span className="text-[11.5px] text-subtle">{data.summary}</span>
        <span className="flex-1" />
        <button type="button" title={data.openTitle}
          className="nodrag flex size-6 items-center justify-center rounded text-subtle hover:bg-surface-2 hover:text-fg"
          onClick={() => data.onOpen(data.key)}>
          <Maximize2 size={13} />
        </button>

      </div>
      {!data.count
        ? <div className="flex h-[calc(100%-40px)] items-center justify-center text-[12px] text-subtle">{data.emptyText}</div>
        : null}
    </div>
  );
}
