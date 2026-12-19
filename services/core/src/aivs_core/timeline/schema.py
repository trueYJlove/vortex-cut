from __future__ import annotations

LAYOUTS = {"blurred_background", "crop_fill", "fit"}

CAPTION_PRESETS = {"default-bottom", "game-safe-bottom", "high-contrast"}

CREATED_BY = {"user", "system", "import"}

PATCH_OPERATIONS = {
    "insert_asset_clip",
    "insert_transcript_segments",
    "remove_clip",
    "move_clip",
    "position_clip",
    "position_clips",
    "split_timeline_clips",
    "duplicate_timeline_items",
    "replace_clip_source",
    "trim_clip",
    "set_clip_source_window",
    "split_clip",
    "set_layout",
    "set_audio",
    "set_speed",
    "set_reverse_playback",
    "set_image_duration",
    "add_caption",
    "import_captions",
    "remove_caption",
    "update_caption",
    "set_caption_timing",
    "set_caption_preset",
    "set_clip_locked",
    "add_transition",
    "update_transition",
    "remove_transition",
    "set_clip_transition_facts",
    "set_clip_keyframes",
    "clear_clip_keyframes",
    "set_clip_transform",
    "set_clip_mask",
    "set_clip_keying",
    "set_caption_style",
    "clear_caption_style",
    "add_track",
    "remove_track",
    "move_track",
    "set_track_flags",
    # W0.3 声画链接（结构域，不进 AI 白名单——见 CLIP_LINKAGE_PLANNING_GATE §2.5）
    "detach_audio",
    "set_clip_link",
    "clear_clip_link",
    # W1.4 L/J cut（DEC-7 准入 AI 白名单）
    "split_edit",
}

AI_PATCH_OPERATIONS = frozenset({
    "remove_clip",
    "move_clip",
    "position_clip",
    "trim_clip",
    "split_clip",
    "set_layout",
    "set_audio",
    "set_speed",
    "set_reverse_playback",
    "set_image_duration",
    "remove_caption",
    "update_caption",
    "set_caption_timing",
    "set_caption_preset",
    "add_transition",
    "update_transition",
    "remove_transition",
    "set_caption_style",
    "clear_caption_style",
    "set_clip_transform",
    "set_clip_keyframes",
    "clear_clip_keyframes",
    "split_edit",
})

MIN_VIDEO_US = 100_000

MIN_IMAGE_US = 100_000

MAX_IMAGE_US = 9_007_199_254_740_991

MIN_CAPTION_US = 100_000

MAX_PADDING_US = 300_000

MIN_SPEED_MILLI = 100

MAX_SPEED_MILLI = 100_000

MIN_TRANSITION_US = 100_000

MAX_TRANSITION_US = 2_000_000

TRANSITION_EPS_US = 1_500

TRANSITIONABLE_KINDS = ("video", "image")

TRANSITION_KINDS = {
    "fade", "fadeblack", "dissolve", "wipeleft", "wiperight",
    "slideleft", "slideup", "zoomin",
}

TRANSITION_MOVE_PRESET_IDS = frozenset(
    {
        "motions/move-push-left",
        "motions/move-push-right",
        "motions/move-push-up",
        "motions/move-push-down",
        "motions/move-slide-left",
        "motions/move-slide-right",
        "motions/move-slide-up",
        "motions/move-slide-down",
        "motions/move-reveal-left",
        "motions/move-squeeze",
        "motions/move-flip",
        "motions/move-wipe-right",
        "motions/move-wipe-left",
        "motions/move-wipe-down",
        "motions/move-wipe-up",
        "motions/move-soft-wipe",
        "motions/move-iris",
        "motions/move-diamond",
        "motions/move-split-open",
        "motions/move-split-across",
        "motions/move-blur-dissolve",
        "motions/move-blur-rush",
        "motions/move-flash-dissolve",
        "motions/move-zoom-in",
        "motions/move-zoom-out",
        "motions/move-spin",
    }
)

MAX_TRANSITIONS = 50

MAIN_TRACK_ID = "V1"

CAPTION_TRACK_ID = "C1"

AUDIO_TRACK_ID = "A1"

TRACK_KINDS = ("video", "text", "audio")

KEYFRAME_PROPERTIES = ("position", "scale", "rotate", "opacity")

KEYFRAME_MAX_FRAMES = 32

KEYFRAME_RANGES = {
    "position": None,  # x/y 比率，-0.5..0.5
    "scale": (0.1, 5.0),
    "rotate": (-180.0, 180.0),
    "opacity": (0.0, 1.0),
}

CAPTION_STYLE_FONT_RANGE = (24, 144)

CAPTION_STYLE_OUTLINE_RANGE = (0, 10)

CAPTION_STYLE_ALIGNMENT = {1, 2, 3, 4, 5, 6, 7, 8, 9}

CAPTION_STYLE_MARGIN_RANGE = (0, 600)

CAPTION_FX_PRESETS = ("none", "gold-gradient", "neon-glow", "sticker-outline", "soft-shadow")

_CLOSING_PUNCTUATION = set("，。！？；：、）》】〕〉》」』”’!?;:,.%)」』】〕〉")

assert AI_PATCH_OPERATIONS <= PATCH_OPERATIONS, (
    "AI_PATCH_OPERATIONS contains operations absent from PATCH_OPERATIONS"
)
