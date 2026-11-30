import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  effect,
  inject,
  model,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { AdminApiService } from '../../core/admin-api.service';
import { Media } from '../../core/models';
import { Icon } from '../../shared/icon';
import { ToastService } from '../../shared/toast.service';
import { FileDrop } from './file-drop.directive';
import { MediaPicker } from './media-picker';
import { uploadFiles } from './upload';

const ALLOWED_TAGS = new Set([
  'P', 'H2', 'H3', 'H4', 'STRONG', 'B', 'EM', 'I', 'U', 'A', 'UL', 'OL', 'LI',
  'BLOCKQUOTE', 'BR', 'IMG', 'FIGURE', 'FIGCAPTION', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH',
]);
const ALLOWED_ATTRS: Record<string, string[]> = { A: ['href', 'target', 'rel'], IMG: ['src', 'alt'] };

/**
 * Small WYSIWYG editor (contenteditable) that produces plain HTML.
 * Includes an HTML source mode.
 */
@Component({
  selector: 'app-rich-editor',
  imports: [Icon, MediaPicker, FileDrop],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './rich-editor.html',
  styleUrl: './rich-editor.scss',
})
export class RichEditor {
  private api = inject(AdminApiService);
  private toast = inject(ToastService);

  readonly value = model('');

  protected readonly sourceMode = signal(false);
  protected readonly pickerOpen = signal(false);
  /** Number of dropped files still uploading. */
  protected readonly uploading = signal(0);

  private readonly editor = viewChild<ElementRef<HTMLDivElement>>('editor');
  private lastEmitted: string | null = null;
  private savedRange: Range | null = null;
  /** Last pointer position while dragging files, to insert them where they are dropped. */
  private dragPoint: { x: number; y: number } | null = null;

  constructor() {
    // Push external value changes (e.g. post loaded) into the editable area.
    effect(() => {
      const html = this.value();
      const el = this.editor()?.nativeElement;
      if (!el || untracked(this.sourceMode)) return;
      if (html !== this.lastEmitted) {
        el.innerHTML = html;
        this.lastEmitted = html;
      }
    });

    afterNextRender(() => {
      try {
        document.execCommand('defaultParagraphSeparator', false, 'p');
      } catch {
        // Not supported: the browser keeps its default.
      }
    });
  }

  protected onInput() {
    const el = this.editor()?.nativeElement;
    if (!el) return;
    this.lastEmitted = el.innerHTML;
    this.value.set(el.innerHTML);
  }

  protected exec(command: string, arg?: string) {
    this.editor()?.nativeElement.focus();
    document.execCommand(command, false, arg);
    this.onInput();
  }

  protected block(tag: string) {
    this.exec('formatBlock', `<${tag}>`);
  }

  protected link() {
    const url = prompt('Dirección del enlace (https://…):', 'https://');
    if (!url || url === 'https://') return;
    this.exec('createLink', url);
    // Open external links in a new tab.
    this.editor()
      ?.nativeElement.querySelectorAll(`a[href="${CSS.escape(url)}"]`)
      .forEach((a) => {
        if (/^https?:/.test(url)) {
          a.setAttribute('target', '_blank');
          a.setAttribute('rel', 'noopener');
        }
      });
    this.onInput();
  }

  protected openPicker() {
    const selection = window.getSelection();
    this.savedRange = selection && selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
    this.pickerOpen.set(true);
  }

  protected insertImage(media: Media) {
    this.pickerOpen.set(false);
    this.insertMedia([media]);
  }

  protected trackDrag(event: DragEvent) {
    this.dragPoint = { x: event.clientX, y: event.clientY };
  }

  /** Files dropped on the text: upload them and insert them where they were dropped. */
  protected dropFiles(files: File[]) {
    const el = this.editor()?.nativeElement;
    const point = this.dragPoint;
    const range = point ? rangeFromPoint(point.x, point.y) : null;
    this.savedRange = range && el?.contains(range.startContainer) ? range : null;

    this.uploading.update((n) => n + files.length);
    uploadFiles(this.api, this.toast, files).subscribe((uploaded) => {
      this.uploading.update((n) => Math.max(0, n - files.length));
      if (uploaded.length) this.insertMedia(uploaded);
    });
  }

  private insertMedia(list: Media[]) {
    const el = this.editor()?.nativeElement;
    if (!el) return;

    el.focus();
    const selection = window.getSelection();
    if (this.savedRange && el.contains(this.savedRange.commonAncestorContainer) && selection) {
      selection.removeAllRanges();
      selection.addRange(this.savedRange);
    }

    const html = list
      .map((media) =>
        media.is_image
          ? `<figure><img src="${media.url}" alt="${escapeAttr(media.title)}"></figure>`
          : `<p><a href="${media.url}" target="_blank" rel="noopener">${escapeHtml(media.title)}</a></p>`,
      )
      .join('');
    document.execCommand('insertHTML', false, html + '<p><br></p>');
    this.savedRange = null;
    this.onInput();
  }

