import { AssetId, ContractValidationError, Page, ProjectId, TimelineCaptionId, TimelineClipId, TimelineRevisionId, TranscriptId, TranscriptSegmentId, hasSensitiveKey, isFiniteNumber, isId, isInteger, isRecord, isSha256, isString, isTime, oneOf, onlyKeys } from "./primitives.js";
import { ProjectCanvas, isAssColor } from "./project-asset.js";
import { AuthoritativePreview } from "./render-export.js";



export type TimelineCreatedBy = "user" | "system" | "import";

export type TimelineLayout = "blurred_background" | "crop_fill" | "fit";

export type TimelineClipKind = "video" | "image" | "audio";

export type CaptionOrigin = "transcript" | "user";

export type CaptionPresetId = "default-bottom" | "game-safe-bottom" | "high-contrast";


export interface TimelineCanvas extends ProjectCanvas { background_color: string; }

/** 轨道类型：视频（主轨/覆盖轨）、文本（字幕/文字）、音频。 */
export type TimelineTrackKind = "video" | "text" | "audio";

export interface TimelineTrack { id: string; kind: TimelineTrackKind; locked: boolean; hidden: boolean; muted: boolean; solo: boolean; }

/** 可选淡入/淡出时长（微秒，>=0）；缺省 = 不淡，行为与该字段不存在时完全一致。 */
export interface TimelineClipAudio { enabled: boolean; gain_db: number; fade_in_us?: number; fade_out_us?: number; }

/** 帧率分子*1000；1000 = 1x。 */
export type TimelineClipSpeedMilli = number & { readonly __brand: "timeline_clip_speed_milli" };

export interface TimelineClip {
  clip_id: TimelineClipId;
  track_id: string;
  order_index: number;
  asset_id: AssetId;
  asset_kind: TimelineClipKind;
  source_start_us: number | null;
  source_end_us: number | null;
  timeline_start_us: number;
  timeline_end_us: number;
  layout: TimelineLayout;
  audio: TimelineClipAudio;
  /** OpenFilm picture-edge facts. Audio fades remain on `audio` above. */
  picture_fade_in_us?: number;
  picture_fade_out_us?: number;
  move_in?: TimelineMoveFact;
  move_out?: TimelineMoveFact;
  /** 可选字段：缺省按 1000（原速）处理。 */
  speed_milli?: TimelineClipSpeedMilli;
  /** 可选字段：缺省为 false（正放）。仅视频片段支持。 */
  reverse_playback?: boolean;
  /** 可选字段：关键帧动画（B3），缺省视为无动画。 */
  keyframes?: TimelineClipKeyframes;
  /** P1 可选字段：静态默认变换（含画布位置/缩放/旋转/透明度）。关键帧存在时动画覆盖。 */
  transform?: TimelineClipStaticTransform;
  /** P2 可选字段：蒙版（线性/矩形/椭圆，羽化+反选）。缺省无蒙版即全可见。 */
  mask?: TimelineClipMask;
  /** P3 可选字段：抠像（纯色/绿幕 keying）。缺省无抠像即不透明。 */
  keying?: TimelineClipKeying;
  /** W0.3 可选字段：声画链接组。缺省无链接（旧语义）；不写 null。 */
  link_group_id?: string;
}

/** B4：字幕样式覆盖（部分字段，渲染时与预设合并；见 docs/specs/timeline-and-editing.md §4.1）。 */
export interface CaptionStyleOverride {
  /** 字体名称（仅内置字体有效，缺省跟随预设）。 */
  font_name?: string;
  /** PlayRes 1080x1920 基准字号。 */
  font_size?: number;
  /** ASS &Haabbggrr 格式。 */
  primary_color?: string;
  outline_color?: string;
  /** 描边宽度 0–10。 */
  outline?: number;
  /** ASS numpad 对齐：1–3=底部 4–6=居中 7–9=顶部（左/中/右）。 */
  alignment?: number;
  margin_v?: number;
  /** 字间距（ASS Spacing，PlayRes 基准像素）。 */
  letter_spacing?: number;
  /** 粗体 / 斜体 / 下划线（ASS Bold/Italic/Underline）。 */
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** 0–1 画布比率；非 null 时以 \pos 覆盖对齐。 */
  pos_x?: number | null;
  pos_y?: number | null;
  /** 气泡底衬色（ASS &Haabbggrr，含 alpha）；border_style=3 时生效。 */
  back_color?: string;
  /** 底衬样式：1=描边+阴影（预设）3=不透明底衬块（气泡）。 */
  border_style?: number;
  /** 阴影深度 0–10。 */
  shadow?: number;
  /** 花字模板（服务端固定标签序列；"none"=清除）。 */
  fx_preset?: "none" | "gold-gradient" | "neon-glow" | "sticker-outline" | "soft-shadow";
}

export interface TimelineCaption {
  caption_id: TimelineCaptionId;
  track_id: "C1";
  source_clip_id: TimelineClipId | null;
  start_us: number;
  end_us: number;
  text: string;
  preset_id: CaptionPresetId;
  origin: CaptionOrigin;
  edited: boolean;
  source_segment_ids: TranscriptSegmentId[];
  /** 可选字段：与预设不同的样式字段（部分覆盖）。 */
  style_override?: CaptionStyleOverride;
}

/** B2 转场种类：值即 FFmpeg xfade 的 transition 参数。 */
export const TRANSITION_IDS = ["fade", "fadeblack", "dissolve", "wipeleft", "wiperight", "slideleft", "slideup", "zoomin"] as const;

export type TransitionKind = (typeof TRANSITION_IDS)[number];

export type TimelineTransitionId = string & { readonly __brand: "timeline_transition_id" };

/** Motion IDs from the OpenFilm transitions-move catalog pinned for P235. */
export const TIMELINE_MOVE_PRESET_IDS = [
  "motions/move-push-left", "motions/move-push-right", "motions/move-push-up", "motions/move-push-down",
  "motions/move-slide-left", "motions/move-slide-right", "motions/move-slide-up", "motions/move-slide-down",
  "motions/move-reveal-left", "motions/move-squeeze", "motions/move-flip", "motions/move-wipe-right",
  "motions/move-wipe-left", "motions/move-wipe-down", "motions/move-wipe-up", "motions/move-soft-wipe",
  "motions/move-iris", "motions/move-diamond", "motions/move-split-open", "motions/move-split-across",
  "motions/move-blur-dissolve", "motions/move-blur-rush", "motions/move-flash-dissolve",
  "motions/move-zoom-in", "motions/move-zoom-out", "motions/move-spin",
] as const;

export type TimelineMovePresetId = (typeof TIMELINE_MOVE_PRESET_IDS)[number];

export interface TimelineMoveFact { preset_id: TimelineMovePresetId; duration_us: number; }

export type ActiveTimelineTransitionKind = "dissolve" | "crossfade" | "dip-black" | "dip-white" | "move";

export interface ActiveTimelineTransition {
  transition_id: TimelineTransitionId;
  outgoing_clip_id: TimelineClipId;
  incoming_clip_id: TimelineClipId;
  kind: ActiveTimelineTransitionKind;
  start_us: number;
  end_us: number;
  cut_us: number;
  on_clip_id: TimelineClipId;
  rest_clip_id?: TimelineClipId;
  white_page_asset_id?: AssetId;
  incoming_move_preset_id?: TimelineMovePresetId;
  outgoing_move_preset_id?: TimelineMovePresetId;
}

export interface TimelineTransition {
  transition_id: TimelineTransitionId;
  /** Legacy Vortex compatibility effect's outgoing clip. */
  after_clip_id: TimelineClipId;
  /** Fixed incoming identity; absent/null old records stay dormant and never rebind. */
  incoming_clip_id?: TimelineClipId | null;
  kind: TransitionKind;
  duration_us: number;
}


/** B3 关键帧属性种类与数值范围（见 docs/specs/timeline-and-editing.md §3.1）。 */
export const KEYFRAME_PROPERTIES = ["position", "scale", "rotate", "opacity"] as const;

