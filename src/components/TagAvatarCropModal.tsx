import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  ScanFace,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Category, CategoryAvatarCrop, PhotoAsset } from '../types/studio';
import { getSafeBlobObjectUrl } from '../utils/contactSheetRenderer';
import {
  clampAvatarCrop,
  computeSquareSourceRect,
  detectFaceCropOnSource,
  generateManualTagAvatarFromPhoto,
  NormalizedAvatarCrop,
  renderAvatarDataUrl,
} from '../utils/faceAvatar';

interface TagAvatarCropModalProps {
  open: boolean;
  category: Category | null;
  photos: PhotoAsset[];
  onSave: (
    categoryId: string,
    payload: { avatarUrl?: string; avatarCrop?: CategoryAvatarCrop; avatarManual?: boolean }
  ) => void;
  onClose: () => void;
}

const PREVIEW_SIZE = 240;
const GRID_COLS = 3;
const GRID_GAP = 8;
const GRID_OVERSCAN_ROWS = 2;

const AvatarPickerThumb: React.FC<{
  photo: PhotoAsset;
  active: boolean;
  size: number;
  left: number;
  top: number;
  onSelect: (photoId: string) => void;
}> = React.memo(({ photo, active, size, left, top, onSelect }) => {
  const [src, setSrc] = useState<string>(() => photo.thumbnailUrl || getSafeBlobObjectUrl(photo));
  const [failed, setFailed] = useState(false);
  const triedFallbackRef = useRef(false);

  useEffect(() => {
    triedFallbackRef.current = false;
    setFailed(false);
    setSrc(photo.thumbnailUrl || getSafeBlobObjectUrl(photo));
  }, [photo.id, photo.thumbnailUrl]);

  const rot = ((photo.rotation || 0) % 360 + 360) % 360;

  return (
    <button
      type="button"
      data-testid={`avatar-source-photo-${photo.id}`}
      onClick={() => onSelect(photo.id)}
      title={photo.displayFilename}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: `${size}px`,
        height: `${size}px`,
        transform: `translate3d(${left}px, ${top}px, 0)`,
      }}
      className={`rounded-lg overflow-hidden border transition-colors cursor-pointer bg-[#0F1012] ${
        active
          ? 'border-amber-400 ring-1 ring-amber-400/60'
          : 'border-neutral-800 hover:border-neutral-600'
      }`}
    >
      {failed || !src ? (
        <div className="w-full h-full flex items-center justify-center text-neutral-600">
          <ImageIcon className="w-5 h-5" />
        </div>
      ) : (
        <img
          src={src}
          alt={photo.displayFilename}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => {
            if (!triedFallbackRef.current) {
              triedFallbackRef.current = true;
              const fallback = getSafeBlobObjectUrl(photo) || photo.fullResUrl;
              if (fallback && fallback !== src) {
                setSrc(fallback);
                return;
              }
            }
            setFailed(true);
          }}
          style={rot !== 0 ? { transform: `rotate(${rot}deg)` } : undefined}
          className="w-full h-full object-cover block"
        />
      )}
    </button>
  );
});
AvatarPickerThumb.displayName = 'AvatarPickerThumb';

