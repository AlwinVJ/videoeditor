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

const EFFECT_OPTIONS: { value: EffectType; label: string }[] = [
  { value: "blur", label: "Blur Background" },
  { value: "replace", label: "Replace Background" },
  { value: "white", label: "White Background" },
  { value: "none", label: "None (Original)" },
];

const BLUR_INDEX_TO_LEVEL: BlurLevel[] = ["light", "medium", "strong"];
const BLUR_LEVEL_TO_PCT: Record<BlurLevel, string> = {
  light: "25%",
  medium: "50%",
  strong: "100%",
};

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
  const sliderIndex = Math.max(0, BLUR_INDEX_TO_LEVEL.indexOf(blurLevel));

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="effect-select" className="block text-xs font-semibold text-[#D1D5DB]">
          Background Effect
        </label>
        <select
          id="effect-select"
          value={effect}
          disabled={disabled}
          onChange={(e) => onEffectChange(e.target.value as EffectType)}
          className="h-10 w-full rounded-lg border border-[#26293D] bg-[#0E0F17] px-3 text-sm text-white focus:border-[#6D4AFF] focus:outline-none focus:ring-1 focus:ring-[#6D4AFF] disabled:opacity-50"
        >
          {EFFECT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {effect === "blur" && (
        <div className="space-y-2.5 rounded-xl border border-[#222436] bg-[#0E0F17] p-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#D1D5DB]">Blur Strength</span>
            <span className="font-mono font-semibold text-[#9B82FF]">
              {BLUR_LEVEL_TO_PCT[blurLevel]} ({blurLevel})
            </span>
          </div>
          <input
            type="range"
            aria-label="Blur Strength"
            min={0}
            max={2}
            step={1}
            value={sliderIndex}
            disabled={disabled}
            onChange={(e) => {
              const lvl = BLUR_INDEX_TO_LEVEL[Number(e.target.value)] || "medium";
              onBlurLevelChange(lvl);
            }}
            className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-[#25283D] accent-[#6D4AFF]"
          />
          <div className="grid grid-cols-3 gap-1.5 pt-0.5">
            {BLUR_INDEX_TO_LEVEL.map((lvl) => {
              const active = blurLevel === lvl;
              return (
                <button
                  key={lvl}
                  type="button"
                  disabled={disabled}
                  onClick={() => onBlurLevelChange(lvl)}
                  className={`rounded-md py-1 text-[11px] font-medium capitalize transition-colors ${
                    active
                      ? "bg-[#6D4AFF]/25 text-[#C4B5FD] ring-1 ring-[#6D4AFF]/60"
                      : "text-[#7A7F99] hover:text-[#D1D5DB]"
                  }`}
                >
                  {lvl}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {effect === "replace" && (
        <div className="space-y-2.5">
          <div className="text-xs font-semibold text-[#D1D5DB]">Custom Background Image</div>
          <VideoDropzone
            accept=".jpg,.jpeg,.png,image/jpeg,image/png"
            allowedExtensions={[".jpg", ".jpeg", ".png"]}
            maxSizeMb={25}
            title="Upload Background Image"
            subtitle="JPG or PNG up to 25MB"
            buttonLabel="Choose Image"
            kind="image"
            compact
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
            <div className="overflow-hidden rounded-lg border border-[#222436] bg-[#0E0F17] p-1.5">
              <img
                src={backgroundImage.previewLocalUrl}
                alt="Replacement background preview"
                className="h-24 w-full rounded object-cover"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
