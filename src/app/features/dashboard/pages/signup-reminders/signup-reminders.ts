import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, RouterLink } from '@angular/router';
import {
  AppInstall,
  InstallsQuery,
  REMINDER_AUDIENCES,
  ReminderAudience,
  SendReminderResult,
  SignupReminderSummary,
  SignupRemindersService,
  UnfinishedQuery,
  UnfinishedSignup
} from '../../../../core/services/signup-reminders.service';
import { USER_TYPE_LABEL } from '../../../../core/services/notifications.service';
import { AdminAccessService } from '../../../../core/services/admin-access.service';
import { DialogService } from '../../../../core/services/dialog.service';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { TPipe } from '../../../../core/i18n/t.pipe';
import { PaginationComponent } from '../../../../shared/ui/pagination.component/pagination.component';
import { CanManageDirective } from '../../../../shared/directives/can-manage.directive';
import { CairoDatePipe } from '../../../../shared/utils/cairo-time.util';
import { apiErrorText } from '../../../../shared/utils/api-error.util';
import { debounce } from '../../../../shared/utils/debounce.util';

const TITLE_MAX = 200;
const BODY_MAX = 500;
const PER_PAGE = 20;

/**
 * People who downloaded the app and never signed up, and people who started
 * with Google / Facebook / Apple and stopped at Complete Profile. The admin
 * sees how many, who, and sends them a "finish signing up" push; the server
 * also sends it on its own unless the platform setting is off.
 */
@Component({
  selector: 'app-signup-reminders',
  standalone: true,
  imports: [CommonModule, RouterLink, TPipe, PaginationComponent, CanManageDirective, CairoDatePipe],
  templateUrl: './signup-reminders.html',
  styleUrls: ['../../../../shared/ui/dash-kit.css', './signup-reminders.css']
})
export class SignupReminders {
  private svc = inject(SignupRemindersService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);
  private router = inject(Router);
  private access = inject(AdminAccessService);

  readonly perPage = PER_PAGE;
  readonly titleMax = TITLE_MAX;
  readonly bodyMax = BODY_MAX;
  readonly audiences = REMINDER_AUDIENCES;
  /** The settings page link only helps an admin who can open it. */
  readonly canOpenSettings = computed(() => this.access.can('platform_settings'));

  // ───── summary
  summary = signal<SignupReminderSummary | null>(null);
  summaryFailed = signal(false);

  // ───── lists
  tab = signal<ReminderAudience>('unfinished_signups');

  installs = signal<AppInstall[]>([]);
  installsTotal = signal(0);
  installsPage = signal(1);
  installsLoading = signal(true);
  installsFailed = signal(false);
  fApp = signal<'' | 'patient' | 'partner'>('');
  fPlatform = signal<'' | 'android' | 'ios'>('');
  fInstallReachable = signal(false);

  unfinished = signal<UnfinishedSignup[]>([]);
  unfinishedTotal = signal(0);
  unfinishedPage = signal(1);
  unfinishedLoading = signal(true);
  unfinishedFailed = signal(false);
  fSearch = signal('');
  fUnfinishedReachable = signal(false);

  /** Ticks survive paging: the admin can pick across pages. */
  pickedInstalls = signal<ReadonlySet<number>>(new Set());
  pickedUsers = signal<ReadonlySet<number>>(new Set());

  // ───── send dialog
  dialogOpen = signal(false);
  dAudiences = signal<ReadonlySet<ReminderAudience>>(new Set());
  dTitle = signal('');
  dBody = signal('');
  sending = signal(false);
  sendError = signal<string | null>(null);
  result = signal<SendReminderResult | null>(null);

  /** Both or neither: the server takes the standard text only when both are empty. */
  textError = computed<string | null>(() => {
    const t = this.dTitle().trim(), b = this.dBody().trim();
    if (!!t !== !!b) return 'notif.reminders.send.both_or_neither';
    if (t.length > TITLE_MAX || b.length > BODY_MAX) return 'notif.reminders.send.too_long';
    return null;
  });

  canSend = computed(() => !this.sending() && this.dAudiences().size > 0 && !this.textError());

  constructor() {
    this.loadSummary();
    this.loadInstalls();
    this.loadUnfinished();
  }

