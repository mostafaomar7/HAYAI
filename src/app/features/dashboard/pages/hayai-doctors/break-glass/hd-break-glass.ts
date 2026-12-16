import { Component, OnDestroy, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HdDoctorAiNote, hdErrorCode, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { HdPage } from '../hd-shared';

const MIN = 15;
const MAX = 500;

/**
 * P2 H: a logged read of ONE doctor-AI answer by a super admin. There is no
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
            <div class="form-group" style="max-width:260px;margin-top:14px">
              <label>{{ 'hd.bg.note_id' | t }} <span class="req">*</span></label>
              <input type="number" min="1" dir="ltr" data-f="note_id" [value]="noteId()" (input)="noteId.set($any($event.target).value)" />
              @if (errors()['id']; as e) { <span class="field-error">{{ e | t }}</span> } @else { <span class="hint">{{ 'hd.bg.note_id_hint' | t }}</span> }
            </div>
            <div class="form-group">
              <label>{{ 'hd.bg.reason' | t }} <span class="req">*</span></label>
              <textarea rows="3" [attr.maxlength]="max" data-f="reason" [value]="reason()" (input)="reason.set($any($event.target).value)"></textarea>
              <span class="hint" [class.warn-num]="reasonLen() > 0 && reasonLen() < min">{{ 'hd.bg.reason_count' | t : { n: reasonLen(), min: min, max: max } }}</span>
              @if (errors()['reason']; as e) { <span class="field-error" data-err="reason">{{ e | t }}</span> }
            </div>
            <label class="checkbox">
              <input type="checkbox" data-f="understand" [checked]="understood()" (change)="understood.set($any($event.target).checked)" />
              {{ 'hd.bg.understand' | t }}
            </label>
            <div class="action-bar" style="margin-top:14px">
              <button class="btn-danger" data-act="break-glass" [disabled]="!ready() || busy()" (click)="submit()">{{ (busy() ? 'common.loading' : 'hd.bg.open') | t }}</button>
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
  `,
  styles: [`.kv{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:12px 0}.kv dt{color:#6B7280}.kv dd{margin:0}.ai-text{background:#F9FAFB;border:1px solid #E5E7EB;border-radius:8px;padding:12px}`],
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdBreakGlassPage extends HdPage implements OnDestroy {
  readonly min = MIN;
  readonly max = MAX;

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
    this.svc.breakGlass(Number(this.noteId()), this.reason().trim()).subscribe({
      next: n => {
        this.busy.set(false);
        // The reason may name the patient: it is not kept once used.
        this.reason.set('');
        this.understood.set(false);
        this.note.set(n);
      },
      error: err => {
        this.busy.set(false);
        const fe = hdFieldErrors(err);
        if (fe?.['reason']) { this.errors.set({ reason: 'hd.bg.err.reason' }); return; }
        if ((err as { status?: number })?.status === 404 || hdErrorCode(err) === 'NOT_FOUND') { this.errors.set({ id: 'hd.bg.err.not_found' }); return; }
        this.fail(err);
      }
    });
  }

  close(): void { this.note.set(null); }
  ngOnDestroy(): void { this.note.set(null); }
}
