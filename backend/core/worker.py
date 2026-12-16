import os

# Limit CPU thread contention for cgroups container environments
os.environ["GLOG_minloglevel"] = "2"
os.environ["OMP_NUM_THREADS"] = "1"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"
os.environ["VECLIB_MAXIMUM_THREADS"] = "1"
os.environ["NUMEXPR_NUM_THREADS"] = "1"

from pathlib import Path
from threading import Lock
import cv2
import numpy as np

from core.effects import (
    EffectScratchBuffers,
    apply_blur_effect,
    apply_replace_effect,
    apply_white_effect,
)

# Clamp OpenCV internal thread pool to 1 thread to avoid host oversubscription
cv2.setNumThreads(1)

import mediapipe as mp
from mediapipe.tasks import python
from mediapipe.tasks.python import vision

MODEL_PATH = str(Path(__file__).parent / "models" / "selfie_segmenter.tflite")

# Cached singleton segmenter to avoid re-parsing TFLite weights on every run
_SHARED_IMAGE_SEGMENTER = None
_SEGMENTER_LOCK = Lock()

worker_effect = "none"
worker_bg_image = None
worker_blur_strength = 51


def get_shared_segmenter():
    """Retrieve or lazily create the shared MediaPipe ImageSegmenter instance thread-safely."""
    global _SHARED_IMAGE_SEGMENTER
    if _SHARED_IMAGE_SEGMENTER is None:
        with _SEGMENTER_LOCK:
            if _SHARED_IMAGE_SEGMENTER is None:
                if not Path(MODEL_PATH).exists():
                    raise FileNotFoundError(
                        f"MediaPipe segmentation model file not found: {MODEL_PATH}"
                    )
                base_options = python.BaseOptions(
                    model_asset_path=MODEL_PATH,
                    delegate=python.BaseOptions.Delegate.CPU,
                )
                # Confidence mask output is ~38% faster than category_mask on CPU XNNPACK
                # and provides continuous foreground probabilities for smooth edge contours.
                options = vision.ImageSegmenterOptions(
                    base_options=base_options,
                    output_category_mask=False,
                    output_confidence_masks=True,
                )
                _SHARED_IMAGE_SEGMENTER = vision.ImageSegmenter.create_from_options(options)
    return _SHARED_IMAGE_SEGMENTER