  protected toggleSource() {
    if (this.sourceMode()) {
      // Back to visual mode: the effect re-renders the editable area.
      this.lastEmitted = null;
      this.sourceMode.set(false);
      queueMicrotask(() => {
        const el = this.editor()?.nativeElement;
        if (el) {
          el.innerHTML = this.value();
          this.lastEmitted = this.value();
        }
      });
    } else {
      this.sourceMode.set(true);
    }
  }

  protected onSourceInput(event: Event) {
    this.value.set((event.target as HTMLTextAreaElement).value);
  }

  /** A web address typed as text becomes a link when it is followed by a space or Enter. */
  protected onKeydown(event: KeyboardEvent) {
    if (event.key !== ' ' && event.key !== 'Enter') return;

    const selection = window.getSelection();
    const node = selection?.anchorNode;
    if (!selection?.isCollapsed || !node || node.nodeType !== Node.TEXT_NODE || node.parentElement?.closest('a')) return;

    const before = (node.textContent ?? '').slice(0, selection.anchorOffset);
    const match = before.match(URL_AT_END);
    if (!match) return;

    const url = match[0].replace(TRAILING_PUNCTUATION, '');
    const start = before.length - match[0].length;
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + url.length);

    const a = createLink(url);
    range.surroundContents(a);

    // Keep typing after the link, not inside it.
    const caret = document.createRange();
    caret.setStartAfter(a);
    caret.collapse(true);
    selection.removeAllRanges();
    selection.addRange(caret);
    this.onInput();
  }

  /** Clean pasted HTML (Word, Google Docs, other websites) down to simple tags. */
  protected onPaste(event: ClipboardEvent) {
    const html = event.clipboardData?.getData('text/html');
    if (!html) {
      // Plain text with web addresses: paste it with the addresses already as links.
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (!URL_ANYWHERE.test(text)) return;

      event.preventDefault();
      document.execCommand('insertHTML', false, linkifyText(text));
      this.onInput();
      return;
    }

    event.preventDefault();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    clean(doc.body);
    document.execCommand('insertHTML', false, doc.body.innerHTML);
    this.onInput();
  }
}

function clean(node: Element) {
  for (const child of Array.from(node.children)) {
    clean(child);

    if (['SCRIPT', 'STYLE', 'META', 'LINK', 'IFRAME', 'OBJECT'].includes(child.tagName)) {
      child.remove();
      continue;
    }

    if (!ALLOWED_TAGS.has(child.tagName)) {
      // Unwrap: keep the text and children, drop the tag (span, font, div, h1...).
      const replacement = child.tagName === 'DIV' || child.tagName === 'H1' ? document.createElement('p') : null;
      if (replacement) {
        replacement.append(...Array.from(child.childNodes));
        child.replaceWith(replacement);
      } else {
        child.replaceWith(...Array.from(child.childNodes));
      }
      continue;
    }

    const allowed = ALLOWED_ATTRS[child.tagName] ?? [];
    for (const attr of Array.from(child.attributes)) {
      if (!allowed.includes(attr.name) || /^\s*javascript:/i.test(attr.value)) {
        child.removeAttribute(attr.name);
      }
    }
  }
}

const URL_PATTERN = String.raw`(?:https?:\/\/|www\.)[^\s<>"']+`;
const URL_AT_END = new RegExp(`${URL_PATTERN}$`, 'i');
const URL_ANYWHERE = new RegExp(URL_PATTERN, 'i');
const TRAILING_PUNCTUATION = /[.,;:!?)]+$/;

function createLink(text: string): HTMLAnchorElement {
  const a = document.createElement('a');
  a.href = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
}

/** Escape plain text and turn the web addresses in it into links (line breaks kept). */
function linkifyText(text: string): string {
  let html = '';
  let last = 0;
  for (const match of text.matchAll(new RegExp(URL_PATTERN, 'gi'))) {
    const url = match[0].replace(TRAILING_PUNCTUATION, '');
    const href = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    html += escapeHtml(text.slice(last, match.index)) + `<a href="${escapeAttr(href)}" target="_blank" rel="noopener">${escapeHtml(url)}</a>`;
    last = match.index! + url.length;
  }
  return (html + escapeHtml(text.slice(last))).replace(/\r?\n/g, '<br>');
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

function escapeAttr(text: string) {
  return escapeHtml(text).replace(/'/g, '&#39;');
}

/** Caret position under the pointer (Chrome/Edge/Safari and Firefox APIs). */
function rangeFromPoint(x: number, y: number): Range | null {
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  if (doc.caretRangeFromPoint) return doc.caretRangeFromPoint(x, y);

  const pos = doc.caretPositionFromPoint?.(x, y);
  if (!pos) return null;
  const range = document.createRange();
  range.setStart(pos.offsetNode, pos.offset);
  range.collapse(true);
  return range;
}
