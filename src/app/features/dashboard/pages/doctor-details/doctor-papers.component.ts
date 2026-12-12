import { Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  DOCUMENT_ACCEPT,
  DoctorDocument,
  DoctorDocumentSlot,
  DoctorDocumentStatus,
  DoctorProfileService,
  documentFileProblem,
  slotFiles,
  slotMax,
  slotRequired
} from '../../../../core/services/doctor-profile.service';
import { DialogService } from '../../../../core/services/dialog.service';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { TPipe } from '../../../../core/i18n/t.pipe';
import { CanManageDirective } from '../../../../shared/directives/can-manage.directive';
import { CairoDatePipe } from '../../../../shared/utils/cairo-time.util';
import { apiErrorText } from '../../../../shared/utils/api-error.util';

const IMAGE_TYPES = new Set(['jpg', 'jpeg', 'png']);

/**
 * The verification papers — syndicate card, certificates, national ID, and
 * the optional clinic licence — kept on the doctor's record instead of in a
 * WhatsApp chat. The same papers the doctor (or their clinic) uploads in
 * Partner, so everyone sees one set.
 *
 * A paper can hold several files (two sides of a card, several certificates),
 * up to the slot's `max_files`. Each file is reviewed and deleted on its own;
 * adding files never replaces the ones already there.
 *
 * Files are `/files/` references that need the Bearer token: images are
 * fetched and shown from an object URL, PDFs open the same way in a new tab.
 */
@Component({
  selector: 'app-doctor-papers',
  standalone: true,
  imports: [CommonModule, TPipe, CanManageDirective, CairoDatePipe],
  templateUrl: './doctor-papers.component.html',
  styleUrls: ['../../../../shared/ui/dash-kit.css', './doctor-details.css']
})
export class DoctorPapersComponent implements OnInit {
  private svc = inject(DoctorProfileService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);

  doctorId = input.required<number>();
  /** After any save, review or delete: the header's "papers 2/3" follows. */
  changed = output<void>();

  readonly accept = DOCUMENT_ACCEPT;
  readonly files = slotFiles;
  readonly max = slotMax;
  readonly required = slotRequired;

  slots = signal<DoctorDocumentSlot[]>([]);
  loading = signal(true);
  failed = signal(false);
  /** Document id → object URL of its image, for the inline preview. */
  previews = signal<Record<number, string>>({});
  /** Document ids being opened, reviewed or deleted. */
  busy = signal<ReadonlySet<number>>(new Set());

  // ───── add-files dialog
  saving = signal<DoctorDocumentSlot | null>(null);
  sFiles = signal<File[]>([]);
  sStatus = signal<DoctorDocumentStatus>('verified');
  sReason = signal('');
  /** Problems with the whole save, shown at the top. */
  sError = signal<string | null>(null);
  /** Problems with the picked files (type, size, the type's limit), under the picker. */
  sPickErrors = signal<string[]>([]);
  sSending = signal(false);

  /** How many more files the open slot takes. */
  room = computed(() => {
    const slot = this.saving();
    return slot ? Math.max(0, slotMax(slot) - slotFiles(slot).length) : 0;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.revokeAll());
  }

  ngOnInit() { this.load(); }

  load() {
    this.loading.set(true);
    this.svc.documents(this.doctorId()).subscribe({
      next: slots => {
        this.slots.set(slots ?? []);
        this.loading.set(false);
        this.failed.set(false);
        this.loadPreviews();
      },
      error: () => { this.loading.set(false); this.failed.set(true); }
    });
  }

  isFull(slot: DoctorDocumentSlot): boolean {
    return slotFiles(slot).length >= slotMax(slot);
  }

  isImage(doc: DoctorDocument): boolean {
    return IMAGE_TYPES.has((doc.file_type ?? '').toLowerCase());
  }

