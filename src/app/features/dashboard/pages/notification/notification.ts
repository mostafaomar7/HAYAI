import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  BROADCAST_NOT_SCHEDULED,
  BroadcastGender,
  BroadcastResponse,
  BroadcastSpecialty,
  BroadcastTarget,
  DoctorSpecialty,
  NotificationsService,
  USER_TYPE_LABEL
} from '../../../../core/services/notifications.service';
import {
  cairoInputCheck,
  cairoInputToApi,
  cairoInputValue,
  cairoNowInput
} from '../../../../shared/utils/cairo-time.util';
import { LookupItem, LookupsService } from '../../../../core/services/lookups.service';
import { apiErrorText } from '../../../../shared/utils/api-error.util';
import { debounce } from '../../../../shared/utils/debounce.util';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { TPipe } from '../../../../core/i18n/t.pipe';
import { CanManageDirective } from '../../../../shared/directives/can-manage.directive';

/** The API's own limits. Enforced here so a long title is caught before send. */
const TITLE_MAX = 200;
const BODY_MAX = 5000;
const LINK_MAX = 255;

/** `http`/`https` only: the apps hand this to the system browser. */
const LINK_OK = /^https?:\/\/\S+$/i;

/** Only these two take a gender; the rest are organisations. */
const GENDERED = new Set(['patient', 'tourist']);
const DOCTOR = 'doctor';

/** A specialty in the picker. `subs` is null until known (the fallback loads them on open). */
interface SpecialtyNode {
  row: BroadcastSpecialty;
  subs: (DoctorSpecialty & { doctors_count?: number })[] | null;
}

/**
 * Fallback for an unreachable `/lookups/user-types`.
 *
 * These are the API's spellings, which are not the ones the rest of this
 * dashboard uses: `pharmacies` not `pharmacy`, `labs_radiology` not `lab`,
 * `medical_insurance` not `medical_issuance`. The list this screen shipped
 * with was written from the sidebar's names instead, and four broadcasts went
 * out to nobody before anyone noticed — `pharmacy` counted 0 where
 * `pharmacies` counted 7, and the screen called that a successful send.
 *
 * Since backend `5d94459` an unknown id is a 422 under
 * `target_audience.userTypes.{i}`, so that failure mode is now loud. These
 * spellings still have to be right: a 422 is better than silence, but it is
 * not a working Send button.
 */
const FALLBACK_TYPES: LookupItem[] = [
  { id: 'patient', label: 'Patients' },
  { id: 'tourist', label: 'Tourists' },
  { id: 'doctor', label: 'Doctors' },
  { id: 'hospital', label: 'Hospitals' },
  { id: 'senior_care', label: 'Senior Care' },
  { id: 'clinic', label: 'Clinics' },
  { id: 'pharmacies', label: 'Pharmacies' },
  { id: 'labs_radiology', label: 'Labs & Radiology' },
  { id: 'medical_insurance', label: 'Medical Insurance' },
  { id: 'home_care', label: 'Home Care' },
  { id: 'physical_therapy', label: 'Physical Therapy' },
  { id: 'employment_office', label: 'Employment Office' },
  { id: 'medical_devices', label: 'Medical Devices' }
];

@Component({
  selector: 'app-notification',
  standalone: true,
  imports: [CommonModule, CanManageDirective, FormsModule, TPipe, RouterLink],
  templateUrl: './notification.html',
  styleUrl: './notification.css'
})
export class Notification {
  private svc = inject(NotificationsService);
  private lookups = inject(LookupsService);
  private i18n = inject(I18nService);

  readonly titleMax = TITLE_MAX;
  readonly bodyMax = BODY_MAX;
  readonly linkMax = LINK_MAX;
  readonly genders: BroadcastGender[] = ['male', 'female'];

  title = signal('');
  body = signal('');
  link = signal('');

  // ───── when it goes out (2026-12-06)

  /** `now` is the old behaviour, untouched. `schedule` sends `scheduled_at`. */
  when = signal<'now' | 'schedule'>('now');
  /** A `datetime-local` value, in Cairo time. */
  scheduleAt = signal('');
  /** Cairo now, for the picker's `min`. Refreshed whenever the picker opens. */
  scheduleMin = signal(cairoNowInput());

  /**
   * Set when the page was opened as `?edit=<id>` from the history: the form
   * then edits that scheduled broadcast instead of creating one, and "Send
   * now" is not offered (a scheduled broadcast only moves in time).
   */
  editingId = signal<number | null>(null);
  editLoading = signal(false);
  /** Lets an edit clear a link the broadcast had; a new one just leaves it out. */
  private hadLink = false;