export const TagAvatarCropModal: React.FC<TagAvatarCropModalProps> = ({
  open,
  category,
  photos,
  onSave,
  onClose,
}) => {
  const taggedPhotos = useMemo(() => {
    if (!open || !category) return [];
    return photos.filter(
      (p) =>
        !p.rejected &&
        p.categoryIds.includes(category.id) &&
        Boolean(p.thumbnailUrl || p.fullResUrl || p.thumbBlob || p.fullBlob)
    );
  }, [open, category, photos]);

  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const [crop, setCrop] = useState<NormalizedAvatarCrop>({ cx: 0.5, cy: 0.34, zoom: 1.35 });
  const [sourceSize, setSourceSize] = useState<{ w: number; h: number }>({ w: 1, h: 1 });
  const [isLoadingSource, setIsLoadingSource] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isDetecting, setIsDetecting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Virtualized 3-column grid state
  const gridContainerRef = useRef<HTMLDivElement>(null);
  const [gridDims, setGridDims] = useState<{ width: number; height: number }>({
    width: 320,
    height: 296,
  });
  const [gridScrollTop, setGridScrollTop] = useState(0);

  const dragRef = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const sourceCanvasRef = useRef<HTMLCanvasElement | HTMLImageElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevOpenCatRef = useRef<string>('');

  // Guard initialization so background photo updates do NOT reset user's selection or crop
  useEffect(() => {
    if (!open || !category) {
      prevOpenCatRef.current = '';
      return;
    }
    const key = `${open}:${category.id}`;
    if (prevOpenCatRef.current === key) return;
    prevOpenCatRef.current = key;

    const savedPhotoId = category.avatarCrop?.photoId;
    const foundSaved = savedPhotoId ? taggedPhotos.find((p) => p.id === savedPhotoId) : undefined;
    const fallback = foundSaved || taggedPhotos[0] || null;
    setSelectedPhotoId(fallback?.id || null);
    setGridScrollTop(0);
    if (foundSaved && category.avatarCrop) {
      setCrop(clampAvatarCrop(category.avatarCrop));
    } else {
      setCrop({ cx: 0.5, cy: 0.34, zoom: 1.35 });
    }
  }, [open, category, taggedPhotos]);

  // Measure virtualized grid viewport cleanly
  useEffect(() => {
    const el = gridContainerRef.current;
    if (!open || !el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) {
        setGridDims((prev) =>
          prev.width === w && prev.height === h ? prev : { width: w, height: h }
        );
      }
    };
    measure();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      ro.observe(el);
    }
    return () => {
      if (ro) ro.disconnect();
    };
  }, [open, taggedPhotos.length]);

  const selectedPhoto = useMemo(
    () => taggedPhotos.find((p) => p.id === selectedPhotoId) || taggedPhotos[0] || null,
    [taggedPhotos, selectedPhotoId]
  );

  // Decode selected photo into a lightweight rotated working canvas (max 720px) once per selection
  useEffect(() => {
    if (!open || !selectedPhoto) {
      sourceCanvasRef.current = null;
      setIsLoadingSource(false);
      return;
    }
    let cancelled = false;
    setIsLoadingSource(true);

    const buildSource = async () => {
      const rot = ((selectedPhoto.rotation || 0) % 360 + 360) % 360;
      const maxDim = 720;

      const drawFromDrawable = (
        drawable: ImageBitmap | HTMLImageElement,
        natW: number,
        natH: number
      ) => {
        const scale = Math.min(1, maxDim / Math.max(natW, natH, 1));
        const dw = Math.max(1, Math.round(natW * scale));
        const dh = Math.max(1, Math.round(natH * scale));
        const swap = rot === 90 || rot === 270;
        const cw = swap ? dh : dw;
        const ch = swap ? dw : dh;
        const off = document.createElement('canvas');
        off.width = cw;
        off.height = ch;
        const octx = off.getContext('2d');
        if (octx) {
          octx.save();
          octx.translate(cw / 2, ch / 2);
          if (rot !== 0) octx.rotate((rot * Math.PI) / 180);
          octx.imageSmoothingEnabled = true;
          octx.imageSmoothingQuality = 'high';
          octx.drawImage(drawable, -dw / 2, -dh / 2, dw, dh);
          octx.restore();
        }
        return { canvas: off, w: cw, h: ch };
      };

      const blob = selectedPhoto.thumbBlob || selectedPhoto.fullBlob || selectedPhoto.jpgFile;
      if (blob && typeof createImageBitmap === 'function') {
        try {
          const bitmap = await createImageBitmap(blob);
          if (cancelled) {
            bitmap.close();
            return;
          }
          const built = drawFromDrawable(bitmap, bitmap.width || 1, bitmap.height || 1);
          bitmap.close();
          sourceCanvasRef.current = built.canvas;
          setSourceSize({ w: built.w, h: built.h });
          setIsLoadingSource(false);
          return;
        } catch {
          // Fall through to URL load
        }
      }

      const src =
        selectedPhoto.thumbnailUrl ||
        getSafeBlobObjectUrl(selectedPhoto) ||
        selectedPhoto.fullResUrl;
      if (!src) {
        if (!cancelled) setIsLoadingSource(false);
        return;
      }

      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        if (cancelled) return;
        const built = drawFromDrawable(img, img.naturalWidth || 1, img.naturalHeight || 1);
        sourceCanvasRef.current = built.canvas;
        setSourceSize({ w: built.w, h: built.h });
        setIsLoadingSource(false);
      };
      img.onerror = () => {
        if (cancelled) return;
        // Fallback to fullResUrl if thumbnailUrl failed
        if (selectedPhoto.fullResUrl && selectedPhoto.fullResUrl !== src) {
          const retry = new Image();
          retry.crossOrigin = 'anonymous';
          retry.decoding = 'async';
          retry.onload = () => {
            if (cancelled) return;
            const built = drawFromDrawable(retry, retry.naturalWidth || 1, retry.naturalHeight || 1);
            sourceCanvasRef.current = built.canvas;
            setSourceSize({ w: built.w, h: built.h });
            setIsLoadingSource(false);
          };
          retry.onerror = () => {
            if (!cancelled) setIsLoadingSource(false);
          };
          retry.src = selectedPhoto.fullResUrl;
        } else {
          setIsLoadingSource(false);
        }
      };
      img.src = src;
    };

    void buildSource();
    return () => {
      cancelled = true;
    };
  }, [
    open,
    selectedPhoto?.id,
    selectedPhoto?.thumbnailUrl,
    selectedPhoto?.fullResUrl,
    selectedPhoto?.rotation,
  ]);

  // Repaint live square crop canvas whenever crop or decoded source changes
  useEffect(() => {
    if (!open || !selectedPhoto) return;
    const canvas = previewCanvasRef.current;
    const source = sourceCanvasRef.current;
    if (!canvas || !source) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = computeSquareSourceRect(sourceSize.w, sourceSize.h, crop);
    ctx.clearRect(0, 0, PREVIEW_SIZE, PREVIEW_SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      source,
      rect.sx,
      rect.sy,
      rect.sSize,
      rect.sSize,
      0,
      0,
      PREVIEW_SIZE,
      PREVIEW_SIZE
    );
  }, [open, selectedPhoto, sourceSize, crop]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [open, onClose]);

  const handleSelectPhoto = useCallback((photoId: string) => {
    setSelectedPhotoId(photoId);
    setCrop({ cx: 0.5, cy: 0.34, zoom: 1.35 });
  }, []);

  if (!open || !category) return null;

  const handlePointerDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !selectedPhoto) return;
    setIsDragging(true);
    dragRef.current = { x: e.clientX, y: e.clientY, cx: crop.cx, cy: crop.cy };
  };

  const handlePointerMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isDragging || !dragRef.current) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    const rect = computeSquareSourceRect(sourceSize.w, sourceSize.h, crop);
    const scaleX = rect.sSize / (PREVIEW_SIZE * sourceSize.w);
    const scaleY = rect.sSize / (PREVIEW_SIZE * sourceSize.h);
    setCrop(
      clampAvatarCrop({
        cx: dragRef.current.cx - dx * scaleX,
        cy: dragRef.current.cy - dy * scaleY,
        zoom: crop.zoom,
      })
    );
  };

  const handlePointerUp = () => {
    setIsDragging(false);
    dragRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const step = e.deltaY < 0 ? 0.18 : -0.18;
    setCrop((prev) => clampAvatarCrop({ ...prev, zoom: prev.zoom + step }));
  };

  const handleAutoDetect = async () => {
    const source = sourceCanvasRef.current;
    if (!source || !selectedPhoto) return;
    setIsDetecting(true);
    try {
      const detected = await detectFaceCropOnSource(source, sourceSize.w, sourceSize.h);
      setCrop(detected);
    } finally {
      setIsDetecting(false);
    }
  };

  const handleSave = async () => {
    if (!selectedPhoto) return;
    setIsSaving(true);
    try {
      const clamped = clampAvatarCrop(crop);
      // Fast path: reuse already-decoded working canvas directly (instant save, zero re-decode!)
      const existingSource = sourceCanvasRef.current;
      if (existingSource && sourceSize.w > 1 && sourceSize.h > 1) {
        const avatarUrl = renderAvatarDataUrl(
          existingSource,
          sourceSize.w,
          sourceSize.h,
          clamped,
          112
        );
        if (avatarUrl) {
          onSave(category.id, {
            avatarUrl,
            avatarCrop: { ...clamped, photoId: selectedPhoto.id },
            avatarManual: true,
          });
          onClose();
          return;
        }
      }
      const result = await generateManualTagAvatarFromPhoto(selectedPhoto, clamped, 112);
      if (result) {
        onSave(category.id, {
          avatarUrl: result.avatarUrl,
          avatarCrop: result.avatarCrop,
          avatarManual: true,
        });
      }
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const handleClearAvatar = () => {
    onSave(category.id, {
      avatarUrl: undefined,
      avatarCrop: undefined,
      avatarManual: true,
    });
    onClose();
  };

  // Virtualized 3-column square layout math
  const cellSize = Math.max(
    64,
    Math.floor((gridDims.width - 8 - GRID_GAP * (GRID_COLS - 1)) / GRID_COLS)
  );
  const rowStride = cellSize + GRID_GAP;
  const totalRows = Math.ceil(taggedPhotos.length / GRID_COLS);
  const totalGridHeight = totalRows > 0 ? totalRows * rowStride - GRID_GAP : 0;
  const startRow = Math.max(0, Math.floor(gridScrollTop / rowStride) - GRID_OVERSCAN_ROWS);
  const endRow = Math.min(
    Math.max(0, totalRows - 1),
    Math.ceil((gridScrollTop + gridDims.height) / rowStride) + GRID_OVERSCAN_ROWS
  );

  const visibleGridItems: React.ReactNode[] = [];
  for (let row = startRow; row <= endRow; row++) {
    for (let col = 0; col < GRID_COLS; col++) {
      const idx = row * GRID_COLS + col;
      if (idx >= taggedPhotos.length) break;
      const p = taggedPhotos[idx];
      visibleGridItems.push(
        <AvatarPickerThumb
          key={p.id}
          photo={p}
          active={p.id === selectedPhoto?.id}
          size={cellSize}
          left={col * (cellSize + GRID_GAP)}
          top={row * rowStride}
          onSelect={handleSelectPhoto}
        />
      );
    }
  }

  return (
    <div
      role="dialog"
      aria-label={`Set or crop face thumbnail for ${category.name}`}
      data-testid="tag-avatar-crop-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[140] bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-xl bg-[#141518] border border-neutral-800 shadow-2xl flex flex-col max-h-[88vh] overflow-hidden select-none"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-neutral-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-3 h-3 rounded-full shrink-0"
              style={{ backgroundColor: category.color }}
            />
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-white truncate">
                Set / Crop Face Thumbnail — {category.name}
              </h3>
              <p className="text-[11px] text-neutral-400">
                Drag inside the square frame to pan · Scroll or use slider to zoom
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close thumbnail crop modal"
            className="p-1.5 rounded-md text-neutral-400 hover:text-white hover:bg-[#1B1D21] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        {taggedPhotos.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <ImageIcon className="w-8 h-8 text-neutral-600 mx-auto" />
            <p className="text-sm font-medium text-neutral-200">
              No photos assigned to “{category.name}” yet
            </p>
            <p className="text-xs text-neutral-400">
              Assign at least one photo to this tag to choose or crop its face avatar.
            </p>
          </div>
        ) : (
          <div className="p-4 flex flex-col md:flex-row gap-5 min-h-0 overflow-hidden">
            {/* Crop Viewport */}
            <div className="flex flex-col items-center gap-3 shrink-0">
              <div
                data-testid="avatar-crop-stage"
                onMouseDown={handlePointerDown}
                onMouseMove={handlePointerMove}
                onMouseUp={handlePointerUp}
                onMouseLeave={handlePointerUp}
                onWheel={handleWheel}
                style={{ width: `${PREVIEW_SIZE}px`, height: `${PREVIEW_SIZE}px` }}
                className={`relative rounded-xl overflow-hidden border border-neutral-700 bg-[#0F1012] ${
                  isDragging ? 'cursor-grabbing' : 'cursor-grab'
                }`}
              >
                <canvas
                  ref={previewCanvasRef}
                  width={PREVIEW_SIZE}
                  height={PREVIEW_SIZE}
                  className="w-full h-full block pointer-events-none"
                />
                {isLoadingSource && (
                  <div className="absolute inset-0 bg-[#0F1012]/65 flex items-center justify-center pointer-events-none">
                    <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
                  </div>
                )}
                {/* Subtle framing guide ring */}
                <div className="absolute inset-0 pointer-events-none ring-1 ring-inset ring-white/15 rounded-xl" />
                <div className="absolute inset-3 pointer-events-none rounded-full border border-dashed border-white/25" />
              </div>

              {/* Zoom Slider */}
              <div className="w-full flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setCrop((prev) => clampAvatarCrop({ ...prev, zoom: prev.zoom - 0.25 }))
                  }
                  aria-label="Zoom out avatar crop"
                  className="w-7 h-7 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <input
                  type="range"
                  min={1}
                  max={5}
                  step={0.05}
                  value={crop.zoom}
                  onChange={(e) =>
                    setCrop((prev) =>
                      clampAvatarCrop({ ...prev, zoom: Number(e.target.value) })
                    )
                  }
                  aria-label="Avatar crop zoom"
                  className="flex-1 accent-amber-500 cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() =>
                    setCrop((prev) => clampAvatarCrop({ ...prev, zoom: prev.zoom + 0.25 }))
                  }
                  aria-label="Zoom in avatar crop"
                  className="w-7 h-7 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <span className="text-[11px] font-medium text-neutral-400 w-9 text-right tabular-nums">
                  {crop.zoom.toFixed(1)}×
                </span>
              </div>

              <div className="w-full flex items-center gap-2">
                <button
                  type="button"
                  data-testid="avatar-auto-detect-btn"
                  disabled={isDetecting || isLoadingSource}
                  onClick={handleAutoDetect}
                  className="flex-1 h-8 px-2.5 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700 text-xs font-medium text-neutral-200 flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <ScanFace className="w-3.5 h-3.5 text-amber-400" />
                  <span>{isDetecting ? 'Detecting…' : 'Auto Face'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCrop({ cx: 0.5, cy: 0.34, zoom: 1.35 })}
                  aria-label="Reset avatar crop"
                  title="Reset framing"
                  className="h-8 px-3 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-800 text-xs font-medium text-neutral-300 hover:text-white flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              </div>
            </div>

            {/* Virtualized Square Source Photo Picker */}
            <div className="flex-1 min-w-0 flex flex-col min-h-0 overflow-hidden">
              <div className="text-[11px] font-medium text-neutral-400 mb-2 flex items-center justify-between gap-2 shrink-0">
                <span className="tabular-nums">Choose photo ({taggedPhotos.length})</span>
                {selectedPhoto && (
                  <span className="text-[10.5px] text-neutral-500 truncate max-w-[180px] tabular-nums">
                    {selectedPhoto.displayFilename}
                  </span>
                )}
              </div>
              <div
                ref={gridContainerRef}
                data-testid="avatar-photo-picker-grid"
                onScroll={(e) => setGridScrollTop(e.currentTarget.scrollTop)}
                className="flex-1 min-h-[260px] max-h-[312px] overflow-y-auto pr-1"
              >
                <div style={{ position: 'relative', height: `${totalGridHeight}px` }}>
                  {visibleGridItems}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="px-4 py-3 border-t border-neutral-800 bg-[#0F1012] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            data-testid="avatar-clear-btn"
            onClick={handleClearAvatar}
            className="h-8 px-2.5 rounded-md text-xs font-medium text-neutral-400 hover:text-rose-300 hover:bg-[#1B1D21] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Use Color Badge</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3.5 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-800 text-xs font-medium text-neutral-200 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="avatar-save-btn"
              disabled={!selectedPhoto || isSaving}
              onClick={handleSave}
              className="h-8 px-4 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-neutral-950 font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{isSaving ? 'Saving…' : 'Save Thumbnail'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
