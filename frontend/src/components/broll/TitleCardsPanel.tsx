import { useState } from "react";
import { Eye, EyeOff, Image as ImageIcon, Sparkles, Trash2, Type } from "lucide-react";
import { Card } from "@/components/common/Card";
import { Badge } from "@/components/common/Badge";
import { Button } from "@/components/common/Button";
import { Input } from "@/components/common/Alert";
import type { FitMode, TitleCardConfig } from "@/types/api";

interface TitleCardsPanelProps {
  intro: TitleCardConfig;
  outro: TitleCardConfig;
  disabled?: boolean;
  onChangeIntro: (patch: Partial<TitleCardConfig>) => void;
  onChangeOutro: (patch: Partial<TitleCardConfig>) => void;
}

interface SingleCardSectionProps {
  kind: "intro" | "outro";
  heading: string;
  description: string;
  titlePlaceholder: string;
  subtitlePlaceholder: string;
  config: TitleCardConfig;
  disabled?: boolean;
  onChange: (patch: Partial<TitleCardConfig>) => void;
}

function SingleTitleCardSection({
  kind,
  heading,
  description,
  titlePlaceholder,
  subtitlePlaceholder,
  config,
  disabled,
  onChange,
}: SingleCardSectionProps) {
  const [showPreview, setShowPreview] = useState(true);
  const labelPrefix = kind === "intro" ? "Intro" : "Outro";

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Type className="h-4 w-4 text-[#9B82FF]" />
          <div>
            <h3 className="text-sm font-semibold text-white">{heading}</h3>
            <p className="text-[11px] text-[#7A7F99]">{description}</p>
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-white">
          <input
            type="checkbox"
            checked={config.enabled}
            disabled={disabled}
            aria-label={`Enable ${heading}`}
            onChange={(e) => onChange({ enabled: e.target.checked })}
            className="h-4 w-4 accent-[#6D4AFF]"
          />
          <span>{config.enabled ? "Enabled" : "Off"}</span>
        </label>
      </div>

      {config.enabled && (
        <div className="space-y-3 border-t border-[#1E202E] pt-3">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#8D91A5]">
                {labelPrefix} Title
              </label>
              <Input
                value={config.title}
                disabled={disabled}
                placeholder={titlePlaceholder}
                aria-label={`${labelPrefix} title`}
                onChange={(e) => onChange({ title: e.target.value })}
                className="h-8 text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#8D91A5]">
                {labelPrefix} Subtitle (optional)
              </label>
              <Input
                value={config.subtitle}
                disabled={disabled}
                placeholder={subtitlePlaceholder}
                aria-label={`${labelPrefix} subtitle`}
                onChange={(e) => onChange({ subtitle: e.target.value })}
                className="h-8 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <label className="text-[11px] text-[#8D91A5]" htmlFor={`${kind}-duration`}>
                Duration (s)
              </label>
              <Input
                id={`${kind}-duration`}
                type="number"
                min={1}
                max={30}
                step={0.5}
                disabled={disabled}
                aria-label={`${labelPrefix} duration`}
                value={config.duration}
                onChange={(e) =>
                  onChange({
                    duration: Math.max(1, Math.min(30, Number(e.target.value) || 4)),
                  })
                }
                className="h-8 w-20 text-xs"
              />
            </div>

            <div className="flex items-center gap-2">
              <label className="text-[11px] text-[#8D91A5]" htmlFor={`${kind}-fit`}>
                Image Fit
              </label>
              <select
                id={`${kind}-fit`}
                value={config.fit_mode}
                disabled={disabled}
                onChange={(e) => onChange({ fit_mode: e.target.value as FitMode })}
                className="h-8 rounded-lg border border-[#222436] bg-[#0E0F17] px-2 text-xs text-white"
              >
                <option value="cover">Cover</option>
                <option value="contain">Contain</option>
              </select>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowPreview((v) => !v)}
              >
                {showPreview ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {showPreview ? "Hide" : "Preview"}
              </Button>
            </div>
          </div>

          {/* Background image status */}
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#222436] bg-[#0E0F17] px-3 py-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              {config.thumbnail_url || config.image_url ? (
                <>
                  <img
                    src={config.thumbnail_url || config.image_url || ""}
                    alt={`${labelPrefix} background`}
                    className="h-8 w-12 shrink-0 rounded object-cover"
                  />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-white">Stock background selected</div>
                    <div className="truncate text-[10px] text-[#7A7F99]">
                      {config.attribution || "Pixabay Image"}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <ImageIcon className="h-4 w-4 shrink-0 text-[#6B7280]" />
                  <span className="text-[11px] text-[#8D91A5]">
                    Solid studio background (or click &ldquo;Use as {labelPrefix}&rdquo; on any stock image)
                  </span>
                </>
              )}
            </div>
            {(config.image_url || config.thumbnail_url) && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                aria-label={`Clear ${labelPrefix} image`}
                onClick={() =>
                  onChange({
                    image_url: null,
                    image_id: null,
                    thumbnail_url: null,
                    attribution: null,
                  })
                }
              >
                <Trash2 className="h-3.5 w-3.5 text-[#8D91A5] hover:text-red-400" />
              </Button>
            )}
          </div>

          {showPreview && (
            <div className="relative flex aspect-video w-full flex-col items-center justify-center overflow-hidden rounded-xl border border-[#2C2F48] bg-[#14151F] p-5 text-center">
              {(config.image_url || config.thumbnail_url) && (
                <>
                  <img
                    src={config.thumbnail_url || config.image_url || ""}
                    alt={`${labelPrefix} card preview`}
                    className={`absolute inset-0 h-full w-full ${
                      config.fit_mode === "contain" ? "object-contain" : "object-cover"
                    }`}
                  />
                  <div className="absolute inset-0 bg-[#0A0C16]/65" />
                </>
              )}
              {!config.image_url && !config.thumbnail_url && (
                <>
                  <div className="absolute inset-x-0 top-0 h-1 bg-[#6D4AFF]" />
                  <div className="absolute inset-x-0 bottom-0 h-1 bg-[#6D4AFF]" />
                </>
              )}
              <div className="relative z-10 max-w-md space-y-1.5">
                <Badge variant="violet" className="mb-1">
                  <Sparkles className="mr-1 h-2.5 w-2.5" />
                  {labelPrefix} • {config.duration}s
                </Badge>
                <div className="text-base font-bold text-white sm:text-lg">
                  {config.title || titlePlaceholder}
                </div>
                {(config.subtitle || subtitlePlaceholder) && (
                  <div className="text-xs text-[#D6DAEB]">
                    {config.subtitle || subtitlePlaceholder}
                  </div>
                )}
              </div>
              {config.attribution && (
                <span className="absolute bottom-2 right-2.5 z-10 text-[10px] text-[#B9BED2]">
                  {config.attribution}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

export function TitleCardsPanel({
  intro,
  outro,
  disabled,
  onChangeIntro,
  onChangeOutro,
}: TitleCardsPanelProps) {
  return (
    <div className="space-y-3">
      <SingleTitleCardSection
        kind="intro"
        heading="Introductory Title Card"
        description="Placed at the start of the final video."
        titlePlaceholder="Introduction to Artificial Intelligence"
        subtitlePlaceholder="Optional subtitle"
        config={intro}
        disabled={disabled}
        onChange={onChangeIntro}
      />

      <SingleTitleCardSection
        kind="outro"
        heading="Thank-You Card (Outro)"
        description="Always appended at the end of the final video."
        titlePlaceholder="Thank You for Watching"
        subtitlePlaceholder="Like, Share & Subscribe"
        config={outro}
        disabled={disabled}
        onChange={onChangeOutro}
      />
    </div>
  );
}