export type KeyframeProperty = (typeof KEYFRAME_PROPERTIES)[number];

/** 关键帧：t_us 为片段内时间线时间；position 含 x/y 比率，其余含标量 v。 */
export interface TimelineKeyframe {
  t_us: number;
  x?: number;
  y?: number;
  v?: number;
}

/** 单属性关键帧轨道（每属性独立时间轴，帧按 t_us 升序唯一，≤32 帧）。 */
export interface TimelineKeyframeTrack {
  frames: TimelineKeyframe[];
}

/** 片段的关键帧集合：可选取四个属性，缺省视为无动画。 */
export interface TimelineClipKeyframes {
  position?: TimelineKeyframeTrack;
  scale?: TimelineKeyframeTrack;
  rotate?: TimelineKeyframeTrack;
  opacity?: TimelineKeyframeTrack;
}

/** P1 静态位置：片段的默认画面变换（归一化坐标/比值）。关键帧存在时动画覆盖。 */
export interface TimelineClipStaticTransform {
  /** 中心点归一化位置 x（0..1），缺省 0.5（水平居中）。 */
  x?: number;
  /** 中心点归一化位置 y（0..1），缺省 0.5（垂直居中）。 */
  y?: number;
  /** 缩放（0.05..5.0），缺省 1.0（原始布局尺寸）。 */
  scale?: number;
  /** 旋转（度，-180..180），缺省 0。 */
  rotate?: number;
  /** 不透明度（0..1），缺省 1.0。 */
  opacity?: number;
}

/**
 * P2 蒙版：线性/矩形/椭圆选型 + 羽化 + 反选。几何参数均归一化 0..1（相对画面），
 * 旋转以度计（-180..180）、羽化 0..1。缺省字段由渲染按 type 取合理默认。
 * - linear：以 (x,y) 处的方向线（rotation）为分界，feather=软边过渡带宽；invert 反转保留侧。
 * - rect：中心 (x,y)，宽 height，rotation 旋转，feather 向内羽化边界（0=硬边）。
 * - ellipse：中心 (x,y)，半轴 (width/2, height/2)，rotation 旋转，feather 向内羽化边界（0=硬边）。
 */
export interface TimelineClipMask {
  kind: "linear" | "rect" | "ellipse";
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  feather?: number;
  invert?: boolean;
}

export interface TimelineClipKeying {
  /** 抠除的纯色（0-255 各通道）：绿幕基准色。缺省 "00FF00"。 */
  color?: string;
  /** 色距相似度阈值 0-1（colorkey similarity），越大抠得越狠。缺省 0.3。 */
  similarity?: number;
  /** 边缘混合/blend(平滑过渡)或 color blend。缺省 0.1。 */
  blend?: number;
  /** 是否反选 (invert keying → 保留基准色、透明其余)。缺省 false。 */
  invert?: boolean;
}

export interface TimelineDocument {
  schema_version: 1;
  project_id: ProjectId;
  canvas: TimelineCanvas;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  captions: TimelineCaption[];
  locked_elements?: TimelineClipId[];
  transitions?: TimelineTransition[];
  provenance: { created_by: TimelineCreatedBy; source_transcript_ids: TranscriptId[] };
}

export interface TimelineRevisionSummary {
  timeline_revision_id: TimelineRevisionId;
  project_id: ProjectId;
  parent_revision_id: TimelineRevisionId | null;
  document_sha256: string;
  summary: string;
  created_by: TimelineCreatedBy;
  created_at: string;
}

export interface TimelineRevision extends TimelineRevisionSummary { schema_version: 1; document: TimelineDocument; }

export interface TimelineDraftInput { schema_version: 1; base_revision_id: TimelineRevisionId; document: TimelineDocument; }

export interface TimelineDraft { project_id: ProjectId; base_revision_id: TimelineRevisionId; document: TimelineDocument; updated_at: string; conflict: boolean; }

export interface TimelineState {
  project_id: ProjectId;
  current_revision: TimelineRevision;
  draft: TimelineDraft | null;
  can_undo: boolean;
  can_redo: boolean;
  current_preview: AuthoritativePreview | null;
  active_transitions: ActiveTimelineTransition[];
}

export type TimelineRevisionPage = Page<TimelineRevisionSummary>;


export type TimelineCreateSource =
  | { kind: "empty" }
  | { kind: "full_asset"; asset_id: AssetId }
  | { kind: "transcript_selection"; transcript_id: TranscriptId; segment_ids: TranscriptSegmentId[]; padding_before_us: number; padding_after_us: number; create_captions: boolean };

export interface TimelineCreateInput { schema_version: 1; source: TimelineCreateSource; default_layout: TimelineLayout; caption_preset_id: CaptionPresetId; }


export type TimelinePatchOperation =
  | { op: "insert_asset_clip"; asset_id: AssetId; at_index: number; source_start_us?: number; source_end_us?: number; duration_us?: number; layout?: TimelineLayout; speed_milli?: number; reverse_playback?: boolean; track_id?: string; as_audio?: boolean; link_to_clip_id?: TimelineClipId; timeline_start_us?: number; edit_mode?: "place" | "insert" | "overwrite"; linkage_enabled?: boolean }
  | { op: "insert_transcript_segments"; transcript_id: TranscriptId; segment_ids: TranscriptSegmentId[]; at_index: number; padding_before_us: number; padding_after_us: number; create_captions: boolean; layout?: TimelineLayout }
  | { op: "remove_clip"; clip_id: TimelineClipId; ignore_link?: boolean }
  | { op: "move_clip"; clip_id: TimelineClipId; to_index: number; ignore_link?: boolean }
  | { op: "position_clip"; clip_id: TimelineClipId; timeline_start_us: number; track_id?: string; ignore_link?: boolean }
  | { op: "position_clips"; placements: Array<{ clip_id: TimelineClipId; timeline_start_us: number; track_id?: string }>; ignore_link?: boolean }
  | { op: "split_timeline_clips"; clip_ids: TimelineClipId[]; caption_ids: TimelineCaptionId[]; timeline_time_us: number }
  | { op: "duplicate_timeline_items"; copies: Array<
      | { item_kind: "clip"; source_id: TimelineClipId; copy_id: TimelineClipId; timeline_start_us: number; track_id: string; snapshot?: TimelineClip }
      | { item_kind: "caption"; source_id: TimelineCaptionId; copy_id: TimelineCaptionId; timeline_start_us: number; snapshot?: TimelineCaption }
    > }
  | { op: "replace_clip_source"; clip_id: TimelineClipId; asset_id: AssetId }
  | { op: "detach_audio"; clip_id: TimelineClipId }
  | { op: "set_clip_link"; clip_ids: TimelineClipId[] }
  | { op: "clear_clip_link"; clip_id: TimelineClipId }
  | { op: "add_track"; kind: "video" | "audio" | "text"; track_id?: string; before_track_id?: string; after_track_id?: string; audio_index?: number }
  | { op: "remove_track"; track_id: string }
  | { op: "move_track"; track_id: string; to_index: number }
  | { op: "set_track_flags"; track_id: string; locked?: boolean; hidden?: boolean; muted?: boolean; solo?: boolean }
  | { op: "trim_clip"; clip_id: TimelineClipId; source_start_us: number; source_end_us: number; ignore_link?: boolean }
  | { op: "set_clip_source_window"; clip_id: TimelineClipId; source_start_us: number; source_end_us: number; anchor: "start" | "end" | "timeline" }
  | { op: "split_clip"; clip_id: TimelineClipId; source_time_us: number }
  | { op: "split_edit"; clip_id: TimelineClipId; source_time_us: number; audio_delta_us: number }
  | { op: "set_layout"; clip_id: TimelineClipId; layout: TimelineLayout }
  | { op: "set_audio"; clip_id: TimelineClipId; enabled: boolean; gain_db: number; fade_in_us?: number; fade_out_us?: number }
  | { op: "set_clip_transition_facts"; clip_id: TimelineClipId; picture_fade_in_us?: number | null; picture_fade_out_us?: number | null; move_in?: TimelineMoveFact | null; move_out?: TimelineMoveFact | null }
  | { op: "add_transition"; after_clip_id: TimelineClipId; kind: TransitionKind; duration_us: number }
  | { op: "update_transition"; transition_id: TimelineTransitionId; kind?: TransitionKind; duration_us?: number }
  | { op: "remove_transition"; transition_id: TimelineTransitionId }
  | { op: "set_clip_keyframes"; clip_id: TimelineClipId; property: KeyframeProperty; frames: TimelineKeyframe[] }
  | { op: "clear_clip_keyframes"; clip_id: TimelineClipId; property: KeyframeProperty }
  | { op: "set_clip_transform"; clip_id: TimelineClipId; transform: TimelineClipStaticTransform }
  | { op: "set_clip_mask"; clip_id: TimelineClipId; mask: TimelineClipMask | Record<string, never> }
  | { op: "set_clip_keying"; clip_id: TimelineClipId; keying: TimelineClipKeying | Record<string, never> }
  | { op: "set_speed"; clip_id: TimelineClipId; speed_milli: number; ripple?: boolean }
  | { op: "set_reverse_playback"; clip_id: TimelineClipId; reverse_playback: boolean }
  | { op: "set_image_duration"; clip_id: TimelineClipId; duration_us: number }
  | { op: "set_clip_locked"; clip_id: TimelineClipId; locked: boolean }
  | { op: "add_caption"; start_us: number; end_us: number; text: string; preset_id: CaptionPresetId; source_clip_id: null }
  | { op: "import_captions"; entries: Array<{ start_us: number; end_us: number; text: string }>; preset_id: CaptionPresetId; replace_existing: boolean }
  | { op: "remove_caption"; caption_id: TimelineCaptionId }
  | { op: "update_caption"; caption_id: TimelineCaptionId; text: string }
  | { op: "set_caption_timing"; caption_id: TimelineCaptionId; start_us: number; end_us: number }
  | { op: "set_caption_preset"; caption_id: TimelineCaptionId; preset_id: CaptionPresetId }
  | { op: "set_caption_style"; caption_id: TimelineCaptionId; style: CaptionStyleOverride }
  | { op: "clear_caption_style"; caption_id: TimelineCaptionId };

