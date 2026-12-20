from __future__ import annotations

import copy
from typing import Any

from ..ids import new_id
from .schema import MIN_CAPTION_US


class TimelineOpsCaptionOperations:
    def _split_bound_captions(
        self, document: dict[str, Any], left_id: str, right_id: str, split_time: int
    ) -> None:
        result = []
        for caption in document["captions"]:
            if caption["source_clip_id"] != left_id:
                result.append(caption)
                continue
            if caption["end_us"] <= split_time:
                result.append(caption)
            elif caption["start_us"] >= split_time:
                caption["source_clip_id"] = right_id
                result.append(caption)
            else:
                left_duration = split_time - caption["start_us"]
                right_duration = caption["end_us"] - split_time
                if left_duration >= MIN_CAPTION_US:
                    left = copy.deepcopy(caption)
                    left["end_us"] = split_time
                    result.append(left)
                if right_duration >= MIN_CAPTION_US:
                    right = copy.deepcopy(caption)
                    right["caption_id"] = f"caption_{new_id()}"
                    right["source_clip_id"] = right_id
                    right["start_us"] = split_time
                    result.append(right)
        document["captions"] = result

    def _trim_bound_captions(
        self,
        document: dict[str, Any],
        clip_id: str,
        retained_start: int,
        retained_end: int,
        shift: int,
    ) -> None:
        kept = []
        for caption in document["captions"]:
            if caption["source_clip_id"] != clip_id:
                kept.append(caption)
                continue
            start = max(caption["start_us"], retained_start)
            end = min(caption["end_us"], retained_end)
            if end - start >= MIN_CAPTION_US:
                caption["start_us"] = start + shift
                caption["end_us"] = end + shift
                kept.append(caption)
        document["captions"] = kept
