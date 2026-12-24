import type {Editor} from '@tiptap/react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Baseline,
  Bold,
  CheckSquare,
  Highlighter,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  RemoveFormatting,
  Search,
  Strikethrough,
  Subscript,
  Superscript,
  Table as TableIcon,
  Underline,
  Undo2,
  X,
} from 'lucide-react';
import {useEffect, useState, type ReactNode} from 'react';
import {normalizeLinkInput} from '../utils/htmlSanitizer';

export const FONT_FAMILY_OPTIONS = [
  {label: 'Lora (Notebook)', value: 'Lora, Georgia, serif'},
  {label: 'Noto Sans Gujarati', value: '"Noto Sans Gujarati", "DM Sans", sans-serif'},
  {label: 'Noto Serif Gujarati', value: '"Noto Serif Gujarati", "Lora", serif'},
  {label: 'Inter', value: 'Inter, system-ui, sans-serif'},
  {label: 'Roboto', value: 'Roboto, Arial, sans-serif'},
  {label: 'Merriweather', value: 'Merriweather, Georgia, serif'},
  {label: 'Georgia', value: 'Georgia, serif'},
  {label: 'Courier New', value: '"Courier New", monospace'},
] as const;

export const FONT_SIZE_OPTIONS = [
  '12px',
  '14px',
  '16px',
  '18px',
  '20px',
  '22px',
  '24px',
  '28px',
  '32px',
  '36px',
] as const;

export const LINE_SPACING_OPTIONS = [
  {label: 'Lines (2.0)', value: ''},
  {label: 'Single (1.0)', value: '1'},
  {label: '1.15', value: '1.15'},
  {label: '1.5', value: '1.5'},
  {label: 'Double (2.0)', value: '2'},
  {label: '2.5', value: '2.5'},
] as const;

const TEXT_COLORS = [
  '#162033',
  '#475569',
  '#b91c1c',
  '#c2410c',
  '#a16207',
  '#15803d',
  '#1d4ed8',
  '#6d28d9',
  '#be185d',
];

const HIGHLIGHT_COLORS = [
  {label: 'None', value: ''},
  {label: 'Yellow', value: '#fef08a'},
  {label: 'Green', value: '#bbf7d0'},
  {label: 'Blue', value: '#bfdbfe'},
  {label: 'Pink', value: '#fbcfe8'},
  {label: 'Orange', value: '#fed7aa'},
  {label: 'Purple', value: '#ddd6fe'},
];

type OpenPopover = 'none' | 'textColor' | 'highlight' | 'link' | 'table';

interface RichTextToolbarProps {
  editor: Editor | null;
  wordCount: number;
  findOpen: boolean;
  onToggleFind: () => void;
  onFormattingAction: () => void;
}

function ToolbarButton({
  active = false,
  disabled = false,
  label,
  title,
  onClick,
  children,
}: {
  active?: boolean;
  disabled?: boolean;
  label: string;
  title?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={title ?? label}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`inline-flex min-h-[42px] min-w-[40px] shrink-0 items-center justify-center rounded-md px-2 text-slate-700 transition-colors disabled:cursor-not-allowed disabled:opacity-35 cursor-pointer md:min-h-[32px] md:min-w-[30px] md:px-1.5 ${
        active
          ? 'bg-blue-100 text-[#1d4ed8] ring-1 ring-blue-300/80'
          : 'hover:bg-slate-100 hover:text-slate-950'
      }`}
    >
      {children}
    </button>
  );
}

function Divider() {
  return <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-slate-200" />;
}