export interface TimelineRevisionPointerInput { base_revision_id: TimelineRevisionId; }

export type TimelineClipChangeType = "added" | "removed" | "moved" | "trimmed" | "split" | "layout_changed" | "audio_changed" | "duration_changed" | "speed_changed" | "reverse_toggled" | "keyframes_changed" | "transform_changed" | "mask_changed" | "keying_changed";

export type TimelineCaptionChangeType = "added" | "removed" | "text_changed" | "timing_changed" | "preset_changed" | "style_changed";

export interface TimelineClipChange { type: TimelineClipChangeType; clip_id: TimelineClipId; created_clip_ids?: TimelineClipId[]; }

export type TimelineTransitionChangeType = "added" | "removed" | "updated";

export interface TimelineTransitionChange { type: TimelineTransitionChangeType; transition_id: TimelineTransitionId; after_clip_id: TimelineClipId; }

export interface TimelineCaptionChange { type: TimelineCaptionChangeType; caption_id: TimelineCaptionId; }

export interface TimelineLockChange { type: "locked" | "unlocked"; clip_id: TimelineClipId; }

export interface TimelineIndirectLockedTimingShift { clip_id: TimelineClipId; from_start_us: number; from_end_us: number; to_start_us: number; to_end_us: number; }

export interface TimelineDiff {
  schema_version: 1; project_id: ProjectId; base_revision_id: TimelineRevisionId; target_revision_id: TimelineRevisionId | null;
  base_document_sha256: string; target_document_sha256: string;
  summary: { clip_changes: number; caption_changes: number; lock_changes: number; transition_changes: number };
  duration_delta_us: number; clip_changes: TimelineClipChange[]; caption_changes: TimelineCaptionChange[];
  lock_changes: TimelineLockChange[]; indirect_locked_timing_shifts: TimelineIndirectLockedTimingShift[]; transition_changes: TimelineTransitionChange[];
}

export interface TimelineRevisionDiffRequest { base_revision_id: TimelineRevisionId; target_revision_id: TimelineRevisionId; }

const TIMELINE_LAYOUTS: TimelineLayout[] = ["blurred_background", "crop_fill", "fit"];

const CAPTION_PRESETS: CaptionPresetId[] = ["default-bottom", "game-safe-bottom", "high-contrast"];

const TIMELINE_CREATED_BY: TimelineCreatedBy[] = ["user", "system", "import"];


export function isTimelineLayout(value: unknown): value is TimelineLayout { return oneOf(TIMELINE_LAYOUTS, value); }

export function isCaptionPresetId(value: unknown): value is CaptionPresetId { return oneOf(CAPTION_PRESETS, value); }

export function isTimelineCreatedBy(value: unknown): value is TimelineCreatedBy { return oneOf(TIMELINE_CREATED_BY, value); }

function isTimelineCanvas(value: unknown): value is TimelineCanvas {
  return isRecord(value) && onlyKeys(value, ["width", "height", "fps_num", "fps_den", "background_color"]) &&
    isInteger(value.width, 1) && isInteger(value.height, 1) && isInteger(value.fps_num, 1) && isInteger(value.fps_den, 1) &&
    isString(value.background_color) && /^#[0-9A-Fa-f]{6}$/.test(value.background_color);
}

