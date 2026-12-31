// Loaded on first edit. The stored document is always the source string.
import { EditorState, EditorSelection, Transaction } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, keymap, placeholder, WidgetType } from '@codemirror/view';
import {
  markdown,
  insertNewlineContinueMarkupCommand,
  deleteMarkupBackward
} from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands';

class Dot extends WidgetType {
  toDOM() {
    const node = document.createElement('span');
    node.textContent = '•';
    node.className = 'md-bullet';
    return node;
  }
}
const dot = Decoration.replace({ widget: new Dot() }),
  hide = Decoration.replace({});
function markup(view, headline) {
  const { state, visibleRanges } = view,
    { doc } = state,
    selection = state.selection.main;
  const first = doc.lineAt(selection.from).number,
    last = doc.lineAt(selection.to).number;
  const marks = [],
    tree = syntaxTree(state);
  const mark = (name, a, b) => {
    if (b > a) marks.push(Decoration.mark({ class: name }).range(a, b));
  };
  if (headline) marks.push(Decoration.line({ class: 'doc-title' }).range(0));
  for (const { from, to } of visibleRanges)
    tree.iterate({
      from,
      to,
      enter(n) {
        const a = n.from,
          b = n.to,
          line = doc.lineAt(a),
          active = line.number >= first && line.number <= last;
        if (line.length > 8192) return false;
        const header = /^(?:ATX|Setext)Heading([1-6])$/.exec(n.name);
        if (header) {
          if (
            n.name === 'SetextHeading2' &&
            n.node.lastChild?.name === 'HeaderMark' &&
            n.node.lastChild.from === b - 1
          )
            return false;
          marks.push(Decoration.line({ class: 'md-heading md-h' + header[1] }).range(line.from));
        }
        const style = {
          StrongEmphasis: 'md-strong',
          Emphasis: 'md-emphasis',
          Link: 'md-link',
          Autolink: 'md-link',
          InlineCode: 'md-code',
          CodeText: 'md-code',
          Blockquote: 'md-quote',
          QuoteMark: 'md-mark'
        }[n.name];
        if (style) mark(style, a, b);
        if (n.name === 'ListMark') {
          if (!active && n.node.parent?.parent?.name === 'BulletList') marks.push(dot.range(a, b));
          else mark('md-list-mark', a, b);
        }
        if (
          n.name === 'HeaderMark' ||
          n.name === 'EmphasisMark' ||
          (n.name === 'CodeMark' && n.node.parent?.name === 'InlineCode')
        ) {
          if (active) mark('md-mark', a, b);
          else if (b <= line.to) {
            const spaces =
              n.name === 'HeaderMark' ? doc.sliceString(b, line.to).match(/^[\t ]*/)[0].length : 0;
            marks.push(hide.range(a, b + spaces));
          }
        }
      }
    });
  return Decoration.set(marks, true);
}
function wrap(view, prefix, suffix = '') {
  if (view.state.readOnly) return false;
  const { from, to } = view.state.selection.main;
  const same =
    suffix &&
    from >= prefix.length &&
    view.state.sliceDoc(from - prefix.length, from) === prefix &&
    view.state.sliceDoc(to, to + suffix.length) === suffix;
  const start = from + (same ? -prefix.length : prefix.length);
  const changes = same
    ? [
        { from: from - prefix.length, to: from },
        { from: to, to: to + suffix.length }
      ]
    : [
        { from, insert: prefix },
        { from: to, insert: suffix }
      ];
  view.dispatch({
    changes,
    selection: EditorSelection.range(start, start + to - from),
    userEvent: 'input.format'
  });
  view.focus();
  return true;
}
export function mount(parent, source, { readonly, headline, change, commands, selection }) {
  const plugin = ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = markup(view, headline);
      }
      update(u) {
        if (
          u.docChanged ||
          u.viewportChanged ||
          u.selectionSet ||
          syntaxTree(u.startState) !== syntaxTree(u.state)
        )
          this.decorations = markup(u.view, headline);
      }
    },
    { decorations: (p) => p.decorations }
  );
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: source,
      selection: selection ?? undefined,
      extensions: [
        EditorView.cspNonce.of(document.querySelector('meta[name=editor-style-nonce]').content),
        EditorState.lineSeparator.of('\n'),
        EditorView.lineWrapping,
        history(),
        EditorView.contentAttributes.of({
          'aria-label': headline ? 'Page content' : 'Note text',
          spellcheck: 'true'
        }),
        EditorState.readOnly.of(readonly),
        EditorView.editable.of(!readonly),
        placeholder(headline ? 'Untitled' : 'Leave a thought…'),
        markdown({ addKeymap: false, completeHTMLTags: false, pasteURLAsLink: false }),
        plugin,
        keymap.of([
          { key: 'Mod-b', run: (v) => wrap(v, '**', '**') },
          { key: 'Mod-i', run: (v) => wrap(v, '*', '*') },
          { key: 'Enter', run: insertNewlineContinueMarkupCommand({ nonTightLists: false }) },
          { key: 'Backspace', run: deleteMarkupBackward },
          ...defaultKeymap,
          ...historyKeymap
        ]),
        EditorView.domEventHandlers({
          keydown(e, v) {
            if (
              commands &&
              !readonly &&
              e.key === '/' &&
              !e.isComposing &&
              !e.ctrlKey &&
              !e.altKey &&
              !e.metaKey
            ) {
              const at = v.state.selection.main.head;
              if (!v.state.sliceDoc(v.state.doc.lineAt(at).from, at).trim()) {
                e.preventDefault();
                commands();
                return true;
              }
            }
            return false;
          }
        }),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged || u.transactions.some(t=>t.annotation(Transaction.remote))) return;
          let text = u.startState.doc.toString(),
            delta = 0;
          const typed = u.transactions.length === 1 && u.transactions[0].isUserEvent('input.type');
          u.changes.iterChanges((a, b, c, d, value) => {
            const insert = value.toString(),
              from = a + delta,
              to = b + delta;
            text = text.slice(0, from) + insert + text.slice(to);
            change(text, { from, to, insert, typed });
            delta += insert.length - (b - a);
          }, true);
        })
      ]
    })
  });
  return {
    focus: () => view.focus(),
    remote(changes) {
      if (view.composing) return false;
      view.dispatch({changes,annotations:[Transaction.remote.of(true),Transaction.addToHistory.of(false)]});
      return true;
    },
    destroy: () => view.destroy(),
    wrap: (s, t) => wrap(view, s, t),
    jump(line) {
      const pos = view.state.doc.line(Math.min(line, view.state.doc.lines)).from;
      view.dispatch({
        selection: { anchor: pos },
        effects: EditorView.scrollIntoView(pos, { y: 'center' })
      });
      view.focus();
    }
  };
}
