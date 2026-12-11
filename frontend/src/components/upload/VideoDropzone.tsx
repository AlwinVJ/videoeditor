import { useRef, useState } from "react";
import { FileVideo, Image as ImageIcon, Trash2, UploadCloud } from "lucide-react";
import { Button } from "@/components/common/Button";
import { ProgressBar } from "@/components/common/Badge";
import { cn } from "@/utils/cn";
import { formatDuration, formatFileSize } from "@/utils/format";

interface VideoDropzoneProps {
  accept: string;
  title: string;
  subtitle: string;
  buttonLabel?: string;
  disabled?: boolean;
  uploadProgress?: number | null;
  selectedFile?: {
    filename: string;
    sizeBytes: number;
    duration?: number;
  } | null;
  kind?: "video" | "image";
  onFileSelected: (file: File) => void;
  onClear?: () => void;
}

export function VideoDropzone({
  accept,
  title,
  subtitle,
  buttonLabel = "Choose File",
  disabled = false,
  uploadProgress = null,
  selectedFile = null,
  kind = "video",
  onFileSelected,
  onClear,
}: VideoDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0 || disabled) return;
    onFileSelected(files[0]);
  };

  return (
    <div className="space-y-3">
      <div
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
          "flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-6 text-center transition-colors",
          isDragging
            ? "border-[#7c5cfc] bg-[#7c5cfc]/10"
            : "border-[#282d44] bg-[#10121c] hover:border-[#394060]",
          disabled && "cursor-not-allowed opacity-60"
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
        <UploadCloud className="mb-2 h-7 w-7 text-[#a78bfa]" />
        <div className="text-sm font-medium text-[#e5e7eb]">{title}</div>
        <div className="mt-1 text-xs text-[#6b7280]">{subtitle}</div>
        <Button
          variant="primary"
          size="sm"
          className="mt-3"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
        >
          {buttonLabel}
        </Button>
      </div>

      {uploadProgress !== null && (
        <div className="space-y-1.5 rounded-xl border border-[#23273e] bg-[#10121c] p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-[#c4b5fd]">Uploading to Backblaze B2...</span>
            <span className="font-mono text-[#a78bfa]">{uploadProgress}%</span>
          </div>
          <ProgressBar value={uploadProgress} />
        </div>
      )}

      {selectedFile && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[#282d44] bg-[#1a1d2d] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#6c5ce7]/20 text-[#a78bfa]">
              {kind === "video" ? <FileVideo className="h-4 w-4" /> : <ImageIcon className="h-4 w-4" />}
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-medium text-[#f1f2f6]">
                {selectedFile.filename}
              </div>
              <div className="text-xs text-[#8b90a7]">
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
              onClick={onClear}
            >
              <Trash2 className="h-4 w-4 text-[#9ca3af] hover:text-red-400" />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