export function isTimelineClip(value: unknown): value is TimelineClip {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["clip_id", "track_id", "order_index", "asset_id", "asset_kind", "source_start_us", "source_end_us", "timeline_start_us", "timeline_end_us", "layout", "audio", "picture_fade_in_us", "picture_fade_out_us", "move_in", "move_out", "speed_milli", "reverse_playback", "keyframes", "transform", "mask", "keying", "link_group_id"])) return false;
  // P231：track_id 不再限定 V1/A1——任意轨道 id（存在性/类型匹配由
  // isTimelineDocument 逐片段对照 tracks 数组校验，见下方 clip-track 兼容检查）。
  if (!isId(value.clip_id) || !isString(value.track_id) || !value.track_id.length || !isInteger(value.order_index) || !isId(value.asset_id) || !oneOf(["video", "image", "audio"] as const, value.asset_kind) ||
    !isInteger(value.timeline_start_us) || !isInteger(value.timeline_end_us, 1) || value.timeline_end_us > Number.MAX_SAFE_INTEGER || value.timeline_end_us <= value.timeline_start_us || !isTimelineLayout(value.layout) || !isRecord(value.audio) ||
    !onlyKeys(value.audio, ["enabled", "gain_db", "fade_in_us", "fade_out_us"]) || typeof value.audio.enabled !== "boolean" || !isFiniteNumber(value.audio.gain_db) || value.audio.gain_db < -60 || value.audio.gain_db > 12) return false;
  // 可选淡入/淡出：出现时必须为非负整数微秒；缺省 = 不淡（老文档无此键仍合法）。
  if (value.audio.fade_in_us !== undefined && !isInteger(value.audio.fade_in_us)) return false;
  if (value.audio.fade_out_us !== undefined && !isInteger(value.audio.fade_out_us)) return false;
  const duration = Number(value.timeline_end_us) - Number(value.timeline_start_us);
  if (value.picture_fade_in_us !== undefined && !isSafeInteger(value.picture_fade_in_us)) return false;
  if (value.picture_fade_out_us !== undefined && !isSafeInteger(value.picture_fade_out_us)) return false;
  if (value.picture_fade_in_us !== undefined || value.picture_fade_out_us !== undefined || value.move_in !== undefined || value.move_out !== undefined) {
    if (value.asset_kind === "audio") return false;
    const fadeIn = Number(value.picture_fade_in_us ?? 0);
    const fadeOut = Number(value.picture_fade_out_us ?? 0);
    if (fadeIn + fadeOut > duration) return false;
    if (value.move_in !== undefined && !isTimelineMoveFact(value.move_in, duration)) return false;
    if (value.move_out !== undefined && !isTimelineMoveFact(value.move_out, duration)) return false;
  }
  // 可选变速/倒放字段：出现时必须合法；speed 100–100000（0.1x–100x），倒放仅视频。
  if (value.speed_milli !== undefined && (!isInteger(value.speed_milli, 100) || value.speed_milli > 100_000)) return false;
  if (value.reverse_playback !== undefined && (typeof value.reverse_playback !== "boolean" || (value.reverse_playback && value.asset_kind !== "video"))) return false;
  // 可选关键帧：结构按属性校验；t_us 上界（片段时长）由 core 归一化时校验。
  if (value.keyframes !== undefined && !isTimelineClipKeyframes(value.keyframes)) return false;
  // P1 可选静态变换：只接受合法子集字段（画布位置/缩放/旋转/透明度）。
  if (value.transform !== undefined) {
    if (!isRecord(value.transform) || hasSensitiveKey(value.transform) || !onlyKeys(value.transform, ["x", "y", "scale", "rotate", "opacity"])) return false;
    const inRange = (v: unknown, lo: number, hi: number) => isFiniteNumber(v) && v >= lo && v <= hi;
    if (value.transform.x !== undefined && !inRange(value.transform.x, 0, 1)) return false;
    if (value.transform.y !== undefined && !inRange(value.transform.y, 0, 1)) return false;
    if (value.transform.scale !== undefined && !inRange(value.transform.scale, 0.05, 5)) return false;
    if (value.transform.rotate !== undefined && !inRange(value.transform.rotate, -180, 180)) return false;
    if (value.transform.opacity !== undefined && !inRange(value.transform.opacity, 0, 1)) return false;
  }
  // P2 可选蒙版：只接受合法子集字段；几何范围校验见 isTimelineClipMask。
  if (value.mask !== undefined && !isTimelineClipMask(value.mask)) return false;
  // P3 可选抠像：只接受合法子集字段；颜色与阈值范围见 isTimelineClipKeying。
  if (value.keying !== undefined && !isTimelineClipKeying(value.keying)) return false;
  // W0.3 可选链接组：出现时必须为非空 id 形字符串。
  if (value.link_group_id !== undefined && (!isString(value.link_group_id) || value.link_group_id.length === 0)) return false;
  // P231：图片片段可落任意 video 轨（不再限定 V1）——轨道存在性/类型由
  // isTimelineDocument 校验。时长约束不变。
  if (value.asset_kind === "image") return value.source_start_us === null && value.source_end_us === null && value.timeline_end_us - value.timeline_start_us >= 100_000;
  // 视频/音频：timeline 时长 = 源范围时长 / 速度（四舍五入到微秒；原速时严格相等）。
  const speed = typeof value.speed_milli === "number" ? value.speed_milli : 1000;
  const sourceSpan = (value.source_end_us as number) - (value.source_start_us as number);
  const expected = speed === 1000 ? sourceSpan : Math.round(sourceSpan / speed * 1000);
  return isSafeInteger(value.source_start_us) && isSafeInteger(value.source_end_us) && sourceSpan >= 100_000 && value.timeline_end_us - value.timeline_start_us === expected;
}

export function isCaptionStyleOverride(value: unknown): value is CaptionStyleOverride {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["font_name", "font_size", "primary_color", "outline_color", "outline", "alignment", "margin_v", "letter_spacing", "bold", "italic", "underline", "pos_x", "pos_y", "back_color", "border_style", "shadow", "fx_preset"]) || !Object.keys(value).length) return false;
  if (value.font_name !== undefined && (!isString(value.font_name) || value.font_name.length === 0 || value.font_name.length > 60)) return false;
  if (value.font_size !== undefined && (!isInteger(value.font_size, 24) || value.font_size > 144)) return false;
  if (value.primary_color !== undefined && !isAssColor(value.primary_color)) return false;
  if (value.outline_color !== undefined && !isAssColor(value.outline_color)) return false;
  if (value.outline !== undefined && (!isInteger(value.outline, 0) || value.outline > 10)) return false;
  if (value.alignment !== undefined && (!isInteger(value.alignment, 0) || ![1, 2, 3, 4, 5, 6, 7, 8, 9].includes(value.alignment))) return false;
  if (value.margin_v !== undefined && (!isInteger(value.margin_v, 0) || value.margin_v > 600)) return false;
  if (value.letter_spacing !== undefined && (!isFiniteNumber(value.letter_spacing) || value.letter_spacing < 0 || value.letter_spacing > 50)) return false;
  for (const flag of ["bold", "italic", "underline"] as const) {
    if (value[flag] !== undefined && typeof value[flag] !== "boolean") return false;
  }
  const posOk = (v: unknown) => v === null || (isFiniteNumber(v) && v >= 0 && v <= 1);
  if (value.pos_x !== undefined && !posOk(value.pos_x)) return false;
  if (value.pos_y !== undefined && !posOk(value.pos_y)) return false;
  // 气泡/花字（B4 收官）：底衬色/底衬样式/阴影深度/花字模板枚举。
  if (value.back_color !== undefined && !isAssColor(value.back_color)) return false;
  if (value.border_style !== undefined && (value.border_style !== 1 && value.border_style !== 3)) return false;
  if (value.shadow !== undefined && (!isInteger(value.shadow, 0) || value.shadow > 10)) return false;
  if (value.fx_preset !== undefined && !(["none", "gold-gradient", "neon-glow", "sticker-outline", "soft-shadow"] as readonly string[]).includes(String(value.fx_preset))) return false;
  return true;
}

export function isTimelineCaption(value: unknown): value is TimelineCaption {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["caption_id", "track_id", "source_clip_id", "start_us", "end_us", "text", "preset_id", "origin", "edited", "source_segment_ids", "style_override"])) return false;
  if (!isId(value.caption_id) || value.track_id !== "C1" || !(value.source_clip_id === null || isId(value.source_clip_id)) || !isInteger(value.start_us) || !isInteger(value.end_us, 1) || value.end_us - value.start_us < 200_000 ||
    !isString(value.text) || value.text.trim().length < 1 || [...value.text].length > 200 || /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value.text) || !isCaptionPresetId(value.preset_id) || !oneOf(["transcript", "user"] as const, value.origin) || typeof value.edited !== "boolean" || !Array.isArray(value.source_segment_ids) || !value.source_segment_ids.every(isId)) return false;
  if (value.style_override !== undefined && !isCaptionStyleOverride(value.style_override)) return false;
  return value.origin === "transcript" ? value.source_clip_id !== null && value.source_segment_ids.length > 0 : value.source_segment_ids.length === 0;
}

export function isTimelineTransition(value: unknown): value is TimelineTransition {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["transition_id", "after_clip_id", "incoming_clip_id", "kind", "duration_us"]) && isId(value.transition_id) && isId(value.after_clip_id) && (value.incoming_clip_id === undefined || value.incoming_clip_id === null || isId(value.incoming_clip_id)) && oneOf(TRANSITION_IDS, value.kind) && isInteger(value.duration_us, 100_000) && value.duration_us <= 2_000_000;
}

function isSafeInteger(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isSafeInteger(value) && value >= 0;
}

function isTimelineMoveFact(value: unknown, clipDurationUs: number): value is TimelineMoveFact {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["preset_id", "duration_us"]) &&
    oneOf(TIMELINE_MOVE_PRESET_IDS, value.preset_id) && isSafeInteger(value.duration_us) && value.duration_us > 0 && value.duration_us <= clipDurationUs;
}

const ACTIVE_TRANSITION_KINDS: readonly ActiveTimelineTransitionKind[] = ["dissolve", "crossfade", "dip-black", "dip-white", "move"];

