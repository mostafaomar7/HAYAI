import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HD_SNAPSHOT_TYPES, HdDoctorAiNote, HdSnapshot, HdSnapshotType, hdErrorCode, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { HdPage } from '../hd-shared';

const MIN = 15;
const MAX = 500;

type BgType = 'doctor_ai_note' | HdSnapshotType;
const TYPES: BgType[] = ['doctor_ai_note', ...HD_SNAPSHOT_TYPES];
/** Snapshots with a file: the issued report PDF, the prescription file. */
const WITH_FILE: BgType[] = ['report', 'prescription'];

/** A record value as rows to draw, read only. */
interface RecRow { key: string; text?: string; rows?: RecRow[][]; list?: RecRow[] }

/**
 * P2 H + P3 L/M/N: a logged read of ONE doctor-AI answer, or one saved
 * review, report, statement or prescription of a doctor whose membership
 * ended, by a super admin. There is no
 * list on purpose: the id comes from the complaint, the doctor or the audit
 * trail. The reason goes in the POST body (never a URL). The answer is kept
 * only while the drawer is open: closing it drops it, and there is no copy
 * button.
 */
@Component({
  selector: 'app-hd-break-glass',
  standalone: true,
  imports: [CommonModule, TPipe],
  template: `
    <div class="page-container">
      <div class="card">
        <div class="card-head">
          <div>
            <h2>{{ 'hd.bg.title' | t }}</h2>
            <p class="sub">{{ 'hd.bg.subtitle' | t }}</p>
          </div>
        </div>
        <div class="section" data-panel="break-glass">
          @if (!access.isSuperAdmin()) {
            <div class="notice warn" data-note="super-only">{{ 'hd.bg.super_only' | t }}</div>
          } @else {
            <div class="notice danger" data-note="warning">
              <strong>{{ 'hd.bg.warning_title' | t }}</strong>
              <ul class="plain-list">
                <li>{{ 'hd.bg.w1' | t }}</li>
                <li>{{ 'hd.bg.w2' | t }}</li>
                <li>{{ 'hd.bg.w3' | t }}</li>
                <li>{{ 'hd.bg.w4' | t }}</li>
              </ul>
            </div>
            <div class="form-row" style="margin-top:14px">
            <div class="form-group" style="max-width:320px">
              <label>{{ 'hd.bg.type' | t }} <span class="req">*</span></label>
              <select data-f="type" (change)="setType($any($event.target).value)">
                @for (k of types; track k) { <option [value]="k" [selected]="type() === k">{{ ('hd.bg.t.' + k) | t }}</option> }
              </select>
            </div>
            <div class="form-group" style="max-width:260px">
              <label>{{ (type() === 'doctor_ai_note' ? 'hd.bg.note_id' : 'hd.bg.record_id') | t }} <span class="req">*</span></label>
              <input type="number" min="1" dir="ltr" data-f="note_id" [value]="noteId()" (input)="noteId.set($any($event.target).value)" />
              @if (errors()['id']; as e) { <span class="field-error" data-err="id">{{ e | t }}</span> } @else { <span class="hint">{{ (type() === 'doctor_ai_note' ? 'hd.bg.note_id_hint' : 'hd.bg.record_id_hint') | t }}</span> }
            </div>
            </div>
            <div class="form-group">
              <label>{{ 'hd.bg.reason' | t }} <span class="req">*</span></label>
              <textarea rows="3" [attr.maxlength]="max" data-f="reason" [value]="reason()" (input)="reason.set($any($event.target).value)"></textarea>
              <span class="hint" [class.warn-num]="reasonLen() > 0 && reasonLen() < min">{{ 'hd.bg.reason_count' | t : { n: reasonLen(), min: min, max: max } }}</span>
              @if (reasonHint()) { <span class="hint" data-hint="reason">{{ reasonHint() }}</span> }
              @if (errors()['reason']; as e) { <span class="field-error" data-err="reason">{{ e | t }}</span> }
            </div>
            <label class="checkbox">
              <input type="checkbox" data-f="understand" [checked]="understood()" (change)="understood.set($any($event.target).checked)" />
              {{ 'hd.bg.understand' | t }} {{ 'hd.bg.patient_sees' | t }}
            </label>
            @if (limited(); as n) { <div class="notice warn" style="margin-top:10px" data-error="rate">{{ 'hd.bg.too_many' | t : { n: n } }}</div> }
            @if (denied(); as d) { <div class="notice error" style="margin-top:10px" data-error="denied">{{ d | t }}</div> }
            <div class="action-bar" style="margin-top:14px">
              <button class="btn-danger" data-act="break-glass" [disabled]="!ready() || busy()" (click)="submit()">{{ (busy() ? 'common.loading' : (type() === 'doctor_ai_note' ? 'hd.bg.open' : 'hd.bg.open_record')) | t }}</button>
            </div>
          }
        </div>
      </div>
    </div>

    @if (note(); as n) {
      <div class="modal-backdrop" (click)="close()">
        <div class="modal wide" style="max-width:860px" (click)="$event.stopPropagation()" data-drawer="ai-note" (copy)="$event.preventDefault()">
          <div class="modal-head">
            <h3>{{ 'hd.bg.answer' | t }} <span class="mono-key" dir="ltr">#{{ n.id }}</span></h3>
            <button class="modal-close" (click)="close()">×</button>
          </div>
          <div class="modal-body">
            <div class="notice info" data-note="audited">{{ 'hd.bg.audited' | t }}</div>
            @if (n.hidden_from_doctor) {
              <div class="notice warn" data-note="hidden-from-doctor">{{ ('hd.bg.hidden.' + (n.hidden_from_doctor_reason || 'other')) | t }}</div>
            }
            <dl class="kv" data-meta>
              <dt>{{ 'hd.co.request' | t }}</dt><dd><bdi dir="ltr">#{{ n.care_request_id }}</bdi></dd>
              <dt>{{ 'hd.bg.membership' | t }}</dt><dd><bdi dir="ltr">{{ n.care_membership_id ? '#' + n.care_membership_id : '—' }}</bdi></dd>
              <dt>{{ 'hd.bg.doctor_user' | t }}</dt><dd><bdi dir="ltr">{{ n.doctor_user_id ? '#' + n.doctor_user_id : '—' }}</bdi></dd>
              <dt>{{ 'hd.bg.patient' | t }}</dt><dd><bdi dir="ltr">{{ n.patient_id ? '#' + n.patient_id : '—' }}</bdi></dd>
              <dt>{{ 'hd.bg.created' | t }}</dt><dd><bdi dir="ltr">{{ when(n.created_at) }}</bdi></dd>
              @if (n.prompt_key) { <dt>{{ 'hd.bg.prompt' | t }}</dt><dd class="mono-key" dir="ltr">{{ n.prompt_key }}</dd> }
            </dl>
            @if (n.question) {
              <h4 class="sub-h">{{ 'hd.bg.question' | t }}</h4>
              <p class="ai-text" [attr.dir]="n.language === 'ar' ? 'rtl' : 'ltr'" data-question>{{ n.question }}</p>
            }
            <h4 class="sub-h">{{ 'hd.bg.answer' | t }} @if (n.is_ai) { <span class="pill pill-planned">{{ n.label || 'AI' }}</span> }</h4>
            @if (n.notice) { <p class="hint">{{ n.notice }}</p> }
            <p class="ai-text" [attr.dir]="n.language === 'ar' ? 'rtl' : 'ltr'" data-answer style="white-space:pre-wrap;user-select:none">{{ n.answer }}</p>
            @if (n.sections?.length) {
              <h4 class="sub-h">{{ 'hd.bg.sections' | t }}</h4>
              <ul class="plain-list" data-sections>
                @for (s of n.sections; track s.key) {
                  <li>{{ s.label || s.key }} @if (s.as_of) { · <bdi dir="ltr">{{ when(s.as_of) }}</bdi> } @if (s.cut) { · {{ 'hd.bg.cut' | t }} }</li>
                }
              </ul>
            }
            @if (n.missing_information?.length) {
              <h4 class="sub-h">{{ 'hd.bg.missing' | t }}</h4>
              <ul class="plain-list">@for (m of n.missing_information; track $index) { <li>{{ m }}</li> }</ul>
            }
          </div>
          <div class="modal-foot">
            <span style="flex:1"></span>
            <button class="btn-secondary" data-act="close-note" (click)="close()">{{ 'common.close' | t }}</button>
          </div>
        </div>
      </div>
    }
    @if (snap(); as sn) {
      <div class="modal-backdrop" (click)="close()">
        <div class="modal wide" style="max-width:900px" (click)="$event.stopPropagation()" data-drawer="snapshot" (copy)="$event.preventDefault()">
          <div class="modal-head">
            <h3>{{ ('hd.bg.t.' + sn.type) | t }} <span class="mono-key" dir="ltr">#{{ sn.id }}</span></h3>
            <button class="modal-close" (click)="close()">×</button>
          </div>
          <div class="modal-body">
            <div class="bg-banner" data-note="audited">{{ 'hd.bg.banner' | t }}</div>
            <dl class="kv" data-meta>
              <dt>{{ 'hd.co.request' | t }}</dt><dd><bdi dir="ltr">{{ sn.care_request_id ? '#' + sn.care_request_id : '—' }}</bdi></dd>
              <dt>{{ 'hd.bg.patient' | t }}</dt><dd><bdi dir="ltr">{{ sn.patient_id ? '#' + sn.patient_id : '—' }}</bdi></dd>
              <dt>{{ 'hd.bg.membership' | t }}</dt><dd><bdi dir="ltr">{{ sn.care_membership_id ? '#' + sn.care_membership_id : '—' }}</bdi> @if (sn.membership_status) { · {{ sn.membership_status_label || sn.membership_status }} }</dd>
              <dt>{{ 'hd.bg.doctor_user' | t }}</dt><dd><bdi dir="ltr">{{ sn.doctor_id ? '#' + sn.doctor_id : '—' }}</bdi></dd>
            </dl>
            @if (sn.record?.['readable'] === false) { <div class="notice info" data-note="draft">{{ 'hd.bg.draft_rows' | t }}</div> }
            <div class="record-view" data-record>
              <ng-container *ngTemplateOutlet="rowsTpl; context: { $implicit: recRows() }" />
            </div>
          </div>
          <div class="modal-foot">
            @if (hasFile()) {
              <button class="btn-secondary" data-act="open-file" [disabled]="fileBusy()" (click)="openFile(false)">{{ 'hd.bg.file' | t }}</button>
              <button class="btn-secondary" data-act="download-file" [disabled]="fileBusy()" (click)="openFile(true)">{{ 'hd.bg.download' | t }}</button>
            }
            @if (fileError()) { <span class="form-error" data-error="file">{{ fileError()! | t }}</span> }
            <span style="flex:1"></span>
            <button class="btn-secondary" data-act="close-note" (click)="close()">{{ 'common.close' | t }}</button>
          </div>
        </div>
      </div>
    }

    <ng-template #rowsTpl let-rows>
      <dl class="kv">
        @for (r of rows; track $index) {
          <dt class="mono-key" dir="ltr">{{ r.key }}</dt>
          <dd>
            @if (r.text !== undefined) { <span style="white-space:pre-wrap">{{ r.text }}</span> }
            @if (r.list) { <ng-container *ngTemplateOutlet="rowsTpl; context: { $implicit: r.list }" /> }
            @if (r.rows) {
              @for (item of r.rows; track $index) {
                <div class="rp-section"><ng-container *ngTemplateOutlet="rowsTpl; context: { $implicit: item }" /></div>
              } @empty { — }
            }
          </dd>
        }
      </dl>
    </ng-template>
  `,
  styles: [`.kv{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:12px 0}.kv dt{color:#6B7280}.kv dd{margin:0}.ai-text{background:#F9FAFB;border:1px solid #E5E7EB;border-radius:8px;padding:12px}`],
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdBreakGlassPage extends HdPage implements OnDestroy {
  private route = inject(ActivatedRoute);
  readonly min = MIN;
  readonly max = MAX;
  readonly types = TYPES;

  type = signal<BgType>('doctor_ai_note');
  /** A saved record, kept only while its drawer is open. */
  snap = signal<HdSnapshot | null>(null);
  limited = signal<number | null>(null);
  denied = signal<string | null>(null);
  fileBusy = signal(false);
  fileError = signal<string | null>(null);
  /** The reason of the open record: the file call needs it again. Dropped on close. */
  private lastReason = '';

  readonly hasFile = computed(() => { const s = this.snap(); return !!s && WITH_FILE.includes(s.type) && !!s.file_path; });
  readonly recRows = computed(() => this.toRows(this.snap()?.record ?? null));
  readonly reasonHint = computed(() => {
    const h = this.lookups().field_hints?.['break_glass_reason'];
    return h ? (this.i18n.lang() === 'ar' ? h.ar : h.en) || h.en || '' : this.i18n.translate('hd.bg.reason_hint');
  });

  constructor() {
    super();
    // From a review row or a handover: `?type=report&id=41`.
    const qp = this.route.snapshot.queryParamMap;
    const t = qp.get('type') as BgType;
    if (TYPES.includes(t)) this.type.set(t);
    const id = Number(qp.get('id'));
    if (Number.isInteger(id) && id > 0) this.noteId.set(String(id));
  }

  setType(t: BgType): void { this.type.set(t); this.errors.set({}); this.denied.set(null); this.limited.set(null); }

  noteId = signal('');
  reason = signal('');
  understood = signal(false);
  busy = signal(false);
  errors = signal<Record<string, string>>({});
  /** The answer lives here only while the drawer is open. */
  note = signal<HdDoctorAiNote | null>(null);

  readonly reasonLen = computed(() => this.reason().trim().length);
  readonly ready = computed(() => {
    const id = Number(this.noteId());
    return Number.isInteger(id) && id > 0 && this.reasonLen() >= MIN && this.reasonLen() <= MAX && this.understood();
  });

  submit(): void {
    if (!this.ready() || this.busy()) return;
    this.busy.set(true);
    this.errors.set({});
    this.limited.set(null);
    this.denied.set(null);
    const t = this.type();
    if (t !== 'doctor_ai_note') { this.submitSnapshot(t); return; }
    this.svc.breakGlass(Number(this.noteId()), this.reason().trim()).subscribe({
      next: n => {
        this.busy.set(false);
        // The reason may name the patient: it is not kept once used.
        this.reason.set('');
        this.understood.set(false);
        this.note.set(n);
      },
      error: err => this.refused(err, 'hd.bg.err.not_found')
    });
  }

  private submitSnapshot(t: HdSnapshotType): void {
    const reason = this.reason().trim();
    this.svc.snapshotBreakGlass(t, Number(this.noteId()), reason).subscribe({
      next: sn => {
        this.busy.set(false);
        this.reason.set('');
        this.understood.set(false);
        this.lastReason = reason;
        this.fileError.set(null);
        this.snap.set(sn);
      },
      error: err => this.refused(err, 'hd.bg.err.not_found_record')
    });
  }

  /** The refusals both reads share (P3 M/N). */
  private refused(err: unknown, notFound: string): void {
    this.busy.set(false);
    const e = err as { status?: number; error?: { retry_after?: number; message?: string } };
    const fe = hdFieldErrors(err);
    if (fe?.['reason']) { this.errors.set({ reason: fe['reason'] || 'hd.bg.err.reason' }); return; }
    if (e?.status === 429) { this.limited.set(Number(e.error?.retry_after) || 60); return; }
    if (e?.status === 404 || hdErrorCode(err) === 'NOT_FOUND') { this.errors.set({ id: notFound }); return; }
    const code = hdErrorCode(err);
    if (e?.status === 403) { this.denied.set(code === 'BREAK_GLASS_SUPER_ADMIN_ONLY' ? 'hd.code.BREAK_GLASS_SUPER_ADMIN_ONLY' : (e.error?.message || 'hd.bg.err.denied')); return; }
    this.fail(err);
  }

  openFile(download: boolean): void {
    const s = this.snap();
    if (!s || this.fileBusy() || (s.type !== 'report' && s.type !== 'prescription')) return;
    this.fileBusy.set(true);
    this.fileError.set(null);
    this.svc.snapshotFile(s.type, s.id, this.lastReason, download).subscribe({
      next: blob => {
        this.fileBusy.set(false);
        const url = URL.createObjectURL(blob);
        if (download) {
          const a = document.createElement('a');
          a.href = url; a.download = `${s.type}-${s.id}${blob.type === 'application/pdf' ? '.pdf' : ''}`;
          a.click();
        } else {
          window.open(url, '_blank', 'noopener');
        }
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      },
      error: async err => {
        this.fileBusy.set(false);
        // A blob request brings its error body as a blob too.
        const e = err as { status?: number; error?: unknown };
        let body: { error_code?: string; retry_after?: number; message?: string } = {};
        try { if (e.error instanceof Blob) body = JSON.parse(await e.error.text()); } catch { /* not JSON */ }
        if (body.error_code === 'REPORT_NOT_ISSUED') { this.fileError.set('hd.code.REPORT_NOT_ISSUED'); return; }
        if (e.status === 429) { this.fileError.set(this.i18n.translate('hd.bg.too_many', { n: body.retry_after ?? 60 })); return; }
        this.fileError.set(body.message || 'hd.err.generic');
      }
    });
  }

  /** Any record as label/value rows: no field is hidden, nothing is editable. */
  private toRows(v: Record<string, unknown> | null): RecRow[] {
    if (!v) return [];
    return Object.entries(v).map(([key, x]) => this.toRow(key, x));
  }
  private toRow(key: string, x: unknown): RecRow {
    if (x === null || x === undefined || x === '') return { key, text: '—' };
    if (Array.isArray(x)) {
      if (x.every(i => i && typeof i === 'object' && !Array.isArray(i))) return { key, rows: x.map(i => this.toRows(i as Record<string, unknown>)) };
      return { key, text: x.map(i => typeof i === 'object' ? JSON.stringify(i) : String(i)).join(', ') || '—' };
    }
    if (typeof x === 'object') return { key, list: this.toRows(x as Record<string, unknown>) };
    if (typeof x === 'boolean') return { key, text: this.i18n.translate(x ? 'common.yes' : 'common.no') };
    return { key, text: String(x) };
  }

  close(): void { this.note.set(null); this.snap.set(null); this.lastReason = ''; this.fileError.set(null); }
  ngOnDestroy(): void { this.close(); }
}
