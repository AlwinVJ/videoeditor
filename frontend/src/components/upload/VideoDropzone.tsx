import { useRef, useState } from "react";
import { AlertCircle, CheckCircle2, FileVideo, Image as ImageIcon, Trash2, UploadCloud, X } from "lucide-react";
import { Button } from "@/components/common/Button";
import { ProgressBar } from "@/components/common/Badge";
import { cn } from "@/utils/cn";
import { formatDuration, formatFileSize } from "@/utils/format";

interface VideoDropzoneProps {
  accept: string;
  allowedExtensions?: string[];
  maxSizeMb?: number;
  maxSizeBytes?: number;
  maxSizeDisplay?: string;
  title: string;
  subtitle: string;
  buttonLabel?: string;
  disabled?: boolean;
  uploadProgress?: number | null;
  uploadStatusText?: string | null;
  selectedFile?: {
    filename: string;
    sizeBytes: number;
    duration?: number;
  } | null;
  kind?: "video" | "image";
  compact?: boolean;
  onFileSelected: (file: File) => void;
  onCancelUpload?: () => void;
  onClear?: () => void;
}

export function VideoDropzone({
  accept,
  allowedExtensions,
  maxSizeMb,
  maxSizeBytes,
  maxSizeDisplay,
  title,
  subtitle,
  buttonLabel = "Choose File",
  disabled = false,
  uploadProgress = null,
  uploadStatusText = null,
  selectedFile = null,
  kind = "video",
  compact = false,
  onFileSelected,
  onCancelUpload,
  onClear,
}: VideoDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const effectiveMaxBytes =
    typeof maxSizeBytes === "number" && maxSizeBytes > 0
      ? maxSizeBytes
      : typeof maxSizeMb === "number" && maxSizeMb > 0
        ? maxSizeMb * 1024 * 1024
        : undefined;

  const limitText =
    maxSizeDisplay ||
    (maxSizeMb && maxSizeMb >= 1024 && maxSizeMb % 1024 === 0
      ? `${maxSizeMb / 1024} GB`
      : maxSizeMb
        ? `${maxSizeMb} MB`
        : "maximum allowed size");

  const validateAndEmit = (file: File) => {
    setValidationError(null);
    if (allowedExtensions && allowedExtensions.length > 0) {
      const lower = file.name.toLowerCase();
      const validExt = allowedExtensions.some((ext) => lower.endsWith(ext.toLowerCase()));
      if (!validExt) {
        setValidationError(
          `Unsupported file format. Allowed: ${allowedExtensions.join(", ").toUpperCase()}`
        );
        return;
      }
    }
    if (effectiveMaxBytes !== undefined && file.size > effectiveMaxBytes) {
      setValidationError(
        `File (${formatFileSize(file.size)}) exceeds maximum size limit of ${limitText}.`
      );
      return;
    }
    if (file.size <= 0) {
      setValidationError("Selected file is empty.");
      return;
    }
    onFileSelected(file);
  };

  const isUploading = uploadProgress !== null;

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0 || disabled || isUploading) return;
    validateAndEmit(files[0]);
  };

  const openPicker = () => {
    if (!disabled && !isUploading) {
      inputRef.current?.click();
    }
  };

  return (
    <div className="space-y-3">
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label={title}
        onClick={openPicker}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openPicker();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed text-center transition-colors",
          compact ? "px-4 py-5" : "px-6 py-10",
          isDragging
            ? "border-[#FF8847] bg-[#FF8847]/10"
            : "border-[#332B25] bg-[#12100E] hover:border-[#FF8847]/60 hover:bg-[#171411]",
          disabled && "cursor-not-allowed opacity-55"
        )}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          className="hidden"
          disabled={disabled}
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full border border-[#29231F] bg-[#1A1613] text-[#FF8847]">
          <UploadCloud className="h-5 w-5" />
        </div>
        <div className="text-sm font-medium text-[#F2EEE8]">{title}</div>
        <div className="mt-1 text-xs text-[#8C8277]">{subtitle}</div>
        <span className="mt-3.5 inline-flex items-center rounded-full border border-[#29231F] bg-[#1B1714] px-3.5 py-1 text-xs font-medium text-[#F2EEE8]">
          {buttonLabel}
        </span>
      </div>

      {validationError && (
        <div className="flex items-start gap-2 rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{validationError}</span>
        </div>
      )}

      {uploadProgress !== null && (
        <div className="space-y-2 rounded-xl border border-[#29231F] bg-[#141210] p-3.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate font-medium text-[#F2EEE8]">
              {uploadStatusText || "Uploading directly to Backblaze B2..."}
            </span>
            <div className="flex items-center gap-2.5">
              <span className="font-mono text-[#FF8847]">{uploadProgress}%</span>
              {onCancelUpload && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCancelUpload();
                  }}
                  aria-label="Cancel upload"
                  className="inline-flex items-center gap-1 rounded-full border border-[#29231F] bg-[#1B1714] px-2 py-0.5 text-[11px] font-medium text-[#D9D0C5] transition hover:border-red-500/40 hover:text-red-300"
                >
                  <X className="h-3 w-3" />
                  Cancel
                </button>
              )}
            </div>
          </div>
          <ProgressBar value={uploadProgress} />
        </div>
      )}

      {selectedFile && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[#29231F] bg-[#161310] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#34D399]/15 text-[#34D399]">
              {kind === "video" ? (
                <FileVideo className="h-4 w-4" />
              ) : (
                <ImageIcon className="h-4 w-4" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-xs font-semibold text-[#F2EEE8]">
                  {selectedFile.filename}
                </span>
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#34D399]" />
              </div>
              <div className="font-mono text-[11px] text-[#8C8277]">
                {formatFileSize(selectedFile.sizeBytes)}
                {selectedFile.duration ? ` · ${formatDuration(selectedFile.duration)}` : ""}
              </div>
            </div>
          </div>
          {onClear && (
            <Button
              variant="ghost"
              size="icon"
              disabled={disabled}
              aria-label={`Remove ${selectedFile.filename}`}
              onClick={(e) => {
                e.stopPropagation();
                onClear();
              }}
            >
              <Trash2 className="h-4 w-4 text-[#8C8277] hover:text-red-400" />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