export function isActiveTimelineTransition(value: unknown): value is ActiveTimelineTransition {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["transition_id", "outgoing_clip_id", "incoming_clip_id", "kind", "start_us", "end_us", "cut_us", "on_clip_id", "rest_clip_id", "white_page_asset_id", "incoming_move_preset_id", "outgoing_move_preset_id"])) return false;
  return isId(value.transition_id) && isId(value.outgoing_clip_id) && isId(value.incoming_clip_id) &&
    oneOf(ACTIVE_TRANSITION_KINDS, value.kind) && isSafeInteger(value.start_us) && isSafeInteger(value.end_us) &&
    value.end_us > value.start_us && isSafeInteger(value.cut_us) && isId(value.on_clip_id) &&
    (value.rest_clip_id === undefined || isId(value.rest_clip_id)) &&
    (value.white_page_asset_id === undefined || isId(value.white_page_asset_id)) &&
    (value.incoming_move_preset_id === undefined || oneOf(TIMELINE_MOVE_PRESET_IDS, value.incoming_move_preset_id)) &&
    (value.outgoing_move_preset_id === undefined || oneOf(TIMELINE_MOVE_PRESET_IDS, value.outgoing_move_preset_id));
}

/** B3：单属性关键帧轨道校验（范围按属性，帧升序唯一，1-32 帧）。 */
export function isTimelineKeyframeTrack(value: unknown, property: KeyframeProperty): value is TimelineKeyframeTrack {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["frames"]) || !Array.isArray(value.frames) || value.frames.length < 1 || value.frames.length > 32) return false;
  let previous = -1;
  for (const frame of value.frames) {
    if (!isRecord(frame) || !onlyKeys(frame, ["t_us", "x", "y", "v"]) || !isInteger(frame.t_us, 0) || frame.t_us <= previous) return false;
    previous = frame.t_us;
    if (property === "position") {
      if (frame.x === undefined || frame.y === undefined || frame.v !== undefined) return false;
      if (!isFiniteNumber(frame.x) || frame.x < -0.5 || frame.x > 0.5 || !isFiniteNumber(frame.y) || frame.y < -0.5 || frame.y > 0.5) return false;
    } else {
      if (frame.v === undefined || frame.x !== undefined || frame.y !== undefined) return false;
      if (!isFiniteNumber(frame.v)) return false;
      if (property === "scale" && (frame.v < 0.1 || frame.v > 5)) return false;
      if (property === "rotate" && (frame.v < -180 || frame.v > 180)) return false;
      if (property === "opacity" && (frame.v < 0 || frame.v > 1)) return false;
    }
  }
  return true;
}

export function isTimelineClipKeyframes(value: unknown): value is TimelineClipKeyframes {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["position", "scale", "rotate", "opacity"]) || !Object.keys(value).length) return false;
  return KEYFRAME_PROPERTIES.every(property => value[property] === undefined || isTimelineKeyframeTrack(value[property], property));
}

/** P1：片段静态变换守卫（字段子集 + 数值范围）。 */
export function isTimelineClipStaticTransform(value: unknown): value is TimelineClipStaticTransform {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["x", "y", "scale", "rotate", "opacity"])) return false;
  const inRange = (v: unknown, lo: number, hi: number) => isFiniteNumber(v) && v >= lo && v <= hi;
  if (value.x !== undefined && !inRange(value.x, 0, 1)) return false;
  if (value.y !== undefined && !inRange(value.y, 0, 1)) return false;
  if (value.scale !== undefined && !inRange(value.scale, 0.05, 5)) return false;
  if (value.rotate !== undefined && !inRange(value.rotate, -180, 180)) return false;
  if (value.opacity !== undefined && !inRange(value.opacity, 0, 1)) return false;
  return true;
}

/** P2：片段蒙版守卫（字段子集 + 数值范围 + kind 合法）。 */
export function isTimelineClipMask(value: unknown): value is TimelineClipMask {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["kind", "x", "y", "width", "height", "rotation", "feather", "invert"])) return false;
  // 空对象表示「清除蒙版」。
  if (Object.keys(value).length === 0) return true;
  if (!oneOf(["linear", "rect", "ellipse"] as const, value.kind)) return false;
  const in01 = (v: unknown) => v === undefined || (isFiniteNumber(v) && v >= 0 && v <= 1);
  if (!in01(value.x) || !in01(value.y)) return false;
  if (value.width !== undefined && !(isFiniteNumber(value.width) && value.width > 0 && value.width <= 1)) return false;
  if (value.height !== undefined && !(isFiniteNumber(value.height) && value.height > 0 && value.height <= 1)) return false;
  if (value.rotation !== undefined && !(isFiniteNumber(value.rotation) && value.rotation >= -180 && value.rotation <= 180)) return false;
  if (value.feather !== undefined && !(isFiniteNumber(value.feather) && value.feather >= 0 && value.feather <= 1)) return false;
  if (value.invert !== undefined && typeof value.invert !== "boolean") return false;
  return true;
}

/** P3：片段抠像守卫（字段子集 + 数值范围 + 颜色格式）。空对象表示「清除抠像」。 */
export function isTimelineClipKeying(value: unknown): value is TimelineClipKeying {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["color", "similarity", "blend", "invert"])) return false;
  if (Object.keys(value).length === 0) return true;
  if (value.color !== undefined && !(isString(value.color) && /^[0-9A-Fa-f]{6}$/.test(value.color))) return false;
  if (value.similarity !== undefined && !(isFiniteNumber(value.similarity) && value.similarity >= 0 && value.similarity <= 1)) return false;
  if (value.blend !== undefined && !(isFiniteNumber(value.blend) && value.blend >= 0 && value.blend <= 1)) return false;
  if (value.invert !== undefined && typeof value.invert !== "boolean") return false;
  return true;
}

const TRANSITION_DOC_MAX = 50;

export function isTimelineTrack(value: unknown): value is TimelineTrack {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["id", "kind", "locked", "hidden", "muted", "solo"]) || !isString(value.id) || !value.id.length || !oneOf(["video", "text", "audio"], value.kind)) return false;
  // P231：hidden/muted/solo/locked 是 Core 已支持的轨道状态，不能要求恒 false；
  // 否则 set_track_flags 产出的合法文档会被校验器拒绝。
  return ["locked", "hidden", "muted", "solo"].every(key => value[key] === undefined || typeof value[key] === "boolean");
}

