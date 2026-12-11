export function formatDuration(seconds: number | undefined | null): string {
  if (!seconds || seconds <= 0 || Number.isNaN(seconds)) {
    return "00:00";
  }
  const totalSeconds = Math.round(seconds);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  if (h > 0) {
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatFileSize(bytes: number | undefined | null): string {
  if (!bytes || bytes <= 0) return "0.0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  const kb = bytes / 1024;
  return `${kb.toFixed(0)} KB`;
}

export const SEGMENT_COLORS = [
  { primary: "#8b5cf6", light: "#c4b5fd", bg: "rgba(139, 92, 246, 0.18)", border: "#7c3aed" },
  { primary: "#06b6d4", light: "#67e8f9", bg: "rgba(6, 182, 212, 0.18)", border: "#0891b2" },
  { primary: "#10b981", light: "#6ee7b7", bg: "rgba(16, 185, 129, 0.18)", border: "#059669" },
  { primary: "#f59e0b", light: "#fde68a", bg: "rgba(245, 158, 11, 0.18)", border: "#d97706" },
  { primary: "#ec4899", light: "#fbcfe8", bg: "rgba(236, 72, 153, 0.18)", border: "#db2777" },
  { primary: "#3b82f6", light: "#93c5fd", bg: "rgba(59, 130, 246, 0.18)", border: "#2563eb" },
];

export function getSegmentColor(index: number) {
  return SEGMENT_COLORS[Math.max(0, index) % SEGMENT_COLORS.length];
}

export function calculateTimelinePercentages(
  start: number,
  end: number,
  totalDuration: number
): { leftPct: number; widthPct: number } {
  if (!totalDuration || totalDuration <= 0) {
    return { leftPct: 0, widthPct: 0 };
  }
  const safeStart = Math.max(0, Math.min(totalDuration, start));
  const safeEnd = Math.max(safeStart, Math.min(totalDuration, end));
  const leftPct = Number(((safeStart / totalDuration) * 100).toFixed(2));
  const rawWidth = ((safeEnd - safeStart) / totalDuration) * 100;
  const widthPct = Number(Math.max(2.5, Math.min(100 - leftPct, rawWidth)).toFixed(2));
  return { leftPct, widthPct };
}