export function RichTextToolbar({
  editor,
  wordCount,
  findOpen,
  onToggleFind,
  onFormattingAction,
}: RichTextToolbarProps) {
  const [openPopover, setOpenPopover] = useState<OpenPopover>('none');
  const [linkInput, setLinkInput] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 768
  );
  const [mobileBottomOffset, setMobileBottomOffset] = useState(52);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  // Re-render toolbar state whenever TipTap selection or formatting changes
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!editor) return;
    const refresh = () => setTick((t) => t + 1);
    editor.on('selectionUpdate', refresh);
    editor.on('transaction', refresh);
    return () => {
      editor.off('selectionUpdate', refresh);
      editor.off('transaction', refresh);
    };
  }, [editor]);

  // Keep mobile toolbar pinned just above the software keyboard using visualViewport
  useEffect(() => {
    const updatePosition = () => {
      const mobile = window.innerWidth < 768;
      setIsMobileViewport(mobile);
      if (!mobile) {
        setKeyboardOpen(false);
        return;
      }
      const vv = window.visualViewport;
      if (!vv) {
        setKeyboardOpen(false);
        setMobileBottomOffset(52);
        return;
      }
      const gap = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      const kbIsUp = gap > 100;
      setKeyboardOpen(kbIsUp);
      // When keyboard is open, sit flush above keyboard; otherwise sit cleanly above the 52px bottom nav
      setMobileBottomOffset(kbIsUp ? Math.round(gap) : 52);
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('scroll', updatePosition);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('scroll', updatePosition);
    };
  }, []);

  if (!editor) return null;

  const runFmt = (fn: () => void) => {
    onFormattingAction();
    fn();
  };

  const currentHeadingValue = editor.isActive('heading', {level: 1})
    ? 'h1'
    : editor.isActive('heading', {level: 2})
      ? 'h2'
      : editor.isActive('heading', {level: 3})
        ? 'h3'
        : 'p';

  const textStyleAttrs = editor.getAttributes('textStyle') as {
    fontFamily?: string;
    fontSize?: string;
    color?: string;
  };
  const currentFontFamily = textStyleAttrs.fontFamily ?? '';
  const currentFontSize = textStyleAttrs.fontSize ?? '';
  const currentTextColor = textStyleAttrs.color ?? '#162033';

  const paragraphAttrs = editor.getAttributes('paragraph') as {lineHeight?: string | null};
  const headingAttrs = editor.getAttributes('heading') as {lineHeight?: string | null};
  const currentLineHeight =
    (currentHeadingValue === 'p' ? paragraphAttrs.lineHeight : headingAttrs.lineHeight) ?? '';

  const openLinkEditor = () => {
    const existing = (editor.getAttributes('link') as {href?: string}).href ?? '';
    setLinkInput(existing);
    setLinkError(null);
    setOpenPopover((p) => (p === 'link' ? 'none' : 'link'));
  };

  const applyLink = () => {
    const trimmed = linkInput.trim();
    if (!trimmed) {
      runFmt(() => editor.chain().focus().extendMarkRange('link').unsetLink().run());
      setOpenPopover('none');
      return;
    }
    const safeUrl = normalizeLinkInput(trimmed);
    if (!safeUrl) {
      setLinkError('Enter a valid web address (https://, http://, mailto:, or tel:).');
      return;
    }
    runFmt(() =>
      editor
        .chain()
        .focus()
        .extendMarkRange('link')
        .setLink({href: safeUrl, target: '_blank', rel: 'noopener noreferrer'})
        .run()
    );
    setLinkError(null);
    setOpenPopover('none');
  };

  const isInTable = editor.isActive('table');

  const controls = (
    <>
      {/* Undo / Redo */}
      <ToolbarButton
        label="Undo"
        title="Undo (Ctrl+Z)"
        disabled={!editor.can().undo()}
        onClick={() => runFmt(() => editor.chain().focus().undo().run())}
      >
        <Undo2 className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Redo"
        title="Redo (Ctrl+Y)"
        disabled={!editor.can().redo()}
        onClick={() => runFmt(() => editor.chain().focus().redo().run())}
      >
        <Redo2 className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>

      <Divider />

      {/* Headings / Normal text */}
      <select
        aria-label="Text style"
        value={currentHeadingValue}
        onMouseDown={(e) => e.stopPropagation()}
        onChange={(e) => {
          const val = e.target.value;
          runFmt(() => {
            if (val === 'p') editor.chain().focus().setParagraph().run();
            else if (val === 'h1') editor.chain().focus().toggleHeading({level: 1}).run();
            else if (val === 'h2') editor.chain().focus().toggleHeading({level: 2}).run();
            else if (val === 'h3') editor.chain().focus().toggleHeading({level: 3}).run();
          });
        }}
        className="h-9 shrink-0 rounded-md border border-slate-300 bg-slate-50 px-1.5 text-[14px] font-medium text-slate-800 focus:border-[#2563EB] focus:bg-white focus:outline-none cursor-pointer md:h-8 md:text-xs"
      >
        <option value="p">Normal</option>
        <option value="h1">Heading 1</option>
        <option value="h2">Heading 2</option>
        <option value="h3">Heading 3</option>
      </select>

      {/* Font family (Gujarati + English) */}
      <select
        aria-label="Font family"
        value={currentFontFamily}
        onMouseDown={(e) => e.stopPropagation()}
        onChange={(e) => {
          const val = e.target.value;
          runFmt(() => {
            if (!val) editor.chain().focus().unsetFontFamily().run();
            else editor.chain().focus().setFontFamily(val).run();
          });
        }}
        className="h-9 max-w-[148px] shrink-0 rounded-md border border-slate-300 bg-slate-50 px-1.5 text-[14px] font-medium text-slate-800 focus:border-[#2563EB] focus:bg-white focus:outline-none cursor-pointer md:h-8 md:max-w-[138px] md:text-xs"
      >
        <option value="">Default font</option>
        {FONT_FAMILY_OPTIONS.map((f) => (
          <option key={f.label} value={f.value}>
            {f.label}
          </option>
        ))}
      </select>

      {/* Font size */}
      <select
        aria-label="Font size"
        value={currentFontSize}
        onMouseDown={(e) => e.stopPropagation()}
        onChange={(e) => {
          const val = e.target.value;
          runFmt(() => {
            if (!val) editor.chain().focus().unsetFontSize().run();
            else editor.chain().focus().setFontSize(val).run();
          });
        }}
        className="h-9 shrink-0 rounded-md border border-slate-300 bg-slate-50 px-1.5 text-[14px] font-medium text-slate-800 tabular-nums focus:border-[#2563EB] focus:bg-white focus:outline-none cursor-pointer md:h-8 md:text-xs"
      >
        <option value="">Size</option>
        {FONT_SIZE_OPTIONS.map((size) => (
          <option key={size} value={size}>
            {size.replace('px', '')}
          </option>
        ))}
      </select>

      <Divider />

      {/* Basic text formatting */}
      <ToolbarButton
        label="Bold"
        title="Bold (Ctrl+B)"
        active={editor.isActive('bold')}
        onClick={() => runFmt(() => editor.chain().focus().toggleBold().run())}
      >
        <Bold className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Italic"
        title="Italic (Ctrl+I)"
        active={editor.isActive('italic')}
        onClick={() => runFmt(() => editor.chain().focus().toggleItalic().run())}
      >
        <Italic className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Underline"
        title="Underline (Ctrl+U)"
        active={editor.isActive('underline')}
        onClick={() => runFmt(() => editor.chain().focus().toggleUnderline().run())}
      >
        <Underline className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Strikethrough"
        active={editor.isActive('strike')}
        onClick={() => runFmt(() => editor.chain().focus().toggleStrike().run())}
      >
        <Strikethrough className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Superscript"
        active={editor.isActive('superscript')}
        onClick={() => runFmt(() => editor.chain().focus().toggleSuperscript().run())}
      >
        <Superscript className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Subscript"
        active={editor.isActive('subscript')}
        onClick={() => runFmt(() => editor.chain().focus().toggleSubscript().run())}
      >
        <Subscript className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>

      <Divider />

      {/* Text color & Highlight */}
      <ToolbarButton
        label="Text color"
        active={openPopover === 'textColor'}
        onClick={() => setOpenPopover((p) => (p === 'textColor' ? 'none' : 'textColor'))}
      >
        <span className="flex flex-col items-center">
          <Baseline className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
          <span
            className="-mt-0.5 h-0.5 w-3.5 rounded-full"
            style={{backgroundColor: currentTextColor}}
          />
        </span>
      </ToolbarButton>
      <ToolbarButton
        label="Highlight color"
        active={openPopover === 'highlight' || editor.isActive('highlight')}
        onClick={() => setOpenPopover((p) => (p === 'highlight' ? 'none' : 'highlight'))}
      >
        <Highlighter className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>

      <Divider />

      {/* Lists & Checklist */}
      <ToolbarButton
        label="Bullet list"
        active={editor.isActive('bulletList')}
        onClick={() => runFmt(() => editor.chain().focus().toggleBulletList().run())}
      >
        <List className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Numbered list"
        active={editor.isActive('orderedList')}
        onClick={() => runFmt(() => editor.chain().focus().toggleOrderedList().run())}
      >
        <ListOrdered className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Checklist"
        active={editor.isActive('taskList')}
        onClick={() => runFmt(() => editor.chain().focus().toggleTaskList().run())}
      >
        <CheckSquare className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>

      <Divider />

      {/* Alignment */}
      <ToolbarButton
        label="Align left"
        active={editor.isActive({textAlign: 'left'})}
        onClick={() => runFmt(() => editor.chain().focus().setTextAlign('left').run())}
      >
        <AlignLeft className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Align center"
        active={editor.isActive({textAlign: 'center'})}
        onClick={() => runFmt(() => editor.chain().focus().setTextAlign('center').run())}
      >
        <AlignCenter className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Align right"
        active={editor.isActive({textAlign: 'right'})}
        onClick={() => runFmt(() => editor.chain().focus().setTextAlign('right').run())}
      >
        <AlignRight className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Justify"
        active={editor.isActive({textAlign: 'justify'})}
        onClick={() => runFmt(() => editor.chain().focus().setTextAlign('justify').run())}
      >
        <AlignJustify className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>

      <Divider />

      {/* Indent / Outdent */}
      <ToolbarButton
        label="Outdent"
        onClick={() => runFmt(() => editor.chain().focus().outdent().run())}
      >
        <IndentDecrease className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Indent"
        onClick={() => runFmt(() => editor.chain().focus().indent().run())}
      >
        <IndentIncrease className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>

      {/* Line spacing */}
      <select
        aria-label="Line spacing"
        value={currentLineHeight}
        onMouseDown={(e) => e.stopPropagation()}
        onChange={(e) => {
          const val = e.target.value;
          runFmt(() => editor.chain().focus().setBlockLineHeight(val || null).run());
        }}
        className="h-9 shrink-0 rounded-md border border-slate-300 bg-slate-50 px-1.5 text-[14px] font-medium text-slate-800 focus:border-[#2563EB] focus:bg-white focus:outline-none cursor-pointer md:h-8 md:text-xs"
      >
        {LINE_SPACING_OPTIONS.map((opt) => (
          <option key={opt.label} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>

      <Divider />

      {/* Blockquote, Horizontal rule, Link, Table */}
      <ToolbarButton
        label="Block quote"
        active={editor.isActive('blockquote')}
        onClick={() => runFmt(() => editor.chain().focus().toggleBlockquote().run())}
      >
        <Quote className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Horizontal line"
        onClick={() => runFmt(() => editor.chain().focus().setHorizontalRule().run())}
      >
        <Minus className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Link"
        active={openPopover === 'link' || editor.isActive('link')}
        onClick={openLinkEditor}
      >
        <Link2 className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Table"
        active={openPopover === 'table' || isInTable}
        onClick={() => setOpenPopover((p) => (p === 'table' ? 'none' : 'table'))}
      >
        <TableIcon className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>

      <Divider />

      {/* Clear formatting & Find/Replace */}
      <ToolbarButton
        label="Clear formatting"
        onClick={() =>
          runFmt(() => editor.chain().focus().unsetAllMarks().clearNodes().run())
        }
      >
        <RemoveFormatting className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton
        label="Find and replace"
        title="Find and replace (Ctrl+H)"
        active={findOpen}
        onClick={onToggleFind}
      >
        <Search className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
      </ToolbarButton>

      <span className="ml-auto shrink-0 pl-2 text-xs font-medium text-slate-500 tabular-nums whitespace-nowrap">
        {wordCount} {wordCount === 1 ? 'word' : 'words'}
      </span>
    </>
  );

  const popoverPanel =
    openPopover === 'none' ? null : (
      <div className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
        {openPopover === 'textColor' && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-slate-600">Text color:</span>
            {TEXT_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                aria-label={`Set text color ${color}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  runFmt(() => editor.chain().focus().setColor(color).run());
                  setOpenPopover('none');
                }}
                className="h-7 w-7 rounded-full border border-slate-300 cursor-pointer"
                style={{backgroundColor: color}}
              />
            ))}
            <label className="flex items-center gap-1 text-slate-600 cursor-pointer">
              <span>Custom</span>
              <input
                type="color"
                value={currentTextColor}
                onChange={(e) =>
                  runFmt(() => editor.chain().focus().setColor(e.target.value).run())
                }
                className="h-7 w-7 cursor-pointer border-0 bg-transparent p-0"
              />
            </label>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                runFmt(() => editor.chain().focus().unsetColor().run());
                setOpenPopover('none');
              }}
              className="rounded-md border border-slate-300 bg-white px-2 py-1 font-medium hover:bg-slate-100 cursor-pointer"
            >
              Reset
            </button>
            <button
              type="button"
              aria-label="Close color menu"
              onClick={() => setOpenPopover('none')}
              className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {openPopover === 'highlight' && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-slate-600">Highlight:</span>
            {HIGHLIGHT_COLORS.map((item) => (
              <button
                key={item.label}
                type="button"
                aria-label={`Highlight ${item.label}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  runFmt(() => {
                    if (!item.value) editor.chain().focus().unsetHighlight().run();
                    else editor.chain().focus().setHighlight({color: item.value}).run();
                  });
                  setOpenPopover('none');
                }}
                className="h-7 rounded-md border border-slate-300 px-2.5 font-medium text-slate-800 cursor-pointer"
                style={{backgroundColor: item.value || '#ffffff'}}
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              aria-label="Close highlight menu"
              onClick={() => setOpenPopover('none')}
              className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {openPopover === 'link' && (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="url"
                value={linkInput}
                onChange={(e) => {
                  setLinkInput(e.target.value);
                  setLinkError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    applyLink();
                  } else if (e.key === 'Escape') {
                    setOpenPopover('none');
                  }
                }}
                placeholder="https://example.com"
                className="h-8 min-w-[180px] flex-1 rounded-md border border-slate-300 bg-white px-2.5 text-[16px] text-slate-900 placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none sm:text-xs"
              />
              <button
                type="button"
                onClick={applyLink}
                className="h-8 rounded-md bg-[#1E293B] px-3 font-medium text-white hover:bg-[#334155] cursor-pointer"
              >
                Save link
              </button>
              {editor.isActive('link') && (
                <button
                  type="button"
                  onClick={() => {
                    runFmt(() => editor.chain().focus().extendMarkRange('link').unsetLink().run());
                    setOpenPopover('none');
                  }}
                  className="h-8 rounded-md border border-red-200 bg-white px-2.5 font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                >
                  Remove
                </button>
              )}
              <button
                type="button"
                aria-label="Close link menu"
                onClick={() => setOpenPopover('none')}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {linkError && <p className="text-xs text-red-700">{linkError}</p>}
          </div>
        )}

        {openPopover === 'table' && (
          <div className="flex flex-wrap items-center gap-1.5">
            {!isInTable ? (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  runFmt(() =>
                    editor
                      .chain()
                      .focus()
                      .insertTable({rows: 3, cols: 3, withHeaderRow: true})
                      .run()
                  );
                  setOpenPopover('none');
                }}
                className="rounded-md bg-[#1E293B] px-3 py-1.5 font-medium text-white hover:bg-[#334155] cursor-pointer"
              >
                Insert 3×3 table
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runFmt(() => editor.chain().focus().addRowBefore().run())}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 hover:bg-slate-100 cursor-pointer"
                >
                  + Row above
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runFmt(() => editor.chain().focus().addRowAfter().run())}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 hover:bg-slate-100 cursor-pointer"
                >
                  + Row below
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runFmt(() => editor.chain().focus().deleteRow().run())}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 hover:bg-slate-100 cursor-pointer"
                >
                  Delete row
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runFmt(() => editor.chain().focus().addColumnBefore().run())}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 hover:bg-slate-100 cursor-pointer"
                >
                  + Col left
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runFmt(() => editor.chain().focus().addColumnAfter().run())}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 hover:bg-slate-100 cursor-pointer"
                >
                  + Col right
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runFmt(() => editor.chain().focus().deleteColumn().run())}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 hover:bg-slate-100 cursor-pointer"
                >
                  Delete col
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    runFmt(() => editor.chain().focus().deleteTable().run());
                    setOpenPopover('none');
                  }}
                  className="rounded-md border border-red-200 bg-white px-2 py-1 font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                >
                  Delete table
                </button>
              </>
            )}
            <button
              type="button"
              aria-label="Close table menu"
              onClick={() => setOpenPopover('none')}
              className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    );

  // Mobile (< 768px): single horizontal scrolling row docked above the keyboard (or above bottom nav)
  if (isMobileViewport) {
    return (
      <div
        role="toolbar"
        aria-label="Text formatting toolbar"
        className="no-print fixed right-0 left-0 z-40 border-t border-slate-300/90 bg-white/98 shadow-[0_-4px_14px_rgba(15,23,42,0.08)] backdrop-blur-sm"
        style={{
          bottom: `${mobileBottomOffset}px`,
          paddingBottom: keyboardOpen ? 'env(safe-area-inset-bottom, 0px)' : '0px',
        }}
      >
        {popoverPanel}
        <div className="no-scrollbar flex flex-nowrap items-center gap-1 overflow-x-auto px-2 py-1.5">
          {controls}
        </div>
      </div>
    );
  }

  // Desktop / tablet (>= 768px): crisp wrapped Word-style ribbon right above the lined writing area
  return (
    <div
      role="toolbar"
      aria-label="Text formatting toolbar"
      className="no-print sticky top-0 z-20 w-full border-b border-slate-200 bg-white/95 backdrop-blur-sm"
    >
      <div className="flex flex-wrap items-center gap-1 px-3 py-1.5">{controls}</div>
      {popoverPanel}
    </div>
  );
}