  scheduleError = computed<string | null>(() => {
    if (this.when() !== 'schedule') return null;
    const check = cairoInputCheck(this.scheduleAt());
    return check === 'ok' ? null : `notif.schedule.error_${check}`;
  });

  /** `all` ignores the type list; `user_type` sends to exactly what is ticked. */
  everyone = signal(true);
  selectedTypes = signal<ReadonlySet<string>>(new Set(['patient']));
  selectedGenders = signal<ReadonlySet<BroadcastGender>>(new Set());
  selectedSpecialties = signal<ReadonlySet<number>>(new Set());
  selectedSubspecialties = signal<ReadonlySet<number>>(new Set());

  userTypes = signal<LookupItem[]>(FALLBACK_TYPES);
  /** Default on: only what registered doctors signed up with. */
  withDoctors = signal(true);
  tree = signal<SpecialtyNode[]>([]);
  treeLoading = signal(false);
  /**
   * The broadcast endpoint is not on every server yet. Without it the picker
   * falls back to the plain lists: no counts, no toggle, subspecialties
   * loaded when a specialty is opened.
   */
  legacyTree = signal(false);
  expanded = signal<ReadonlySet<number>>(new Set());
  specialtySearch = signal('');

  /**
   * The search runs over both levels. A specialty that matches keeps all its
   * subspecialties; one kept only for a matching subspecialty shows just those,
   * opened.
   */
  visibleTree = computed(() => {
    const term = this.specialtySearch().trim().toLowerCase();
    if (!term) return this.tree().map(n => ({ ...n, open: this.expanded().has(n.row.id), shown: n.subs }));
    const hit = (r: DoctorSpecialty) =>
      [r.name, r.name_en, r.name_ar].some(x => (x ?? '').toLowerCase().includes(term));
    return this.tree()
      .map(n => {
        if (hit(n.row)) return { ...n, open: this.expanded().has(n.row.id), shown: n.subs };
        const subs = (n.subs ?? []).filter(hit);
        return subs.length ? { ...n, open: true, shown: subs } : null;
      })
      .filter((n): n is SpecialtyNode & { open: boolean; shown: SpecialtyNode['subs'] } => n !== null);
  });

  sending = signal(false);
  successMsg = signal<string | null>(null);
  successParams = signal<Record<string, string | number>>({});
  errorMsg = signal<string | null>(null);

  reach = signal<number | null>(null);
  reachByType = signal<ReadonlyArray<{ type: string; count: number }>>([]);
  reachLoading = signal(false);
  reachFailed = signal(false);

  /** Shown under Patients and Tourists only when one of them is ticked. */
  showGender = computed(() =>
    this.everyone() || [...this.selectedTypes()].some(t => GENDERED.has(t))
  );
  showDoctorFilters = computed(() => this.everyone() || this.selectedTypes().has(DOCTOR));
  /** `user_type` with nothing ticked reaches nobody — measured, total 0. */
  nobodySelected = computed(() => !this.everyone() && this.selectedTypes().size === 0);

  /**
   * The API enforces this too since `5d94459` (422 under `link`). Checking
   * first means the admin sees it against the field, before a round trip,
   * rather than in the banner afterwards — and an app handed `not-a-url`
   * opens nothing, so this is worth catching twice.
   */
  linkError = computed<string | null>(() => {
    const v = this.link().trim();
    if (!v) return null;
    if (v.length > LINK_MAX) return 'notif.send.link_too_long';
    return LINK_OK.test(v) ? null : 'notif.send.link_invalid';
  });

  titleLeft = computed(() => TITLE_MAX - this.title().length);
  bodyLeft = computed(() => BODY_MAX - this.body().length);
  tooLong = computed(() => this.titleLeft() < 0 || this.bodyLeft() < 0);

  canSend = computed(() =>
    !this.sending() &&
    !!this.title().trim() &&
    !!this.body().trim() &&
    !this.tooLong() &&
    !this.linkError() &&
    !this.scheduleError() &&
    !this.editLoading() &&
    !this.nobodySelected()
  );

  private route = inject(ActivatedRoute);
  private router = inject(Router);

