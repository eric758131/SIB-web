import { Directive, input, output, signal } from '@angular/core';

/**
 * Turns the host into a drop zone for files dragged from the computer.
 * While files are dragged over it the host gets the `is-drop-target` class.
 * Text or elements dragged inside the page are ignored.
 */
@Directive({
  selector: '[appFileDrop]',
  exportAs: 'fileDrop',
  host: {
    '[class.is-drop-target]': 'over()',
    '(dragenter)': 'onEnter($event)',
    '(dragover)': 'onOver($event)',
    '(dragleave)': 'onLeave($event)',
    '(drop)': 'onDrop($event)',
  },
})
export class FileDrop {
  /** 'image' keeps only images; 'any' accepts every file. */
  readonly appFileDrop = input<'image' | 'any' | ''>('any');
  readonly disabled = input(false, { alias: 'fileDropDisabled' });
  readonly filesDropped = output<File[]>();

  readonly over = signal(false);
  /** dragenter/dragleave also fire for children; count them to know when the pointer really left. */
  private depth = 0;

  protected onEnter(event: DragEvent) {
    if (!this.accepts(event)) return;
    event.preventDefault();
    this.depth++;
    this.over.set(true);
  }

  protected onOver(event: DragEvent) {
    if (!this.accepts(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  }

  protected onLeave(event: DragEvent) {
    if (!this.accepts(event)) return;
    this.depth = Math.max(0, this.depth - 1);
    if (!this.depth) this.over.set(false);
  }

  protected onDrop(event: DragEvent) {
    if (!this.accepts(event)) return;
    event.preventDefault();
    event.stopPropagation();
    this.depth = 0;
    this.over.set(false);

    const imagesOnly = this.appFileDrop() === 'image';
    const files = Array.from(event.dataTransfer?.files ?? []).filter((f) => !imagesOnly || f.type.startsWith('image/'));
    if (files.length) this.filesDropped.emit(files);
  }

  private accepts(event: DragEvent) {
    return !this.disabled() && !!event.dataTransfer?.types.includes('Files');
  }
}
