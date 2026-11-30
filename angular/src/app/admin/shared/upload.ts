import { EMPTY, Observable, catchError, concatMap, from, toArray } from 'rxjs';
import { AdminApiService } from '../../core/admin-api.service';
import { Media } from '../../core/models';
import { ToastService } from '../../shared/toast.service';
import { errorMessage } from './errors';

/**
 * Uploads the files one after another to the media library.
 * Files that fail are reported with a toast and skipped; emits the ones that were uploaded.
 */
export function uploadFiles(api: AdminApiService, toast: ToastService, files: File[]): Observable<Media[]> {
  return from(files).pipe(
    concatMap((file) =>
      api.upload(file).pipe(
        catchError((e) => {
          toast.error(`${file.name}: ${errorMessage(e, 'no se pudo subir.')}`);
          return EMPTY;
        }),
      ),
    ),
    toArray(),
  );
}