  // ───────────────────────────────────────────────────── loading

  loadSummary() {
    this.svc.summary().subscribe({
      next: s => { this.summary.set(s); this.summaryFailed.set(false); },
      error: () => this.summaryFailed.set(true)
    });
  }

  loadInstalls() {
    this.installsLoading.set(true);
    const q: InstallsQuery = {
      page: this.installsPage(),
      per_page: PER_PAGE,
      app: this.fApp() || undefined,
      platform: this.fPlatform() || undefined,
      reachable: this.fInstallReachable() ? 1 : undefined
    };
    this.svc.installs(q).subscribe({
      next: r => {
        this.installs.set(r.items);
        this.installsTotal.set(r.pagination.total);
        this.installsLoading.set(false);
        this.installsFailed.set(false);
      },
      error: () => { this.installsLoading.set(false); this.installsFailed.set(true); }
    });
  }

  loadUnfinished() {
    this.unfinishedLoading.set(true);
    const q: UnfinishedQuery = {
      page: this.unfinishedPage(),
      per_page: PER_PAGE,
      search: this.fSearch().trim() || undefined,
      reachable: this.fUnfinishedReachable() ? 1 : undefined
    };
    this.svc.unfinished(q).subscribe({
      next: r => {
        this.unfinished.set(r.items);
        this.unfinishedTotal.set(r.pagination.total);
        this.unfinishedLoading.set(false);
        this.unfinishedFailed.set(false);
      },
      error: () => { this.unfinishedLoading.set(false); this.unfinishedFailed.set(true); }
    });
  }

  setInstallFilter(which: 'app' | 'platform' | 'reachable', value: string | boolean) {
    if (which === 'app') this.fApp.set(value as '' | 'patient' | 'partner');
    else if (which === 'platform') this.fPlatform.set(value as '' | 'android' | 'ios');
    else this.fInstallReachable.set(!!value);
    this.installsPage.set(1);
    this.loadInstalls();
  }

  setUnfinishedReachable(on: boolean) {
    this.fUnfinishedReachable.set(on);
    this.unfinishedPage.set(1);
    this.loadUnfinished();
  }

  onSearch = debounce((value: string) => {
    this.fSearch.set(value);
    this.unfinishedPage.set(1);
    this.loadUnfinished();
  });

  installsPageTo(p: number) { this.installsPage.set(p); this.loadInstalls(); }
  unfinishedPageTo(p: number) { this.unfinishedPage.set(p); this.loadUnfinished(); }

  /** No filter on and nothing came back: the apps have not reported yet. */
  installsNeverReported = computed(() =>
    !this.installsLoading() && !this.installsTotal() && !this.fApp() && !this.fPlatform() && !this.fInstallReachable()
  );

  // ───────────────────────────────────────────────────── selection

  toggleInstall(id: number) { this.pickedInstalls.set(toggled(this.pickedInstalls(), id)); }
  toggleUser(id: number, event?: Event) {
    event?.stopPropagation();
    this.pickedUsers.set(toggled(this.pickedUsers(), id));
  }

  allInstallsOnPage = computed(() => this.installs().length > 0 && this.installs().every(r => this.pickedInstalls().has(r.id)));
  allUsersOnPage = computed(() => this.unfinished().length > 0 && this.unfinished().every(r => this.pickedUsers().has(r.id)));

  togglePageInstalls() {
    this.pickedInstalls.set(pageToggled(this.pickedInstalls(), this.installs().map(r => r.id), this.allInstallsOnPage()));
  }
  togglePageUsers() {
    this.pickedUsers.set(pageToggled(this.pickedUsers(), this.unfinished().map(r => r.id), this.allUsersOnPage()));
  }

  clearPicks() {
    this.pickedInstalls.set(new Set());
    this.pickedUsers.set(new Set());
  }

  pickedCount = computed(() => this.pickedInstalls().size + this.pickedUsers().size);

  openUser(u: UnfinishedSignup) {
    this.router.navigate(['/dashboard/users', u.id, 'activity']);
  }

  // ───────────────────────────────────────────────────── sending

