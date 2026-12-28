import React from 'react';
import { Keyboard, X } from 'lucide-react';

interface ShortcutsGroup {
  title: string;
  items: Array<{ keys: string; desc: string }>;
}

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: ShortcutsGroup[] = [
  {
    title: 'Panels, Search & Navigation',
    items: [
      { keys: 'Ctrl + Tab / +Shift', desc: 'Switch to next / previous project tab' },
      { keys: 'Ctrl + 1..9', desc: 'Toggle tag filter on/off (keep Ctrl held to combine/remove multiple tags)' },
      { keys: 'Ctrl + 0', desc: 'Clear all active tag filters at once' },
      { keys: '[  or  Ctrl + B', desc: 'Collapse / Expand Catalog & People sidebar (also drag divider far left)' },
      { keys: ']  or  Ctrl + \\', desc: 'Collapse / Expand left photo grid panel in Split View (also drag divider far left)' },
      { keys: 'Ctrl + K  or  /', desc: 'Focus Global Search bar (searches Projects, Photos & Tags across all projects)' },
      { keys: 'G / L / S / C', desc: 'Switch between Grid (G), Loupe (L), Split (S), and Side-by-Side Compare (C)' },
      { keys: 'Hold Z', desc: 'Momentary 100% sharpness check centered on mouse cursor (Loupe / Fullscreen / Compare)' },
      { keys: 'Shift + F', desc: 'Toggle frameless Fullscreen Photo Viewer (edge-hover reveals filmstrip & nav)' },
      { keys: '\\', desc: 'Toggle Show Edited / Original when an .xmp sidecar or rendered edit is present' },
      { keys: 'Y', desc: 'Toggle Before / After Compare slider (with aligned XMP crop & rotation)' },
      { keys: 'M', desc: 'Cycle Grid Display Mode: Standard Grid → Lightroom Justified → Explorer List' },
      { keys: '← / → / ↑ / ↓', desc: 'Navigate between photos in Grid, Loupe, or Split View' },
      { keys: 'Mouse Wheel (on strips)', desc: 'Scroll horizontally on Filmstrip, Quick Tags, Project Tabs & Contact Sheet strips' },
    ],
  },
  {
    title: 'Grid Sizing, Sorting & Selection',
    items: [
      { keys: '+ / =  and  -', desc: 'Enlarge / Shrink grid previews across 1 to 10 columns (also Ctrl + Mouse Wheel)' },
      { keys: 'O  /  Shift + O', desc: 'Cycle Sort (Filename → Date → Tag → Rating → Camera) / Toggle Asc ↔ Desc' },
      { keys: 'Right-Click Camera Sort', desc: 'Sort by Focal Length (mm), ISO, Shutter Speed, or Aperture (Asc & Desc)' },
      { keys: 'Ctrl / Cmd + A', desc: 'Select all visible photos in the current filtered view' },
      { keys: 'Ctrl / Cmd + C', desc: 'Copy selected photo(s) to clipboard (paste/upload in Telegram, browser, apps)' },
      { keys: 'Drag photo outside app', desc: 'Drag selected file(s) out to Desktop, Explorer, browser uploads, or chat apps' },
      { keys: 'Drag empty grid space', desc: 'Marquee box-select multiple photos (hold Ctrl/Shift to add to selection)' },
      { keys: 'Ctrl + Click / Shift + Click', desc: 'Toggle individual photo selection or select a contiguous range' },
      { keys: 'Esc', desc: 'Close modal/menu, cancel Frozen HUD, or clear search dropdown' },
    ],
  },
  {
    title: 'Rating, Tagging & Culling',
    items: [
      { keys: 'Shift + 1..5  /  Shift + 0', desc: 'Rate selected photo(s) 1–5 stars (repeat to clear) / Shift+0 removes rating' },
      { keys: 'Hold Alt + 1..0 / Type', desc: 'Open Rapid Hold-to-Tag HUD, live-filter tags, scroll all tags, or press 1–0' },
      { keys: 'Tab / F / Pin (in HUD)', desc: 'Freeze/Pin Rapid HUD: Space applies & stays · Enter applies & next · Esc cancels' },
      { keys: 'Alt + Ctrl (Left)', desc: 'Open Quick New Tag popup to create a tag & auto-assign it to selected photo(s)' },
      { keys: '1..9, 0', desc: 'Instant Quick-Tag: Toggle category 1–10 directly on active/selected photo(s)' },
      { keys: 'Q / E', desc: 'Rotate selected photo(s) 90° Counter-Clockwise (Q) or 90° Clockwise (E)' },
      { keys: 'X', desc: 'Toggle Reject flag on currently selected photo(s)' },
      { keys: 'F', desc: 'Toggle Auto-Advance ON / OFF after tagging (outside HUD)' },
      { keys: 'Delete / Backspace', desc: 'Remove currently selected photo(s) from the catalog (Undo with Ctrl + Z)' },
      { keys: 'Ctrl + Z', desc: 'Undo last catalog deletion' },
      { keys: 'Tab', desc: 'Cycle active category bank (1–10, 11–20) when >10 categories exist' },
    ],
  },
  {
    title: 'Export Engines & Tools',
    items: [
      { keys: 'Ctrl + E', desc: 'Quick Export selected photo(s) directly to a single chosen folder' },
      { keys: 'Ctrl + Shift + E', desc: 'Open Interactive Contact Sheet Studio (also drop photos onto button)' },
      { keys: 'Ctrl + Shift + M', desc: 'Open Automated File Organizer (also drop photos onto button)' },
      { keys: 'Ctrl + Shift + R', desc: 'Open Batch RAW → JPEG Converter (also drop photos onto button)' },
      { keys: '?', desc: 'Toggle this Keyboard Shortcuts Cheat-Sheet Modal' },
    ],
  },
];

const ShortcutsModalImpl: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-label="Keyboard Shortcuts Cheat-Sheet"
      data-testid="shortcuts-modal"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 select-none"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl bg-[#141518] border border-neutral-800/80 rounded-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-3.5 bg-[#0F1012] border-b border-neutral-800/80 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#1B1D21] border border-neutral-700/80 flex items-center justify-center">
              <Keyboard className="w-4 h-4 text-amber-400" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                Keyboard Shortcuts
              </h2>
              <p className="text-[11px] text-neutral-400">
                Quick reference for navigation, culling, tagging, and export tools
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Keyboard Shortcuts Modal"
            className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-[#1B1D21] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 bg-[#141518]">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title} className="space-y-1.5">
              <h3 className="text-[11px] uppercase tracking-wider text-amber-300/90 font-semibold pb-1.5 border-b border-neutral-800/80">
                {group.title}
              </h3>
              <div className="divide-y divide-neutral-800/50">
                {group.items.map((item) => (
                  <div
                    key={item.keys}
                    className="py-2 flex items-center justify-between gap-4 text-xs"
                  >
                    <span className="text-neutral-300">{item.desc}</span>
                    <kbd className="px-2 py-0.5 rounded-md bg-[#0F1012] border border-neutral-700/80 tabular-nums text-[11px] text-neutral-200 font-medium whitespace-nowrap shrink-0">
                      {item.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};

export const ShortcutsModal = React.memo(
  ShortcutsModalImpl,
  (prev, next) => !prev.open && !next.open
);
ShortcutsModal.displayName = 'ShortcutsModal';
