import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import {
  HD_OPEN_APPLICATION,
  HdApplication,
  HdApplicationDocument,
  HdRequiredDocument,
  HdRole,
  HdTeam,
  cairoToInput,
  hdErrorCode,
  hdFieldErrors,
  inputToCairo
} from '../../../../../core/services/hayai-doctors.service';
import { Observable } from 'rxjs';
import { HdPage, SNAKE_KEY, intOrNull, textOrNull } from '../hd-shared';

type Action = 'approve' | 'reject' | 'documents' | 'interview';

/**
 * One application: what the doctor submitted (the profile snapshot taken at
 * submit time, their answers, proposed shifts and prices) and the four
 * decisions. Each decision notifies the doctor; a closed application answers
 * 409 APPLICATION_CLOSED, which reloads the screen.
 */
@Component({
  selector: 'app-hd-application',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink],
  templateUrl: './hd-application.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdApplicationPage extends HdPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly id = Number(this.route.snapshot.paramMap.get('id'));
  readonly roles: HdRole[] = ['member', 'team_leader', 'medical_supervisor'];

  loading = signal(true);
  failed = signal(false);
  app = signal<HdApplication | null>(null);
  teams = signal<HdTeam[]>([]);
  specialtyDocs = signal<HdRequiredDocument[]>([]);
  downloading = signal<number | null>(null);

  readonly isOpen = computed(() => !!this.app() && HD_OPEN_APPLICATION.includes(this.app()!.status));

  // ---- action dialog
  action = signal<Action | null>(null);
  saving = signal(false);
  errors = signal<Record<string, string>>({});
  formError = signal<string | null>(null);
  // approve
  aTeam = signal('');
  aRole = signal<HdRole>('member');
  aDaily = signal('');
  aActive = signal('');
  aTitleEn = signal('');
  aTitleAr = signal('');
  aNote = signal('');
  // reject
  rReason = signal('');
  // request documents
  dDocs = signal<{ key: string; name: string }[]>([]);
  dNote = signal('');
  // interview
  iAt = signal('');
  iNote = signal('');

  constructor() {
    super();
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.application(this.id).subscribe({
      next: a => {
        this.app.set(a);
        this.loading.set(false);
        if (a?.specialty?.id) {
          this.svc.specialty(a.specialty.id).subscribe({
            next: s => { this.teams.set((s.teams ?? []).filter(t => t.is_active)); this.specialtyDocs.set(s.required_documents ?? []); },
            error: () => {}
          });
        }
      },
      error: () => { this.failed.set(true); this.loading.set(false); }
    });
  }

  /** The profile snapshot is free-form; scalar fields are shown, nested ones summarised. */
  profileRows(a: HdApplication): { key: string; value: string }[] {
    const p = a.profile ?? {};
    const rows: { key: string; value: string }[] = [];
    for (const [k, v] of Object.entries(p)) {
      if (v === null || v === undefined || v === '') continue;
      if (Array.isArray(v)) {
        if (!v.length) continue;
        rows.push({ key: k, value: v.map(x => typeof x === 'object' && x ? summarise(x as Record<string, unknown>) : String(x)).join(' · ') });
      } else if (typeof v === 'object') {
        rows.push({ key: k, value: summarise(v as Record<string, unknown>) });
      } else {
        rows.push({ key: k, value: typeof v === 'boolean' ? (v ? '✓' : '✗') : String(v) });
      }
    }
    return rows;
  }

  humanKey(k: string): string {
    const key = 'hd.app.p.' + k;
    const t = this.i18n.translate(key);
    return t === key ? k.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()) : t;
  }

  listOf(name: 'age_groups' | 'consultation_types', keys: string[] | null | undefined): string {
    return (keys ?? []).map(k => this.lk(name, k)).join('، ') || '—';
  }

  caseTypes(a: HdApplication): string {
    const v = a.case_types;
    if (!v) return '—';
    return Array.isArray(v) ? v.join('، ') : String(v);
  }

  /** Bearer-token download; opening a document is logged on the server as a sensitive read. */
  openDocument(d: HdApplicationDocument): void {
    if (this.downloading() !== null) return;
    this.downloading.set(d.id);
    this.svc.fetchFile(d.url).subscribe({
      next: blob => {
        this.downloading.set(null);
        const url = URL.createObjectURL(blob);
        const w = window.open(url, '_blank', 'noopener');
        if (!w) {
          const a = document.createElement('a');
          a.href = url;
          a.download = d.file_name || d.name || `document-${d.id}`;
          a.click();
        }
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      },
      error: e => { this.downloading.set(null); this.fail(e); }
    });
  }

  // ------------------------------------------------------------ actions

  open(a: Action): void {
    const app = this.app();
    if (!app) return;
    this.errors.set({});
    this.formError.set(null);
    if (a === 'approve') {
      this.aTeam.set(this.teams().length === 1 ? String(this.teams()[0].id) : '');
      this.aRole.set('member');
      this.aDaily.set(app.max_daily_requests === null || app.max_daily_requests === undefined ? '' : String(app.max_daily_requests));
      this.aActive.set(app.max_active_cases === null || app.max_active_cases === undefined ? '' : String(app.max_active_cases));
      this.aTitleEn.set(''); this.aTitleAr.set(''); this.aNote.set('');
    } else if (a === 'reject') {
      this.rReason.set('');
    } else if (a === 'documents') {
      this.dDocs.set([{ key: '', name: '' }]);
      this.dNote.set('');
    } else {
      this.iAt.set(cairoToInput(app.interview_at));
      this.iNote.set(app.interview_note ?? '');
    }
    this.action.set(a);
  }

  close(): void { if (!this.saving()) this.action.set(null); }

  addDoc(d?: HdRequiredDocument): void {
    const name = d ? this.pick(d) : '';
    this.dDocs.update(list => {
      const clean = list.filter(x => x.key || x.name);
      if (d && clean.some(x => x.key === d.key)) return list;
      return [...clean, { key: d?.key ?? '', name }];
    });
  }
  setDoc(i: number, k: 'key' | 'name', v: string): void { this.dDocs.update(l => l.map((x, j) => j === i ? { ...x, [k]: v } : x)); }
  removeDoc(i: number): void { this.dDocs.update(l => l.filter((_, j) => j !== i)); }

  submit(): void {
    const a = this.action();
    if (!a || this.saving()) return;
    const errs: Record<string, string> = {};
    let call: Observable<unknown>;
    if (a === 'approve') {
      const daily = intOrNull(this.aDaily());
      const active = intOrNull(this.aActive());
      if (daily !== null && (isNaN(daily) || daily < 0)) errs['max_daily_requests'] = 'hd.err.whole_number';
      if (active !== null && (isNaN(active) || active < 0)) errs['max_active_cases'] = 'hd.err.whole_number';
      if (Object.keys(errs).length) { this.errors.set(errs); return; }
      call = this.svc.approve(this.id, {
        care_team_id: this.aTeam() ? Number(this.aTeam()) : null,
        role: this.aRole(),
        max_daily_requests: daily,
        max_active_cases: active,
        display_title_en: textOrNull(this.aTitleEn()),
        display_title_ar: textOrNull(this.aTitleAr()),
        admin_note: textOrNull(this.aNote())
      });
    } else if (a === 'reject') {
      const reason = this.rReason().trim();
      if (!reason) { this.errors.set({ reason: 'hd.err.required' }); return; }
      call = this.svc.reject(this.id, reason);
    } else if (a === 'documents') {
      const docs = this.dDocs().map(d => ({ key: d.key.trim(), name: d.name.trim() })).filter(d => d.key || d.name);
      if (!docs.length) { this.errors.set({ documents: 'hd.app.err.one_document' }); return; }
      docs.forEach((d, i) => {
        if (!SNAKE_KEY.test(d.key)) errs[`documents.${i}.key`] = 'hd.err.snake_key';
        if (!d.name) errs[`documents.${i}.name`] = 'hd.err.required';
      });
      if (Object.keys(errs).length) { this.errors.set(errs); return; }
      call = this.svc.requestDocuments(this.id, { documents: docs, note: textOrNull(this.dNote()) });
    } else {
      call = this.svc.requireInterview(this.id, { interview_at: inputToCairo(this.iAt()), note: textOrNull(this.iNote()) });
    }
    this.saving.set(true);
    this.errors.set({});
    this.formError.set(null);
    call.subscribe({
      next: res => {
        this.saving.set(false);
        this.action.set(null);
        this.dialog.toast('success', `hd.app.done.${a}`);
        // Approval answers with the new membership: its capacity, shifts and
        // leaves are the next thing to set, so go straight there.
        const memberId = a === 'approve' ? (res as { id?: number } | null)?.id : undefined;
        if (memberId) this.goMember(memberId);
        else this.load();
      },
      error: e => {
        this.saving.set(false);
        if (hdErrorCode(e) === 'APPLICATION_CLOSED') {
          this.action.set(null);
          this.dialog.error('hd.err.title', 'hd.code.APPLICATION_CLOSED');
          this.load();
          return;
        }
        const fe = hdFieldErrors(e);
        if (fe) { this.errors.set(fe); return; }
        this.formError.set(this.errorText(e));
      }
    });
  }

  goMember(membershipId: number): void {
    this.router.navigate(['/dashboard/hayai-doctors/members', membershipId]);
  }
}

function summarise(o: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(o)) {
    if (v === null || v === undefined || v === '' || typeof v === 'object') continue;
    parts.push(`${k}: ${v}`);
  }
  return parts.join(', ') || '—';
}
