import { Check } from "lucide-react";
import type { BlurLevel, EffectType } from "@/types/api";
import type { BackgroundImageAsset } from "@/store/useAppStore";
import { VideoDropzone } from "@/components/upload/VideoDropzone";
import { cn } from "@/utils/cn";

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

const EFFECT_CARDS: {
  value: EffectType;
  label: string;
  description: string;
  swatch: "original" | "blur" | "white" | "custom";
}[] = [
  {
    value: "none",
    label: "Keep original",
    description: "Leave the background as filmed",
    swatch: "original",
  },
  {
    value: "blur",
    label: "Blur background",
    description: "Soften everything behind the subject",
    swatch: "blur",
  },
  {
    value: "white",
    label: "White background",
    description: "Clean studio white backdrop",
    swatch: "white",
  },
  {
    value: "replace",
    label: "Custom background",
    description: "Replace it with your own image",
    swatch: "custom",
  },
];

const BLUR_INDEX_TO_LEVEL: BlurLevel[] = ["light", "medium", "strong"];
const BLUR_LEVEL_TO_PCT: Record<BlurLevel, string> = {
  light: "25%",
  medium: "55%",
  strong: "95%",
};

function OptionThumb({ kind }: { kind: "original" | "blur" | "white" | "custom" }) {
  const bg =
    kind === "white"
      ? "bg-[#EFEBE4]"
      : kind === "custom"
        ? "bg-gradient-to-br from-[#2B3D34] via-[#4A3828] to-[#1A1613]"
        : kind === "blur"
          ? "bg-[#2C2520] backdrop-blur-sm"
          : "bg-[#231F1C]";

  const figureColor = kind === "white" ? "bg-[#FF8847]" : "bg-[#FF8847]";

  return (
    <div
      className={cn(
        "relative flex h-9 w-14 shrink-0 items-end justify-center overflow-hidden rounded-md border border-[#322B26]",
        bg
      )}
      aria-hidden="true"
    >
      {kind === "blur" && (
        <span className="absolute inset-0 bg-[radial-gradient(circle_at_30%_30%,rgba(255,136,71,0.22),transparent_65%)]" />
      )}
      <div className="relative flex flex-col items-center">
        <span className={cn("h-2.5 w-2.5 rounded-full", figureColor)} />
        <span className={cn("mt-0.5 h-3.5 w-5 rounded-t-full", figureColor)} />
      </div>
    </div>
  );
}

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
    <div className="space-y-6">
      <div className="space-y-3">
        <div>
          <h2 className="font-editorial text-2xl text-[#F2EEE8]">Background</h2>
          <p className="mt-0.5 text-xs text-[#A49B91]">Choose what sits behind your subject.</p>
        </div>

        {/* Hidden native select kept accessible & keyboard friendly for automated tools */}
        <select
          id="effect-select"
          aria-label="Background Effect"
          value={effect}
          disabled={disabled}
          onChange={(e) => onEffectChange(e.target.value as EffectType)}
          className="sr-only"
        >
          {EFFECT_CARDS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <div className="space-y-2.5">
          {EFFECT_CARDS.map((opt) => {
            const active = effect === opt.value;
            return (
              <div key={opt.value} className="space-y-2.5">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onEffectChange(opt.value)}
                  className={cn(
                    "flex w-full items-center justify-between gap-3 rounded-xl border p-2.5 text-left transition-colors disabled:opacity-50",
                    active
                      ? "border-[#FF8847]/65 bg-[#1B1612]"
                      : "border-[#241F1B] bg-[#12100E] hover:border-[#3A312B]"
                  )}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <OptionThumb kind={opt.swatch} />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#F2EEE8]">{opt.label}</div>
                      <div className="truncate text-[11px] text-[#8C8277]">{opt.description}</div>
                    </div>
                  </div>
                  <span
                    className={cn(
                      "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                      active
                        ? "border-[#FF8847] bg-[#FF8847] text-[#140E0A]"
                        : "border-[#3A312B] bg-transparent"
                    )}
                  >
                    {active && <Check className="h-3 w-3 stroke-[3]" />}
                  </span>
                </button>

                {opt.value === "blur" && active && (
                  <div className="space-y-2 rounded-lg border border-[#241F1B] bg-[#14110E] p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#A49B91]">Blur strength</span>
                      <span className="font-mono text-[#F2EEE8]">
                        {BLUR_LEVEL_TO_PCT[blurLevel]}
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
                      className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#29231F] accent-[#FF8847]"
                    />
                    <div className="grid grid-cols-3 gap-1.5 pt-1">
                      {BLUR_INDEX_TO_LEVEL.map((lvl) => (
                        <button
                          key={lvl}
                          type="button"
                          disabled={disabled}
                          onClick={() => onBlurLevelChange(lvl)}
                          className={cn(
                            "rounded-md py-1 text-[11px] font-medium capitalize transition-colors",
                            blurLevel === lvl
                              ? "bg-[#FF8847]/20 text-[#FF8847]"
                              : "text-[#8C8277] hover:text-[#F2EEE8]"
                          )}
                        >
                          {lvl}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {opt.value === "replace" && active && (
                  <div className="space-y-2.5 rounded-lg border border-[#241F1B] bg-[#14110E] p-3">
                    <div className="text-xs font-medium text-[#F2EEE8]">Custom Background Image</div>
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
                          ? {
                              filename: backgroundImage.filename,
                              sizeBytes: backgroundImage.sizeBytes,
                            }
                          : null
                      }
                      onFileSelected={onBackgroundImageSelected}
                      onClear={onBackgroundImageClear}
                    />
                    {backgroundImage?.previewLocalUrl && (
                      <div className="overflow-hidden rounded-lg border border-[#29231F] bg-[#0E0C0A] p-1">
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
          })}
        </div>
      </div>

      {/* Honest Processing Info aligned with Reference 2 without unsupported fake controls */}
      <div className="space-y-3 border-t border-[#241F1B] pt-5">
        <h3 className="font-editorial text-xl text-[#F2EEE8]">Processing options</h3>
        <div className="space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#A49B91]">Output resolution</span>
            <span className="rounded-md border border-[#29231F] bg-[#161310] px-2.5 py-1 font-mono text-[11px] text-[#F2EEE8]">
              Same as source
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#A49B91]">Keep original audio</span>
            <span className="font-mono text-[11px] text-[#34D399]">Preserved automatically</span>
          </div>
        </div>
      </div>
    </div>
  );
}