export function isTimelineDocument(value: unknown): value is TimelineDocument {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["schema_version", "project_id", "canvas", "tracks", "clips", "captions", "locked_elements", "transitions", "provenance"]) || value.schema_version !== 1 || !isId(value.project_id) || !isTimelineCanvas(value.canvas) || !Array.isArray(value.tracks) || value.tracks.length < 2 || !value.tracks.every(isTimelineTrack) || !Array.isArray(value.clips) || !value.clips.every(isTimelineClip) || !Array.isArray(value.captions) || !value.captions.every(isTimelineCaption) || !isRecord(value.provenance)) return false;
  if (value.transitions !== undefined) {
    if (!Array.isArray(value.transitions) || value.transitions.length > TRANSITION_DOC_MAX || !value.transitions.every(isTimelineTransition)) return false;
    const seen = new Set<string>();
    const clipIds = new Set((value.clips as TimelineClip[]).map(item => item.clip_id));
    for (const item of value.transitions as TimelineTransition[]) {
      if (seen.has(item.after_clip_id) || !clipIds.has(item.after_clip_id)) return false;
      seen.add(item.after_clip_id);
      if (item.incoming_clip_id != null && (!clipIds.has(item.incoming_clip_id) || item.incoming_clip_id === item.after_clip_id)) return false;
    }
  }
  // 轨道结构（数组顺序 = 自上而下）：[动态视频/文本轨道...] → [C1?] →
  // V1(主视频) → A1(默认音频) → [动态音频轨道...]。
  const tracks = value.tracks as TimelineTrack[];
  const videoIndex = tracks.findIndex(track => track.id === "V1");
  const audioIndex = tracks.findIndex(track => track.id === "A1");
  if (videoIndex < 0 || audioIndex !== videoIndex + 1 || tracks[videoIndex].kind !== "video" || tracks[audioIndex].kind !== "audio") return false;
  const captionIndex = tracks.findIndex(track => track.id === "C1");
  if (captionIndex !== -1 && captionIndex !== videoIndex - 1) return false;
  if (tracks.slice(0, videoIndex).some(track => track.kind !== "video" && track.kind !== "text")) return false;
  if (tracks.slice(audioIndex).some(track => track.kind !== "audio")) return false;
  if (tracks.slice(audioIndex + 1).some(track => track.id === "A1" || !track.id.startsWith("A"))) return false;
  const trackIds = new Set(tracks.map(track => track.id));
  if (trackIds.size !== tracks.length) return false;
  const kindOf = (id: string) => id.startsWith("V") ? "video" : id.startsWith("T") ? "text" : "audio";
  if (tracks.some(track => track.id !== "C1" && track.id !== "V1" && track.id !== "A1" && kindOf(track.id) !== track.kind)) return false;
  if (!onlyKeys(value.provenance, ["created_by", "source_transcript_ids"]) || !isTimelineCreatedBy(value.provenance.created_by) || !Array.isArray(value.provenance.source_transcript_ids) || !value.provenance.source_transcript_ids.every(isId)) return false;

  // 片段必须引用存在的轨道，且类型与轨道匹配；同轨时间区间不得重叠。
  for (const clip of value.clips as TimelineClip[]) {
    const track = tracks.find(item => item.id === clip.track_id);
    if (!track) return false;
    const clipKind = clip.asset_kind === "audio" ? "audio" : "video";
    if (track.kind !== clipKind) return false;
  }
  for (const track of tracks) {
    if (track.kind !== "video") continue;
    const sorted = (value.clips as TimelineClip[]).filter(item => item.track_id === track.id).sort((a, b) => a.timeline_start_us - b.timeline_start_us);
    for (let index = 1; index < sorted.length; index += 1) { if (sorted[index].timeline_start_us < sorted[index - 1].timeline_end_us) return false; }
  }

  const captions = [...value.captions].sort((a, b) => a.start_us - b.start_us);
  const totalEnd = (value.clips as TimelineClip[]).reduce((max, item) => Math.max(max, item.timeline_end_us), 0);
  if (captions.some((item, index) =>
    (item.origin === "transcript" && item.end_us > totalEnd) ||
    (index > 0 && captions[index - 1].end_us > item.start_us)
  )) return false;
  if (value.locked_elements === undefined) return true;
  if (!Array.isArray(value.locked_elements) || !value.locked_elements.every(isId) || new Set(value.locked_elements).size !== value.locked_elements.length) return false;
  const clipIds = new Set<string>(value.clips.map(item => item.clip_id));
  return value.locked_elements.every(item => clipIds.has(item));
}

export function isTimelineRevisionSummary(value: unknown): value is TimelineRevisionSummary {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["timeline_revision_id", "project_id", "parent_revision_id", "document_sha256", "summary", "created_by", "created_at"]) && isId(value.timeline_revision_id) && isId(value.project_id) && (value.parent_revision_id === null || isId(value.parent_revision_id)) && isSha256(value.document_sha256) && isString(value.summary) && isTimelineCreatedBy(value.created_by) && isTime(value.created_at);
}

export function isTimelineRevision(value: unknown): value is TimelineRevision {
  if (!isRecord(value) || value.schema_version !== 1 || !isTimelineDocument(value.document)) return false;
  const summary = { ...value }; delete summary.schema_version; delete summary.document;
  return isTimelineRevisionSummary(summary) && value.project_id === value.document.project_id;
}

export function isTimelineDraft(value: unknown): value is TimelineDraft {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["project_id", "base_revision_id", "document", "updated_at", "conflict"]) && isId(value.project_id) && isId(value.base_revision_id) && isTimelineDocument(value.document) && value.document.project_id === value.project_id && isTime(value.updated_at) && typeof value.conflict === "boolean";
}

export function isTimelineCreateInput(value: unknown): value is TimelineCreateInput {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["schema_version", "source", "default_layout", "caption_preset_id"]) || value.schema_version !== 1 || !isRecord(value.source) || !isTimelineLayout(value.default_layout) || !isCaptionPresetId(value.caption_preset_id)) return false;
  if (value.source.kind === "empty") return onlyKeys(value.source, ["kind"]);
  if (value.source.kind === "full_asset") return onlyKeys(value.source, ["kind", "asset_id"]) && isId(value.source.asset_id);
  return value.source.kind === "transcript_selection" && onlyKeys(value.source, ["kind", "transcript_id", "segment_ids", "padding_before_us", "padding_after_us", "create_captions"]) && isId(value.source.transcript_id) && Array.isArray(value.source.segment_ids) && value.source.segment_ids.length > 0 && value.source.segment_ids.every(isId) && isInteger(value.source.padding_before_us) && value.source.padding_before_us <= 300_000 && isInteger(value.source.padding_after_us) && value.source.padding_after_us <= 300_000 && typeof value.source.create_captions === "boolean";
}

