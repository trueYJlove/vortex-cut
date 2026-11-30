import type React from "react";
import { ChevronLeft, ChevronRight, Magnet, Paperclip, Redo2, SeparatorVertical, SquareDashed, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import type { TimelineDocument, TimelineTrack } from "@aivideo/contracts";
import { ToolButton } from "../../ui/of/ToolButton.js";
import { ModePicker, type TimelineMode } from "../../ui/of/ModePicker.js";
import { ContextMenu } from "../../ui/of/ContextMenu.js";
import { TIMELINE_TOOLBAR_HEIGHT, TIMELINE_ZOOM_SLIDER_WIDTH, type TimelineViewState } from "./types.js";
import { MIN_RANGE_US, type TimeRange } from "./time-range.js";
import { timelineSliderToZoom, timelineZoomLimits, timelineZoomToSlider, stepTimelineZoom } from "./geometry.js";

function IconButton({
  label,
  title,
  disabled,
  expanded,
  onClick,
  children,
}: {
  label: string;
  title?: string;
  disabled?: boolean;
  expanded?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  void title;
  return (
    <ToolButton label={label} disabled={disabled} active={Boolean(expanded)} menuOpen={expanded} onClick={onClick}>
      {children}
    </ToolButton>
  );
}

function MarkerToolbarGlyph() {
  return <svg aria-hidden="true" width={16} height={16} viewBox="0 0 16 16" fill="none">
    <path d="M4 2.5h8a1 1 0 0 1 1 1v6.3a1 1 0 0 1-.38.78l-4 3.2a1 1 0 0 1-1.24 0l-4-3.2A1 1 0 0 1 3 9.8V3.5a1 1 0 0 1 1-1Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
  </svg>;
}

function SplitToolbarGlyph() {
  return <svg aria-hidden="true" width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square">
    <path d="M5 4h4v16H5m14-16h-4v16h4" />
  </svg>;
}

export interface TimelineToolbarProps {
  mode: TimelineMode;
  onPickMode: (mode: TimelineMode) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canAdvancedNudge: (direction: number) => boolean;
  onNudge: (direction: number) => void;
  document?: TimelineDocument;
  totalUs: number;
  onAddMarker: () => void;
  canSplitSelection: boolean;
  onSplitSelection: () => void;
  timeRange: TimeRange | null;
  rangeMenuOpen: boolean;
  rangeAnchor: DOMRect | undefined;
  rangeTrigger: React.RefObject<HTMLElement | null>;
  onToggleRange: (button: HTMLButtonElement) => void;
  closeRangeMenu: () => void;
  markRange: (edge: "in" | "out") => void;
  clearTimeRange: () => void;
  getPlayheadUs: () => number;
  feedback: string;
  snappingEnabled: boolean;
  onToggleSnapping: () => void;
  mainTrackMagnet: boolean;
  linkageEnabled: boolean;
  onTogglePref: (key: "mainTrackMagnet" | "linkageEnabled") => void;
  tracks: TimelineTrack[];
  view: TimelineViewState;
  onZoomAnchored: (zoom: number) => void;
}

export function TimelineToolbar(props: TimelineToolbarProps) {
  const {
    mode, onPickMode, canUndo, canRedo, onUndo, onRedo, canAdvancedNudge, onNudge,
    document, totalUs, onAddMarker, canSplitSelection, onSplitSelection, timeRange,
    rangeMenuOpen, rangeAnchor, rangeTrigger, onToggleRange, closeRangeMenu, markRange,
    clearTimeRange, getPlayheadUs, feedback, snappingEnabled, onToggleSnapping,
    mainTrackMagnet, linkageEnabled, onTogglePref, tracks, view, onZoomAnchored,
  } = props;
  const hasTimeline = tracks.length > 0 && totalUs > 0;
  return (
    <div className="timeline-toolbar" style={{ height: TIMELINE_TOOLBAR_HEIGHT, minHeight: TIMELINE_TOOLBAR_HEIGHT }}>
      <ModePicker mode={mode} onPick={onPickMode} />
      <span className="toolbar-sep timeline-mode-sep" aria-hidden="true" />
      <IconButton label="撤销" disabled={!canUndo} onClick={onUndo}><Undo2 size={16} /></IconButton>
      <IconButton label="重做" disabled={!canRedo} onClick={onRedo}><Redo2 size={16} /></IconButton>
      {mode !== "select" && mode !== "split" ? <>
        <IconButton label="向前微调一帧" title="向前微调一帧" disabled={!canAdvancedNudge(-1)} onClick={() => onNudge(-1)}><ChevronLeft /></IconButton>
        <IconButton label="向后微调一帧" title="向后微调一帧" disabled={!canAdvancedNudge(1)} onClick={() => onNudge(1)}><ChevronRight /></IconButton>
      </> : null}
      <IconButton label="添加标记" disabled={!document || totalUs <= 0} onClick={onAddMarker}><MarkerToolbarGlyph /></IconButton>
      <IconButton label="拆分片段" disabled={!canSplitSelection} onClick={onSplitSelection}><SplitToolbarGlyph /></IconButton>
      <ToolButton label="时间区间" disabled={totalUs <= 0} active={Boolean(timeRange)} menuOpen={rangeMenuOpen}
        onClick={event => onToggleRange(event.currentTarget)}>
        <SquareDashed size={16} />
      </ToolButton>
      {rangeAnchor && <ContextMenu x={rangeAnchor.left} y={rangeAnchor.bottom + 4} flipTo={rangeAnchor.top - 4}
        onClose={closeRangeMenu} trigger={rangeTrigger} items={[
          { id: "in", label: "设为区间入点", disabled: (timeRange?.endUs ?? totalUs) - getPlayheadUs() < MIN_RANGE_US, onSelect: () => markRange("in") },
          { id: "out", label: "设为区间出点", disabled: getPlayheadUs() - (timeRange?.startUs ?? 0) < MIN_RANGE_US, onSelect: () => markRange("out") },
          { id: "clear", label: "清除时间区间", disabled: !timeRange, onSelect: clearTimeRange },
        ]} />}
      <div className="toolbar-status" aria-live="polite">{feedback}</div>
      <button className="icon-btn" title="磁吸吸附：拖动时对齐片段边缘、播放头与网格" aria-label="磁吸吸附" aria-pressed={snappingEnabled} onClick={onToggleSnapping}>
        <SeparatorVertical size={15} />
      </button>
      <button className="icon-btn" title={`主轨磁吸${mainTrackMagnet ? "：开，主轨片段自动首尾相接" : "：关，保留放置位置"}`} aria-label="主轨磁吸" aria-pressed={mainTrackMagnet} onClick={() => onTogglePref("mainTrackMagnet")}>
        <Magnet size={15} />
      </button>
      <button className="icon-btn" title={`联动${linkageEnabled ? "：开，随主轨片段移动或删除字幕、画中画和声音" : "：关，编辑主轨时不移动关联素材"}`} aria-label="联动" aria-pressed={linkageEnabled} onClick={() => onTogglePref("linkageEnabled")}>
        <Paperclip size={15} />
      </button>
      <span className="toolbar-sep toolbar-zoom-sep" aria-hidden="true" />
      <div className="timeline-zoom">
        <button aria-label="缩小时间线" title="缩小时间线" disabled={!hasTimeline || view.projectZoom <= timelineZoomLimits(totalUs).min + 1e-9}
          onClick={() => onZoomAnchored(stepTimelineZoom(view.projectZoom, totalUs, -1))}><ZoomOut size={15} /></button>
        <input className="timeline-zoom-slider" type="range" aria-label="时间线缩放" min={0} max={1} step={0.001}
          disabled={!hasTimeline} value={timelineZoomToSlider(view.projectZoom, totalUs)}
          style={{ width: TIMELINE_ZOOM_SLIDER_WIDTH, "--pos": timelineZoomToSlider(view.projectZoom, totalUs) } as React.CSSProperties}
          onChange={event => onZoomAnchored(timelineSliderToZoom(Number(event.target.value), totalUs))} />
        <button aria-label="放大时间线" title="放大时间线" disabled={!hasTimeline || view.projectZoom >= timelineZoomLimits(totalUs).max - 1e-9}
          onClick={() => onZoomAnchored(stepTimelineZoom(view.projectZoom, totalUs, 1))}><ZoomIn size={15} /></button>
      </div>
    </div>
  );
}
