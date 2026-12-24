import {Extension} from '@tiptap/core';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    blockIndent: {
      indent: () => ReturnType;
      outdent: () => ReturnType;
    };
    blockLineHeight: {
      setBlockLineHeight: (lineHeight: string | null) => ReturnType;
    };
  }
}

const MIN_INDENT = 0;
const MAX_INDENT = 8;
const INDENT_STEP_PX = 28;

/**
 * Word-style paragraph/heading/blockquote indent & outdent.
 * Falls back cleanly to list item nesting (sinkListItem / liftListItem) inside lists.
 */
export const BlockIndent = Extension.create({
  name: 'blockIndent',

  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading', 'blockquote'],
        attributes: {
          indent: {
            default: 0,
            parseHTML: (element) => {
              const dataVal = Number(element.getAttribute('data-indent'));
              if (Number.isFinite(dataVal) && dataVal >= MIN_INDENT) {
                return Math.min(MAX_INDENT, Math.floor(dataVal));
              }
              const ml = element.style.marginLeft;
              if (ml) {
                const px = parseFloat(ml);
                if (Number.isFinite(px) && px > 0) {
                  return Math.min(MAX_INDENT, Math.round(px / INDENT_STEP_PX));
                }
              }
              return 0;
            },
            renderHTML: (attributes) => {
              const level = Number(attributes.indent) || 0;
              if (level <= 0) return {};
              const clamped = Math.min(MAX_INDENT, Math.max(MIN_INDENT, Math.floor(level)));
              return {
                'data-indent': String(clamped),
                style: `margin-left: ${clamped * INDENT_STEP_PX}px`,
              };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    const updateIndent =
      (delta: number) =>
      ({tr, state, dispatch}: {tr: any; state: any; dispatch?: (tr: any) => void}) => {
        const {selection} = state;
        let changed = false;
        state.doc.nodesBetween(selection.from, selection.to, (node: any, pos: number) => {
          if (
            node.type.name === 'paragraph' ||
            node.type.name === 'heading' ||
            node.type.name === 'blockquote'
          ) {
            const current = Number(node.attrs.indent) || 0;
            const next = Math.min(MAX_INDENT, Math.max(MIN_INDENT, current + delta));
            if (next !== current) {
              tr.setNodeMarkup(pos, undefined, {...node.attrs, indent: next});
              changed = true;
            }
          }
        });
        if (changed && dispatch) dispatch(tr);
        return changed;
      };

    return {
      indent:
        () =>
        ({commands, editor}) => {
          if (editor.isActive('taskItem')) {
            return commands.sinkListItem('taskItem');
          }
          if (editor.isActive('listItem')) {
            return commands.sinkListItem('listItem');
          }
          return commands.command(updateIndent(1));
        },
      outdent:
        () =>
        ({commands, editor}) => {
          if (editor.isActive('taskItem')) {
            return commands.liftListItem('taskItem');
          }
          if (editor.isActive('listItem')) {
            return commands.liftListItem('listItem');
          }
          return commands.command(updateIndent(-1));
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => {
        if (this.editor.isActive('table')) return false;
        return this.editor.commands.indent();
      },
      'Shift-Tab': () => {
        if (this.editor.isActive('table')) return false;
        return this.editor.commands.outdent();
      },
    };
  },
});

const ALLOWED_LINE_HEIGHTS = new Set(['1', '1.15', '1.5', '2', '2.5']);

/**
 * Paragraph & heading line spacing (matching Word-style block spacing rather than inline spans).
 */
export const BlockLineHeight = Extension.create({
  name: 'blockLineHeight',

  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (element) => {
              const lh = element.style.lineHeight?.trim();
              return lh && ALLOWED_LINE_HEIGHTS.has(lh) ? lh : null;
            },
            renderHTML: (attributes) => {
              const lh = attributes.lineHeight;
              if (!lh || !ALLOWED_LINE_HEIGHTS.has(String(lh))) return {};
              return {style: `line-height: ${lh}`};
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setBlockLineHeight:
        (lineHeight) =>
        ({tr, state, dispatch}) => {
          const valid = lineHeight && ALLOWED_LINE_HEIGHTS.has(lineHeight) ? lineHeight : null;
          const {selection} = state;
          let changed = false;
          state.doc.nodesBetween(selection.from, selection.to, (node, pos) => {
            if (node.type.name === 'paragraph' || node.type.name === 'heading') {
              if ((node.attrs.lineHeight ?? null) !== valid) {
                tr.setNodeMarkup(pos, undefined, {...node.attrs, lineHeight: valid});
                changed = true;
              }
            }
          });
          if (changed && dispatch) dispatch(tr);
          return changed;
        },
    };
  },
});