  /**
   * With rows ticked, the dialog starts on the audiences they belong to and
   * sends only those rows. Without, it starts on both, whole.
   */
  openSend() {
    const picked = new Set<ReminderAudience>();
    if (this.pickedInstalls().size) picked.add('not_registered');
    if (this.pickedUsers().size) picked.add('unfinished_signups');
    this.dAudiences.set(picked.size ? picked : new Set(REMINDER_AUDIENCES));
    this.dTitle.set('');
    this.dBody.set('');
    this.sendError.set(null);
    this.result.set(null);
    this.dialogOpen.set(true);
  }

  closeSend() {
    if (this.sending()) return;
    this.dialogOpen.set(false);
  }

  toggleAudience(a: ReminderAudience) { this.dAudiences.set(toggled(this.dAudiences(), a)); }

  /** How many rows of an audience the send is limited to; 0 means all of it. */
  pickedFor(a: ReminderAudience): number {
    return a === 'not_registered' ? this.pickedInstalls().size : this.pickedUsers().size;
  }

  send() {
    if (!this.canSend()) {
      this.sendError.set(this.textError() ?? 'notif.reminders.send.pick_audience');
      return;
    }
    const audiences = REMINDER_AUDIENCES.filter(a => this.dAudiences().has(a));
    const title = this.dTitle().trim(), body = this.dBody().trim();
    const installIds = audiences.includes('not_registered') ? [...this.pickedInstalls()] : [];
    const userIds = audiences.includes('unfinished_signups') ? [...this.pickedUsers()] : [];

    this.sending.set(true);
    this.sendError.set(null);
    this.svc.send({
      audiences,
      ...(installIds.length ? { install_ids: installIds } : {}),
      ...(userIds.length ? { user_ids: userIds } : {}),
      ...(title ? { title, body } : {})
    }).subscribe({
      next: r => {
        this.sending.set(false);
        this.result.set(r ?? {});
        this.clearPicks();
        // The counts and the "last reminded" column changed.
        this.loadSummary();
        this.loadInstalls();
        this.loadUnfinished();
      },
      error: (err: HttpErrorResponse) => {
        this.sending.set(false);
        this.sendError.set(apiErrorText(err, 'notif.reminders.send.failed'));
      }
    });
  }

  resultRows = computed(() => {
    const r = this.result();
    if (!r) return [];
    return REMINDER_AUDIENCES.filter(a => r[a]).map(a => ({ audience: a, ...r[a]! }));
  });

  // ───────────────────────────────────────────────────── labels

  /** "24 h", or "3 days" once it is whole days past one. */
  hoursLabel(h: number): string {
    if (h >= 48 && h % 24 === 0) return this.i18n.translate('notif.reminders.days', { count: h / 24 });
    return this.i18n.translate('notif.reminders.hours', { count: h });
  }

  /** `10:00-21:00` → `10:00–21:00`. */
  windowLabel(range: string): string {
    return (range || '').replace('-', '–');
  }

  appLabel(app: string): string {
    const key = `notif.reminders.app.${app}`;
    const text = this.i18n.translate(key);
    return text === key ? app : text;
  }

  platformLabel(p: string): string {
    return p === 'ios' ? 'iOS' : p === 'android' ? 'Android' : p;
  }

  userTypeLabel(t: string | null): string {
    if (!t) return '—';
    const key = USER_TYPE_LABEL[t];
    if (!key) return t;
    const text = this.i18n.translate(key);
    return text === key ? t : text;
  }

  providersLabel(list: string[] | null | undefined): string {
    return (list ?? []).map(p => p.charAt(0).toUpperCase() + p.slice(1)).join(', ') || '—';
  }

  /** `{patient: 300, partner: 35}` as "HAYAI 300 · Partner 35". */
  breakdown(map: Record<string, number> | undefined, kind: 'app' | 'platform'): string {
    if (!map) return '';
    return Object.entries(map)
      .filter(([, n]) => Number(n) > 0)
      .map(([k, n]) => `${kind === 'app' ? this.appLabel(k) : this.platformLabel(k)} ${n}`)
      .join(' · ');
  }
}

function toggled<T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value); else next.add(value);
  return next;
}

function pageToggled(set: ReadonlySet<number>, ids: number[], allOn: boolean): ReadonlySet<number> {
  const next = new Set(set);
  for (const id of ids) { if (allOn) next.delete(id); else next.add(id); }
  return next;
}
