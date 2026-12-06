import { Component, DestroyRef, OnInit, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  DOCUMENT_ACCEPT,
  DoctorDocument,
  DoctorDocumentSlot,
  DoctorDocumentStatus,
  DoctorProfileService,
  documentFileProblem
} from '../../../../core/services/doctor-profile.service';
import { DialogService } from '../../../../core/services/dialog.service';
import { TPipe } from '../../../../core/i18n/t.pipe';
import { CanManageDirective } from '../../../../shared/directives/can-manage.directive';
import { CairoDatePipe } from '../../../../shared/utils/cairo-time.util';
import { apiErrorText } from '../../../../shared/utils/api-error.util';

const IMAGE_TYPES = new Set(['jpg', 'jpeg', 'png']);

/**
 * The three verification papers — syndicate card, certificates, national ID —
 * kept on the doctor's record instead of in a WhatsApp chat. The same papers
 * the doctor (or their clinic) uploads in Partner, so everyone sees one set.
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

  doctorId = input.required<number>();
  /** After any save, review or delete: the header's "papers 2/3" follows. */
  changed = output<void>();

  readonly accept = DOCUMENT_ACCEPT;

  slots = signal<DoctorDocumentSlot[]>([]);
  loading = signal(true);
  failed = signal(false);
  /** Document id → object URL of its image, for the inline preview. */
  previews = signal<Record<number, string>>({});
  /** Document ids being opened, reviewed or deleted. */
  busy = signal<ReadonlySet<number>>(new Set());

  // ───── save dialog
  saving = signal<DoctorDocumentSlot | null>(null);
  sFile = signal<File | null>(null);
  sStatus = signal<DoctorDocumentStatus>('verified');
  sReason = signal('');
  sError = signal<string | null>(null);
  sSending = signal(false);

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
      const doc = slot.document;
      if (!doc || !this.isImage(doc)) continue;
      keep.add(doc.id);
      if (this.previews()[doc.id]) continue;
      this.svc.fetchFile(doc.file_url).subscribe({
        next: blob => this.previews.update(m => ({ ...m, [doc.id]: URL.createObjectURL(blob) })),
        error: () => { /* the card still offers Open */ }
      });
    }
    // A replaced or deleted paper's old preview is not coming back.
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

  // ───────────────────────────────────────────────── saving

  openSave(slot: DoctorDocumentSlot) {
    this.saving.set(slot);
    this.sFile.set(null);
    this.sStatus.set('verified');
    this.sReason.set('');
    this.sError.set(null);
  }

  closeSave() {
    if (!this.sSending()) this.saving.set(null);
  }

  pickFile(input: HTMLInputElement) {
    const file = input.files?.[0] ?? null;
    input.value = '';
    if (!file) return;
    const problem = documentFileProblem(file);
    if (problem) {
      this.sFile.set(null);
      this.sError.set(`doctor_page.papers.file_${problem}`);
      return;
    }
    this.sError.set(null);
    this.sFile.set(file);
  }

  async save() {
    const slot = this.saving();
    const file = this.sFile();
    if (!slot || !file) { this.sError.set('doctor_page.papers.pick_file'); return; }
    const reason = this.sReason().trim();
    if (this.sStatus() === 'rejected' && !reason) { this.sError.set('doctor_page.papers.reason_required'); return; }

    // Saving the same type again replaces the old file for good.
    if (slot.document) {
      const ok = await this.dialog.confirm({
        title: 'doctor_page.papers.replace_title',
        text: 'doctor_page.papers.replace_text',
        params: { name: slot.document.file_name || slot.document_type_label },
        icon: 'warning',
        confirmText: 'doctor_page.papers.replace_confirm'
      });
      if (!ok) return;
    }

    this.sSending.set(true);
    this.sError.set(null);
    this.svc.saveDocument(this.doctorId(), {
      document_type: slot.document_type,
      file,
      status: this.sStatus(),
      ...(this.sStatus() === 'rejected' ? { rejection_reason: reason } : {})
    }).subscribe({
      next: () => {
        this.sSending.set(false);
        this.saving.set(null);
        this.dialog.toast('success', 'doctor_page.papers.saved');
        this.afterChange();
      },
      error: (err: HttpErrorResponse) => {
        this.sSending.set(false);
        this.sError.set(apiErrorText(err, 'doctor_page.papers.save_failed'));
      }
    });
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
