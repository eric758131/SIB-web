import { ChangeDetectionStrategy, Component, OnInit, inject, input, output, signal } from '@angular/core';
import { concatMap, from, toArray } from 'rxjs';
import { AdminApiService } from '../../core/admin-api.service';
import { Media } from '../../core/models';
import { Icon } from '../../shared/icon';
import { errorMessage } from './errors';
import { FileDrop } from './file-drop.directive';

/** Modal to pick an existing file from the media library or upload a new one. */
@Component({
  selector: 'app-media-picker',
  imports: [Icon, FileDrop],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="a-modal-backdrop" (click)="closed.emit()">
      <div class="a-modal a-modal--wide picker" role="dialog" aria-modal="true" aria-labelledby="media-title" (click)="$event.stopPropagation()"
        [appFileDrop]="imagesOnly() ? 'image' : 'any'" [fileDropDisabled]="uploading()" (filesDropped)="uploadList($event)">
        <div class="drop-hint" aria-hidden="true"><app-icon name="upload" [size]="28" /> Suelta los archivos para subirlos</div>
        <header>
          <h2 id="media-title">{{ title() }}</h2>
          <button type="button" class="a-icon-btn" aria-label="Cerrar" (click)="closed.emit()"><app-icon name="close" /></button>
        </header>

        <div class="body">
          <div class="a-toolbar">
            <label class="btn btn--sm upload">
              <app-icon name="upload" [size]="16" /> {{ uploading() ? 'Subiendo…' : multiple() ? 'Subir archivos' : 'Subir archivo' }}
              <input type="file" [accept]="imagesOnly() ? 'image/*' : 'image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx'" [multiple]="multiple()" (change)="upload($event)" [disabled]="uploading()" hidden />
            </label>
            <form (submit)="$event.preventDefault(); search(q.value)">
              <input #q type="search" class="input" placeholder="Buscar en medios…" aria-label="Buscar en medios" />
            </form>
          </div>

          @if (error()) {
            <div class="alert alert--error">{{ error() }}</div>
          }

          @if (loading()) {
            <div class="spinner"></div>
          } @else {
            <div class="grid">
              @for (m of items(); track m.id) {
                <button type="button" class="item" [class.is-picked]="isPicked(m)" [title]="m.title" [attr.aria-pressed]="multiple() ? isPicked(m) : null" (click)="pick(m)">
                  @if (multiple() && isPicked(m)) {
                    <span class="check">{{ pickedIndex(m) + 1 }}</span>
                  }
                  @if (m.is_image) {
                    <img [src]="m.url" [alt]="m.title" loading="lazy" />
                  } @else {
                    <span class="file"><app-icon name="file" [size]="32" /> {{ m.title }}</span>
                  }
                </button>
              } @empty {
                <p class="a-empty">No hay archivos.</p>
              }
            </div>

            @if (lastPage() > 1) {
              <div class="a-pagination">
                <span>Página {{ page() }} de {{ lastPage() }}</span>
                <div>
                  <button type="button" class="btn btn--outline btn--sm" [disabled]="page() <= 1" (click)="load(page() - 1)">Anterior</button>
                  <button type="button" class="btn btn--outline btn--sm" [disabled]="page() >= lastPage()" (click)="load(page() + 1)">Siguiente</button>
                </div>
              </div>
            }
          }
        </div>

        @if (multiple()) {
          <footer class="picker-footer">
            <span>{{ picked().length ? picked().length + ' seleccionada' + (picked().length === 1 ? '' : 's') : 'Haz clic en las imágenes para seleccionarlas' }}</span>
            <div>
              <button type="button" class="btn btn--ghost btn--sm" (click)="closed.emit()">Cancelar</button>
              <button type="button" class="btn btn--sm" [disabled]="!picked().length" (click)="selectedMany.emit(picked())">
                <app-icon name="plus" [size]="16" /> Agregar {{ picked().length || '' }}
              </button>
            </div>
          </footer>
        }
      </div>
    </div>
  `,
  styles: `
    .upload { cursor: pointer; }
    .picker { position: relative; }
    .drop-hint {
      position: absolute;
      inset: 0;
      z-index: 5;
      display: none;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 0.6rem;
      border: 3px dashed var(--c-primary);
      border-radius: inherit;
      background: rgba(236, 243, 241, 0.95);
      color: var(--c-primary-dark);
      font-size: 1.05rem;
      font-weight: 700;
      pointer-events: none;
    }
    .picker.is-drop-target .drop-hint { display: flex; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 0.6rem; }
    .item {
      position: relative;
      aspect-ratio: 1;
      padding: 0;
      border: 2px solid transparent;
      border-radius: 6px;
      overflow: hidden;
      background: var(--c-soft);
      cursor: pointer;
      &:hover, &:focus-visible { border-color: var(--c-primary); }
      &.is-picked { border-color: var(--c-primary); box-shadow: 0 0 0 3px rgba(37, 142, 111, 0.25); img { opacity: 0.85; } }
      img { width: 100%; height: 100%; object-fit: cover; }
    }
    .check {
      position: absolute;
      top: 6px;
      right: 6px;
      display: grid;
      place-items: center;
      width: 24px;
      height: 24px;
      border-radius: 50%;
      background: var(--c-primary);
      color: #fff;
      font-size: 0.75rem;
      font-weight: 800;
      box-shadow: 0 0 0 2px #fff;
    }
    .picker-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
      flex-wrap: wrap;
      padding: 0.9rem 1.25rem;
      border-top: 1px solid #edf1f0;
      font-size: 0.88rem;
      color: #6b7270;
      div { display: flex; gap: 0.5rem; }
    }
    .file { display: flex; flex-direction: column; align-items: center; gap: 0.4rem; padding: 0.5rem; font-size: 0.75rem; color: var(--c-heading); word-break: break-word; }
  `,
})
export class MediaPicker implements OnInit {
  private api = inject(AdminApiService);

  readonly title = input('Seleccionar imagen');
  readonly imagesOnly = input(true);
  /** Select several files and confirm with a button (emits `selectedMany`). */
  readonly multiple = input(false);
  readonly selected = output<Media>();
  readonly selectedMany = output<Media[]>();

  protected readonly picked = signal<Media[]>([]);
  readonly closed = output<void>();

  protected readonly items = signal<Media[]>([]);
  protected readonly loading = signal(true);
  protected readonly uploading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly page = signal(1);
  protected readonly lastPage = signal(1);
  private query = '';

  ngOnInit() {
    this.load(1);
  }

  protected pick(m: Media) {
    if (!this.multiple()) {
      this.selected.emit(m);
      return;
    }
    this.picked.update((list) => (list.some((x) => x.id === m.id) ? list.filter((x) => x.id !== m.id) : [...list, m]));
  }

  protected isPicked(m: Media) {
    return this.picked().some((x) => x.id === m.id);
  }

  protected pickedIndex(m: Media) {
    return this.picked().findIndex((x) => x.id === m.id);
  }

  protected search(q: string) {
    this.query = q.trim();
    this.load(1);
  }

  protected load(page: number) {
    this.loading.set(true);
    this.api.media({ type: this.imagesOnly() ? 'image' : undefined, q: this.query, page }).subscribe({
      next: (res) => {
        this.items.set(res.data);
        this.page.set(res.meta.current_page);
        this.lastPage.set(res.meta.last_page);
        this.loading.set(false);
      },
      error: (e) => {
        this.error.set(errorMessage(e));
        this.loading.set(false);
      },
    });
  }

  protected upload(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    this.uploadList(files);
  }

  protected uploadList(files: File[]) {
    if (!files.length) return;

    this.uploading.set(true);
    this.error.set(null);

    // One by one; in multi-select mode the uploaded files are added to the selection.
    from(files)
      .pipe(concatMap((file) => this.api.upload(file)), toArray())
      .subscribe({
        next: (uploaded) => {
          this.uploading.set(false);
          if (!this.multiple()) {
            this.selected.emit(uploaded[0]);
            return;
          }
          this.items.update((list) => [...uploaded, ...list]);
          this.picked.update((list) => [...list, ...uploaded]);
        },
        error: (e) => {
          this.uploading.set(false);
          this.error.set(errorMessage(e, 'No se pudo subir el archivo.'));
          if (this.multiple()) this.load(1);
        },
      });
  }
}
