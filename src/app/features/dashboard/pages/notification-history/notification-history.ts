import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  BROADCAST_NOT_SCHEDULED,
  BroadcastResponse,
  BroadcastStatus,
  NotificationsService,
  USER_TYPE_LABEL
} from '../../../../core/services/notifications.service';
import { DialogService } from '../../../../core/services/dialog.service';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { TPipe } from '../../../../core/i18n/t.pipe';
import { PaginationComponent } from '../../../../shared/ui/pagination.component/pagination.component';
import { CanManageDirective } from '../../../../shared/directives/can-manage.directive';
import { CairoDatePipe } from '../../../../shared/utils/cairo-time.util';
import { apiErrorText } from '../../../../shared/utils/api-error.util';

type StatusTab = '' | BroadcastStatus;

const TABS: StatusTab[] = ['', 'scheduled', 'sent', 'cancelled'];

@Component({
  selector: 'app-notification-history',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent, CanManageDirective, CairoDatePipe, RouterLink],
  templateUrl: './notification-history.html',
  styleUrl: './notification-history.css'
})
export class NotificationHistory {
  private svc = inject(NotificationsService);
  private i18n = inject(I18nService);
  private dialog = inject(DialogService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly tabs = TABS;

  loading = signal(true);
  items = signal<BroadcastResponse[]>([]);
  total = signal(0);
  /** '' is every status, as the page always was. */
  status = signal<StatusTab>('');
  /** The row whose cancel is in flight, so its button cannot be hit twice. */
  busyId = signal<number | null>(null);

  readonly perPage = 15;
  page = signal(1);

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    const s = q.get('status') as StatusTab | null;
    if (s && TABS.includes(s)) this.status.set(s);
    // Back from editing one: say it worked, then drop the flag from the URL
    // so a reload does not say it again.
    if (q.get('saved')) {
      this.dialog.toast('success', 'notif.schedule.updated');
      this.router.navigate([], { queryParams: { saved: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
    this.load();
  }

  load() {
    this.loading.set(true);
    this.svc.broadcastHistory({
      page: this.page(),
      per_page: this.perPage,
      status: this.status() || undefined
    }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => this.loading.set(false)
    });
  }

  goToPage(page: number) { this.page.set(page); this.load(); }

  setStatus(s: StatusTab) {
    if (s === this.status()) return;
    this.status.set(s);
    this.page.set(1);
    this.router.navigate([], { queryParams: { status: s || null }, queryParamsHandling: 'merge', replaceUrl: true });
    this.load();
  }

  /** A row from a server older than the status field went out. */
  statusOf(b: BroadcastResponse): BroadcastStatus {
    return b.status ?? 'sent';
  }

  /** The time that matters for the row: when it will go, went, or was stopped. */
  whenOf(b: BroadcastResponse): string | null {
    switch (this.statusOf(b)) {
      case 'scheduled': return b.scheduled_at ?? null;
      case 'cancelled': return b.cancelled_at ?? b.scheduled_at ?? null;
      default: return b.sent_at ?? b.created_at ?? null;
    }
  }

  edit(b: BroadcastResponse) {
    this.router.navigate(['/dashboard/notification'], { queryParams: { edit: b.id } });
  }

  async cancel(b: BroadcastResponse) {
    const ok = await this.dialog.confirm({
      title: 'notif.schedule.cancel_title',
      text: 'notif.schedule.cancel_text',
      params: { title: b.title },
      icon: 'warning',
      confirmText: 'notif.schedule.cancel_confirm',
      danger: true
    });
    if (!ok) return;
    this.busyId.set(b.id);
    this.svc.broadcastCancel(b.id).subscribe({
      next: () => {
        this.busyId.set(null);
        this.dialog.toast('success', 'notif.schedule.cancelled_toast');
        this.load();
      },
      error: (err: HttpErrorResponse) => {
        this.busyId.set(null);
        // Most likely it went out a moment ago: say so and show the row as it is now.
        const late = err.error?.error_code === BROADCAST_NOT_SCHEDULED;
        this.dialog.error(
          late ? 'notif.schedule.not_scheduled' : 'notif.schedule.cancel_failed',
          late ? (err.error?.message || '') : apiErrorText(err, 'dialog.try_again')
        );
        this.load();
      }
    });
  }

  /**
   * What the broadcast was actually aimed at.
   *
   * It used to print the API's raw ids — "patient, pharmacies" — and nothing
   * else. Since a broadcast can now be narrowed by gender and by specialty,
   * leaving those out would make two rows with very different reach look
   * identical here: "Patients" and "Patients" where one went to seven people
   * and the other to nineteen.
   */
  audienceLabel(t: BroadcastResponse['target_audience']): string {
    if (!t) return '—';
    const parts: string[] = [];

    if (t.type === 'all') parts.push(this.i18n.translate('notif.history.audience_all'));
    else if (t.userTypes?.length) parts.push(t.userTypes.map(x => this.typeName(x)).join('، '));
    else if (t.type === 'user_type') parts.push(this.i18n.translate('notif.history.audience_none'));
    else parts.push(t.type);

    for (const g of t.genders ?? []) parts.push(this.i18n.translate(`notif.send.gender.${g}`));
    const narrowed = (t.specialtyIds?.length ?? 0) + (t.subspecialtyIds?.length ?? 0);
    if (narrowed) {
      parts.push(this.i18n.translate('notif.history.specialties', { count: narrowed }));
    }
    return parts.join(' · ');
  }

  private typeName(id: string): string {
    const key = USER_TYPE_LABEL[id];
    if (!key) return id;
    const text = this.i18n.translate(key);
    return text === key ? id : text;
  }
}