  sizeLabel(bytes: number | null): string {
    if (!bytes) return '';
    return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  statusClass(s: DoctorDocumentStatus): string {
    return s === 'verified' ? 'green' : s === 'rejected' ? 'red' : 'amber';
  }

  // ───────────────────────────────────────────────── viewing

  private loadPreviews() {
    const keep = new Set<number>();
    for (const slot of this.slots()) {
      for (const doc of slotFiles(slot)) {
        if (!this.isImage(doc)) continue;
        keep.add(doc.id);
        if (this.previews()[doc.id]) continue;
        this.svc.fetchFile(doc.file_url).subscribe({
          next: blob => this.previews.update(m => ({ ...m, [doc.id]: URL.createObjectURL(blob) })),
          error: () => { /* the tile still offers Open */ }
        });
      }
    }
    // A deleted file's old preview is not coming back.
    const stale = Object.entries(this.previews()).filter(([id]) => !keep.has(Number(id)));
    if (stale.length) {
      stale.forEach(([, url]) => URL.revokeObjectURL(url));
      this.previews.update(m => Object.fromEntries(Object.entries(m).filter(([id]) => keep.has(Number(id)))));
    }
  }

  private revokeAll() {
    Object.values(this.previews()).forEach(url => URL.revokeObjectURL(url));
  }

  /** `download` saves it under its own name; otherwise it opens in a new tab. */
  open(doc: DoctorDocument, download = false) {
    if (this.busy().has(doc.id)) return;
    this.setBusy(doc.id, true);
    this.svc.fetchFile(doc.file_url).subscribe({
      next: raw => {
        this.setBusy(doc.id, false);
        // A server answering octet-stream would make the tab download the PDF
        // instead of showing it, so the type is set from the file's own.
        const blob = raw.type && raw.type !== 'application/octet-stream' ? raw : new Blob([raw], { type: mimeOf(doc) });
        const href = URL.createObjectURL(blob);
        if (download) {
          const a = document.createElement('a');
          a.href = href;
          a.download = doc.file_name || `${doc.document_type}.${doc.file_type || 'bin'}`;
          a.click();
        } else {
          window.open(href, '_blank', 'noopener');
        }
        setTimeout(() => URL.revokeObjectURL(href), 60_000);
      },
      error: () => {
        this.setBusy(doc.id, false);
        this.dialog.error('doctor_page.papers.open_failed', 'dialog.try_again');
      }
    });
  }

  // ───────────────────────────────────────────────── adding files

  openSave(slot: DoctorDocumentSlot) {
    if (this.isFull(slot)) return;
    this.saving.set(slot);
    this.sFiles.set([]);
    this.sStatus.set('verified');
    this.sReason.set('');
    this.sError.set(null);
    this.sPickErrors.set([]);
  }

  closeSave() {
    if (!this.sSending()) this.saving.set(null);
  }

  /**
   * Adds the picked files to the selection: a wrong type or an oversized file
   * is left out with a line saying why, and nothing past the slot's room is
   * kept, so the request never asks for more than the server allows.
   */
  pickFiles(input: HTMLInputElement) {
    const picked = Array.from(input.files ?? []);
    input.value = '';
    if (!picked.length) return;
    const problems: string[] = [];
    const next = [...this.sFiles()];
    for (const file of picked) {
      const problem = documentFileProblem(file);
      if (problem) {
        problems.push(`${file.name}: ${this.i18n.translate(`doctor_page.papers.file_${problem}`)}`);
        continue;
      }
      if (next.some(f => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified)) continue;
      next.push(file);
    }
    const room = this.room();
    if (next.length > room) {
      problems.push(this.i18n.translate('doctor_page.papers.too_many', { max: slotMax(this.saving()!), left: room }));
      next.length = room;
    }
    this.sFiles.set(next);
    this.sPickErrors.set(problems);
    this.sError.set(null);
  }

  unpick(index: number) {
    this.sFiles.update(list => list.filter((_, i) => i !== index));
    this.sPickErrors.set([]);
  }

  save() {
    const slot = this.saving();
    const files = this.sFiles();
    if (!slot || !files.length) { this.sPickErrors.set([this.i18n.translate('doctor_page.papers.pick_file')]); return; }
    const reason = this.sReason().trim();
    if (this.sStatus() === 'rejected' && !reason) { this.sError.set('doctor_page.papers.reason_required'); return; }

    this.sSending.set(true);
    this.sError.set(null);
    this.sPickErrors.set([]);
    this.svc.saveDocuments(this.doctorId(), {
      document_type: slot.document_type,
      files,
      status: this.sStatus(),
      ...(this.sStatus() === 'rejected' ? { rejection_reason: reason } : {})
    }).subscribe({
      next: updated => {
        this.sSending.set(false);
        this.saving.set(null);
        this.dialog.toast('success', 'doctor_page.papers.saved_n', { count: files.length });
        // The answer is the whole slot: swap it in place. Anything else, read the list again.
        if (updated && updated.document_type === slot.document_type && Array.isArray(updated.documents)) {
          this.slots.update(list => list.map(s => s.document_type === updated.document_type ? updated : s));
          this.loadPreviews();
          this.changed.emit();
        } else {
          this.afterChange();
        }
      },
      error: (err: HttpErrorResponse) => {
        this.sSending.set(false);
        const onFiles = this.fileErrors(err, files);
        if (onFiles.length) this.sPickErrors.set(onFiles);
        else this.sError.set(apiErrorText(err, 'doctor_page.papers.save_failed'));
      }
    });
  }

  /**
   * A 422's messages about the files: `files` (the type's limit) as written,
   * `files.N` with the name of the file it is about.
   */
  private fileErrors(err: HttpErrorResponse, files: File[]): string[] {
    const errors = err?.status === 422 ? err.error?.errors : null;
    if (!errors || typeof errors !== 'object') return [];
    const out: string[] = [];
    for (const [key, value] of Object.entries(errors as Record<string, unknown>)) {
      const m = /^files(?:\[\])?(?:\.(\d+))?$/.exec(key);
      if (!m) continue;
      const text = Array.isArray(value) ? value[0] : value;
      if (typeof text !== 'string' || !text.trim()) continue;
      const file = m[1] !== undefined ? files[Number(m[1])] : null;
      out.push(file ? `${file.name}: ${text}` : text);
    }
    return out;
  }

  // ───────────────────────────────────────────────── reviewing

  async review(doc: DoctorDocument, status: DoctorDocumentStatus) {
    let reason: string | undefined;
    if (status === 'rejected') {
      const typed = await this.dialog.prompt({
        title: 'doctor_page.papers.reject_title',
        text: 'doctor_page.papers.reject_text',
        placeholder: 'doctor_page.papers.reason_placeholder',
        inputType: 'textarea',
        confirmText: 'doctor_page.papers.reject'
      });
      if (typed === null) return;
      reason = typed.trim();
      if (!reason) { this.dialog.error('doctor_page.papers.reason_required'); return; }
    }
    this.setBusy(doc.id, true);
    this.svc.reviewDocument(this.doctorId(), doc.id, { status, ...(reason ? { rejection_reason: reason } : {}) }).subscribe({
      next: () => {
        this.setBusy(doc.id, false);
        this.dialog.toast('success', 'doctor_page.papers.reviewed');
        this.afterChange();
      },
      error: (err: HttpErrorResponse) => {
        this.setBusy(doc.id, false);
        this.dialog.error('doctor_page.papers.review_failed', apiErrorText(err, 'dialog.try_again'));
      }
    });
  }

  async remove(doc: DoctorDocument) {
    const ok = await this.dialog.confirm({
      title: 'doctor_page.papers.delete_title',
      text: 'doctor_page.papers.delete_text',
      params: { name: doc.file_name || doc.document_type_label },
      icon: 'warning',
      confirmText: 'doctor_page.papers.delete',
      danger: true
    });
    if (!ok) return;
    this.setBusy(doc.id, true);
    this.svc.deleteDocument(this.doctorId(), doc.id).subscribe({
      next: () => {
        this.setBusy(doc.id, false);
        this.dialog.toast('success', 'doctor_page.papers.deleted');
        this.afterChange();
      },
      error: (err: HttpErrorResponse) => {
        this.setBusy(doc.id, false);
        this.dialog.error('doctor_page.papers.delete_failed', apiErrorText(err, 'dialog.try_again'));
      }
    });
  }

  private afterChange() {
    this.load();
    this.changed.emit();
  }

  private setBusy(id: number, on: boolean) {
    const next = new Set(this.busy());
    if (on) next.add(id); else next.delete(id);
    this.busy.set(next);
  }
}

function mimeOf(doc: DoctorDocument): string {
  const t = (doc.file_type ?? '').toLowerCase();
  if (t === 'pdf') return 'application/pdf';
  if (t === 'png') return 'image/png';
  if (t === 'jpg' || t === 'jpeg') return 'image/jpeg';
  return 'application/octet-stream';
}