  constructor() {
    const editId = Number(this.route.snapshot.queryParamMap.get('edit'));
    if (editId > 0) this.loadForEdit(editId);

    this.lookups.userTypes().pipe(takeUntilDestroyed()).subscribe({
      next: rows => { if (rows?.length) this.userTypes.set(rows); this.refreshReach(); },
      // The fallback is already in place and carries the same spellings.
      error: () => this.refreshReach()
    });
    // When editing, the tree waits for the broadcast: which tree to load
    // depends on its ticks, and two loads racing could drop them.
    if (this.editingId() === null) this.loadTree();
  }

  // ───────────────────────────────────────────────────────── specialties

  private loadTree(): void {
    this.treeLoading.set(true);
    this.svc.broadcastSpecialties(this.withDoctors()).subscribe({
      next: rows => {
        this.legacyTree.set(false);
        this.setTree((rows ?? []).map(row => ({ row, subs: row.subspecialties ?? [] })));
      },
      // 404 until the backend release of 2026-11-02 is live.
      error: () => this.loadLegacyTree()
    });
  }

  private loadLegacyTree(): void {
    this.legacyTree.set(true);
    this.svc.specialties().subscribe({
      next: rows => this.setTree((rows ?? []).map(row => ({ row, subs: null }))),
      error: () => this.setTree([])
    });
  }

  /**
   * A tick that is no longer on screen would still be sent and still count,
   * with nothing showing why, so ticks outside the new list are dropped.
   */
  private setTree(nodes: SpecialtyNode[]): void {
    this.tree.set(nodes);
    this.treeLoading.set(false);
    const specs = new Set(nodes.map(n => n.row.id));
    const subs = new Set(nodes.flatMap(n => (n.subs ?? []).map(s => s.id)));
    const keptSpecs = [...this.selectedSpecialties()].filter(id => specs.has(id));
    // In the fallback, subspecialties are not known until opened; keep those ticks.
    const keptSubs = this.legacyTree()
      ? [...this.selectedSubspecialties()]
      : [...this.selectedSubspecialties()].filter(id => subs.has(id));
    const changed = keptSpecs.length !== this.selectedSpecialties().size
      || keptSubs.length !== this.selectedSubspecialties().size;
    this.selectedSpecialties.set(new Set(keptSpecs));
    this.selectedSubspecialties.set(new Set(keptSubs));
    if (changed) this.refreshReach();
  }

  setWithDoctors(on: boolean): void {
    this.withDoctors.set(on);
    this.loadTree();
  }