export function isTimelinePatchOperation(value: unknown): value is TimelinePatchOperation {
  if (!isRecord(value) || hasSensitiveKey(value) || !isString(value.op)) return false;
  const index = (key: string) => isInteger(value[key]); const id = (key: string) => isId(value[key]); const us = (key: string, minimum = 0) => isInteger(value[key], minimum);
  switch (value.op) {
    case "insert_asset_clip": return onlyKeys(value, ["op", "asset_id", "at_index", "source_start_us", "source_end_us", "duration_us", "layout", "speed_milli", "reverse_playback", "track_id", "as_audio", "link_to_clip_id", "timeline_start_us", "edit_mode", "linkage_enabled"]) && id("asset_id") && index("at_index") && (value.source_start_us === undefined || isSafeInteger(value.source_start_us)) && (value.source_end_us === undefined || (isSafeInteger(value.source_end_us) && value.source_end_us >= 1)) && (value.duration_us === undefined || (us("duration_us", 100_000) && isSafeInteger(value.duration_us))) && (value.layout === undefined || isTimelineLayout(value.layout)) && (value.speed_milli === undefined || (isInteger(value.speed_milli, 100) && value.speed_milli <= 100_000)) && (value.reverse_playback === undefined || typeof value.reverse_playback === "boolean") && (value.track_id === undefined || (isString(value.track_id) && Boolean(value.track_id.length))) && (value.as_audio === undefined || typeof value.as_audio === "boolean") && (value.link_to_clip_id === undefined || id("link_to_clip_id")) && (value.timeline_start_us === undefined || isSafeInteger(value.timeline_start_us)) && (value.edit_mode === undefined || value.edit_mode === "place" || value.edit_mode === "insert" || value.edit_mode === "overwrite") && (value.edit_mode === undefined || value.timeline_start_us !== undefined) && (value.timeline_start_us === undefined || value.edit_mode !== undefined) && (value.linkage_enabled === undefined || typeof value.linkage_enabled === "boolean");
    case "detach_audio": return onlyKeys(value, ["op", "clip_id"]) && id("clip_id");
    case "set_clip_link": return onlyKeys(value, ["op", "clip_ids"]) && Array.isArray(value.clip_ids) && value.clip_ids.length >= 2 && value.clip_ids.every((item) => isId(item));
    case "clear_clip_link": return onlyKeys(value, ["op", "clip_id"]) && id("clip_id");
    case "insert_transcript_segments": return onlyKeys(value, ["op", "transcript_id", "segment_ids", "at_index", "padding_before_us", "padding_after_us", "create_captions", "layout"]) && id("transcript_id") && Array.isArray(value.segment_ids) && value.segment_ids.length > 0 && value.segment_ids.every(isId) && index("at_index") && us("padding_before_us") && Number(value.padding_before_us) <= 300_000 && us("padding_after_us") && Number(value.padding_after_us) <= 300_000 && typeof value.create_captions === "boolean" && (value.layout === undefined || isTimelineLayout(value.layout));
    case "remove_clip": return onlyKeys(value, ["op", "clip_id", "ignore_link"]) && id("clip_id") && (value.ignore_link === undefined || typeof value.ignore_link === "boolean");
    case "move_clip": return onlyKeys(value, ["op", "clip_id", "to_index", "ignore_link"]) && id("clip_id") && index("to_index") && (value.ignore_link === undefined || typeof value.ignore_link === "boolean");
    case "position_clip": return onlyKeys(value, ["op", "clip_id", "timeline_start_us", "track_id", "ignore_link"]) && id("clip_id") && us("timeline_start_us") && (value.track_id === undefined || (isString(value.track_id) && Boolean(value.track_id.length))) && (value.ignore_link === undefined || typeof value.ignore_link === "boolean");
    case "position_clips": return onlyKeys(value, ["op", "placements", "ignore_link"]) && (value.ignore_link === undefined || typeof value.ignore_link === "boolean") && Array.isArray(value.placements) && value.placements.length >= 1 && value.placements.every(item => isRecord(item) && onlyKeys(item, ["clip_id", "timeline_start_us", "track_id"]) && isId(item.clip_id) && isInteger(item.timeline_start_us, 0) && (item.track_id === undefined || (isString(item.track_id) && Boolean(item.track_id.length)))) && new Set(value.placements.map(item => item.clip_id)).size === value.placements.length;
    case "split_timeline_clips": return onlyKeys(value, ["op", "clip_ids", "caption_ids", "timeline_time_us"]) && Array.isArray(value.clip_ids) && value.clip_ids.every(isId) && new Set(value.clip_ids).size === value.clip_ids.length && Array.isArray(value.caption_ids) && value.caption_ids.every(isId) && new Set(value.caption_ids).size === value.caption_ids.length && value.clip_ids.length + value.caption_ids.length > 0 && us("timeline_time_us", 1);
    case "duplicate_timeline_items": return onlyKeys(value, ["op", "copies"]) && Array.isArray(value.copies) && value.copies.length > 0 && value.copies.every(item => {
      if (!isRecord(item) || !isId(item.source_id) || !isId(item.copy_id) || !isInteger(item.timeline_start_us, 0) || item.timeline_start_us > Number.MAX_SAFE_INTEGER) return false;
      if (item.item_kind === "clip") return onlyKeys(item, ["item_kind", "source_id", "copy_id", "timeline_start_us", "track_id", "snapshot"]) && isString(item.track_id) && item.track_id.length > 0 && (item.snapshot === undefined || isTimelineClip(item.snapshot));
      if (item.item_kind === "caption") return onlyKeys(item, ["item_kind", "source_id", "copy_id", "timeline_start_us", "snapshot"]) && (item.snapshot === undefined || isTimelineCaption(item.snapshot));
      return false;
    }) && new Set(value.copies.map(item => item.copy_id)).size === value.copies.length;
    case "replace_clip_source": return onlyKeys(value, ["op", "clip_id", "asset_id"]) && id("clip_id") && id("asset_id");
    case "add_track": return onlyKeys(value, ["op", "kind", "track_id", "before_track_id", "after_track_id", "audio_index"]) && oneOf(["video", "audio", "text"], value.kind) && (value.track_id === undefined || id("track_id")) && (value.before_track_id === undefined || (isString(value.before_track_id) && value.before_track_id.length > 0)) && (value.after_track_id === undefined || (isString(value.after_track_id) && value.after_track_id.length > 0)) && (value.audio_index === undefined || index("audio_index")) && !(value.before_track_id !== undefined && value.after_track_id !== undefined) && !((value.before_track_id !== undefined || value.after_track_id !== undefined) && value.audio_index !== undefined) && (value.audio_index === undefined || value.kind === "audio");
    case "remove_track": return onlyKeys(value, ["op", "track_id"]) && isString(value.track_id) && Boolean(value.track_id.length);
    case "move_track": return onlyKeys(value, ["op", "track_id", "to_index"]) && isString(value.track_id) && Boolean(value.track_id.length) && index("to_index");
    case "set_track_flags": return onlyKeys(value, ["op", "track_id", "locked", "hidden", "muted", "solo"]) && isString(value.track_id) && Boolean(value.track_id.length) && (value.locked === undefined || typeof value.locked === "boolean") && (value.hidden === undefined || typeof value.hidden === "boolean") && (value.muted === undefined || typeof value.muted === "boolean") && (value.solo === undefined || typeof value.solo === "boolean") && (value.locked !== undefined || value.hidden !== undefined || value.muted !== undefined || value.solo !== undefined);
    case "trim_clip": return onlyKeys(value, ["op", "clip_id", "source_start_us", "source_end_us", "ignore_link"]) && id("clip_id") && isSafeInteger(value.source_start_us) && isSafeInteger(value.source_end_us) && value.source_end_us >= 1 && Number(value.source_end_us) - Number(value.source_start_us) >= 100_000 && (value.ignore_link === undefined || typeof value.ignore_link === "boolean");
    case "set_clip_source_window": return onlyKeys(value, ["op", "clip_id", "source_start_us", "source_end_us", "anchor"]) && id("clip_id") && isSafeInteger(value.source_start_us) && isSafeInteger(value.source_end_us) && value.source_end_us >= 1 && Number(value.source_end_us) - Number(value.source_start_us) >= 100_000 && oneOf(["start", "end", "timeline"], value.anchor);
    case "split_clip": return onlyKeys(value, ["op", "clip_id", "source_time_us"]) && id("clip_id") && us("source_time_us", 1);
    case "split_edit": return onlyKeys(value, ["op", "clip_id", "source_time_us", "audio_delta_us"]) && id("clip_id") && us("source_time_us", 1) && isInteger(value.audio_delta_us);
    case "set_layout": return onlyKeys(value, ["op", "clip_id", "layout"]) && id("clip_id") && isTimelineLayout(value.layout);
    case "set_audio": return onlyKeys(value, ["op", "clip_id", "enabled", "gain_db", "fade_in_us", "fade_out_us"]) && id("clip_id") && typeof value.enabled === "boolean" && isFiniteNumber(value.gain_db) && value.gain_db >= -60 && value.gain_db <= 12 && (value.fade_in_us === undefined || us("fade_in_us")) && (value.fade_out_us === undefined || us("fade_out_us"));
    case "set_clip_transition_facts": return onlyKeys(value, ["op", "clip_id", "picture_fade_in_us", "picture_fade_out_us", "move_in", "move_out"]) && id("clip_id") && ["picture_fade_in_us", "picture_fade_out_us"].every(key => value[key] === undefined || value[key] === null || (isSafeInteger(value[key]))) && ["move_in", "move_out"].every(key => value[key] === undefined || value[key] === null || isRecord(value[key]) && onlyKeys(value[key], ["preset_id", "duration_us"]) && oneOf(TIMELINE_MOVE_PRESET_IDS, value[key].preset_id) && isSafeInteger(value[key].duration_us)) && ["picture_fade_in_us", "picture_fade_out_us", "move_in", "move_out"].some(key => value[key] !== undefined);
    case "add_transition": return onlyKeys(value, ["op", "after_clip_id", "kind", "duration_us"]) && id("after_clip_id") && oneOf(TRANSITION_IDS, value.kind) && us("duration_us", 100_000) && Number(value.duration_us) <= 2_000_000;
    case "update_transition": return onlyKeys(value, ["op", "transition_id", "kind", "duration_us"]) && id("transition_id") && (value.kind === undefined || oneOf(TRANSITION_IDS, value.kind)) && (value.duration_us === undefined || (us("duration_us", 100_000) && Number(value.duration_us) <= 2_000_000)) && (value.kind !== undefined || value.duration_us !== undefined);
    case "remove_transition": return onlyKeys(value, ["op", "transition_id"]) && id("transition_id");
    case "set_clip_keyframes": return onlyKeys(value, ["op", "clip_id", "property", "frames"]) && id("clip_id") && oneOf(KEYFRAME_PROPERTIES, value.property) && isTimelineKeyframeTrack({ frames: value.frames }, value.property);
    case "clear_clip_keyframes": return onlyKeys(value, ["op", "clip_id", "property"]) && id("clip_id") && oneOf(KEYFRAME_PROPERTIES, value.property);
    case "set_clip_transform": return onlyKeys(value, ["op", "clip_id", "transform"]) && id("clip_id") && isTimelineClipStaticTransform(value.transform);
    case "set_clip_mask": return onlyKeys(value, ["op", "clip_id", "mask"]) && id("clip_id") && isTimelineClipMask(value.mask);
    case "set_clip_keying": return onlyKeys(value, ["op", "clip_id", "keying"]) && id("clip_id") && isTimelineClipKeying(value.keying);
    case "set_speed": return onlyKeys(value, ["op", "clip_id", "speed_milli", "ripple"]) && id("clip_id") && isInteger(value.speed_milli, 100) && value.speed_milli <= 100_000 && (value.ripple === undefined || typeof value.ripple === "boolean");
    case "set_reverse_playback": return onlyKeys(value, ["op", "clip_id", "reverse_playback"]) && id("clip_id") && typeof value.reverse_playback === "boolean";
    case "set_image_duration": return onlyKeys(value, ["op", "clip_id", "duration_us"]) && id("clip_id") && us("duration_us", 100_000) && Number(value.duration_us) <= Number.MAX_SAFE_INTEGER;
    case "set_clip_locked": return onlyKeys(value, ["op", "clip_id", "locked"]) && id("clip_id") && typeof value.locked === "boolean";
    case "add_caption": return onlyKeys(value, ["op", "start_us", "end_us", "text", "preset_id", "source_clip_id"]) && us("start_us") && us("end_us", 1) && Number(value.end_us) - Number(value.start_us) >= 100_000 && isString(value.text) && value.text.trim().length > 0 && [...value.text].length <= 200 && isCaptionPresetId(value.preset_id) && value.source_clip_id === null;
    case "import_captions": return onlyKeys(value, ["op", "entries", "preset_id", "replace_existing"]) && Array.isArray(value.entries) && value.entries.length > 0 && value.entries.length <= 2000 && (value.entries as unknown[]).every(item => isRecord(item) && onlyKeys(item, ["start_us", "end_us", "text"]) && isInteger(item.start_us, 0) && isInteger(item.end_us, 1) && Number(item.end_us) - Number(item.start_us) >= 100_000 && isString(item.text) && item.text.trim().length > 0 && [...item.text].length <= 200) && isCaptionPresetId(value.preset_id) && typeof value.replace_existing === "boolean";
    case "remove_caption": return onlyKeys(value, ["op", "caption_id"]) && id("caption_id");
    case "update_caption": return onlyKeys(value, ["op", "caption_id", "text"]) && id("caption_id") && isString(value.text) && value.text.trim().length > 0 && [...value.text].length <= 200;
    case "set_caption_timing": return onlyKeys(value, ["op", "caption_id", "start_us", "end_us"]) && id("caption_id") && us("start_us") && us("end_us", 1) && Number(value.end_us) - Number(value.start_us) >= 100_000;
    case "set_caption_preset": return onlyKeys(value, ["op", "caption_id", "preset_id"]) && id("caption_id") && isCaptionPresetId(value.preset_id);
    case "set_caption_style": return onlyKeys(value, ["op", "caption_id", "style"]) && id("caption_id") && isCaptionStyleOverride(value.style);
    case "clear_caption_style": return onlyKeys(value, ["op", "caption_id"]) && id("caption_id");
    default: return false;
  }
}

