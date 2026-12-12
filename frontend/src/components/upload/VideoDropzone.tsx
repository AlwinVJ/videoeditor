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
          "flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed text-center transition-all",
          compact ? "px-4 py-5" : "px-4 py-7",
          isDragging
            ? "border-[#6D4AFF] bg-[#6D4AFF]/10"
            : "border-[#2B2E45] bg-[#0E0F17] hover:border-[#464B70] hover:bg-[#12131E]",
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
        <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-full border border-[#25283D] bg-[#161826] text-[#9B82FF]">
          <UploadCloud className="h-5 w-5" />
        </div>
        <div className="text-sm font-medium text-[#E5E7EB]">{title}</div>
        <div className="mt-1 text-xs text-[#7A7F99]">{subtitle}</div>
        <span className="mt-3 inline-flex items-center rounded-md border border-[#2B2E45] bg-[#181A27] px-2.5 py-1 text-[11px] font-medium text-[#C4B5FD]">
          {buttonLabel}
        </span>
      </div>

      {validationError && (
        <div className="flex items-start gap-2 rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-400">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{validationError}</span>
        </div>
      )}

      {uploadProgress !== null && (
        <div className="space-y-2 rounded-xl border border-[#25283D] bg-[#0E0F17] p-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate font-medium text-[#C4B5FD]">
              {uploadStatusText || "Uploading directly to Backblaze B2..."}
            </span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[#9B82FF]">{uploadProgress}%</span>
              {onCancelUpload && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCancelUpload();
                  }}
                  aria-label="Cancel upload"
                  className="inline-flex items-center gap-1 rounded border border-[#2B2E45] bg-[#161826] px-1.5 py-0.5 text-[11px] font-medium text-[#CBD5E1] transition hover:border-red-500/40 hover:text-red-300"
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
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[#25283D] bg-[#181A27] px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#10B981]/15 text-[#10B981]">
              {kind === "video" ? <FileVideo className="h-4 w-4" /> : <ImageIcon className="h-4 w-4" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-xs font-semibold text-white">
                  {selectedFile.filename}
                </span>
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />
              </div>
              <div className="text-[11px] text-[#8D91A5]">
                {formatFileSize(selectedFile.sizeBytes)}
                {selectedFile.duration ? ` • ${formatDuration(selectedFile.duration)}` : ""}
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
              <Trash2 className="h-4 w-4 text-[#8D91A5] hover:text-red-400" />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