  toggleExpand(node: SpecialtyNode): void {
    const next = new Set(this.expanded());
    const id = node.row.id;
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
      if (node.subs === null) this.loadLegacySubs(id);
    }
    this.expanded.set(next);
  }

  private loadLegacySubs(specialtyId: number): void {
    this.svc.subspecialties(specialtyId).subscribe({
      next: rows => this.tree.update(list =>
        list.map(n => (n.row.id === specialtyId ? { ...n, subs: rows ?? [] } : n))),
      error: () => this.tree.update(list =>
        list.map(n => (n.row.id === specialtyId ? { ...n, subs: [] } : n)))
    });
  }

  /** The name, and the doctors it reaches when the server counted them. */
  nodeLabel(row: DoctorSpecialty & { doctors_count?: number }): string {
    const name = this.specialtyLabel(row);
    return typeof row.doctors_count === 'number' ? `${name} (${row.doctors_count})` : name;
  }

  /** An account type: our word for the API's id, falling back to its own. */
  label(item: LookupItem): string {
    const key = USER_TYPE_LABEL[String(item.id)];
    if (key) {
      const text = this.i18n.translate(key);
      if (text !== key) return text;
    }
    return item.label || item.name || String(item.id);
  }

  /** A specialty: the API carries both languages on this endpoint. */
  specialtyLabel(row: DoctorSpecialty): string {
    const arabic = this.i18n.lang() === 'ar';
    return (arabic ? row.name_ar : row.name_en) || row.name || String(row.id);
  }

  // ───────────────────────────────────────────────────────── selection

  setEveryone(on: boolean): void {
    this.everyone.set(on);
    this.refreshReach();
  }

  toggleType(id: string): void {
    const next = new Set(this.selectedTypes());
    if (next.has(id)) next.delete(id); else next.add(id);
    this.selectedTypes.set(next);
    // Filters for a type nobody is sending to would be sent and ignored, and
    // they would keep showing a count the admin cannot see the cause of.
    if (!next.has(DOCTOR) && !this.everyone()) {
      this.selectedSpecialties.set(new Set());
      this.selectedSubspecialties.set(new Set());
    }
    if (![...next].some(t => GENDERED.has(t)) && !this.everyone()) {
      this.selectedGenders.set(new Set());
    }
    this.refreshReach();
  }

  toggleGender(g: BroadcastGender): void {
    const next = new Set(this.selectedGenders());
    if (next.has(g)) next.delete(g); else next.add(g);
    this.selectedGenders.set(next);
    this.refreshReach();
  }

  /**
   * A ticked specialty already reaches every doctor under it, so its
   * subspecialty ticks are dropped rather than sent alongside.
   */
  toggleSpecialty(node: SpecialtyNode): void {
    const id = node.row.id;
    const next = new Set(this.selectedSpecialties());
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
      const under = new Set((node.subs ?? []).map(s => s.id));
      this.selectedSubspecialties.set(
        new Set([...this.selectedSubspecialties()].filter(s => !under.has(s))));
    }
    this.selectedSpecialties.set(next);
    this.refreshReach();
  }

  toggleSubspecialty(id: number): void {
    const next = new Set(this.selectedSubspecialties());
    if (next.has(id)) next.delete(id); else next.add(id);
    this.selectedSubspecialties.set(next);
    this.refreshReach();
  }

  // ───────────────────────────────────────────────────────── the target

  target(): BroadcastTarget {
    const out: BroadcastTarget = this.everyone()
      ? { type: 'all' }
      : { type: 'user_type', userTypes: [...this.selectedTypes()] };

    // Sub-filters apply under `all` too — they narrow their own type and
    // leave the others alone, so sending them is never a widening.
    if (this.selectedGenders().size) out.genders = [...this.selectedGenders()];
    if (this.selectedSpecialties().size) out.specialtyIds = [...this.selectedSpecialties()];
    if (this.selectedSubspecialties().size) out.subspecialtyIds = [...this.selectedSubspecialties()];
    return out;
  }

  // ───────────────────────────────────────────────────────── the count

  /** Debounced: a count per keystroke on a checkbox run is pointless traffic. */
  private askForReach = debounce(() => this.loadReach(), 400);

  refreshReach(): void {
    if (this.nobodySelected()) {
      this.reach.set(0);
      this.reachByType.set([]);
      this.reachFailed.set(false);
      return;
    }
    this.reachLoading.set(true);
    this.askForReach();
  }

  private loadReach(): void {
    this.svc.broadcastPreview(this.target()).subscribe({
      next: r => {
        this.reach.set(r.total);
        this.reachByType.set(
          Object.entries(r.by_user_type ?? {}).map(([type, count]) => ({ type, count: Number(count) }))
        );
        this.reachLoading.set(false);
        this.reachFailed.set(false);
      },
      error: () => {
        // A count that cannot be fetched must not read as a count of zero.
        this.reach.set(null);
        this.reachByType.set([]);
        this.reachLoading.set(false);
        this.reachFailed.set(true);
      }
    });
  }

  /**
   * `by_user_type` can name a type the lookup does not list — `admin` is in
   * every "All Users" count and is not a user type an admin can pick — so an
   * unlisted key falls back to a translated name and then to itself.
   */
  typeLabel(id: string): string {
    const hit = this.userTypes().find(t => String(t.id) === id);
    if (hit) return this.label(hit);
    return this.label({ id });
  }

  // ───────────────────────────────────────────────────────── sending

  setTitle(value: string): void { this.title.set(value); }
  setBody(value: string): void { this.body.set(value); }
  setLink(value: string): void { this.link.set(value); }

  setWhen(value: 'now' | 'schedule'): void {
    this.when.set(value);
    if (value === 'schedule') this.scheduleMin.set(cairoNowInput());
    this.errorMsg.set(null);
  }

  sendNotification(): void {
    if (!this.canSend()) {
      this.errorMsg.set(
        this.nobodySelected() ? 'notif.send.pick_audience'
          : this.linkError() ?? this.scheduleError() ?? 'notif.send.required_fields'
      );
      return;
    }

    this.sending.set(true);
    this.errorMsg.set(null);
    this.successMsg.set(null);

    const link = this.link().trim();
    const scheduledAt = this.when() === 'schedule' ? cairoInputToApi(this.scheduleAt()) : null;
    const editing = this.editingId();

    if (editing !== null) {
      this.saveEdit(editing, link, scheduledAt!);
      return;
    }

    this.svc
      .broadcast({
        title: this.title().trim(),
        body: this.body().trim(),
        // Omitted rather than sent empty: a server that does not know the
        // field yet should not be handed a blank one to store.
        ...(link ? { link } : {}),
        target_audience: this.target(),
        ...(scheduledAt ? { scheduled_at: scheduledAt } : {})
      })
      .subscribe({
        next: r => {
          this.sending.set(false);
          if (scheduledAt) {
            this.successParams.set({ time: this.cairoLabel(r.scheduled_at ?? null, scheduledAt) });
            this.successMsg.set('notif.schedule.saved');
            this.scheduleAt.set('');
          } else {
            this.successParams.set({ count: r.queued_recipients ?? 0 });
            this.successMsg.set('notif.send.queued');
          }
          this.title.set('');
          this.body.set('');
          this.link.set('');
        },
        error: (err: HttpErrorResponse) => {
          this.sending.set(false);
          // The API names the field on a 422 — a title over 200 characters
          // answers under `title`. Showing only "Validation failed" hid that.
          this.errorMsg.set(apiErrorText(err, 'notif.send.failed'));
        }
      });
  }

  // ───────────────────────────────────────────────────────── editing

  /**
   * Fills the form from a scheduled broadcast. One that already went out or
   * was cancelled cannot be edited, so the page says so instead of opening a
   * form whose Save would only answer 422.
   */
  private loadForEdit(id: number): void {
    this.editingId.set(id);
    this.editLoading.set(true);
    this.when.set('schedule');
    this.svc.broadcastGet(id).subscribe({
      next: b => {
        this.editLoading.set(false);
        if ((b.status ?? 'sent') !== 'scheduled') {
          this.editingId.set(null);
          this.when.set('now');
          this.errorMsg.set('notif.schedule.not_scheduled');
          this.loadTree();
          return;
        }
        this.fillFrom(b);
      },
      error: (err: HttpErrorResponse) => {
        this.editLoading.set(false);
        this.editingId.set(null);
        this.when.set('now');
        this.errorMsg.set(apiErrorText(err, 'notif.schedule.load_failed'));
        this.loadTree();
      }
    });
  }

  private fillFrom(b: BroadcastResponse): void {
    this.title.set(b.title ?? '');
    this.body.set(b.body ?? '');
    this.link.set(b.link ?? '');
    this.hadLink = !!b.link;
    this.scheduleAt.set(cairoInputValue(b.scheduled_at ?? null));

    const t = b.target_audience ?? { type: 'all' };
    this.everyone.set(t.type !== 'user_type');
    this.selectedTypes.set(new Set(t.userTypes ?? []));
    this.selectedGenders.set(new Set(t.genders ?? []));
    this.selectedSpecialties.set(new Set(t.specialtyIds ?? []));
    this.selectedSubspecialties.set(new Set(t.subspecialtyIds ?? []));
    // The default tree hides specialties with no registered doctor, and a
    // tick missing from the tree is dropped. Show them all, so the audience
    // the admin saved is the audience they see and save again.
    if (this.selectedSpecialties().size || this.selectedSubspecialties().size) {
      this.withDoctors.set(false);
    }
    this.loadTree();
    this.refreshReach();
  }

  /** Every field is sent: the form shows all of them, so all of them are meant. */
  private saveEdit(id: number, link: string, scheduledAt: string): void {
    this.svc
      .broadcastUpdate(id, {
        title: this.title().trim(),
        body: this.body().trim(),
        ...(link ? { link } : this.hadLink ? { link: null } : {}),
        target_audience: this.target(),
        scheduled_at: scheduledAt
      })
      .subscribe({
        next: () => {
          this.sending.set(false);
          this.router.navigate(['/dashboard/notification/history'], {
            queryParams: { status: 'scheduled', saved: id }
          });
        },
        error: (err: HttpErrorResponse) => {
          this.sending.set(false);
          // It went out (or was cancelled) while the form was open.
          this.errorMsg.set(
            err.error?.error_code === BROADCAST_NOT_SCHEDULED
              ? err.error?.message || 'notif.schedule.not_scheduled'
              : apiErrorText(err, 'notif.schedule.save_failed')
          );
        }
      });
  }

  /** The server's time if it sent one, else the one picked; Cairo either way. */
  private cairoLabel(iso: string | null, picked: string): string {
    const value = iso ? cairoInputValue(iso) : picked.replace(' ', 'T');
    return value.replace('T', ' ');
  }
}