class VideoFrameSegmenter:
    """High-performance in-process frame segmenter and compositor with temporal mask reuse."""

    def __init__(
        self,
        effect="none",
        bg_image=None,
        blur_strength=51,
        target_size=None,
        frame_stride: int = 2,
    ):
        self.effect = effect
        self.blur_strength = blur_strength if blur_strength % 2 == 1 else blur_strength + 1
        self.target_size = target_size  # (width, height)
        self.frame_stride = max(1, frame_stride)
        self.frame_idx = 0
        self.cached_mask = None

        # Preallocated MediaPipe input and mask scratch buffers
        self._small_bgr = np.empty((256, 256, 3), dtype=np.uint8)
        self._small_rgb = np.empty((256, 256, 3), dtype=np.uint8)
        self._small_mask_u8 = np.empty((256, 256), dtype=np.uint8)
        self._soft_mask_u8 = None
        self._fg_mask_u8 = None
        self._mask_shape = None
        self._effect_scratch = EffectScratchBuffers()

        # Pre-scale background image once if target size is known
        self.bg_image = None
        if bg_image is not None:
            if target_size is not None and bg_image.shape[:2] != (target_size[1], target_size[0]):
                self.bg_image = cv2.resize(bg_image, target_size, interpolation=cv2.INTER_LINEAR)
            else:
                self.bg_image = bg_image

        # Use shared cached segmenter
        self.segmenter = get_shared_segmenter()

    def _ensure_mask_buffers(self, h: int, w: int) -> None:
        if self._mask_shape != (h, w):
            self._soft_mask_u8 = np.empty((h, w), dtype=np.uint8)
            self._fg_mask_u8 = np.empty((h, w), dtype=np.uint8)
            self._mask_shape = (h, w)
            self.cached_mask = None

    def update_mask_if_needed(self, frame: np.ndarray) -> np.ndarray:
        """Run MediaPipe segmentation on stride frames and cache foreground mask."""
        h, w = frame.shape[:2]
        self._ensure_mask_buffers(h, w)

        needs_inference = (
            self.cached_mask is None
            or (self.frame_idx % self.frame_stride == 0)
        )

        if needs_inference:
            # Downsample into preallocated 256x256 BGR->RGB buffers for MediaPipe
            cv2.resize(frame, (256, 256), dst=self._small_bgr, interpolation=cv2.INTER_LINEAR)
            cv2.cvtColor(self._small_bgr, cv2.COLOR_BGR2RGB, dst=self._small_rgb)
            mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=self._small_rgb)

            result = self.segmenter.segment(mp_image)
            raw_conf = result.confidence_masks[0].numpy_view()

            # Scale probability map [0.0, 1.0] -> [0, 255] before linear upscaling so
            # contour thresholding yields smooth foreground boundaries without blockiness.
            cv2.convertScaleAbs(raw_conf, dst=self._small_mask_u8, alpha=255.0)
            cv2.resize(
                self._small_mask_u8,
                (w, h),
                dst=self._soft_mask_u8,
                interpolation=cv2.INTER_LINEAR,
            )
            cv2.threshold(self._soft_mask_u8, 127, 255, cv2.THRESH_BINARY, dst=self._fg_mask_u8)
            self.cached_mask = self._fg_mask_u8

        self.frame_idx += 1
        return self._fg_mask_u8

    def apply_effect(self, frame: np.ndarray, out: np.ndarray | None = None) -> np.ndarray:
        """Apply configured background effect using the cached foreground mask."""
        fg_mask = self._fg_mask_u8

        if self.effect == "blur":
            return apply_blur_effect(
                frame=frame,
                fg_mask_u8=fg_mask,
                blur_strength=self.blur_strength,
                scratch=self._effect_scratch,
                out=out,
            )

        if self.effect == "replace" and self.bg_image is not None:
            return apply_replace_effect(
                frame=frame,
                bg_image=self.bg_image,
                fg_mask_u8=fg_mask,
                out=out,
            )

        if self.effect == "white":
            return apply_white_effect(frame=frame, fg_mask_u8=fg_mask, out=out)

        return frame

    def process_frame(self, frame: np.ndarray, out: np.ndarray | None = None) -> np.ndarray:
        if self.effect == "none":
            return frame

        h, w = frame.shape[:2]

        # Ensure background image matches frame resolution
        if self.effect == "replace" and self.bg_image is not None:
            if self.bg_image.shape[:2] != (h, w):
                self.bg_image = cv2.resize(self.bg_image, (w, h), interpolation=cv2.INTER_LINEAR)

        self.update_mask_if_needed(frame)
        return self.apply_effect(frame, out=out)

    def close(self):
        # Retain shared segmenter in memory for instant reuse; drop per-video buffers
        self.cached_mask = None
        self._soft_mask_u8 = None
        self._fg_mask_u8 = None
        self._mask_shape = None
        self._effect_scratch.release()


def initialize_worker(effect, bg_image, blur_strength):
    """Backward-compatible initialization for multiprocessing if invoked."""
    global worker_effect, worker_bg_image, worker_blur_strength
    worker_effect = effect
    worker_blur_strength = blur_strength if blur_strength % 2 == 1 else blur_strength + 1
    worker_bg_image = bg_image
    get_shared_segmenter()


def process_single_frame(frame):
    """Backward-compatible single-frame processor."""
    global worker_bg_image
    segmenter = VideoFrameSegmenter(
        effect=worker_effect,
        bg_image=worker_bg_image,
        blur_strength=worker_blur_strength,
        frame_stride=1,
    )
    output = segmenter.process_frame(frame)
    worker_bg_image = segmenter.bg_image
    segmenter.close()
    return output