export function isTimelineDraftInput(value: unknown): value is TimelineDraftInput {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["schema_version", "base_revision_id", "document"]) && value.schema_version === 1 && isId(value.base_revision_id) && isTimelineDocument(value.document);
}

export function parseTimelineRevision(value: unknown): TimelineRevision { if (!isTimelineRevision(value)) throw new ContractValidationError("TimelineRevision"); return value; }

export function parseTimelineDraft(value: unknown): TimelineDraft { if (!isTimelineDraft(value)) throw new ContractValidationError("TimelineDraft"); return value; }

export function parseTimelineCreateInput(value: unknown): TimelineCreateInput { if (!isTimelineCreateInput(value)) throw new ContractValidationError("TimelineCreateInput"); return value; }

const TIMELINE_CLIP_CHANGE_TYPES: TimelineClipChangeType[] = ["added", "removed", "moved", "trimmed", "split", "layout_changed", "audio_changed", "duration_changed", "speed_changed", "reverse_toggled", "keyframes_changed", "transform_changed"];

const TIMELINE_CAPTION_CHANGE_TYPES: TimelineCaptionChangeType[] = ["added", "removed", "text_changed", "timing_changed", "preset_changed", "style_changed"];

export function isTimelineClipChange(value: unknown): value is TimelineClipChange {
  if (!isRecord(value) || hasSensitiveKey(value) || !oneOf(TIMELINE_CLIP_CHANGE_TYPES, value.type) || !isId(value.clip_id)) return false;
  if (value.type === "split") return onlyKeys(value, ["type", "clip_id", "created_clip_ids"]) && Array.isArray(value.created_clip_ids) && value.created_clip_ids.length > 0 && value.created_clip_ids.every(isId);
  return onlyKeys(value, ["type", "clip_id"]);
}

export function isTimelineCaptionChange(value: unknown): value is TimelineCaptionChange { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["type", "caption_id"]) && oneOf(TIMELINE_CAPTION_CHANGE_TYPES, value.type) && isId(value.caption_id); }

export function isTimelineLockChange(value: unknown): value is TimelineLockChange { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["type", "clip_id"]) && oneOf(["locked", "unlocked"] as const, value.type) && isId(value.clip_id); }

export function isTimelineIndirectLockedTimingShift(value: unknown): value is TimelineIndirectLockedTimingShift { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["clip_id", "from_start_us", "from_end_us", "to_start_us", "to_end_us"]) && isId(value.clip_id) && [value.from_start_us, value.from_end_us, value.to_start_us, value.to_end_us].every(item => isInteger(item, 0)) && Number(value.from_end_us) > Number(value.from_start_us) && Number(value.to_end_us) > Number(value.to_start_us); }

export function isTimelineDiff(value: unknown): value is TimelineDiff {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["schema_version", "project_id", "base_revision_id", "target_revision_id", "base_document_sha256", "target_document_sha256", "summary", "duration_delta_us", "clip_changes", "caption_changes", "lock_changes", "indirect_locked_timing_shifts", "transition_changes"]) && value.schema_version === 1 && isId(value.project_id) && isId(value.base_revision_id) && (value.target_revision_id === null || isId(value.target_revision_id)) && isSha256(value.base_document_sha256) && isSha256(value.target_document_sha256) && isRecord(value.summary) && onlyKeys(value.summary, ["clip_changes", "caption_changes", "lock_changes", "transition_changes"]) && [value.summary.clip_changes, value.summary.caption_changes, value.summary.lock_changes, value.summary.transition_changes].every(item => isInteger(item, 0)) && typeof value.duration_delta_us === "number" && Number.isInteger(value.duration_delta_us) && Array.isArray(value.clip_changes) && value.clip_changes.every(isTimelineClipChange) && Array.isArray(value.caption_changes) && value.caption_changes.every(isTimelineCaptionChange) && Array.isArray(value.lock_changes) && value.lock_changes.every(isTimelineLockChange) && Array.isArray(value.indirect_locked_timing_shifts) && value.indirect_locked_timing_shifts.every(isTimelineIndirectLockedTimingShift) && Array.isArray(value.transition_changes) && value.transition_changes.every((item): item is TimelineTransitionChange => isRecord(item) && onlyKeys(item, ["type", "transition_id", "after_clip_id"]) && oneOf(["added", "removed", "updated"] as const, item.type) && isId(item.transition_id) && isId(item.after_clip_id)) && value.summary.clip_changes === value.clip_changes.length && value.summary.caption_changes === value.caption_changes.length && value.summary.lock_changes === value.lock_changes.length && value.summary.transition_changes === value.transition_changes.length;
}

export function isTimelineRevisionDiffRequest(value: unknown): value is TimelineRevisionDiffRequest { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["base_revision_id", "target_revision_id"]) && isId(value.base_revision_id) && isId(value.target_revision_id); }

export function parseTimelineDiff(value: unknown): TimelineDiff { if (!isTimelineDiff(value)) throw new ContractValidationError("TimelineDiff"); return value; }