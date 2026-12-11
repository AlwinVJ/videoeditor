import type { BlurLevel, EffectType } from "@/types/api";
import type { BackgroundImageAsset } from "@/store/useAppStore";
import { VideoDropzone } from "@/components/upload/VideoDropzone";

interface EffectControlsProps {
  effect: EffectType;
  blurLevel: BlurLevel;
  backgroundImage: BackgroundImageAsset | null;
  bgUploadProgress: number | null;
  disabled?: boolean;
  onEffectChange: (effect: EffectType) => void;
  onBlurLevelChange: (level: BlurLevel) => void;
  onBackgroundImageSelected: (file: File) => void;
  onBackgroundImageClear: () => void;
}

const EFFECT_OPTIONS: { value: EffectType; label: string; desc: string }[] = [
  { value: "replace", label: "Replace Background", desc: "Swap background with a custom image" },
  { value: "blur", label: "Blur Background", desc: "Keep foreground sharp, soften background" },
  { value: "white", label: "White Background", desc: "Clean studio white backdrop" },
  { value: "none", label: "None", desc: "Preserve original frames without segmentation" },
];

const BLUR_LEVELS: { value: BlurLevel; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "medium", label: "Medium" },
  { value: "strong", label: "Strong" },
];

export function EffectControls({
  effect,
  blurLevel,
  backgroundImage,
  bgUploadProgress,
  disabled = false,
  onEffectChange,
  onBlurLevelChange,
  onBackgroundImageSelected,
  onBackgroundImageClear,
}: EffectControlsProps) {
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="effect-select" className="block text-xs font-semibold text-[#d1d5db]">
          Background Effect
        </label>
        <select
          id="effect-select"
          value={effect}
          disabled={disabled}
          onChange={(e) => onEffectChange(e.target.value as EffectType)}
          className="h-10 w-full rounded-lg border border-[#282d44] bg-[#10121c] px-3 text-sm text-white focus:border-[#7c5cfc] focus:outline-none focus:ring-1 focus:ring-[#7c5cfc] disabled:opacity-50"
        >
          {EFFECT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <p className="text-xs text-[#8b90a7]">
          {EFFECT_OPTIONS.find((o) => o.value === effect)?.desc}
        </p>
      </div>

      {effect === "blur" && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-[#d1d5db]">Blur Strength</div>
          <div className="grid grid-cols-3 gap-2">
            {BLUR_LEVELS.map((lvl) => {
              const active = blurLevel === lvl.value;
              return (
                <button
                  key={lvl.value}
                  type="button"
                  disabled={disabled}
                  onClick={() => onBlurLevelChange(lvl.value)}
                  className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                    active
                      ? "border-[#7c5cfc] bg-[#7c5cfc]/20 text-white"
                      : "border-[#282d44] bg-[#10121c] text-[#9ca3af] hover:border-[#394060] hover:text-white"
                  }`}
                >
                  {lvl.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {effect === "replace" && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-[#d1d5db]">Background Image</div>
          <VideoDropzone
            accept=".jpg,.jpeg,.png,image/jpeg,image/png"
            title="Upload Background Image"
            subtitle="JPG or PNG (max 25 MB)"
            buttonLabel="Choose Image"
            kind="image"
            disabled={disabled}
            uploadProgress={bgUploadProgress}
            selectedFile={
              backgroundImage
                ? { filename: backgroundImage.filename, sizeBytes: backgroundImage.sizeBytes }
                : null
            }
            onFileSelected={onBackgroundImageSelected}
            onClear={onBackgroundImageClear}
          />
          {backgroundImage?.previewLocalUrl && (
            <div className="overflow-hidden rounded-lg border border-[#22263a] bg-[#0d0f17] p-1.5">
              <img
                src={backgroundImage.previewLocalUrl}
                alt="Replacement background preview"
                className="h-28 w-full rounded object-cover"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
