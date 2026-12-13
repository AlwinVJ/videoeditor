import { Input } from "@/components/common/Alert";
import type { FitMode, StockClip, TitleCardConfig } from "@/types/api";
import { cn } from "@/utils/cn";

interface TitleCardsPanelProps {
  intro: TitleCardConfig;
  outro: TitleCardConfig;
  imageChoices?: StockClip[];
  disabled?: boolean;
  onChangeIntro: (patch: Partial<TitleCardConfig>) => void;
  onChangeOutro: (patch: Partial<TitleCardConfig>) => void;
}

interface SingleCardSectionProps {
  kind: "intro" | "outro";
  heading: string;
  toggleLabel: string;
  titleLabel: string;
  titlePlaceholder: string;
  subtitlePlaceholder: string;
  config: TitleCardConfig;
  imageChoices: StockClip[];
  disabled?: boolean;
  onChange: (patch: Partial<TitleCardConfig>) => void;
}

function SingleTitleCardSection({
  kind,
  heading,
  toggleLabel,
  titleLabel,
  titlePlaceholder,
  subtitlePlaceholder,
  config,
  imageChoices,
  disabled,
  onChange,
}: SingleCardSectionProps) {
  const labelPrefix = kind === "intro" ? "Intro" : "Outro";
  const thumb = config.thumbnail_url || config.image_url;

  return (
    <div className="space-y-4 rounded-2xl border border-[#29231F] bg-[#12100E] p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-3">
          <h3 className="font-editorial text-2xl text-[#F2EEE8]">{heading}</h3>
          <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#8C8277]">
            {Math.round(config.duration)}S CARD
          </span>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#A49B91]">
          <input
            type="checkbox"
            checked={config.enabled}
            disabled={disabled}
            aria-label={toggleLabel}
            onChange={(e) => onChange({ enabled: e.target.checked })}
            className="h-4 w-4 accent-[#FF8847]"
          />
          <span className={config.enabled ? "text-[#F2EEE8]" : ""}>
            {config.enabled ? "Enabled" : "Off"}
          </span>
        </label>
      </div>

      {/* Live Visual Preview + Compact Configuration Fields matching Reference 3 */}
      <div className={cn("grid gap-5 sm:grid-cols-12", !config.enabled && "opacity-60")}>
        <div className="sm:col-span-5">
          <div className="relative flex aspect-video min-h-[124px] w-full flex-col items-center justify-center overflow-hidden rounded-xl border border-[#29231F] bg-[#181411] p-4 text-center">
            {thumb && (
              <>
                <img
                  src={thumb}
                  alt={`${labelPrefix} card preview`}
                  className={`absolute inset-0 h-full w-full ${
                    config.fit_mode === "contain" ? "object-contain" : "object-cover"
                  }`}
                />
                <div className="absolute inset-0 bg-[#0B0908]/60" />
              </>
            )}
            <div className="relative z-10 space-y-1">
              <div className="font-editorial text-lg leading-tight text-[#F2EEE8]">
                {config.title || titlePlaceholder}
              </div>
              {(config.subtitle || subtitlePlaceholder) && (
                <div className="line-clamp-2 text-[11px] text-[#D9D0C5]">
                  {config.subtitle || subtitlePlaceholder}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-3 sm:col-span-7">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#8C8277]">
              {titleLabel}
            </label>
            <Input
              value={config.title}
              disabled={disabled || !config.enabled}
              placeholder={titlePlaceholder}
              aria-label={`${labelPrefix} title`}
              onChange={(e) => onChange({ title: e.target.value })}
              className="h-8 text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#8C8277]">
              Subtitle
            </label>
            <Input
              value={config.subtitle}
              disabled={disabled || !config.enabled}
              placeholder={subtitlePlaceholder}
              aria-label={`${labelPrefix} subtitle`}
              onChange={(e) => onChange({ subtitle: e.target.value })}
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-[#8C8277]">Background image</div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={disabled || !config.enabled}
                onClick={() =>
                  onChange({
                    image_url: null,
                    image_id: null,
                    thumbnail_url: null,
                    attribution: null,
                  })
                }
                className={cn(
                  "h-8 rounded-md border px-2.5 text-[11px] font-medium transition-colors",
                  !thumb
                    ? "border-[#FF8847] bg-[#1D1612] text-[#F2EEE8]"
                    : "border-[#29231F] bg-[#141210] text-[#8C8277] hover:text-[#F2EEE8]"
                )}
              >
                None
              </button>
              {imageChoices.slice(0, 4).map((img) => {
                const selected = config.image_id === String(img.id);
                return (
                  <button
                    key={`${kind}-bg-${img.id}`}
                    type="button"
                    disabled={disabled || !config.enabled}
                    title={img.keyword}
                    onClick={() =>
                      onChange({
                        enabled: true,
                        image_url: img.download_url || img.preview_url,
                        image_id: String(img.id),
                        thumbnail_url: img.thumbnail_url || img.preview_url,
                        attribution:
                          img.attribution || (img.user ? `Pixabay · ${img.user}` : "Pixabay"),
                      })
                    }
                    className={cn(
                      "h-8 w-12 overflow-hidden rounded-md border transition-all",
                      selected
                        ? "border-[#FF8847] ring-1 ring-[#FF8847]"
                        : "border-[#29231F] opacity-75 hover:opacity-100"
                    )}
                  >
                    <img
                      src={img.thumbnail_url || img.preview_url || ""}
                      alt={img.keyword || "Background option"}
                      className="h-full w-full object-cover"
                    />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            <div className="flex items-center gap-2">
              <label className="shrink-0 text-[11px] text-[#8C8277]" htmlFor={`${kind}-duration`}>
                Duration
              </label>
              <input
                type="range"
                min={1}
                max={15}
                step={0.5}
                disabled={disabled || !config.enabled}
                value={config.duration}
                onChange={(e) =>
                  onChange({
                    duration: Math.max(1, Math.min(30, Number(e.target.value) || 4)),
                  })
                }
                className="h-1 min-w-0 flex-1 cursor-pointer appearance-none rounded-full bg-[#29231F] accent-[#FF8847]"
              />
              <Input
                id={`${kind}-duration`}
                type="number"
                min={1}
                max={30}
                step={0.5}
                disabled={disabled || !config.enabled}
                aria-label={`${labelPrefix} duration`}
                value={config.duration}
                onChange={(e) =>
                  onChange({
                    duration: Math.max(1, Math.min(30, Number(e.target.value) || 4)),
                  })
                }
                className="h-7 w-14 shrink-0 text-center font-mono text-xs"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#8C8277]">Image fit</span>
              <select
                aria-label={`${labelPrefix} image fit`}
                value={config.fit_mode}
                disabled={disabled || !config.enabled}
                onChange={(e) => onChange({ fit_mode: e.target.value as FitMode })}
                className="h-7 rounded-md border border-[#29231F] bg-[#141210] px-2 text-[11px] text-[#A49B91]"
              >
                <option value="cover">Cover</option>
                <option value="contain">Contain</option>
              </select>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function TitleCardsPanel({
  intro,
  outro,
  imageChoices = [],
  disabled,
  onChangeIntro,
  onChangeOutro,
}: TitleCardsPanelProps) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <SingleTitleCardSection
        kind="intro"
        heading="Intro"
        toggleLabel="Enable Introductory Title Card"
        titleLabel="Intro title"
        titlePlaceholder="Introduction title"
        subtitlePlaceholder="Optional subtitle"
        config={intro}
        imageChoices={imageChoices}
        disabled={disabled}
        onChange={onChangeIntro}
      />

      <SingleTitleCardSection
        kind="outro"
        heading="Outro"
        toggleLabel="Enable Thank-You Card (Outro)"
        titleLabel="Thank-you message"
        titlePlaceholder="Thanks for watching"
        subtitlePlaceholder="Like, Share & Subscribe"
        config={outro}
        imageChoices={imageChoices}
        disabled={disabled}
        onChange={onChangeOutro}
      />
    </div>
  );
}
